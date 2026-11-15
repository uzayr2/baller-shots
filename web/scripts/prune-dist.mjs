// The build bundles a second copy of the ONNX Runtime .wasm into dist/assets.
// The app loads the one in dist/ort, so drop the duplicate (saves ~29 MB).
import { readdirSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const assets = join(dirname(fileURLToPath(import.meta.url)), '..', 'dist', 'assets')
for (const f of readdirSync(assets).filter((f) => /^ort-wasm.*\.wasm$/.test(f))) {
  rmSync(join(assets, f))
  console.log(`prune-dist: removed assets/${f}`)
}
