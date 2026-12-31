import type { AvatarBridge } from './avatar/Bridge'
import { RATE } from './avatar/signal'
import { SentenceDecoder, type Sentence } from './pcm'
import { teachingMeta, validPair, type Teaching, type Attempt } from './teaching'

export type Comparison = {
  left: string
  right: string
  sign: '=' | '<' | '>' | '?'
  hint?: boolean
}

export type Citation = {
  ref_id: string
  document_id: string
  title: string
  locator: string
  quote: string
}
type Options = { scope: 'ai' | 'book'; quiz?: number; persist: boolean; attempts: Attempt[] }
type Events = {
  citation: (value: Citation) => void
  engine: (
    value: string,
    board: Comparison | null,
    quiz: number | undefined,
    meta: Teaching,
  ) => void
  append: (text: string) => void
  caption: (text: string) => void
  degraded: () => void
  completed: (persisted: boolean) => void
  stopped: (reason: 'failed' | 'interrupted' | 'finished') => void
}

export function startTurn(
  bridge: AvatarBridge,
  session_id: string,
  text: string,
  history: { q: string; a: string }[],
  options: Options,
  events: Events,
) {
  const ids = { v: 1, session_id, turn_id: crypto.randomUUID() }
  const url = new URL('/ws/v1/sessions/' + session_id, location.href)
  url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
  const ws = new WebSocket(url)
  ws.binaryType = 'arraybuffer'
  const queue: Sentence[] = []
  let citation: Citation | undefined
  let gesture: 'handup' | 'index' | 'thumbup' | undefined
  let acted = false
  let decoder: SentenceDecoder | undefined
  let closed = false,
    complete = false,
    speaking = false,
    silent = false,
    ended = false
  const timeout = window.setTimeout(() => stop('failed'), 145000)
  function stop(reason: 'failed' | 'interrupted' | 'finished') {
    if (closed) return
    closed = true
    clearTimeout(timeout)
    if (!complete && ws.readyState === WebSocket.OPEN)
      ws.send(JSON.stringify({ ...ids, type: 'user.interrupt', payload: {} }))
    ws.close()
    queue.length = 0
    bridge.stop()
    events.caption('')
    events.stopped(reason)
  }
  function degrade() {
    if (closed || silent) return
    silent = true
    queue.length = 0
    speaking = false
    bridge.stop()
    events.caption('')
    events.degraded()
    pump()
  }
  function pump() {
    if (closed || speaking) return
    const next = queue.shift()
    if (!next) {
      if (complete) stop('finished')
      return
    }
    speaking = true
    const { text, pcm } = next
    const clip = { id: -1, title: '本地答疑', cues: [{ text, at: 0 }], samples: pcm.length }
    void bridge
      .play(
        clip,
        0,
        () => {
          if (gesture && !acted) {
            acted = true
            bridge.gesture(gesture)
          }
          events.caption(text)
        },
        () => {
          speaking = false
          events.caption('')
          pump()
        },
        pcm,
      )
      .catch(degrade)
  }
  ws.onopen = () => {
    if (!closed)
      ws.send(
        JSON.stringify({ ...ids, type: 'user.question', payload: { text, history, ...options } }),
      )
  }
  ws.onmessage = ({ data }) => {
    if (closed || complete) return
    try {
      if (data instanceof ArrayBuffer) {
        if (!decoder || ended) throw Error('unexpected frame')
        const part = decoder.frame(data)
        if (part && !silent) {
          queue.push(part)
          pump()
        }
        return
      }
      const msg = JSON.parse(data),
        p = msg.payload
      if (msg.v !== 1 || msg.session_id !== session_id || msg.turn_id !== ids.turn_id)
        throw Error('turn')
      switch (msg.type) {
        case 'turn.accepted':
          if (
            p.board &&
            (!['decimal', 'correct', 'solution'].includes(p.engine) ||
              !['<', '>', '='].includes(p.board.sign) ||
              !validPair(p.board))
          )
            throw Error('board')
          if (p.task && (p.board || !Number.isInteger(p.quiz))) throw Error('exercise')
          events.engine(p.engine, p.board ?? null, p.quiz ?? undefined, teachingMeta(p))
          break
        case 'reply.citation':
          if (
            citation ||
            ![p.ref_id, p.document_id, p.title, p.locator, p.quote].every(
              (v) => typeof v === 'string' && v.length > 0,
            )
          )
            throw Error('citation')
          citation = p
          events.citation(p)
          break
        case 'avatar.action':
          if (
            !acted &&
            !gesture &&
            p.kind === 'gesture' &&
            ['handup', 'thumbup', 'index'].includes(p.value)
          )
            gesture = p.value
          break
        case 'reply.delta':
          if (
            !Array.isArray(p.ref_ids) ||
            p.ref_ids.some((id: string) => !citation || id !== citation.ref_id) ||
            typeof p.text !== 'string'
          )
            throw Error('text')
          events.append(p.text)
          break
        case 'tts.start':
          if (
            decoder ||
            ended ||
            p.sample_rate !== RATE ||
            p.channels !== 1 ||
            p.format !== 'pcm_s16le'
          )
            throw Error('format')
          decoder = new SentenceDecoder(p.stream_id)
          break
        case 'tts.cues':
          if (!decoder || ended) throw Error('missing stream')
          decoder.cues(p)
          break
        case 'tts.end':
          if (!decoder || ended) throw Error('missing stream')
          decoder.end(p)
          ended = true
          break
        case 'tts.degraded':
          ended = true
          degrade()
          break
        case 'turn.completed':
          if (!ended || (p.mode === 'audio' ? !decoder : p.mode !== 'text' || !silent))
            throw Error('incomplete')
          clearTimeout(timeout)
          complete = true
          events.completed(p.persisted === true)
          pump()
          break
        default:
          stop('failed')
      }
    } catch {
      stop('failed')
    }
  }
  ws.onclose = ws.onerror = () => {
    if (!complete) stop('failed')
  }
  return () => stop('interrupted')
}
