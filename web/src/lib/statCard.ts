import type { Session } from './db.ts'
import { clock, dateLabel, modeLabel, perMinute } from './format.ts'
import { alpha, currentTheme } from './theme.ts'

const W = 1080
const H = 1350
const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif'

/** Draws the shareable stat card and returns it as a PNG. */
export async function renderStatCard(s: Session): Promise<Blob> {
  const c = document.createElement('canvas')
  c.width = W
  c.height = H
  const g = c.getContext('2d')!
  const t = currentTheme()

  // background in the chosen colour scheme, with a glow behind the number
  g.fillStyle = t.bg
  g.fillRect(0, 0, W, H)
  const glow = g.createRadialGradient(W / 2, 560, 60, W / 2, 560, 760)
  glow.addColorStop(0, alpha(t.accent, t.scheme === 'dark' ? 0.42 : 0.22))
  glow.addColorStop(1, alpha(t.accent, 0))
  g.fillStyle = glow
  g.fillRect(0, 0, W, H)

  // court lines
  g.strokeStyle = alpha(t.text, 0.07)
  g.lineWidth = 6
  g.beginPath()
  g.arc(W / 2, H + 180, 720, Math.PI, 2 * Math.PI)
  g.stroke()
  g.strokeRect(W / 2 - 240, H - 330, 480, 400)

  g.textAlign = 'center'
  g.fillStyle = t.accent
  g.font = `800 54px ${FONT}`
  g.fillText('BALLER', W / 2, 130)

  g.fillStyle = alpha(t.text, 0.7)
  g.font = `600 40px ${FONT}`
  g.fillText(modeLabel(s).toUpperCase(), W / 2, 250)

  g.fillStyle = t.text
  g.font = `800 520px ${FONT}`
  g.fillText(String(s.makes.length), W / 2, 760)

  g.fillStyle = t.accent
  g.font = `800 84px ${FONT}`
  g.fillText(s.makes.length === 1 ? 'MAKE' : 'MAKES', W / 2, 880)

  // two supporting numbers
  const cell = (x: number, value: string, label: string) => {
    g.fillStyle = t.text
    g.font = `700 88px ${FONT}`
    g.fillText(value, x, 1085)
    g.fillStyle = alpha(t.text, 0.6)
    g.font = `600 34px ${FONT}`
    g.fillText(label, x, 1140)
  }
  cell(W / 2 - 220, clock(s.durationSec), 'TIME')
  cell(W / 2 + 220, perMinute(s), 'MAKES / MIN')

  g.fillStyle = alpha(t.text, 0.5)
  g.font = `500 34px ${FONT}`
  g.fillText(dateLabel(s.createdAt), W / 2, 1270)

  return new Promise((resolve, reject) => c.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not render card'))), 'image/png'))
}
