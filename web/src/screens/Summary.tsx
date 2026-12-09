import { useEffect, useRef, useState } from 'react'
import type { Make } from '../engine/types.ts'
import { deleteSession, getSession, getVideo, putSession, type Session } from '../lib/db.ts'
import { clock, dateLabel, fileStem, modeLabel, perMinute, videoExt } from '../lib/format.ts'
import { ensureSeekable, makeHighlight } from '../lib/highlight.ts'
import { opensShareSheet, shareOrDownload } from '../lib/share.ts'
import { renderStatCard } from '../lib/statCard.ts'

interface Props {
  id: string
  /** The recording/upload if we still have it in memory. */
  video?: Blob
  onBack: () => void
}

export default function Summary({ id, video, onBack }: Props) {
  const playerRef = useRef<HTMLVideoElement>(null)
  const [session, setSession] = useState<Session | null>(null)
  const [blob, setBlob] = useState<Blob | null>(video ?? null)
  const [busy, setBusy] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [missing, setMissing] = useState(false)

  useEffect(() => {
    let alive = true
    getSession(id).then((s) => alive && (s ? setSession(s) : setMissing(true)), () => alive && setMissing(true))
    if (!video) getVideo(id).then((b) => alive && b && setBlob(b), () => {})
    return () => {
      alive = false
    }
  }, [id, video])

  // The address has to be made and released inside the same effect: React runs
  // effects twice in development, and releasing a memoised address there left
  // the player pointing at a video that no longer existed.
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    if (!blob) return
    const u = URL.createObjectURL(blob)
    // oxlint-disable-next-line react/set-state-in-effect
    setUrl(u)
    return () => URL.revokeObjectURL(u)
  }, [blob])

  // the stat card shown in the preview before sharing
  const [card, setCard] = useState<Blob | null>(null)
  const [cardUrl, setCardUrl] = useState<string | null>(null)
  useEffect(() => {
    if (!card) {
      // oxlint-disable-next-line react/set-state-in-effect
      setCardUrl(null)
      return
    }
    const u = URL.createObjectURL(card)
    setCardUrl(u)
    return () => URL.revokeObjectURL(u)
  }, [card])
  useEffect(() => {
    if (!card) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setCard(null)
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [card])

  if (missing) {
    return (
      <main className="page">
        <p>This session could not be found.</p>
        <button className="btn" onClick={onBack}>
          Back
        </button>
      </main>
    )
  }
  if (!session) return <main className="page" />

  const update = (makes: Make[], removed: Make[]) => {
    const next: Session = { ...session, makes: [...makes].sort((a, b) => a.t - b.t), removed, reviewed: true }
    setSession(next)
    void putSession(next)
  }
  const removeMake = (m: Make) =>
    update(
      session.makes.filter((x) => x !== m),
      m.source === 'auto' ? [...session.removed, m] : session.removed,
    )
  const addMake = () => update([...session.makes, { t: playerRef.current?.currentTime ?? 0, source: 'manual' }], session.removed)
  const seek = (t: number) => {
    const p = playerRef.current
    if (!p) return
    p.currentTime = Math.max(0, t - 2)
    void p.play()
  }

  const guard = async (label: string, job: () => Promise<void>) => {
    setBusy(label)
    setNote(null)
    try {
      await job()
    } catch (e) {
      setNote((e as Error).message || 'That did not work. Please try again.')
    } finally {
      setBusy(null)
    }
  }

  const previewCard = () =>
    guard('card', async () => {
      setCard(await renderStatCard(session))
    })

  // the card is already drawn, so the share sheet opens straight from this tap
  const sendCard = () =>
    guard('send', async () => {
      if (!card) return
      const done = await shareOrDownload(
        [{ blob: card, filename: `${fileStem(session)}.png` }],
        `${session.makes.length} makes in ${clock(session.durationSec)} on Baller`,
      )
      if (done !== 'cancelled') setCard(null)
    })

  const shareClip = (m: Make, n: number) =>
    guard(`clip${n}`, async () => {
      const clip = await makeHighlight(url!, m.t, `MAKE #${n}`)
      await shareOrDownload([{ blob: clip, filename: `${fileStem(session)}_make${n}.${videoExt(clip.type)}` }])
    })

  const exportTraining = () =>
    guard('export', async () => {
      const stem = session.video.name ? session.video.name.replace(/\.[^.]+$/, '') : fileStem(session)
      const videoFile = session.video.name ?? `${stem}.${videoExt(session.video.mime)}`
      const json = new Blob([JSON.stringify({ ...session, videoFile }, null, 2)], { type: 'application/json' })
      // an uploaded video is already on the device; a live recording only exists here
      const withVideo = session.source === 'live' && blob !== null
      const items = [{ blob: json, filename: `${stem}.json` }]
      if (withVideo) items.push({ blob: blob!, filename: videoFile })
      const done = await shareOrDownload(items)
      if (done === 'cancelled') return
      const where = done === 'shared' ? 'wherever you picked in the share sheet' : 'your downloads'
      setNote(
        withVideo
          ? `Sent the video and its label file to ${where}. On the computer, keep them together in training/data/raw.`
          : `Sent the label file to ${where}. On the computer, put it next to the video in training/data/raw.`,
      )
    })

  const copyTrail = async (lines: string[]) => {
    try {
      await navigator.clipboard.writeText(lines.join('\n'))
      setNote('Copied. Paste it into your message to the developer.')
    } catch {
      setNote('Could not copy. Take a screenshot of it instead.')
    }
  }

  const remove = async () => {
    if (!confirm('Delete this session and its video from this phone?')) return
    await deleteSession(session.id)
    onBack()
  }

  return (
    <main className="page summary">
      <button className="link back" onClick={onBack}>
        ‹ Back
      </button>

      <section className="hero">
        <p className="eyebrow">
          {modeLabel(session)} · {dateLabel(session.createdAt)}
        </p>
        <p className="hero-num">{session.makes.length}</p>
        <p className="hero-unit">{session.makes.length === 1 ? 'make' : 'makes'}</p>
        <dl className="stats">
          <div>
            <dt>Time</dt>
            <dd>{clock(session.durationSec)}</dd>
          </div>
          <div>
            <dt>Makes / min</dt>
            <dd>{perMinute(session)}</dd>
          </div>
        </dl>
        <button className="btn primary big" onClick={previewCard} disabled={busy !== null}>
          {busy === 'card' ? 'Making your card…' : 'Share stat card'}
        </button>
      </section>

      {cardUrl && (
        <div className="preview" role="dialog" aria-modal="true" aria-label="Stat card preview" onClick={() => setCard(null)}>
          <img className="preview-img" src={cardUrl} alt={`Stat card: ${session.makes.length} makes`} onClick={(e) => e.stopPropagation()} />
          <div className="preview-actions" onClick={(e) => e.stopPropagation()}>
            <button className="btn ghost" onClick={() => setCard(null)}>
              Close
            </button>
            <button className="btn primary" onClick={sendCard} disabled={busy !== null} autoFocus>
              {opensShareSheet() ? 'Share' : 'Save image'}
            </button>
          </div>
        </div>
      )}

      {note && <p className="note">{note}</p>}
      {session.interrupted && (
        <div className="note">
          <p>This recording stopped early (the page was closed or reloaded), so it only covers what was captured up to then.</p>
          {session.trail && (
            <details className="trail">
              <summary>What it was doing when it stopped</summary>
              <pre>{session.trail.join('\n')}</pre>
              <button className="btn small" onClick={() => void copyTrail(session.trail!)}>
                Copy
              </button>
            </details>
          )}
        </div>
      )}

      <section className="card">
        <div className="card-head">
          <h2>Check the count</h2>
          {session.reviewed && <span className="tag">Checked</span>}
        </div>
        {url ? (
          <>
            <video
              ref={playerRef}
              className="player"
              src={url}
              controls
              playsInline
              preload="metadata"
              onLoadedMetadata={(e) => void ensureSeekable(e.currentTarget)}
            />
            <button className="btn" onClick={addMake}>
              + Add a make at this point in the video
            </button>
          </>
        ) : (
          <p className="muted">The video for this session is no longer stored on this phone, so clips are not available.</p>
        )}

        {session.makes.length === 0 && <p className="muted">No makes were counted.</p>}
        <ul className="makes">
          {session.makes.map((m, i) => (
            <li key={`${m.t}-${i}`}>
              <button className="make-jump" onClick={() => seek(m.t)} disabled={!url}>
                <strong>#{i + 1}</strong> at {clock(m.t)}
                {m.source === 'manual' && <span className="tag">added</span>}
              </button>
              {url && (
                <button className="btn small" onClick={() => shareClip(m, i + 1)} disabled={busy !== null}>
                  {busy === `clip${i + 1}` ? 'Cutting…' : 'Clip'}
                </button>
              )}
              <button className="btn small ghost" onClick={() => removeMake(m)} aria-label={`Remove make ${i + 1}`}>
                ✕
              </button>
            </li>
          ))}
        </ul>
      </section>

      <section className="card">
        <h2>Help train the model</h2>
        <p className="muted">
          After checking the count above, save this session as training data: the video plus a small label file with the
          hoop position and the make times.
        </p>
        <button className="btn" onClick={exportTraining} disabled={busy !== null}>
          Save for training
        </button>
      </section>

      <button className="link danger" onClick={remove}>
        Delete this session
      </button>
    </main>
  )
}
