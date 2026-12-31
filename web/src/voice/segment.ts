// PCM16 mono, 16 kHz, 20 ms per frame. Limit upload to a single 15 s utterance.
export class Segmenter {
  private lead: Int16Array[] = []
  private run = 0
  private quiet = 0
  private count = 0
  push(frame: Int16Array, voiced: boolean) {
    if (!this.count) {
      this.lead.push(frame)
      if (this.lead.length > 18) this.lead.shift()
      this.run = voiced ? this.run + 1 : 0
      if (this.run < 7) return
      const frames = this.lead
      this.lead = []
      this.count = frames.length
      return { start: true, frames, end: false }
    }
    this.count++
    this.quiet = voiced ? 0 : this.quiet + 1
    const end = this.quiet >= 38 || this.count >= 750
    if (end) this.quiet = this.count = this.run = 0
    return { start: false, frames: [frame], end }
  }
}
