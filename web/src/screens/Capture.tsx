import { useCallback, useEffect, useRef, useState } from 'react'
import { getDetector, type Detector } from '../engine/detector.ts'
import { findHoop, SessionRunner, type FrameResult } from '../engine/runner.ts'
import { hoopRoi } from '../engine/shotDetector.ts'
import { defaultConfig, type Box } from '../engine/types.ts'
import { beep, buzzer, makeSound, say, unlockAudio } from '../lib/audio.ts'
import { putSession, putVideo, type Session } from '../lib/db.ts'
import { clock } from '../lib/format.ts'
import { recorderMime } from '../lib/highlight.ts'

export type CaptureSource = { kind: 'live' } | { kind: 'file'; file: File }

interface Props {
  source: CaptureSource
  onDone: (sessionId: string, video: Blob) => void
  onCancel: () => void
}

type Phase = 'loading' | 'setup' | 'countdown' | 'running' | 'saving'

const COUNTDOWN_SEC = 10
const HOOP_ASPECT = 0.9 // height of the rim + net box relative to its width
const TARGET_SAMPLES_PER_SEC = 20 // for uploads: frames analysed per second of video
const MAX_UNSEEN_SEC = 0.35 // for uploads: never let the video run further than this past the last analysed frame
const LIMITS: Array<{ label: string; sec: number | null }> = [
  { label: 'Free', sec: null },
  { label: '1 min', sec: 60 },
  { label: '5 min', sec: 300 },
]

export default function Capture({ source, onDone, onCancel }: Props) {
  const live = source.kind === 'live'
  const stageRef = useRef<HTMLDivElement>(null)
  const videoRef = useRef<HTMLVideoElement>(null)
  const overlayRef = useRef<HTMLCanvasElement>(null)
  const loupeRef = useRef<HTMLCanvasElement>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const detectorRef = useRef<Detector | null>(null)
  const hoopRef = useRef<Box | null>(null)
  const runRef = useRef<{ stopped: boolean; finish: () => void } | null>(null)

  const [phase, setPhase] = useState<Phase>('loading')
  const [error, setError] = useState<string | null>(null)
  const [dims, setDims] = useState<{ w: number; h: number } | null>(null)
  const [duration, setDuration] = useState(0) // length of an uploaded video
  const [hoop, setHoopState] = useState<Box | null>(null)
  const [hoopFound, setHoopFound] = useState(false)
  const [limit, setLimit] = useState<number | null>(null)
  const [count, setCount] = useState(0)
  const [elapsed, setElapsed] = useState(0)
  const [countdown, setCountdown] = useState(COUNTDOWN_SEC)
  const [hud, setHud] = useState('')

  const setHoop = useCallback((b: Box) => {
    hoopRef.current = b
    setHoopState(b)
  }, [])

  // ---- open the camera or the file, load the model, propose a hoop box ----
  useEffect(() => {
    let cancelled = false
    let url: string | null = null
    const video = videoRef.current!
    ;(async () => {
      const detectorP = getDetector()
      detectorP.catch(() => {})
      if (source.kind === 'live') {
        if (!navigator.mediaDevices?.getUserMedia) {
          throw new Error('This browser cannot open the camera here. Open the site over https in Safari or Chrome.')
        }
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } },
        })
        if (cancelled) return stream.getTracks().forEach((t) => t.stop())
        streamRef.current = stream
        video.srcObject = stream
      } else {
        url = URL.createObjectURL(source.file)
        video.src = url
      }
      if (video.readyState < 1) await once(video, 'loadedmetadata')
      if (source.kind === 'live') {
        await video.play()
      } else {
        video.currentTime = Math.min(1, (video.duration || 2) / 2)
        await once(video, 'seeked')
      }
      const detector = await detectorP
      if (cancelled) return
      detectorRef.current = detector
      const w = video.videoWidth
      const h = video.videoHeight
      if (!w || !h) throw new Error('This video could not be read. Try a different file (mp4 works best).')
      setDims({ w, h })
      if (source.kind === 'file' && Number.isFinite(video.duration)) setDuration(video.duration)
      const found = await findHoop(detector, video, w, h).catch(() => null)
      if (cancelled) return
      setHoopFound(!!found)
      const hw = w * 0.08
      setHoop(found ?? { x: w / 2 - hw / 2, y: h * 0.3, w: hw, h: hw * HOOP_ASPECT })
      setPhase('setup')
    })().catch((e) => !cancelled && setError(cameraError(e)))

    return () => {
      cancelled = true
      if (runRef.current) runRef.current.stopped = true
      streamRef.current?.getTracks().forEach((t) => t.stop())
      streamRef.current = null
      video.pause()
      if (url) URL.revokeObjectURL(url)
    }
  }, [source, setHoop])

  // ---- setup: draw the hoop box, the watch area and a magnified view ----
  useEffect(() => {
    if ((phase !== 'setup' && phase !== 'countdown') || !dims || !hoop) return
    const canvas = overlayRef.current!
    canvas.width = dims.w
    canvas.height = dims.h
    const g = canvas.getContext('2d')!
    drawHoop(g, hoop, dims, true)

    if (phase !== 'setup') return
    let raf = 0
    const loupe = loupeRef.current!
    const lg = loupe.getContext('2d')!
    const paint = () => {
      const side = hoop.w * 3
      const sx = hoop.x + hoop.w / 2 - side / 2
      const sy = hoop.y + hoop.h / 2 - side / 2
      const k = loupe.width / side
      lg.fillStyle = '#000'
      lg.fillRect(0, 0, loupe.width, loupe.height)
      lg.drawImage(videoRef.current!, sx, sy, side, side, 0, 0, loupe.width, loupe.height)
      lg.strokeStyle = '#ff7a1a'
      lg.lineWidth = 3
      lg.strokeRect((hoop.x - sx) * k, (hoop.y - sy) * k, hoop.w * k, hoop.h * k)
      raf = requestAnimationFrame(paint)
    }
    paint()
    return () => cancelAnimationFrame(raf)
  }, [phase, dims, hoop])

  // ---- setup: drag to move the box, tap to jump it ----
  const drag = useRef<{ x: number; y: number; hoop: Box; moved: boolean } | null>(null)
  const toVideo = (e: React.PointerEvent) => {
    const r = stageRef.current!.getBoundingClientRect()
    const s = Math.min(r.width / dims!.w, r.height / dims!.h)
    return { x: (e.clientX - r.left - (r.width - dims!.w * s) / 2) / s, y: (e.clientY - r.top - (r.height - dims!.h * s) / 2) / s, s }
  }
  const onPointerDown = (e: React.PointerEvent) => {
    if (phase !== 'setup' || !hoop) return
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = { x: e.clientX, y: e.clientY, hoop, moved: false }
  }
  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current
    if (!d || !dims) return
    const { s } = toVideo(e)
    const dx = e.clientX - d.x
    const dy = e.clientY - d.y
    if (Math.hypot(dx, dy) > 6) d.moved = true
    if (d.moved) setHoop(clampHoop({ ...d.hoop, x: d.hoop.x + dx / s, y: d.hoop.y + dy / s }, dims))
  }
  const onPointerUp = (e: React.PointerEvent) => {
    const d = drag.current
    drag.current = null
    if (!d || d.moved || !dims) return
    const p = toVideo(e)
    setHoop(clampHoop({ ...d.hoop, x: p.x - d.hoop.w / 2, y: p.y - d.hoop.h / 2 }, dims))
  }
  const resize = (percent: number) => {
    if (!hoop || !dims) return
    const w = (percent / 100) * dims.w
    // keep the rim line and the centre where they are
    setHoop(clampHoop({ x: hoop.x + hoop.w / 2 - w / 2, y: hoop.y, w, h: w * HOOP_ASPECT }, dims))
  }

  // ---- run: analyse frames, count makes, record ----
  const begin = useCallback(() => {
    const video = videoRef.current!
    const detector = detectorRef.current!
    const box = hoopRef.current!
    const w = video.videoWidth
    const h = video.videoHeight
    const runner = new SessionRunner(detector, box, w, h, defaultConfig)
    const canvas = overlayRef.current!
    const g = canvas.getContext('2d')!
    const chunks: Blob[] = []
    let recorder: MediaRecorder | null = null
    let wake: WakeLockSentinel | null = null
    let frameMs = 50
    let flashUntil = 0
    const t0 = performance.now()
    const now = () => (live ? (performance.now() - t0) / 1000 : video.currentTime)

    if (live) {
      const mime = recorderMime()
      recorder = new MediaRecorder(streamRef.current!, { mimeType: mime || undefined, videoBitsPerSecond: 4_000_000 })
      recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data)
      recorder.start(1000)
    } else {
      video.currentTime = 0
      video.playbackRate = 1
      void video.play()
    }
    navigator.wakeLock?.request('screen').then((s) => (wake = s), () => {})

    const finish = async () => {
      if (run.stopped) return
      run.stopped = true
      clearInterval(timer)
      setPhase('saving')
      void wake?.release()
      const durationSec = live ? now() : video.ended ? video.duration : video.currentTime
      let blob: Blob | null = null
      if (recorder) {
        const stopped = new Promise((r) => recorder!.addEventListener('stop', r, { once: true }))
        recorder.stop()
        await stopped
        blob = new Blob(chunks, { type: recorder.mimeType })
      } else {
        video.pause()
      }
      const session: Session = {
        schema: 1,
        id: crypto.randomUUID(),
        createdAt: new Date().toISOString(),
        source: source.kind === 'live' ? 'live' : 'upload',
        mode: live && limit ? 'timed' : 'free',
        timeLimitSec: live ? limit : null,
        durationSec,
        video: { width: w, height: h, mime: blob?.type ?? (source.kind === 'file' ? source.file.type : ''), name: source.kind === 'file' ? source.file.name : null },
        hoop: box,
        makes: runner.makes.filter((m) => m.t <= durationSec),
        removed: [],
        reviewed: false,
        model: detector.meta.version,
        backend: detector.backend,
        analysedFps: Math.round(runner.fps * 10) / 10,
        config: defaultConfig,
      }
      try {
        await putSession(session)
        if (blob) await putVideo(session.id, blob)
      } catch {
        /* storage full or blocked: the summary still works for this visit */
      }
      onDone(session.id, blob ?? (source as { file: File }).file)
    }
    const run = { stopped: false, finish: () => void finish() }
    runRef.current = run

    const paint = (res: FrameResult) => {
      drawHoop(g, box, { w, h }, false, performance.now() < flashUntil)
      if (res.ball) {
        const b = res.ball
        g.strokeStyle = '#ffd21a'
        g.lineWidth = Math.max(2, w / 400)
        g.beginPath()
        g.arc(b.x + b.w / 2, b.y + b.h / 2, Math.max(b.w, b.h) / 2, 0, Math.PI * 2)
        g.stroke()
      }
    }

    let analysing = false
    let frameHandle = 0
    let lastWall = performance.now() // when a frame was last analysed
    let lastT = 0 // video time of that frame
    let seenFrames = 0
    let seenFps = TARGET_SAMPLES_PER_SEC
    let endRetries = 0

    const onFrame = async (mediaTime?: number) => {
      if (run.stopped || analysing) return
      analysing = true
      const started = performance.now()
      const t = mediaTime ?? now()
      try {
        const res = await runner.process(video, t)
        if (run.stopped) return
        if (res) {
          frameMs = frameMs * 0.9 + (performance.now() - started) * 0.1
          lastWall = performance.now()
          lastT = t
          if (res.make) {
            flashUntil = performance.now() + 700
            setCount(runner.makes.length)
            makeSound(runner.makes.length)
          }
          paint(res)
        }
      } catch (e) {
        run.stopped = true
        setError(`The model stopped working: ${(e as Error).message}`)
        return
      } finally {
        analysing = false
      }
      schedule()
    }
    const schedule = () => {
      if ('requestVideoFrameCallback' in video) {
        if (frameHandle) video.cancelVideoFrameCallback(frameHandle)
        frameHandle = video.requestVideoFrameCallback((_n, meta) => void onFrame(live ? undefined : meta.mediaTime))
      } else {
        requestAnimationFrame(() => void onFrame())
      }
    }

    // An upload must never play on while nobody is analysing it (e.g. the tab
    // is in the background): pause it, and carry on when the page is back.
    const onVisibility = () => {
      if (live || run.stopped) return
      if (document.hidden) video.pause()
      else void video.play()
    }
    document.addEventListener('visibilitychange', onVisibility)

    const timer = setInterval(() => {
      if (run.stopped) return document.removeEventListener('visibilitychange', onVisibility)
      const e = now()
      setElapsed(e)
      const capacity = 1000 / frameMs
      // The browser stops handing us frames when the page is not being drawn.
      // Keep counting anyway from this timer.
      if (performance.now() - lastWall > 400 && !video.paused) void onFrame()
      if (live) {
        setHud(`${runner.fps.toFixed(0)} fps · ${detector.backend}`)
        if (limit && e >= limit) {
          buzzer()
          run.finish()
        }
      } else {
        // Play the upload as fast as it can be analysed: steer the speed so that
        // about TARGET_SAMPLES_PER_SEC frames are looked at per second of video.
        seenFps = seenFps * 0.6 + ((runner.frames - seenFrames) / 0.25) * 0.4
        seenFrames = runner.frames
        const perVideoSec = seenFps / video.playbackRate
        const steer = Math.min(1.5, Math.max(0.5, perVideoSec / TARGET_SAMPLES_PER_SEC))
        const rate = Math.min(3, capacity / TARGET_SAMPLES_PER_SEC, Math.max(0.25, video.playbackRate * steer))
        video.playbackRate = Math.max(0.25, Math.round(rate * 4) / 4)
        // ...and if the video still got ahead of the analysis, go back rather than skip footage
        if (!video.seeking && !video.ended && video.currentTime - lastT > MAX_UNSEEN_SEC) video.currentTime = lastT
        setHud(`${video.playbackRate}× speed · ${detector.backend}`)
      }
    }, 250)

    const onEnded = () => {
      // reached the end with footage still unanalysed: replay the tail first
      if (!run.stopped && video.duration - lastT > MAX_UNSEEN_SEC && endRetries++ < 3) {
        video.currentTime = lastT
        void video.play()
        return
      }
      run.finish()
    }
    if (!live) video.addEventListener('ended', onEnded)
    setCount(0)
    setElapsed(0)
    setPhase('running')
    schedule()
  }, [live, limit, onDone, source])

  const start = () => {
    unlockAudio()
    if (!live) return begin()
    setCountdown(COUNTDOWN_SEC)
    setPhase('countdown')
  }

  useEffect(() => {
    if (phase !== 'countdown') return
    let left = COUNTDOWN_SEC
    const timer = setInterval(() => {
      left--
      setCountdown(left)
      if (left > 0) return beep(left <= 3 ? 880 : 520)
      clearInterval(timer)
      beep(1320, 500)
      say('Go')
      begin()
    }, 1000)
    return () => clearInterval(timer)
  }, [phase, begin])

  // ---- render ----
  const warnings = hoop && dims ? setupWarnings(hoop, dims) : []
  const remaining = live && limit ? Math.max(0, limit - elapsed) : null

  return (
    <div className={`capture phase-${phase}`}>
      <div
        className="stage"
        ref={stageRef}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={() => (drag.current = null)}
      >
        <video ref={videoRef} muted playsInline />
        <canvas ref={overlayRef} className="overlay" />

        {phase === 'setup' && <canvas ref={loupeRef} className="loupe" width={180} height={180} />}

        {(phase === 'running' || phase === 'saving') && (
          <>
            <div className="hud-count" aria-live="polite">
              <span key={count} className="num pop">
                {count}
              </span>
              <span className="unit">{count === 1 ? 'make' : 'makes'}</span>
            </div>
            <div className="hud-time">
              <span className="num">{clock(remaining ?? elapsed)}</span>
              <span className="unit">{remaining !== null ? 'left' : live ? 'elapsed' : `of ${clock(duration)}`}</span>
            </div>
            <div className="hud-foot">
              <small>{hud}</small>
              <button className="btn stop" onClick={() => runRef.current?.finish()} disabled={phase === 'saving'}>
                {phase === 'saving' ? 'Saving…' : live ? 'Stop' : 'Stop here'}
              </button>
            </div>
            {!live && duration > 0 && <div className="progress" style={{ width: `${Math.min(100, (elapsed / duration) * 100)}%` }} />}
          </>
        )}

        {phase === 'countdown' && (
          <div className="countdown">
            <span key={countdown} className="num pop">
              {countdown}
            </span>
            <span>Get to your spot</span>
            <button className="btn" onClick={() => setPhase('setup')}>
              Cancel
            </button>
          </div>
        )}

        {phase === 'loading' && !error && <div className="veil">{live ? 'Opening the camera…' : 'Opening the video…'}</div>}
        {error && (
          <div className="veil">
            <p>{error}</p>
            <button className="btn" onClick={onCancel}>
              Back
            </button>
          </div>
        )}
      </div>

      {phase === 'setup' && hoop && dims && (
        <div className="sheet">
          <h2>{hoopFound ? 'Check the hoop box' : 'Put the box on the hoop'}</h2>
          <p>
            Tap the hoop, then drag to fine-tune. The orange box should fit tightly around the <strong>rim and net</strong>
            , with its top edge on the rim.
          </p>
          <label className="slider">
            <span>Box size</span>
            <input
              type="range"
              min={2}
              max={30}
              step={0.25}
              value={(hoop.w / dims.w) * 100}
              onChange={(e) => resize(Number(e.target.value))}
            />
          </label>
          {warnings.map((w) => (
            <p key={w} className="warn">
              {w}
            </p>
          ))}
          {live && (
            <div className="chips" role="radiogroup" aria-label="Session length">
              {LIMITS.map((l) => (
                <button key={l.label} role="radio" aria-checked={limit === l.sec} className={`chip ${limit === l.sec ? 'on' : ''}`} onClick={() => setLimit(l.sec)}>
                  {l.label}
                </button>
              ))}
            </div>
          )}
          <div className="sheet-actions">
            <button className="btn" onClick={onCancel}>
              Cancel
            </button>
            <button className="btn primary" onClick={start}>
              {live ? `Start in ${COUNTDOWN_SEC} s` : 'Count makes'}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

function drawHoop(g: CanvasRenderingContext2D, hoop: Box, dims: { w: number; h: number }, showArea: boolean, flash = false) {
  g.clearRect(0, 0, dims.w, dims.h)
  const lw = Math.max(2, dims.w / 400)
  if (showArea) {
    const roi = hoopRoi(hoop, dims.w, dims.h, defaultConfig.roi)
    g.setLineDash([lw * 4, lw * 4])
    g.strokeStyle = 'rgba(255,255,255,0.6)'
    g.lineWidth = lw
    g.strokeRect(roi.x, roi.y, roi.w, roi.h)
    g.setLineDash([])
  }
  g.strokeStyle = flash ? '#3dff8b' : '#ff7a1a'
  g.lineWidth = flash ? lw * 3 : lw * 1.5
  g.strokeRect(hoop.x, hoop.y, hoop.w, hoop.h)
}

function clampHoop(b: Box, dims: { w: number; h: number }): Box {
  return { ...b, x: Math.min(Math.max(b.x, 0), dims.w - b.w), y: Math.min(Math.max(b.y, 0), dims.h - b.h) }
}

function setupWarnings(hoop: Box, dims: { w: number; h: number }): string[] {
  const out: string[] = []
  if (hoop.w < 28) out.push('The hoop is very small in the picture. Move the phone closer for a more reliable count.')
  if (hoop.y < hoop.w * 2) out.push('Not enough space above the rim. Tilt the phone up so the ball can be seen dropping in.')
  if (hoop.y + hoop.w * 1.5 > dims.h) out.push('Not enough space below the net. Tilt the phone down a little.')
  return out
}

function cameraError(e: unknown): string {
  const err = e as DOMException
  if (err.name === 'NotAllowedError') return 'Camera access was blocked. Allow the camera for this site in your browser settings, then try again.'
  if (err.name === 'NotFoundError' || err.name === 'OverconstrainedError') return 'No camera was found on this device. You can still upload a video.'
  if (err.name === 'NotReadableError') return 'The camera is being used by another app. Close it and try again.'
  return err.message || 'Something went wrong opening the video.'
}

function once(target: EventTarget, event: string): Promise<void> {
  return new Promise((resolve, reject) => {
    target.addEventListener(event, () => resolve(), { once: true })
    target.addEventListener('error', () => reject(new Error('This video could not be read. Try a different file (mp4 works best).')), { once: true })
  })
}
