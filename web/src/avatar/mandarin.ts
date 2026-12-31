import { pinyin } from 'pinyin-pro'
import { type Clip, mouthCues, RATE } from './signal'

const initials: Record<string, string> = {
  b: 'PP',
  p: 'PP',
  m: 'PP',
  f: 'FF',
  d: 'DD',
  t: 'DD',
  n: 'nn',
  l: 'nn',
  g: 'kk',
  k: 'kk',
  h: 'kk',
  j: 'CH',
  q: 'CH',
  x: 'SS',
  zh: 'CH',
  ch: 'CH',
  sh: 'CH',
  r: 'RR',
  z: 'SS',
  c: 'SS',
  s: 'SS',
}
export function syllable(s: string) {
  const head = /^(zh|ch|sh|[bpmfdtnlgkhjqxrzcs])/.exec(s)?.[0] ?? ''
  const tail = s.slice(head.length)
  const vowels = tail.includes('a')
    ? 'aa'
    : tail.includes('o')
      ? 'O'
      : tail.includes('e')
        ? 'E'
        : /[üuv]/.test(tail)
          ? 'U'
          : 'I'
  return { first: initials[head], vowel: vowels }
}

// Allocate syllables to voiced windows within each known caption, not wall time.
// This is an estimate, not acoustic forced alignment. Seeking clips the original timeline.
export function mandarinCues(clip: Clip, pcm: Int16Array, offset: number) {
  const visemes: string[] = [],
    vtimes: number[] = [],
    vdurations: number[] = []
  const push = (key: string, start: number, end: number) => {
    const at = Math.max(offset, start)
    if (end <= at) return
    visemes.push(key)
    vtimes.push((1000 * (at - offset)) / RATE)
    vdurations.push(Math.min(145, (1000 * (end - at)) / RATE))
  }
  for (const [i, cue] of clip.cues.entries()) {
    const end = clip.cues[i + 1]?.at ?? pcm.length
    if (end <= offset) continue
    const text = cue.text
      .replace(/([0-9])[.]([0-9])/g, '$1点$2')
      .replace(/[0-9]/g, (n) => '零一二三四五六七八九'[Number(n)])
    const words = pinyin(text, { toneType: 'none', type: 'array', nonZh: 'removed' })
    const voiced: number[] = []
    const step = RATE / 100
    for (let j = cue.at; j < end; j += step) {
      let power = 0
      for (let k = j; k < Math.min(end, j + step); k++) power += pcm[k] ** 2
      if (power > step * 230 ** 2) voiced.push(j)
    }
    if (!words.length || voiced.length < words.length) {
      const from = Math.max(cue.at, offset)
      const fallback = mouthCues(pcm.subarray(from, end))
      fallback.visemes.forEach((v, k) => {
        const at = from + (fallback.vtimes[k] * RATE) / 1000
        push(v, at, at + (fallback.vdurations[k] * RATE) / 1000)
      })
      continue
    }
    words.forEach((py, k) => {
      const lo = Math.floor((k * voiced.length) / words.length),
        hi = Math.floor(((k + 1) * voiced.length) / words.length) - 1
      const { first, vowel } = syllable(py)
      const pivot = first ? Math.min(hi, lo + Math.ceil((hi - lo) * 0.28)) : lo
      if (first) push(first, voiced[lo], voiced[pivot])
      push(vowel, voiced[pivot], Math.min(end, voiced[hi] + step))
    })
  }
  return { visemes, vtimes, vdurations }
}
