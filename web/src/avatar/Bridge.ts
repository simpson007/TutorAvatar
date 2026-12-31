import type { TalkingHead } from '@met4citizen/talkinghead'
import { Quality } from './quality'
import { summarizeFrames, type Frame, type FixedFrame } from './frames'
import { mandarinCues } from './mandarin'
import { RATE, type Clip } from './signal'

// Each play, seek, interruption or page exit invalidates the preceding callbacks.
export class AvatarBridge {
  private quality?: Quality
  private initialMs = 0
  private listening = false
  private head?: TalkingHead
  private audio?: AudioContext
  private fallback?: AudioBufferSourceNode
  private gain?: GainNode
  private generation = 0
  private controller?: AbortController
  private timer = 0
  private disposed = false
  private mounted = false
  private volume = 1
  private startedAt = 0
  private firstSample = 0
  private active = false
  private frameMark?: { count: number; time: number }
  private cache = new Map<number, Int16Array>()
  private queue: Promise<void> = Promise.resolve()
  private frames: Frame[] = []
  private fixed = false
  private resetSamples = () => {
    this.frameMark = undefined
    this.frames.length = 0
    this.quality?.reset()
  }
  private asset = '/models/mpfb.glb'

  async mount(el: HTMLElement, onLost: () => void, onRestored: () => void) {
    const started = performance.now()
    const params = new URLSearchParams(location.search)
    this.fixed = params.get('quality') === 'fixed'
    this.asset =
      params.get('avatar') === 'optimized' ? '/models/mpfb-optimized.glb' : '/models/mpfb.glb'
    const { TalkingHead } = await import('@met4citizen/talkinghead')
    if (this.disposed) return
    const head = (this.head = new TalkingHead(el, {
      cameraView: 'upper',
      cameraDistance: -0.6,
      cameraY: 0.02,
      cameraRotateEnable: false,
      modelPixelRatio: this.fixed ? 1 / devicePixelRatio : Math.min(1, 1.6 / devicePixelRatio),
      modelFPS: 30,
      avatarIdleEyeContact: 0.9,
      avatarIdleHeadMove: 0.25,
      avatarSpeakingEyeContact: 0.9,
      lipsyncModules: [],
      audioCtx: this.context(),
      pcmSampleRate: RATE,
      lightAmbientIntensity: 1.15,
      lightDirectIntensity: 4.5,
      avatarMood: 'happy',
    }))
    try {
      await head.showAvatar({ url: this.asset, body: 'F' })
      if (this.disposed) {
        head.dispose()
        return
      }
      this.mounted = true
      if (!this.fixed) this.quality = new Quality(head.renderer.getPixelRatio())
      document.addEventListener('visibilitychange', this.resetSamples)
      const render = head.renderer.render.bind(head.renderer)
      head.renderer.render = (scene, camera) => {
        const before = head.renderer.info.render.frame
        const submitted = performance.now()
        render(scene, camera)
        const at = performance.now()
        const { info, domElement } = head.renderer
        if (!this.mounted || info.render.frame === before || !info.render.calls || document.hidden)
          return
        if (!this.initialMs) this.initialMs = Math.round(at - started)
        if (this.frames.length && at <= this.frames[this.frames.length - 1].at) return
        const frame = { at, cpuMs: at - submitted }
        this.frames.push(frame)
        if (this.frames.length > 1800) this.frames.shift()
        if (this.fixed) {
          domElement.dispatchEvent(
            new CustomEvent<FixedFrame>('tutor:frame', {
              detail: {
                ...frame,
                active: this.active,
                initialMs: this.initialMs,
                width: domElement.width,
                height: domElement.height,
                ratio: head.renderer.getPixelRatio(),
                calls: info.render.calls,
                triangles: info.render.triangles,
              },
            }),
          )
        }
      }
      head.renderer.domElement.addEventListener('webglcontextlost', (e) => {
        e.preventDefault()
        if (!this.disposed) {
          this.stop()
          this.mounted = false
          this.resetSamples()
          onLost()
        }
      })
      // Three.js rebuilds its buffers first; resume only once it draws another frame.
      head.renderer.domElement.addEventListener('webglcontextrestored', () => {
        let tries = 0
        const recover = () => {
          if (this.disposed || this.mounted) return
          if (head.renderer.info.render.calls > 0) {
            this.mounted = true
            this.setListening(this.listening)
            onRestored()
          } else if (++tries < 180) requestAnimationFrame(recover)
        }
        requestAnimationFrame(recover)
      })
    } catch (err) {
      head.dispose()
      this.head = undefined
      throw err
    }
  }
  private context() {
    return (this.audio ??= new AudioContext({ sampleRate: RATE }))
  }
  unlock() {
    return this.context().resume()
  }
  view(close: boolean) {
    if (this.mounted)
      this.head?.setView(
        close ? 'head' : 'upper',
        close ? { cameraDistance: 0.6, cameraX: -0.21, cameraY: 0.3 } : { cameraDistance: -0.6 },
      )
  }
  stats() {
    const info = this.mounted ? this.head?.renderer.info : null
    if (!info || document.hidden) {
      this.frameMark = undefined
      return null
    }
    const now = performance.now()
    const prev = this.frameMark
    this.frameMark = { count: info.render.frame, time: now }
    const fps =
      prev && now > prev.time && now - prev.time < 1800
        ? Math.round(((info.render.frame - prev.count) * 1000) / (now - prev.time))
        : null
    const renderer = this.head!.renderer
    const frames = this.frames.filter((frame) => now - frame.at <= 60000)
    const summary = summarizeFrames(frames)
    let estimatedMiB = 0
    const seen = new Set<unknown>()
    this.head!.scene?.traverse((object: { material?: unknown }) => {
      const material = object.material
      for (const entry of Array.isArray(material) ? material : material ? [material] : []) {
        for (const texture of Object.values(entry as Record<string, unknown>)) {
          if (
            !texture ||
            typeof texture !== 'object' ||
            !('isTexture' in texture) ||
            seen.has(texture)
          )
            continue
          seen.add(texture)
          const data = (
            texture as { image?: { width?: number; height?: number }; generateMipmaps?: boolean }
          ).image
          if (data?.width && data.height)
            estimatedMiB += (data.width * data.height * 4 * 4) / 3 / 1048576
        }
      }
    })
    const ratio = renderer.getPixelRatio()
    const adjusted = this.quality?.next(fps, ratio) ?? ratio
    if (adjusted !== ratio) {
      renderer.setPixelRatio(adjusted)
      this.resetSamples()
      return null
    }
    return {
      initialMs: this.initialMs,
      ratio: adjusted,
      fps,
      calls: info.render.calls,
      triangles: info.render.triangles,
      textures: info.memory.textures,
      geometries: info.memory.geometries,
      fixed: this.fixed,
      renderIntervalP95Ms: summary.frameIntervalP95Ms,
      renderCallP95Ms: summary.mainThreadSubmitP95Ms,
      sampleFrames: summary.sampledFrames,
      estimatedTextureMiB: Math.round(estimatedMiB * 10) / 10,
      bufferWidth: renderer.domElement.width,
      bufferHeight: renderer.domElement.height,
      asset: this.asset.includes('optimized') ? 'WebP · Meshopt' : '原始 GLB',
    }
  }
  setListening(value: boolean) {
    this.listening = value
    if (this.mounted && !this.active) this.head?.setMood(value ? 'neutral' : 'happy')
  }
  gesture(name: 'handup' | 'index' | 'thumbup') {
    if (this.mounted && !window.matchMedia('(prefers-reduced-motion: reduce)').matches)
      this.head?.playGesture(name, 1.8, false, 350)
  }
  setVolume(v: number) {
    this.volume = v
    if (this.head) this.head.audioStreamGainNode.gain.value = v
    if (this.gain) this.gain.gain.value = v
  }
  position() {
    return (
      this.firstSample +
      (this.active
        ? Math.max(0, Math.round((this.context().currentTime - this.startedAt) * RATE))
        : 0)
    )
  }
  stop() {
    const sample = this.position()
    this.generation++
    this.controller?.abort()
    this.active = false
    cancelAnimationFrame(this.timer)
    this.fallback?.stop()
    this.fallback?.disconnect()
    this.fallback = undefined
    this.gain?.disconnect()
    this.gain = undefined
    const h = this.head
    if (this.mounted) h?.stopGesture(200)
    if (h?.streamWorkletNode) {
      h.streamWorkletNode.port.onmessage = null
      h.streamStop()
    }
    if (this.mounted) h?.setMood(this.listening ? 'neutral' : 'happy')
    return sample
  }
  async play(
    clip: Clip,
    offset: number,
    tick: (sample: number) => void,
    done: () => void,
    supplied?: Int16Array,
  ) {
    this.stop()
    const id = this.generation,
      ctx = this.context(),
      controller = (this.controller = new AbortController())
    const valid = () => id === this.generation && !this.disposed
    this.firstSample = offset
    const begin = () => {
      if (!valid()) return
      this.active = true
      this.startedAt = ctx.currentTime
      const update = () => {
        if (!valid() || !this.active) return
        tick(Math.min(clip.samples, this.position()))
        this.timer = requestAnimationFrame(update)
      }
      update()
    }
    const finish = () => {
      if (!valid()) return
      this.active = false
      this.firstSample = clip.samples
      if (this.mounted) this.head?.setMood(this.listening ? 'neutral' : 'happy')
      done()
    }
    try {
      await this.unlock()
      if (!valid()) return
      let data = supplied ?? this.cache.get(clip.id)
      if (!data) {
        const resp = await fetch('/api/v1/audio/' + clip.id, { signal: controller.signal })
        if (!resp.ok) throw Error('音频读取失败')
        data = new Int16Array(await resp.arrayBuffer())
        if (data.length !== clip.samples) throw Error('音频长度不匹配')
        this.cache.set(clip.id, data)
      }
      if (!valid()) return
      const pcm = data.subarray(offset)
      const h = this.mounted ? this.head : undefined
      if (h && ctx.audioWorklet && ctx.sampleRate === RATE) {
        // Serialize asynchronous worklet initialization so rapid seeks cannot cross streams.
        const launch = async () => {
          if (!valid()) return
          try {
            await h.streamStart(
              { sampleRate: RATE, lipsyncType: 'visemes', mood: 'happy', gain: this.volume },
              begin,
              finish,
            )
            if (!valid()) {
              h.streamStop()
              return
            }
            // v1.8.2 also feeds the speech analyser, whose gain bypasses the stream mute.
            h.streamWorkletNode?.disconnect(h.audioAnalyzerNode)
            h.audioStreamGainNode.gain.value = this.volume
            h.streamAudio({ audio: pcm, ...mandarinCues(clip, data!, offset) })
            h.streamNotifyEnd()
            return
          } catch (e) {
            console.warn('口型播放不可用，使用原声', e)
            h.streamStop()
          }
          if (valid()) this.playAudioOnly(pcm, begin, finish)
        }
        this.queue = this.queue.then(launch, launch)
        await this.queue
      } else this.playAudioOnly(pcm, begin, finish)
    } catch (err) {
      if (valid()) throw err
    }
  }
  private playAudioOnly(pcm: Int16Array, begin: () => void, finish: () => void) {
    const ctx = this.context(),
      source = (this.fallback = ctx.createBufferSource())
    const buf = ctx.createBuffer(1, pcm.length, RATE)
    buf.copyToChannel(
      Float32Array.from(pcm, (n) => n / 32768),
      0,
    )
    this.gain = ctx.createGain()
    this.gain.gain.value = this.volume
    source.buffer = buf
    source.connect(this.gain).connect(ctx.destination)
    source.onended = finish
    source.start()
    begin()
  }
  dispose() {
    if (this.disposed) return
    this.disposed = true
    if (this.head) document.removeEventListener('visibilitychange', this.resetSamples)
    this.resetSamples()
    this.stop()
    this.cache.clear()
    if (this.head?.renderer) this.head.dispose()
    this.mounted = false
    void this.audio?.close()
  }
}
