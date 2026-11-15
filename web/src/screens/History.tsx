import { useEffect, useState } from 'react'
import { listSessions, type Session } from '../lib/db.ts'
import { clock, dateLabel, modeLabel } from '../lib/format.ts'

interface Props {
  onBack: () => void
  onOpen: (id: string) => void
}

export default function History({ onBack, onOpen }: Props) {
  const [sessions, setSessions] = useState<Session[] | null>(null)

  useEffect(() => {
    listSessions().then(setSessions, () => setSessions([]))
  }, [])

  const all = sessions ?? []
  const total = all.reduce((n, s) => n + s.makes.length, 0)
  const best = (sec: number) => Math.max(0, ...all.filter((s) => s.mode === 'timed' && s.timeLimitSec === sec).map((s) => s.makes.length))

  return (
    <main className="page">
      <button className="link back" onClick={onBack}>
        ‹ Back
      </button>
      <h1 className="title">Your sessions</h1>

      <dl className="stats three">
        <div>
          <dt>Total makes</dt>
          <dd>{total}</dd>
        </div>
        <div>
          <dt>Best 1 min</dt>
          <dd>{best(60) || '–'}</dd>
        </div>
        <div>
          <dt>Best 5 min</dt>
          <dd>{best(300) || '–'}</dd>
        </div>
      </dl>

      {sessions && all.length === 0 && <p className="muted">No sessions yet. Record or upload one from the home screen.</p>}

      <ul className="rows">
        {all.map((s) => (
          <li key={s.id}>
            <button className="row" onClick={() => onOpen(s.id)}>
              <span className="row-num">{s.makes.length}</span>
              <span className="row-text">
                <strong>{modeLabel(s)}</strong>
                <small>
                  {dateLabel(s.createdAt)} · {clock(s.durationSec)} · {s.source === 'live' ? 'recorded' : 'uploaded'}
                </small>
              </span>
              <span className="chev">›</span>
            </button>
          </li>
        ))}
      </ul>
    </main>
  )
}
