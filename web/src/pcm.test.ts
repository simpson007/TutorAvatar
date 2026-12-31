import { expect, it } from 'vitest'
import { SentenceDecoder } from './pcm'
const stream_id = '00000000-0000-4000-8000-000000000000'
const cue = {
  stream_id,
  seq: 0,
  marks: [{ kind: 'word', value: '句子', start_sample: 0, duration_samples: 4 }],
}
function frame(seq = 0) {
  const buf = new ArrayBuffer(36),
    view = new DataView(buf)
  view.setUint32(0, 0x54410100)
  view.setUint8(10, 64)
  view.setUint8(12, 128)
  view.setUint32(20, seq, true)
  view.setUint32(24, seq * 2, true)
  view.setUint32(28, 2, true)
  view.setInt16(32, -123, true)
  view.setInt16(34, 45, true)
  return buf
}
it('buffers a sentence until the last sample', () => {
  const d = new SentenceDecoder(stream_id)
  d.cues(cue)
  expect(d.frame(frame())).toBeUndefined()
  d.cues({ stream_id, seq: 1, marks: [] })
  expect(d.frame(frame(1))).toEqual({ text: '句子', pcm: new Int16Array([-123, 45, -123, 45]) })
  d.end({ stream_id, total_samples: 4, last_seq: 1 })
})
it('rejects missing marks and early end', () => {
  const d = new SentenceDecoder(stream_id)
  expect(() => d.frame(frame())).toThrow()
  d.cues(cue)
  d.frame(frame())
  expect(() => d.cues(cue)).toThrow()
  expect(() => d.end({ stream_id, total_samples: 2, last_seq: 0 })).toThrow()
})
it.each([0, 2, 3, 4, 20, 24, 28])('rejects corrupt header at %i', (offset) => {
  const d = new SentenceDecoder(stream_id),
    b = frame()
  d.cues(cue)
  new DataView(b).setUint8(offset, 255)
  expect(() => d.frame(b)).toThrow()
})
