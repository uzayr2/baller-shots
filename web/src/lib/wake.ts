// Keeps the phone's screen on while a session runs. If the screen locks, the
// browser stops the camera and usually reloads the page afterwards, which ends
// the recording.

let sentinel: WakeLockSentinel | null = null
let wanted = false

async function acquire() {
  if (!wanted || !('wakeLock' in navigator) || document.visibilityState !== 'visible') return
  try {
    sentinel = await navigator.wakeLock.request('screen')
  } catch {
    /* refused (low battery mode, old browser): nothing more we can do */
  }
}

// The browser drops the lock whenever the page is hidden; take it again on return.
document.addEventListener('visibilitychange', () => void acquire())

export const canKeepAwake = 'wakeLock' in navigator

/** Call from a tap (browsers are stricter about granting this without one). */
export function keepAwake() {
  wanted = true
  void acquire()
}

export function allowSleep() {
  wanted = false
  void sentinel?.release().catch(() => {})
  sentinel = null
}
