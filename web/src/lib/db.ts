import type { Box, EngineConfig, Make } from '../engine/types.ts'
import { readTrail } from './trail.ts'

/**
 * One shooting session. This is the record a future backend/leaderboard would
 * receive, so keep it self-describing and bump `schema` on breaking changes.
 */
export interface Session {
  schema: 1
  id: string
  createdAt: string
  source: 'live' | 'upload'
  mode: 'free' | 'timed'
  timeLimitSec: number | null
  durationSec: number
  video: { width: number; height: number; mime: string; name: string | null }
  /** Rim + net box in video pixels. */
  hoop: Box
  /** Current makes (after any corrections by the user). */
  makes: Make[]
  /** Auto-detected makes the user rejected. Kept because they are useful training negatives. */
  removed: Make[]
  reviewed: boolean
  model: string
  backend: string
  analysedFps: number
  config: EngineConfig
  /** True if the recording was cut short (page reloaded, phone locked, browser closed) and recovered afterwards. */
  interrupted?: boolean
  /** For an interrupted live session: the steps it got through before it stopped (see lib/trail.ts). */
  trail?: string[]
}

const KEEP_VIDEOS = 3

/**
 * Stores:
 *   sessions  finished sessions, by id
 *   videos    the recording of a session, by session id
 *   drafts    the live session being recorded right now (rewritten every few seconds)
 *   chunks    its video, one piece per second, so nothing is lost if the page dies
 */
type Store = 'sessions' | 'videos' | 'drafts' | 'chunks'

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('baller', 2)
    req.onupgradeneeded = () => {
      const db = req.result
      if (!db.objectStoreNames.contains('sessions')) db.createObjectStore('sessions', { keyPath: 'id' })
      if (!db.objectStoreNames.contains('videos')) db.createObjectStore('videos')
      if (!db.objectStoreNames.contains('drafts')) db.createObjectStore('drafts', { keyPath: 'id' })
      if (!db.objectStoreNames.contains('chunks')) {
        db.createObjectStore('chunks', { autoIncrement: true }).createIndex('session', 'session')
      }
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

async function tx<T>(store: Store, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open()
  try {
    return await new Promise<T>((resolve, reject) => {
      const req = fn(db.transaction(store, mode).objectStore(store))
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error)
    })
  } finally {
    db.close()
  }
}

export async function listSessions(): Promise<Session[]> {
  const all = await tx<Session[]>('sessions', 'readonly', (s) => s.getAll())
  return all.sort((a, b) => b.createdAt.localeCompare(a.createdAt))
}

export const getSession = (id: string) => tx<Session | undefined>('sessions', 'readonly', (s) => s.get(id))
export const putSession = (session: Session) => tx('sessions', 'readwrite', (s) => s.put(session))
export const getVideo = (id: string) => tx<Blob | undefined>('videos', 'readonly', (s) => s.get(id))

/** Stores a recording and drops the oldest ones so the phone does not fill up. */
export async function putVideo(id: string, blob: Blob): Promise<void> {
  await tx('videos', 'readwrite', (s) => s.put(blob, id))
  const withVideo = new Set(await tx<IDBValidKey[]>('videos', 'readonly', (s) => s.getAllKeys()))
  const ordered = (await listSessions()).filter((s) => withVideo.has(s.id))
  for (const old of ordered.slice(KEEP_VIDEOS)) await tx('videos', 'readwrite', (s) => s.delete(old.id))
}

export async function deleteSession(id: string): Promise<void> {
  await tx('sessions', 'readwrite', (s) => s.delete(id))
  await tx('videos', 'readwrite', (s) => s.delete(id))
}

// ---- crash-safe live recording ----

export const putDraft = (session: Session) => tx('drafts', 'readwrite', (s) => s.put(session))
export const deleteDraft = (id: string) => tx('drafts', 'readwrite', (s) => s.delete(id))
export const addChunk = (id: string, blob: Blob) => tx('chunks', 'readwrite', (s) => s.add({ session: id, blob }))

/** The recorded pieces of a session, in the order they were recorded. */
export async function getChunks(id: string): Promise<Blob[]> {
  const rows = await tx<Array<{ blob: Blob }>>('chunks', 'readonly', (s) => s.index('session').getAll(id))
  return rows.map((r) => r.blob)
}

export async function clearChunks(id: string): Promise<void> {
  const keys = await tx<IDBValidKey[]>('chunks', 'readonly', (s) => s.index('session').getAllKeys(id))
  for (const k of keys) await tx('chunks', 'readwrite', (s) => s.delete(k))
}

let recovering: Promise<Session[]> | null = null

/**
 * Finds live sessions that never finished (the page was reloaded or closed
 * mid-recording) and saves them as normal sessions with whatever was recorded.
 * Runs once per page load.
 */
export function recoverDrafts(): Promise<Session[]> {
  recovering ??= (async () => {
    const drafts = await tx<Session[]>('drafts', 'readonly', (s) => s.getAll())
    const recovered: Session[] = []
    const trail = readTrail()
    for (const draft of drafts) {
      const ours = trail.some((line) => line.includes(draft.id))
      const session: Session = { ...draft, interrupted: true, ...(ours ? { trail } : {}) }
      const chunks = await getChunks(draft.id)
      await putSession(session)
      if (chunks.length) await putVideo(draft.id, new Blob(chunks, { type: draft.video.mime }))
      await clearChunks(draft.id)
      await deleteDraft(draft.id)
      recovered.push(session)
    }
    return recovered
  })().catch(() => [])
  return recovering
}
