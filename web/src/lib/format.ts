import type { Session } from './db.ts'

export function clock(sec: number): string {
  const s = Math.max(0, Math.round(sec))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

export function modeLabel(s: Pick<Session, 'mode' | 'timeLimitSec'>): string {
  if (s.mode === 'free' || !s.timeLimitSec) return 'Free shoot'
  return s.timeLimitSec % 60 === 0 ? `${s.timeLimitSec / 60} min challenge` : `${s.timeLimitSec} s challenge`
}

export function perMinute(s: Pick<Session, 'makes' | 'durationSec'>): string {
  if (s.durationSec < 1) return '0.0'
  return ((s.makes.length / s.durationSec) * 60).toFixed(1)
}

export function dateLabel(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })
}

/** Safe file-name stem for a session, e.g. baller_2026-11-15_1802. */
export function fileStem(s: Pick<Session, 'createdAt'>): string {
  const d = new Date(s.createdAt)
  const p = (n: number) => String(n).padStart(2, '0')
  return `baller_${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}`
}

export function videoExt(mime: string): string {
  return mime.includes('mp4') ? 'mp4' : mime.includes('quicktime') ? 'mov' : 'webm'
}
