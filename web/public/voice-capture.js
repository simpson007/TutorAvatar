// AudioContext performs the hardware resampling to 16 kHz. Never monitor the mic.
class VoiceCapture extends AudioWorkletProcessor {
  frame = new Int16Array(320)
  index = 0
  process(inputs) {
    const input = inputs[0]?.[0]
    if (input)
      for (const value of input) {
        this.frame[this.index++] = Math.max(-32768, Math.min(32767, value * 32768))
        if (this.index === 320) {
          this.port.postMessage(this.frame, [this.frame.buffer])
          this.frame = new Int16Array(320)
          this.index = 0
        }
      }
    return true
  }
}
registerProcessor('voice-capture', VoiceCapture)
