// Copies the ONNX Runtime WebAssembly files into public/ort so the app serves
// them itself (no CDN needed on court with bad signal).
import { copyFileSync, mkdirSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const from = join(root, 'node_modules', 'onnxruntime-web', 'dist')
const to = join(root, 'public', 'ort')
mkdirSync(to, { recursive: true })
const files = readdirSync(from).filter((f) => /^ort-wasm-simd-threaded\.asyncify\.(wasm|mjs)$/.test(f))
for (const f of files) copyFileSync(join(from, f), join(to, f))
console.log(`copy-ort: ${files.length} files -> public/ort`)
