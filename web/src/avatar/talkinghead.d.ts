declare module '@met4citizen/talkinghead' {
  export class TalkingHead {
    constructor(node: HTMLElement, options: Record<string, unknown>)
    renderer: {
      setPixelRatio(ratio: number): void
      getPixelRatio(): number
      domElement: HTMLCanvasElement
      info: {
        render: { frame: number; calls: number; triangles: number }
        memory: { textures: number; geometries: number }
      }
      render(scene: unknown, camera: unknown): void
    }
    audioCtx: AudioContext
    scene: { traverse(callback: (object: { material?: unknown }) => void): void }
    audioStreamGainNode: GainNode
    audioAnalyzerNode: AnalyserNode
    streamWorkletNode: AudioWorkletNode | null
    showAvatar(avatar: { url: string; body: string }): Promise<void>
    setView(
      view: 'upper' | 'head',
      options: { cameraDistance: number; cameraX?: number; cameraY?: number },
    ): void
    playGesture(name: string, duration: number, mirror: boolean, ms: number): void
    stopGesture(ms: number): void
    setMood(name: string): void
    streamStart(options: Record<string, unknown>, start: () => void, end: () => void): Promise<void>
    streamAudio(frame: {
      audio: Int16Array
      visemes: string[]
      vtimes: number[]
      vdurations: number[]
    }): void
    streamNotifyEnd(): void
    streamStop(): void
    dispose(): void
  }
}
