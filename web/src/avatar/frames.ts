export interface Frame {
  at: number
  cpuMs: number
}

export interface FixedFrame extends Frame {
  active: boolean
  width: number
  height: number
  ratio: number
  calls: number
  triangles: number
  initialMs: number
}

// Nearest rank, with the original time order left intact for replay.
export function p95(values: number[]) {
  return values.length
    ? values.slice().sort((a, b) => a - b)[Math.ceil(values.length * 0.95) - 1]
    : 0
}

export function summarizeFrames(frames: readonly Frame[]) {
  const gaps: number[] = []
  for (const [i, frame] of frames.entries()) {
    if (!Number.isFinite(frame.at) || !Number.isFinite(frame.cpuMs) || frame.cpuMs < 0)
      throw new RangeError('Invalid frame sample')
    if (i > 0) {
      const gap = frame.at - frames[i - 1].at
      if (gap <= 0) throw new RangeError('Non-monotonic frame clock')
      gaps.push(gap)
    }
  }
  const elapsedMs = gaps.length ? frames[frames.length - 1].at - frames[0].at : 0
  return {
    elapsedMs,
    fps: elapsedMs ? (1000 * gaps.length) / elapsedMs : null,
    frameIntervalP95Ms: p95(gaps),
    longestGapMs: gaps.length ? Math.max(...gaps) : 0,
    mainThreadSubmitP95Ms: p95(frames.map((frame) => frame.cpuMs)),
    sampledFrames: frames.length,
  }
}
