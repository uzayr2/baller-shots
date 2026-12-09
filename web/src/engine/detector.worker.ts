/// <reference lib="webworker" />
import * as ort from 'onnxruntime-web/webgpu'
import { decodeYolo } from './decode.ts'
import type { Detection } from './types.ts'

export type WorkerRequest =
  | { type: 'init'; modelUrl: string; wasmBase: string; classes: number[]; forceWasm: boolean; threads: number }
  | { type: 'run'; id: number; data: ArrayBuffer; width: number; height: number; minScore: number }

export type WorkerResponse =
  | { type: 'ready'; backend: string }
  | { type: 'error'; id?: number; message: string }
  | { type: 'result'; id: number; dets: Detection[]; ms: number }

let session: ort.InferenceSession | null = null
let classes: number[] = []

const post = (m: WorkerResponse) => (self as DedicatedWorkerGlobalScope).postMessage(m)

async function init(req: Extract<WorkerRequest, { type: 'init' }>) {
  classes = req.classes
  ort.env.logLevel = 'error'
  ort.env.wasm.wasmPaths = req.wasmBase
  ort.env.wasm.numThreads = self.crossOriginIsolated ? req.threads : 1
  const model = new Uint8Array(await (await fetch(req.modelUrl)).arrayBuffer())

  const attempts: string[] = []
  if (!req.forceWasm && 'gpu' in navigator) attempts.push('webgpu')
  attempts.push('wasm')

  let lastError: unknown
  for (const ep of attempts) {
    try {
      const s = await ort.InferenceSession.create(model, { executionProviders: [ep], graphOptimizationLevel: 'all', logSeverityLevel: 3 })
      // warm up once so the first real frame is not slow, and so a broken backend fails here
      const warm = new ort.Tensor('float32', new Float32Array(3 * 320 * 320), [1, 3, 320, 320])
      await s.run({ [s.inputNames[0]]: warm })
      session = s
      post({ type: 'ready', backend: ep })
      return
    } catch (e) {
      lastError = e
    }
  }
  post({ type: 'error', message: `Could not start the model: ${String(lastError)}` })
}

// One input buffer, reused for every frame of the same size, so a long live
// session does not create (and leave for the garbage collector) one per frame.
let chw = new Float32Array(0)

async function run(req: Extract<WorkerRequest, { type: 'run' }>) {
  if (!session) return post({ type: 'error', id: req.id, message: 'Model not loaded' })
  const t0 = performance.now()
  const { width, height } = req
  const rgba = new Uint8ClampedArray(req.data)
  const n = width * height
  if (chw.length !== 3 * n) chw = new Float32Array(3 * n)
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    chw[i] = rgba[p] / 255
    chw[n + i] = rgba[p + 1] / 255
    chw[2 * n + i] = rgba[p + 2] / 255
  }
  const input = new ort.Tensor('float32', chw, [1, 3, height, width])
  const outputs = await session.run({ [session.inputNames[0]]: input })
  const out = outputs[session.outputNames[0]]
  const dets = decodeYolo(out.data as Float32Array, out.dims, classes, req.minScore)
  for (const t of Object.values(outputs)) t.dispose()
  post({ type: 'result', id: req.id, dets, ms: performance.now() - t0 })
}

// one job at a time: the input buffer above is shared between frames
let queue: Promise<unknown> = Promise.resolve()
self.onmessage = (e: MessageEvent<WorkerRequest>) => {
  const req = e.data
  queue = queue
    .then(() => (req.type === 'init' ? init(req) : run(req)))
    .catch((err) => post({ type: 'error', id: req.type === 'run' ? req.id : undefined, message: String(err) }))
}
