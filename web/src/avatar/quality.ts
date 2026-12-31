// Sustained low FPS drops one resolution step. Recover more slowly to avoid oscillation.
export class Quality {
  private slow = 0
  private fast = 0
  constructor(private readonly ceiling: number) {}
  reset() {
    this.slow = this.fast = 0
  }
  next(fps: number | null, current: number) {
    this.slow = fps !== null && fps < 19 ? this.slow + 1 : 0
    this.fast = fps !== null && fps >= 27 ? this.fast + 1 : 0
    if (this.slow < 4 && this.fast < 12) return current
    const step = this.slow >= 4 ? -0.2 : 0.2
    this.fast = this.slow = 0
    return Math.min(this.ceiling, Math.max(0.7, Math.round((current + step) * 100) / 100))
  }
}
