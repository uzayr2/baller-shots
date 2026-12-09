import { switches } from './testSwitches.ts'

// Sound matters here: the phone is on the floor metres away, so the shooter
// hears the count rather than reads it.

let ctx: AudioContext | null = null

/** Call from a tap so the browser allows sound later. */
export function unlockAudio() {
  try {
    ctx ??= new AudioContext()
    void ctx.resume()
  } catch {
    /* no audio available */
  }
}

export function beep(freq = 880, ms = 140, gain = 0.25) {
  if (!ctx) return
  const osc = ctx.createOscillator()
  const g = ctx.createGain()
  osc.frequency.value = freq
  g.gain.setValueAtTime(gain, ctx.currentTime)
  g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + ms / 1000)
  osc.connect(g).connect(ctx.destination)
  osc.start()
  osc.stop(ctx.currentTime + ms / 1000)
}

export function say(text: string) {
  if (!switches.voice || !('speechSynthesis' in window)) return
  speechSynthesis.cancel()
  const u = new SpeechSynthesisUtterance(text)
  u.rate = 1.1
  u.volume = 1
  speechSynthesis.speak(u)
}

export function makeSound(count: number) {
  beep(1320, 120)
  setTimeout(() => beep(1760, 180), 110)
  say(String(count))
}

export function buzzer() {
  beep(220, 900, 0.35)
}
