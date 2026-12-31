import { Segmenter } from './segment'
import type { VAD } from '@ozymandiasthegreat/vad'

export type VoicePhase = 'off' | 'opening' | 'listening' | 'speech' | 'decoding'
type Handlers = {
  state: (phase: VoicePhase, message?: string) => void
  preview: (text: string) => void
  level: (value: number) => void
  interrupt: () => void
  question: (text: string) => void
}

// Each explicit activation owns one mic, one VAD instance and at most one ASR turn.
export function startMic(events: Handlers) {
  let stopped = false,
    phase: VoicePhase = 'opening'
  let ctx: AudioContext | undefined,
    stream: MediaStream | undefined,
    node: AudioWorkletNode | undefined
  let detector: VAD | undefined, socket: WebSocket | undefined
  let timer = 0
  const segmenter = new Segmenter()
  function change(next: VoicePhase, message?: string) {
    phase = next
    events.state(next, message)
    clearTimeout(timer)
    if (next !== 'off')
      timer = window.setTimeout(
        () =>
          close(next === 'listening' ? '长时间没有说话，麦克风已关闭。' : '语音超时，请重新开启。'),
        next === 'listening' ? 90000 : 45000,
      )
  }
  function close(message = '') {
    if (stopped) return
    stopped = true
    change('off', message)
    document.removeEventListener('visibilitychange', hidden)
    window.removeEventListener('pagehide', leave)
    if (node) {
      node.port.onmessage = null
      node.port.close()
      node.disconnect()
    }
    stream?.getTracks().forEach((track) => track.stop())
    socket?.close()
    detector?.destroy()
    void ctx?.close()
    events.level(0)
    events.preview('')
  }
  function leave() {
    close()
  }
  function hidden() {
    if (document.hidden) close('离开课堂，麦克风已关闭。')
  }
  function begin() {
    change('speech')
    events.interrupt()
    const url = new URL('/ws/v1/voice', location.href)
    url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
    const ws = (socket = new WebSocket(url))
    const pending: Int16Array[] = []
    ws.onopen = () => {
      if (stopped || socket !== ws) return
      for (const frame of pending) ws.send(frame)
      pending.length = 0
      if (phase === 'decoding') ws.send('end')
    }
    ws.onmessage = ({ data }) => {
      if (stopped || ws !== socket) return
      try {
        const m = JSON.parse(data)
        if (typeof m.text !== 'string' || [...m.text].length > 300) throw Error()
        if (m.type === 'asr.partial') {
          events.preview(m.text)
          return
        }
        if (m.type !== 'asr.final' || phase !== 'decoding') throw Error()
        socket = undefined
        ws.close()
        events.preview('')
        change('listening', m.text ? '' : '没听清，请再说一次。')
        if (m.text) events.question(m.text)
      } catch {
        close('识别结果异常，请重试。')
      }
    }
    ws.onclose = ws.onerror = () => {
      if (!stopped && socket === ws) close('本地语音服务中断，请重新开启。')
    }
    return (frames: Int16Array[], end: boolean) => {
      if (ws.readyState === WebSocket.CONNECTING) {
        pending.push(...frames)
        return
      }
      if (ws.readyState !== WebSocket.OPEN) return
      for (const frame of frames) ws.send(frame)
      if (end) ws.send('end')
    }
  }
  let send: ReturnType<typeof begin> | undefined
  let tick = 0
  function onFrame({ data }: MessageEvent<Int16Array>) {
    if (stopped || !detector || phase === 'decoding') return
    let power = 0
    for (const s of data) power += s * s
    const rms = Math.sqrt(power / data.length) / 32768
    if (++tick % 3 === 0) events.level(Math.min(1, rms * 12))
    const decision = detector.processFrame(data)
    if (decision < 0) {
      close('语音检测失败，请重试。')
      return
    }
    const part = segmenter.push(data, decision === 1 && rms > 0.006)
    if (!part) return
    if (part.start) send = begin()
    if (part.end) {
      change('decoding')
      events.level(0)
    }
    send?.(part.frames, part.end)
    if (part.end) send = undefined
  }
  async function open() {
    change('opening')
    document.addEventListener('visibilitychange', hidden)
    window.addEventListener('pagehide', leave)
    if (!navigator.mediaDevices?.getUserMedia || !window.AudioWorkletNode) {
      close('请使用支持麦克风的本机浏览器。')
      return
    }
    try {
      ctx = new AudioContext({ sampleRate: 16000 })
      await ctx.resume()
      if (stopped) return
      if (ctx.sampleRate !== 16000) throw Error('sample rate')
      const pendingStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      })
      if (stopped) {
        pendingStream.getTracks().forEach((track) => track.stop())
        return
      }
      stream = pendingStream
      stream.getAudioTracks()[0].onended = () => close('麦克风连接已断开。')
      const [vad] = await Promise.all([
        import('@ozymandiasthegreat/vad'),
        ctx.audioWorklet.addModule('/voice-capture.js'),
      ])
      const VoiceDetector = await vad.default()
      if (stopped) return
      detector = new VoiceDetector(vad.VADMode.AGGRESSIVE, 16000)
      node = new AudioWorkletNode(ctx, 'voice-capture', {
        channelCount: 1,
        channelCountMode: 'explicit',
      })
      node.port.onmessage = onFrame
      node.onprocessorerror = () => close('音频处理异常，麦克风已关闭。')
      ctx.createMediaStreamSource(stream).connect(node).connect(ctx.destination)
      change('listening')
    } catch (err) {
      close(
        err instanceof DOMException && err.name === 'NotAllowedError'
          ? '未获得麦克风权限，请在浏览器中允许后重试。'
          : '麦克风启动失败，请检查输入设备。',
      )
    }
  }
  void open()
  return leave
}
