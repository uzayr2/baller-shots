import type { Box, EngineConfig, Make } from '../engine/types.ts'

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
}

const KEEP_VIDEOS = 3

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('baller', 1)
    req.onupgradeneeded = () => {
      req.result.createObjectStore('sessions', { keyPath: 'id' })
      req.result.createObjectStore('videos')
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

async function tx<T>(store: 'sessions' | 'videos', mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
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
