import { it, expect, vi, afterEach } from 'vitest'
import { AvatarBridge } from './Bridge'
import type { Clip } from './signal'

afterEach(() => {
  vi.unstubAllGlobals()
})

it('does not let a stale request or an old audio ending affect a new answer', async () => {
  const nodes: Array<{ onended?: () => void; stop: ReturnType<typeof vi.fn> }> = []
  class FakeAudio {
    currentTime = 0
    resume() {
      return Promise.resolve()
    }
    createBuffer() {
      return { copyToChannel: vi.fn() }
    }
    createBufferSource() {
      const node = {
        connect: () => ({ connect: vi.fn() }),
        start: vi.fn(),
        stop: vi.fn(),
        disconnect: vi.fn(),
      }
      nodes.push(node)
      return node
    }
    createGain() {
      return { gain: { value: 1 }, disconnect: vi.fn() }
    }
    close() {}
  }
  vi.stubGlobal('AudioContext', FakeAudio)
  vi.stubGlobal('cancelAnimationFrame', vi.fn())
  vi.stubGlobal('requestAnimationFrame', () => 1)
  const answer = () => new Response(new ArrayBuffer(20))
  let release!: (value: Response) => void
  const old = new Promise<Response>((resolve) => {
    release = resolve
  })
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockReturnValueOnce(old)
      .mockImplementation(async () => answer()),
  )
  const player = new AvatarBridge(),
    tick = vi.fn(),
    oldEnd = vi.fn(),
    newEnd = vi.fn()
  const fixture: Clip = { id: 0, title: 'test', samples: 10, cues: [] }
  const loading = player.play(fixture, 0, tick, oldEnd)
  await vi.waitFor(() => expect(fetch).toHaveBeenCalledOnce())
  await player.play({ ...fixture, id: 1 }, 0, tick, oldEnd)
  release(answer())
  await loading
  expect(nodes).toHaveLength(1)
  await player.play({ ...fixture, id: 2 }, 0, tick, newEnd)
  expect(nodes[0].stop).toHaveBeenCalledOnce()
  nodes[0].onended?.()
  expect(oldEnd).not.toHaveBeenCalled()
  expect(newEnd).not.toHaveBeenCalled()
  nodes[1].onended?.()
  expect(newEnd).toHaveBeenCalledOnce()
  player.dispose()
  player.dispose()
})
