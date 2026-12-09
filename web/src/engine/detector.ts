import type { WorkerRequest, WorkerResponse } from './detector.worker.ts'
import type { Box, Detection, ModelMeta } from './types.ts'

export interface DetectResult {
  /** Boxes in the coordinates of the source image/video. */
  dets: Detection[]
  /** Model time in the worker, ms. */
  ms: number
}

const round32 = (v: number) => Math.max(32, Math.round(v / 32) * 32)

/** Main-thread handle to the model running in a web worker. */
export class Detector {
  readonly meta: ModelMeta
  readonly backend: string
  /** CPU threads the model engine was given. */
  readonly threads: number
  private worker: Worker
  private canvas = document.createElement('canvas')
  private ctx = this.canvas.getContext('2d', { willReadFrequently: true })!
  private nextId = 1
  private pending = new Map<number, { resolve: (r: DetectResult) => void; reject: (e: Error) => void; scale: number; rect: Box }>()

  private constructor(meta: ModelMeta, backend: string, threads: number, worker: Worker) {
    this.meta = meta
    this.backend = backend
    this.threads = threads
    this.worker = worker
    worker.onmessage = (e: MessageEvent<WorkerResponse>) => this.onMessage(e.data)
  }

  static async load(): Promise<Detector> {
    const base = new URL(import.meta.env.BASE_URL, location.href)
    const meta: ModelMeta = await (await fetch(new URL('models/model.json', base), { cache: 'no-cache' })).json()
    const worker = new Worker(new URL('./detector.worker.ts', import.meta.url), { type: 'module' })
    const forceWasm = !tryGpu()
    const init: Extract<WorkerRequest, { type: 'init' }> = {
      type: 'init',
      modelUrl: new URL(`models/${meta.file}?v=${encodeURIComponent(meta.version)}`, base).href,
      wasmBase: import.meta.env.VITE_ORT_WASM_BASE || new URL('ort/', base).href,
      classes: [...meta.classes.ball, ...meta.classes.hoop],
      forceWasm,
      threads: cpuThreads(forceWasm),
    }
    const backend = await new Promise<string>((resolve, reject) => {
      worker.onmessage = (e: MessageEvent<WorkerResponse>) => {
        if (e.data.type === 'ready') resolve(e.data.backend)
        else if (e.data.type === 'error') reject(new Error(e.data.message))
      }
      worker.onerror = (e) => reject(new Error(e.message || 'Model worker failed to start'))
      worker.postMessage(init)
    })
    return new Detector(meta, backend, init.threads, worker)
  }

  get canFindHoop(): boolean {
    return this.meta.classes.hoop.length > 0
  }

  /**
   * Runs the model on `rect` of `source` (video pixels).
   * 'roi' = square crop around the hoop at roiImgsz; 'full' = whole frame at imgsz.
   */
  detect(source: CanvasImageSource, rect: Box, kind: 'roi' | 'full', minScore: number): Promise<DetectResult> {
    const m = this.meta
    let inW: number
    let inH: number
    if (!m.dynamic) {
      inW = inH = m.imgsz
    } else if (kind === 'roi') {
      inW = inH = m.roiImgsz
    } else {
      const long = Math.max(rect.w, rect.h)
      inW = round32((rect.w / long) * m.imgsz)
      inH = round32((rect.h / long) * m.imgsz)
    }
    if (this.canvas.width !== inW || this.canvas.height !== inH) {
      this.canvas.width = inW
      this.canvas.height = inH
    }
    const scale = Math.min(inW / rect.w, inH / rect.h)
    this.ctx.fillStyle = '#727272'
    this.ctx.fillRect(0, 0, inW, inH)
    this.ctx.drawImage(source, rect.x, rect.y, rect.w, rect.h, 0, 0, rect.w * scale, rect.h * scale)
    const data = this.ctx.getImageData(0, 0, inW, inH).data.buffer

    const id = this.nextId++
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject, scale, rect })
      const req: WorkerRequest = { type: 'run', id, data, width: inW, height: inH, minScore }
      this.worker.postMessage(req, [data])
    })
  }

  private onMessage(msg: WorkerResponse) {
    if (msg.type === 'ready' || msg.id === undefined) return
    const p = this.pending.get(msg.id)
    if (!p) return
    this.pending.delete(msg.id)
    if (msg.type === 'error') return p.reject(new Error(msg.message))
    const { scale, rect } = p
    p.resolve({
      ms: msg.ms,
      dets: msg.dets.map((d) => ({
        ...d,
        x: d.x / scale + rect.x,
        y: d.y / scale + rect.y,
        w: d.w / scale,
        h: d.h / scale,
      })),
    })
  }
}

/**
 * How many CPU threads the model engine may use. Every extra thread loads its
 * own copy of the engine and they share one large block of memory. Safari on
 * iPhone kills pages that do this under load ("A problem repeatedly occurred"),
 * so iPhones get one thread. The same goes when the GPU will do the work,
 * since the threads would only sit there using memory.
 */
function cpuThreads(forceWasm: boolean): number {
  // ?threads=N overrides, to try a faster CPU setting on a phone
  const asked = Number(new URLSearchParams(location.search).get('threads'))
  if (asked >= 1 && asked <= 8) return Math.round(asked)
  const gpu = !forceWasm && 'gpu' in navigator
  if (appleMobile() || gpu) return 1
  return Math.min(4, navigator.hardwareConcurrency || 1)
}

function appleMobile(): boolean {
  const ua = navigator.userAgent
  return /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)
}

/**
 * Whether to run the model on the GPU (WebGPU) when the browser has it.
 * Not on iPhone or iPad: tested on iOS 18.7, Safari killed the page within
 * seconds whenever the model ran on WebGPU next to the live camera, even with
 * recording off, while the CPU ran the same sessions without trouble.
 * ?backend=webgpu forces the GPU (to re-test on a newer iOS); ?backend=wasm
 * forces the CPU anywhere.
 */
function tryGpu(): boolean {
  const choice = new URLSearchParams(location.search).get('backend')
  if (choice === 'wasm') return false
  if (choice === 'webgpu') return true
  return !appleMobile()
}

let shared: Promise<Detector> | null = null
/** One model per page load. */
export function getDetector(): Promise<Detector> {
  shared ??= Detector.load().catch((e) => {
    shared = null
    throw e
  })
  return shared
}
