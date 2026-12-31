import { it, expect } from 'vitest'
import { mandarinCues, syllable } from './mandarin'
import { Quality } from './quality'
it('uses Mandarin initials and vowels, preserves time after seeking', () => {
  expect(syllable('bu')).toEqual({ first: 'PP', vowel: 'U' })
  expect(syllable('shi').first).toBe('CH')
  expect(syllable('fa')).toEqual({ first: 'FF', vowel: 'aa' })
  const clip = {
    id: 1,
    title: '',
    samples: 24000,
    cues: [
      { at: 0, text: '八' },
      { at: 12000, text: '五' },
    ],
  }
  const pcm = new Int16Array(24000)
  pcm.fill(1300, 2400, 9000)
  pcm.fill(1800, 14400)
  const all = mandarinCues(clip, pcm, 0)
  expect(all.visemes).toEqual(['PP', 'aa', 'U'])
  expect(all.vtimes[0]).toBe(100)
  const tail = mandarinCues(clip, pcm, 12000)
  expect(tail.visemes).toEqual(['U'])
  expect(tail.vtimes).toEqual([100])
  expect(mandarinCues(clip, pcm.fill(0), 0).visemes).toEqual([])
})
it('reduces pixel ratio under sustained load and recovers with hysteresis', () => {
  const q = new Quality(1.6)
  let ratio = 1.6
  for (let i = 0; i < 3; i++) ratio = q.next(10, ratio)
  expect(ratio).toBe(1.6)
  ratio = q.next(10, ratio)
  expect(ratio).toBe(1.4)
  for (let i = 0; i < 11; i++) ratio = q.next(30, ratio)
  expect(ratio).toBe(1.4)
  expect(q.next(30, ratio)).toBe(1.6)
})
