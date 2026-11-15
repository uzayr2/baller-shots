/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Optional: load the ONNX Runtime .wasm files from here instead of ./ort/ (e.g. a CDN). */
  readonly VITE_ORT_WASM_BASE?: string
}
