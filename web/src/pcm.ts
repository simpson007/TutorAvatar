import { RATE } from './avatar/signal'

export type Sentence = { text: string; pcm: Int16Array }
type Mark = { kind: string; value: string; start_sample: number; duration_samples: number }

// One sentence mark at its first frame. Never infer time from network arrival.
export class SentenceDecoder {
  private id: string
  private seq = 0
  private sample = 0
  private pending = false
  private sentence?: Sentence
  private offset = 0
  constructor(private stream: string) {
    this.id = stream.replaceAll('-', '')
    if (!/^[a-f0-9]{32}$/.test(this.id)) throw Error('stream UUID')
  }
  cues(p: { stream_id: string; seq: number; marks: Mark[] }) {
    if (
      this.pending ||
      p.stream_id !== this.stream ||
      p.seq !== this.seq ||
      !Array.isArray(p.marks)
    )
      throw Error('cues')
    if (!this.sentence) {
      const m = p.marks[0]
      if (
        p.marks.length !== 1 ||
        m.kind !== 'word' ||
        typeof m.value !== 'string' ||
        !m.value ||
        m.start_sample !== this.sample ||
        !Number.isInteger(m.duration_samples) ||
        m.duration_samples < 1 ||
        m.duration_samples > 90 * RATE
      )
        throw Error('mark')
      this.sentence = { text: m.value, pcm: new Int16Array(m.duration_samples) }
      this.offset = 0
    } else if (p.marks.length) throw Error('overlap')
    this.pending = true
  }
  frame(buf: ArrayBuffer) {
    const h = new DataView(buf)
    if (!this.pending || !this.sentence || buf.byteLength < 34 || h.getUint32(0) !== 0x54410100)
      throw Error('header')
    const count = h.getUint32(28, true)
    const id = Array.from(new Uint8Array(buf, 4, 16), (b) => b.toString(16).padStart(2, '0')).join(
      '',
    )
    if (
      id !== this.id ||
      this.seq !== h.getUint32(20, true) ||
      this.sample !== h.getUint32(24, true) ||
      !count ||
      count > 2400 ||
      buf.byteLength !== 32 + 2 * count ||
      this.offset + count > this.sentence.pcm.length
    )
      throw Error('frame')
    this.sentence.pcm.set(new Int16Array(buf, 32), this.offset)
    this.offset += count
    this.sample += count
    this.seq++
    this.pending = false
    if (this.offset === this.sentence.pcm.length) {
      const result = this.sentence
      this.sentence = undefined
      return result
    }
  }
  end(p: { stream_id: string; last_seq: number; total_samples: number }) {
    if (
      !this.seq ||
      this.sentence ||
      this.pending ||
      p.stream_id !== this.stream ||
      p.last_seq !== this.seq - 1 ||
      p.total_samples !== this.sample
    )
      throw Error('incomplete stream')
  }
}
