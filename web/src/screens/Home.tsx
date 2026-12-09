import { useEffect, useRef, useState } from 'react'
import { getDetector } from '../engine/detector.ts'
import { listSessions, recoverDrafts, type Session } from '../lib/db.ts'
import { clock, dateLabel, modeLabel } from '../lib/format.ts'
import { currentTheme, setTheme, THEME_PICKER, THEMES } from '../lib/theme.ts'

interface Props {
  onLive: () => void
  onFile: (file: File) => void
  onHistory: () => void
  onOpen: (id: string) => void
}

export default function Home({ onLive, onFile, onHistory, onOpen }: Props) {
  const fileRef = useRef<HTMLInputElement>(null)
  const [model, setModel] = useState('Loading the model…')
  const [modelOk, setModelOk] = useState<boolean | null>(null)
  const [sessions, setSessions] = useState<Session[]>([])
  const [recovered, setRecovered] = useState<Session | null>(null)
  const [themeId, setThemeId] = useState(currentTheme().id)

  useEffect(() => {
    let alive = true
    getDetector().then(
      (d) => {
        if (!alive) return
        setModelOk(true)
        const speed = d.backend === 'webgpu' ? 'fast mode (GPU)' : 'compatibility mode (slower)'
        const hoop = d.canFindHoop ? '' : ' · you place the hoop by hand'
        setModel(`Model ${d.meta.version} · ${speed}${hoop}`)
      },
      (e: Error) => {
        if (!alive) return
        setModelOk(false)
        setModel(e.message)
      },
    )
    // first rescue any recording that was cut off, then list everything
    recoverDrafts()
      .then((r) => {
        if (alive && r.length) setRecovered(r[r.length - 1])
        return listSessions()
      })
      .then((s) => alive && setSessions(s), () => {})
    return () => {
      alive = false
    }
  }, [])

  const total = sessions.reduce((n, s) => n + s.makes.length, 0)
  const last = sessions[0]

  return (
    <main className="page home">
      <header className="brand">
        <BallIcon />
        <h1>Baller</h1>
      </header>
      <p className="tagline">Prop your phone up, shoot, and let it count your makes.</p>

      <div className="actions">
        <button className="btn primary big" onClick={onLive} disabled={modelOk === false}>
          <span className="dot" /> Record live
        </button>
        <button className="btn big" onClick={() => fileRef.current?.click()} disabled={modelOk === false}>
          Upload a video
        </button>
        <input
          ref={fileRef}
          type="file"
          accept="video/*"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0]
            if (f) onFile(f)
            e.target.value = ''
          }}
        />
      </div>

      <p className={`model-status ${modelOk === false ? 'bad' : ''}`}>{model}</p>

      {recovered && (
        <section className="card notice">
          <h2>Your last recording stopped early</h2>
          <p className="muted">
            The page was closed or reloaded while recording. What was captured up to that point has been saved:{' '}
            {recovered.makes.length} {recovered.makes.length === 1 ? 'make' : 'makes'} in {clock(recovered.durationSec)}.
          </p>
          <button className="btn" onClick={() => onOpen(recovered.id)}>
            Open it
          </button>
        </section>
      )}

      {last && (
        <section className="card">
          <div className="card-head">
            <h2>Last session</h2>
            <button className="link" onClick={onHistory}>
              All {sessions.length} · {total} makes
            </button>
          </div>
          <button className="row" onClick={() => onOpen(last.id)}>
            <span className="row-num">{last.makes.length}</span>
            <span className="row-text">
              <strong>{modeLabel(last)}</strong>
              <small>
                {dateLabel(last.createdAt)} · {clock(last.durationSec)}
              </small>
            </span>
            <span className="chev">›</span>
          </button>
        </section>
      )}

      <section className="card steps">
        <h2>Set up in three steps</h2>
        <ol>
          <li>
            <span>
              <strong>Prop the phone on the floor</strong>, sideways (landscape), leaning on a bag. 3 to 6 metres from
              the hoop, off to one side.
            </span>
          </li>
          <li>
            <span>
              <strong>Aim it up at the hoop</strong> so the whole rim and net are visible with clear space above the
              rim.
            </span>
          </li>
          <li>
            <span>
              <strong>Leave it still.</strong> One ball, one shooter. You will hear each make counted out loud.
            </span>
          </li>
        </ol>
      </section>

      {THEME_PICKER && (
        <section className="card testing">
          <h2>Colours</h2>
          <p className="muted">Testing only: pick the colour scheme you like best.</p>
          <div className="swatches" role="radiogroup" aria-label="Colour scheme">
            {THEMES.map((t) => (
              <button
                key={t.id}
                role="radio"
                aria-checked={themeId === t.id}
                className={`swatch ${themeId === t.id ? 'on' : ''}`}
                onClick={() => {
                  setTheme(t.id)
                  setThemeId(t.id)
                }}
              >
                <span className="swatch-dot" style={{ background: `linear-gradient(135deg, ${t.bg} 50%, ${t.accent} 50%)` }} />
                {t.name}
              </button>
            ))}
          </div>
        </section>
      )}
    </main>
  )
}

export function BallIcon() {
  return (
    <svg className="ball-icon" viewBox="0 0 48 48" aria-hidden="true">
      <circle cx="24" cy="24" r="21" fill="var(--accent)" />
      <g fill="none" stroke="var(--bg)" strokeWidth="2.4">
        <path d="M3 24h42M24 3v42" />
        <path d="M9 9c8 8 8 22 0 30M39 9c-8 8-8 22 0 30" />
      </g>
    </svg>
  )
}
