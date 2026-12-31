import { describe, it, expect } from 'vitest'
import { mouthCues, subtitle, RATE } from './signal'

describe('offline playback fixtures', () => {
  it('switches at the exact phrase sample', () => {
    const clip = {
      id: 0,
      title: 'test',
      samples: RATE * 2,
      cues: [
        { text: 'a', at: 0 },
        { text: 'b', at: RATE },
      ],
    }
    expect(subtitle(clip, RATE - 1)).toBe('a')
    expect(subtitle(clip, RATE)).toBe('b')
  })
  it('leaves silence alone', () => {
    expect(mouthCues(new Int16Array(RATE)).visemes).toEqual([])
  })
  it('times a voiced interval after silence, even with a short tail', () => {
    const pcm = new Int16Array(2400)
    pcm.fill(6000, 2160)
    expect(mouthCues(pcm)).toEqual({ visemes: ['aa'], vtimes: [90], vdurations: [10] })
  })
})
