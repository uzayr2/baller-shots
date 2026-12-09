import { currentTheme } from './theme.ts'

const MP4 = ['video/mp4;codecs=avc1', 'video/mp4']
const WEBM = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm']
const isSafari = /^((?!chrome|android|crios|fxios).)*safari/i.test(navigator.userAgent)

/**
 * Picks a recording format this browser can produce.
 *  - 'clip': a short clip to share. MP4 where possible, because chat apps and
 *    photo libraries accept it everywhere.
 *  - 'record': a long live recording saved in one-second pieces. Safari does
 *    this in MP4; elsewhere WebM is the format built for it.
 */
export function recorderMime(purpose: 'clip' | 'record'): string {
  const options = purpose === 'clip' || isSafari ? [...MP4, ...WEBM] : [...WEBM, ...MP4]
  return options.find((m) => MediaRecorder.isTypeSupported(m)) ?? ''
}

/**
 * Recordings made in the browser often report no length, which breaks jumping
 * around in them. Asking for a time far past the end makes the browser work
 * out the real length.
 */
export async function ensureSeekable(video: HTMLVideoElement): Promise<void> {
  if (Number.isFinite(video.duration)) return
  await new Promise<void>((resolve) => {
    const check = () => {
      if (!Number.isFinite(video.duration)) return
      video.removeEventListener('durationchange', check)
      resolve()
    }
    video.addEventListener('durationchange', check)
    video.currentTime = 1e101
    setTimeout(resolve, 4000)
  })
  // go back to the start and wait for that jump to finish before anyone else seeks
  await new Promise<void>((resolve) => {
    video.addEventListener('seeked', () => resolve(), { once: true })
    video.currentTime = 0
    setTimeout(resolve, 2000)
  })
}

const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif'

/**
 * Cuts a short clip around a make by replaying that part of the video onto a
 * canvas (with the make number burned in) and recording the canvas.
 * Takes as long as the clip itself (a few seconds).
 */
export async function makeHighlight(
  videoUrl: string,
  makeT: number,
  label: string,
  opts = { before: 3.5, after: 1.5, maxSide: 1280 },
): Promise<Blob> {
  const video = document.createElement('video')
  video.muted = true
  video.playsInline = true
  video.preload = 'auto'
  video.src = videoUrl
  await once(video, 'loadedmetadata')
  await ensureSeekable(video)

  const start = Math.max(0, makeT - opts.before)
  const end = makeT + opts.after
  video.currentTime = start
  await once(video, 'seeked')

  const scale = Math.min(1, opts.maxSide / Math.max(video.videoWidth, video.videoHeight))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round((video.videoWidth * scale) / 2) * 2
  canvas.height = Math.round((video.videoHeight * scale) / 2) * 2
  const g = canvas.getContext('2d')!

  const theme = currentTheme()
  const draw = () => {
    g.drawImage(video, 0, 0, canvas.width, canvas.height)
    const u = canvas.height / 720
    const scored = video.currentTime >= makeT
    g.font = `800 ${Math.round(34 * u)}px ${FONT}`
    g.textBaseline = 'middle'
    const text = scored ? label : 'BALLER'
    const w = g.measureText(text).width + 36 * u
    g.fillStyle = scored ? theme.accent : 'rgba(0,0,0,0.55)'
    g.beginPath()
    g.roundRect(24 * u, 24 * u, w, 60 * u, 30 * u)
    g.fill()
    g.fillStyle = scored ? theme.accentInk : '#fff'
    g.fillText(text, 42 * u, 55 * u)
  }
  draw()

  const mime = recorderMime('clip')
  const recorder = new MediaRecorder(canvas.captureStream(30), { mimeType: mime || undefined, videoBitsPerSecond: 5_000_000 })
  const chunks: Blob[] = []
  recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data)
  const stopped = once(recorder, 'stop')

  recorder.start()
  await video.play()
  // a timer rather than animation frames, so the clip still finishes if the page is not being drawn
  await new Promise<void>((resolve) => {
    const timer = setInterval(() => {
      draw()
      if (video.currentTime < end && !video.ended) return
      clearInterval(timer)
      resolve()
    }, 1000 / 30)
  })
  video.pause()
  recorder.stop()
  await stopped
  video.removeAttribute('src')
  video.load()
  return new Blob(chunks, { type: recorder.mimeType || mime || 'video/webm' })
}

function once(target: EventTarget, event: string): Promise<void> {
  return new Promise((resolve, reject) => {
    target.addEventListener(event, () => resolve(), { once: true })
    target.addEventListener('error', () => reject(new Error(`Video error while waiting for ${event}`)), { once: true })
  })
}
