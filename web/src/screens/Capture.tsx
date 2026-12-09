import { useCallback, useEffect, useRef, useState } from 'react'
import { getDetector, type Detector } from '../engine/detector.ts'
import { findHoop, SessionRunner, type FrameResult } from '../engine/runner.ts'
import { hoopRoi } from '../engine/shotDetector.ts'
import { defaultConfig, type Box } from '../engine/types.ts'
import { beep, buzzer, makeSound, say, unlockAudio } from '../lib/audio.ts'
import { addChunk, clearChunks, deleteDraft, getChunks, putDraft, putSession, putVideo, type Session } from '../lib/db.ts'
import { clock } from '../lib/format.ts'
import { recorderMime } from '../lib/highlight.ts'
import { switches, switchesOff } from '../lib/testSwitches.ts'
import { currentTheme } from '../lib/theme.ts'
import { deviceLine, trail, trailEnd, trailStart } from '../lib/trail.ts'
import { allowSleep, canKeepAwake, keepAwake } from '../lib/wake.ts'

export type CaptureSource = { kind: 'live' } | { kind: 'file'; file: File }

interface Props {
  source: CaptureSource
  /** `video` is missing only for a live session run with the record=off test switch. */
  onDone: (sessionId: string, video?: Blob) => void
  onCancel: () => void
}

type Phase = 'loading' | 'setup' | 'countdown' | 'running' | 'saving'
type Facing = 'environment' | 'user'

const FACING_KEY = 'baller.camera'
function savedFacing(): Facing {
  try {
    return localStorage.getItem(FACING_KEY) === 'user' ? 'user' : 'environment'
  } catch {
    return 'environment'
  }
}

const COUNTDOWN_KEY = 'baller.countdown'
const COUNTDOWN_MIN = 5
const COUNTDOWN_MAX = 20
function savedCountdown(): number {
  try {
    const v = Number(localStorage.getItem(COUNTDOWN_KEY))
    return v >= COUNTDOWN_MIN && v <= COUNTDOWN_MAX ? Math.round(v) : 10
  } catch {
    return 10
  }
}
const DRAFT_EVERY_SEC = 2 // how often the session in progress is written to storage
const HOOP_ASPECT = 0.9 // height of the rim + net box relative to its width
const TARGET_SAMPLES_PER_SEC = 20 // for uploads: frames analysed per second of video
// Live: analyse at most this many frames a second. The camera gives 30; skipping
// some keeps the phone cooler and the page well inside its memory allowance
// while the video is also being recorded, and 20 is plenty to see a make.
const LIVE_MAX_PER_SEC = 20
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
  const cameraRef = useRef('') // what the camera actually delivers, for the trail

  const [phase, setPhase] = useState<Phase>('loading')
  const [error, setError] = useState<string | null>(null)
  const [dims, setDims] = useState<{ w: number; h: number } | null>(null)
  const [duration, setDuration] = useState(0) // length of an uploaded video
  const [hoop, setHoopState] = useState<Box | null>(null)
  const [hoopFound, setHoopFound] = useState(false)
  const [limit, setLimit] = useState<number | null>(null)
  const [count, setCount] = useState(0)
  const [elapsed, setElapsed] = useState(0)
  const [countdownSec, setCountdownSec] = useState(savedCountdown) // seconds to get into position, chosen by the user
  const [countdown, setCountdown] = useState(0) // seconds left while counting down
  const [hud, setHud] = useState('')
  // which camera: 'environment' = back of the phone, 'user' = screen side
  const [facing, setFacing] = useState<Facing>(savedFacing)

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
          video: { facingMode: { ideal: facing }, width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } },
        })
        if (cancelled) return stream.getTracks().forEach((t) => t.stop())
        streamRef.current = stream
        const cam = stream.getVideoTracks()[0]?.getSettings()
        cameraRef.current = cam ? `${cam.width}×${cam.height} ${Math.round(cam.frameRate ?? 0)}fps ${facing === 'user' ? 'front' : 'back'}` : '?'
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
      allowSleep()
      if (runRef.current) runRef.current.stopped = true
      streamRef.current?.getTracks().forEach((t) => t.stop())
      streamRef.current = null
      video.pause()
      video.srcObject = null // so the next camera starts from a clean player
      if (url) URL.revokeObjectURL(url)
    }
  }, [source, facing, setHoop])

  // The camera has to be released before the other one can open (iPhones allow
  // one at a time); changing `facing` re-runs the effect above, which does that.
  const flipCamera = () => {
    const next: Facing = facing === 'environment' ? 'user' : 'environment'
    try {
      localStorage.setItem(FACING_KEY, next)
    } catch {
      /* private mode: just don't remember it */
    }
    hoopRef.current = null
    setHoopState(null)
    setPhase('loading')
    setFacing(next)
  }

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
      lg.strokeStyle = currentTheme().accent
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
    let recorder: MediaRecorder | null = null
    let frameMs = 50
    let flashUntil = 0
    const t0 = performance.now()
    const now = () => (live ? (performance.now() - t0) / 1000 : video.currentTime)

    const id = crypto.randomUUID()
    const createdAt = new Date().toISOString()
    trail(`session ${id}`)
    let mime = source.kind === 'file' ? source.file.type : ''
    const snapshot = (durationSec: number): Session => ({
      schema: 1,
      id,
      createdAt,
      source: source.kind === 'live' ? 'live' : 'upload',
      mode: live && limit ? 'timed' : 'free',
      timeLimitSec: live ? limit : null,
      durationSec,
      video: { width: w, height: h, mime, name: source.kind === 'file' ? source.file.name : null },
      hoop: box,
      makes: runner.makes.filter((m) => m.t <= durationSec),
      removed: [],
      reviewed: false,
      model: detector.meta.version,
      backend: detector.backend,
      analysedFps: Math.round(runner.fps * 10) / 10,
      config: defaultConfig,
    })

    // A live recording is written to the phone's storage second by second,
    // together with the count so far. If the page dies (reload, screen lock,
    // out of memory) the session is recovered on the next visit instead of lost.
    const inMemory: Blob[] = [] // only used if storage refuses a write
    let toStorage = true
    let writes: Promise<void> = Promise.resolve()
    let pieces = 0
    let storedBytes = 0
    const saveChunk = (blob: Blob) => {
      if (++pieces === 1) trail(`first video piece, ${Math.round(blob.size / 1024)} KB`)
      writes = writes.then(async () => {
        if (toStorage) {
          try {
            await addChunk(id, blob)
            storedBytes += blob.size
            if (pieces === 1) trail('first video piece stored')
            return
          } catch (e) {
            trail(`storage refused a piece: ${(e as Error).message}`)
            toStorage = false
          }
        }
        inMemory.push(blob)
      })
    }
    const saveDraft = () => {
      if (live && !run.stopped) void putDraft(snapshot(now())).catch(() => {})
    }

    if (live && switches.record) {
      const want = recorderMime('record')
      trail(`recorder: creating (${want || 'default format'})`)
      recorder = new MediaRecorder(streamRef.current!, { mimeType: want || undefined, videoBitsPerSecond: 4_000_000 })
      mime = recorder.mimeType || want
      recorder.ondataavailable = (e) => e.data.size && saveChunk(e.data)
      recorder.onerror = (e) => trail(`recorder error: ${(e as Event & { error?: DOMException }).error?.message ?? e.type}`)
      trail('recorder: starting')
      recorder.start(1000)
      trail(`recorder: started (${mime})`)
    } else if (live) {
      trail('recording off (test switch)')
    } else {
      video.currentTime = 0
      video.playbackRate = 1
      void video.play()
    }

    const finish = async () => {
      if (run.stopped) return
      const durationSec = live ? now() : video.ended ? video.duration : video.currentTime
      const session = snapshot(durationSec)
      if (live) trail(`stopping at ${durationSec.toFixed(1)}s`)
      run.stopped = true
      clearInterval(timer)
      setPhase('saving')
      allowSleep()
      let blob: Blob | null = null
      if (recorder) {
        if (recorder.state !== 'inactive') {
          const stopped = new Promise((r) => recorder!.addEventListener('stop', r, { once: true }))
          recorder.stop()
          await stopped
        }
        await writes
        const stored = await getChunks(id).catch(() => [] as Blob[])
        blob = new Blob([...stored, ...inMemory], { type: mime })
      } else {
        video.pause()
      }
      try {
        await putSession(session)
        if (blob) await putVideo(id, blob)
      } catch {
        /* storage full or blocked: the summary still works for this visit */
      }
      if (live) {
        await clearChunks(id).catch(() => {})
        await deleteDraft(id).catch(() => {})
        trailEnd(`saved, video ${blob ? Math.round(blob.size / 1024) : 0} KB`)
      }
      onDone(id, blob ?? (source.kind === 'file' ? source.file : undefined))
    }
    const run = { stopped: false, finish: () => void finish() }
    runRef.current = run
    saveDraft()
    // if the camera is taken away (another app, a call), save what we have
    if (live) {
      streamRef.current!.getVideoTracks()[0]?.addEventListener('ended', () => {
        trail('camera stopped by the phone')
        run.finish()
      })
    }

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
    let lastStart = 0 // when the last analysis began
    let lastWall = performance.now() // when a frame was last analysed
    let lastT = 0 // video time of that frame
    let seenFrames = 0
    let seenFps = TARGET_SAMPLES_PER_SEC
    let endRetries = 0

    const onFrame = async (mediaTime?: number) => {
      if (run.stopped || analysing || !switches.count) return
      const started = performance.now()
      if (live && started - lastStart < 1000 / LIVE_MAX_PER_SEC - 5) return schedule()
      analysing = true
      lastStart = started
      const t = mediaTime ?? now()
      const first = runner.frames === 0
      if (first && live) trail('model: first frame')
      try {
        const res = await runner.process(video, t)
        if (run.stopped) return
        if (res) {
          if (first && live) trail(`model: first frame done in ${Math.round(performance.now() - started)} ms`)
          frameMs = frameMs * 0.9 + (performance.now() - started) * 0.1
          lastWall = performance.now()
          lastT = t
          if (res.make) {
            if (live) trail(`make #${runner.makes.length}`)
            flashUntil = performance.now() + 700
            setCount(runner.makes.length)
            makeSound(runner.makes.length)
            saveDraft()
          }
          paint(res)
        }
      } catch (e) {
        trail(`model error: ${(e as Error).message}`)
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
      if (live) trail(document.hidden ? 'page hidden (app switched or screen locked)' : 'page visible again')
      if (live || run.stopped) return
      if (document.hidden) video.pause()
      else void video.play()
    }
    document.addEventListener('visibilitychange', onVisibility)

    let ticks = 0
    const timer = setInterval(() => {
      if (run.stopped) return document.removeEventListener('visibilitychange', onVisibility)
      const e = now()
      setElapsed(e)
      if (++ticks % (DRAFT_EVERY_SEC * 4) === 0) {
        saveDraft()
        if (live) trail(`${e.toFixed(0)}s: ${runner.frames} frames analysed, ${pieces} video pieces, ${(storedBytes / 1e6).toFixed(1)} MB stored`)
      }
      const capacity = 1000 / frameMs
      // The browser stops handing us frames when the page is not being drawn.
      // Keep counting anyway from this timer.
      if (performance.now() - lastWall > 400 && !video.paused) void onFrame()
      if (live) {
        setHud([switches.count ? `${runner.fps.toFixed(0)} fps · ${detector.backend}` : '', ...switchesOff].filter(Boolean).join(' · '))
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
    if (switches.count) schedule()
    else trail('counting off (test switch)')
  }, [live, limit, onDone, source])

  const start = () => {
    unlockAudio()
    keepAwake() // asked for here, on the tap, so the screen stays on for the whole session
    if (!live) return begin()
    const d = detectorRef.current
    trailStart(
      [
        deviceLine(),
        d ? `model on ${d.backend}, ${d.threads} thread${d.threads === 1 ? '' : 's'}` : 'model ?',
        `camera ${cameraRef.current}`,
        switchesOff.length ? `test: ${switchesOff.join(', ')}` : 'all on',
      ].join(' · '),
    )
    trail(`countdown ${countdownSec}s`)
    setCountdown(countdownSec)
    setPhase('countdown')
  }

  const chooseCountdown = (sec: number) => {
    setCountdownSec(sec)
    try {
      localStorage.setItem(COUNTDOWN_KEY, String(sec))
    } catch {
      /* private mode: just don't remember it */
    }
  }

  useEffect(() => {
    if (phase !== 'countdown') return
    let left = countdownSec
    const timer = setInterval(() => {
      left--
      setCountdown(left)
      if (left > 0) return beep(left <= 3 ? 880 : 520)
      clearInterval(timer)
      trail('countdown done')
      beep(1320, 500)
      if (switches.voice) trail('saying "Go"')
      say('Go')
      begin()
    }, 1000)
    return () => clearInterval(timer)
  }, [phase, begin, countdownSec])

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
        {phase === 'setup' && live && (
          <button className="btn flip" onClick={flipCamera} onPointerDown={(e) => e.stopPropagation()}>
            <FlipIcon /> Flip camera
          </button>
        )}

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
            <button
              className="btn"
              onClick={() => {
                allowSleep()
                trailEnd('countdown cancelled')
                setPhase('setup')
              }}
            >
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
            Tap the hoop, then drag to fine-tune. The coloured box should fit tightly around the <strong>rim and net</strong>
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
            <label className="slider">
              <span>Countdown</span>
              <input
                type="range"
                min={COUNTDOWN_MIN}
                max={COUNTDOWN_MAX}
                step={1}
                value={countdownSec}
                onChange={(e) => chooseCountdown(Number(e.target.value))}
              />
              <output>{countdownSec} s</output>
            </label>
          )}
          {live && !canKeepAwake && (
            <p className="warn">This browser cannot keep the screen on. Set Auto-Lock to Never in your phone settings while you record.</p>
          )}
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
              {live ? `Start in ${countdownSec} s` : 'Count makes'}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

function FlipIcon() {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M20 11a8 8 0 0 0-14.3-4.9L4 8" />
      <path d="M4 4v4h4" />
      <path d="M4 13a8 8 0 0 0 14.3 4.9L20 16" />
      <path d="M20 20v-4h-4" />
    </svg>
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
  g.strokeStyle = flash ? '#3dff8b' : currentTheme().accent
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
