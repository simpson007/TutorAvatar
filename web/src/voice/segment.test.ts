import { describe, it, expect } from 'vitest'
import { Segmenter } from './segment'
const frame = () => new Int16Array(320)
describe('voice gates', () => {
  it('rejects short bursts and retains a bounded preroll', () => {
    const v = new Segmenter()
    for (let i = 0; i < 40; i++) expect(v.push(frame(), i % 5 !== 0)).toBeUndefined()
    v.push(frame(), false)
    for (let i = 0; i < 6; i++) expect(v.push(frame(), true)).toBeUndefined()
    expect(v.push(frame(), true)).toMatchObject({ start: true, frames: expect.any(Array) })
    for (let i = 0; i < 37; i++) expect(v.push(frame(), false)?.end).toBe(false)
    expect(v.push(frame(), false)?.end).toBe(true)
    expect(v.push(frame(), false)).toBeUndefined()
  })
  it('caps PCM at 15s including silence', () => {
    const v = new Segmenter()
    let sent = 0
    for (let i = 0; i < 50; i++) v.push(frame(), false)
    for (let i = 0; i < 800; i++) {
      const value = v.push(frame(), true)
      if (value?.start) expect(value.frames).toHaveLength(18)
      sent += value?.frames.length ?? 0
      if (value?.end) break
    }
    expect(sent).toBe(750)
  })
})
