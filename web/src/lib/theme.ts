/**
 * Shows the colour picker at the bottom of the home page. It is for trying
 * schemes out during testing. To settle on one: move it to the top of THEMES
 * and set this to false. Everyone then gets that scheme, including people who
 * picked another one earlier.
 */
export const THEME_PICKER = true

/** Colour schemes. The first one is the default; add a new one here and it shows up in the picker. */
export interface Theme {
  id: string
  name: string
  scheme: 'dark' | 'light'
  bg: string
  panel: string
  panel2: string
  line: string
  text: string
  muted: string
  accent: string
  /** Text colour on top of the accent (buttons). */
  accentInk: string
  warn: string
  bad: string
}

export const THEMES: Theme[] = [
  { id: 'court', name: 'Court', scheme: 'dark', bg: '#0d0f12', panel: '#171a1f', panel2: '#20242b', line: '#2c313a', text: '#f4f5f7', muted: '#9aa3b2', accent: '#ff7a1a', accentInk: '#1a0d02', warn: '#ffd21a', bad: '#ff6b6b' },
  { id: 'midnight', name: 'Midnight', scheme: 'dark', bg: '#0a1020', panel: '#121a30', panel2: '#1a2542', line: '#2a3760', text: '#eef3ff', muted: '#93a3c7', accent: '#3db8ff', accentInk: '#04121f', warn: '#ffd21a', bad: '#ff7b7b' },
  { id: 'hardwood', name: 'Hardwood', scheme: 'dark', bg: '#17110b', panel: '#221a11', panel2: '#2e2417', line: '#453622', text: '#f8f1e6', muted: '#b9a88f', accent: '#f2b233', accentInk: '#1f1503', warn: '#ffd98a', bad: '#ff7b6b' },
  { id: 'neon', name: 'Neon', scheme: 'dark', bg: '#080a08', panel: '#111511', panel2: '#1a211a', line: '#2a352a', text: '#f1f7f1', muted: '#94a594', accent: '#b6ff3c', accentInk: '#0f1a00', warn: '#ffd21a', bad: '#ff6b6b' },
  { id: 'royal', name: 'Royal', scheme: 'dark', bg: '#120c1f', panel: '#1c1430', panel2: '#281d44', line: '#3c2d63', text: '#f5f0ff', muted: '#a99cc7', accent: '#fdb927', accentInk: '#1f1400', warn: '#ffe08a', bad: '#ff7b8b' },
  { id: 'daylight', name: 'Daylight', scheme: 'light', bg: '#f6f4ef', panel: '#ffffff', panel2: '#eeebe4', line: '#d9d4c9', text: '#17191d', muted: '#5f6672', accent: '#d9480f', accentInk: '#ffffff', warn: '#8a5a00', bad: '#c92a2a' },
]

const KEY = 'baller.theme'
let current: Theme = THEMES[0]

export const currentTheme = () => current

function apply(t: Theme) {
  current = t
  const root = document.documentElement
  const vars: Record<string, string> = {
    '--bg': t.bg,
    '--panel': t.panel,
    '--panel-2': t.panel2,
    '--line': t.line,
    '--text': t.text,
    '--muted': t.muted,
    '--accent': t.accent,
    '--accent-ink': t.accentInk,
    '--warn': t.warn,
    '--bad': t.bad,
  }
  for (const [k, v] of Object.entries(vars)) root.style.setProperty(k, v)
  root.style.colorScheme = t.scheme
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', t.bg)
}

/** Call once at startup, before the first paint. */
export function loadTheme() {
  let saved: string | null = null
  if (!THEME_PICKER) return apply(THEMES[0])
  try {
    saved = localStorage.getItem(KEY)
  } catch {
    /* private mode */
  }
  apply(THEMES.find((t) => t.id === saved) ?? THEMES[0])
}

export function setTheme(id: string) {
  const t = THEMES.find((x) => x.id === id)
  if (!t) return
  apply(t)
  try {
    localStorage.setItem(KEY, id)
  } catch {
    /* private mode: applies for this visit only */
  }
}

/** '#rrggbb' + opacity -> 'rgba(...)', for canvas drawing. */
export function alpha(hex: string, a: number): string {
  const n = parseInt(hex.slice(1), 16)
  return `rgba(${n >> 16}, ${(n >> 8) & 255}, ${n & 255}, ${a})`
}
