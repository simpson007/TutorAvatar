import { expect, it } from 'vitest'
import { teachingMeta, type Review, type Step } from './teaching'
const review: Review = {
  rows: [
    { skill: '十分位比较', total: 0, correct: 0 },
    { skill: '高位相同再往右', total: 0, correct: 0 },
    { skill: '末尾补零', total: 1, correct: 0 },
  ],
  total: 1,
  correct: 0,
  attempts: [{ quiz: 2, answer: '<' }],
  target: '末尾补零',
}
const step: Step = { name: 'grade_answer', ms: 1.8, status: 'ok' }
it('keeps a valid practice snapshot and accepts an older event without metadata', () => {
  expect(teachingMeta({ review, trace: [step] }).review).toEqual(review)
  expect(teachingMeta({}).trace).toBeUndefined()
})
it('rejects unknown, unbounded or negative timing records', () => {
  expect(() => teachingMeta({ trace: [step, step, step] })).toThrow('trace')
  expect(() => teachingMeta({ trace: [{ ...step, name: 'unknown' } as unknown as Step] })).toThrow(
    'trace',
  )
  expect(() => teachingMeta({ trace: [{ ...step, ms: -1 }] })).toThrow('trace')
})
it('does not accept an answer sign in a practice question', () => {
  const task = { left: '4.06', right: '4.6', sign: '<' }
  expect(() => teachingMeta({ task })).toThrow('task')
  expect(() => teachingMeta({ task: { left: '4', right: '1e9' } })).toThrow('task')
})
it('checks totals, target and exercise indices', () => {
  expect(() => teachingMeta({ review: { ...review, total: 2 } })).toThrow('review')
  expect(() => teachingMeta({ review: { ...review, target: '十分位比较' } })).toThrow('review')
  expect(() =>
    teachingMeta({ review: { ...review, attempts: [{ quiz: -1, answer: '=' }] } }),
  ).toThrow('review')
})
