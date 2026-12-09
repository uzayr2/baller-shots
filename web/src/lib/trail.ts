/**
 * A short trail of what a live session was doing, step by step. It is kept in
 * localStorage, which Safari saves outside the page, so when the page is
 * killed mid-recording the last line shows the step it died on. The trail is
 * attached to the recovered session and shown on its summary screen.
 */

const KEY = 'baller.trail'
const MAX_LINES = 40

let t0 = performance.now()
let lines: string[] = []

function save() {
  try {
    localStorage.setItem(KEY, JSON.stringify(lines))
  } catch {
    /* private mode or full: the trail is only a debugging aid */
  }
}

/** Starts a new trail; the first line describes the device and settings. */
export function trailStart(header: string) {
  t0 = performance.now()
  lines = [`${new Date().toISOString().slice(0, 19).replace('T', ' ')} UTC · ${header}`]
  save()
}

/** Adds a step. Written to storage straight away, before the step runs. */
export function trail(step: string) {
  if (!lines.length) return
  const sec = ((performance.now() - t0) / 1000).toFixed(1)
  lines.push(`+${sec}s ${step}`)
  if (lines.length > MAX_LINES) lines.splice(1, lines.length - MAX_LINES) // keep the header
  save()
}

/** Stops adding steps (the saved trail stays until the next session starts). */
export function trailEnd(step: string) {
  trail(step)
  lines = []
}

export function readTrail(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '[]')
    return Array.isArray(v) ? v : []
  } catch {
    return []
  }
}

// errors the code did not catch, while a trail is running
addEventListener('error', (e) => trail(`error: ${e.message}`))
addEventListener('unhandledrejection', (e) => trail(`error: ${String((e as PromiseRejectionEvent).reason)}`))
addEventListener('pagehide', () => trail('page closing'))

/** Short description of the phone and browser for the first line. */
export function deviceLine(): string {
  const ua = navigator.userAgent
  const ios = ua.match(/OS (\d+)_(\d+)/)
  const safari = ua.match(/Version\/([\d.]+)/)
  const device = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : 'computer'
  const os = ios ? ` iOS ${ios[1]}.${ios[2]}` : ''
  const browser = safari ? ` Safari ${safari[1]}` : ''
  return `${device}${os}${browser}`
}
