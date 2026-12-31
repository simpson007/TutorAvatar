export const RATE = 24000
export interface Clip {
  id: number
  title: string
  samples: number
  cues: { at: number; text: string }[]
}

export function subtitle(clip: Clip, sample: number) {
  return clip.cues.filter((c) => c.at <= sample).at(-1)?.text ?? ''
}

// Local demo only: detect voiced windows, not phonemes. No provider visemes yet.
export function mouthCues(pcm: Int16Array) {
  const visemes: string[] = [],
    vtimes: number[] = [],
    vdurations: number[] = []
  const step = RATE * 0.09
  for (let i = 0; i < pcm.length; i += step) {
    const end = Math.min(i + step, pcm.length)
    let power = 0
    for (let j = i; j < end; j++) power += pcm[j] ** 2
    const rms = Math.sqrt(power / (end - i))
    if (rms < 280) continue
    visemes.push(rms > 3000 ? 'aa' : rms > 1250 ? 'E' : 'I')
    vtimes.push((1000 * i) / RATE)
    vdurations.push(Math.min(74, (1000 * (end - i)) / RATE))
  }
  return { visemes, vtimes, vdurations }
}
