import defaults from './config.json'

/** Axis-aligned box, top-left origin, in video pixels. */
export interface Box {
  x: number
  y: number
  w: number
  h: number
}

export interface Detection extends Box {
  score: number
  cls: number
}

/** public/models/model.json - written by training/05_export.py */
export interface ModelMeta {
  version: string
  file: string
  /** Long side used for full-frame detection (hoop finding). */
  imgsz: number
  /** Square size used for the crop around the hoop (ball tracking). */
  roiImgsz: number
  /** True if the ONNX accepts any input size (multiple of 32). */
  dynamic: boolean
  /** Class indices in the model that mean "ball" / "hoop". Empty hoop = place it by hand. */
  classes: { ball: number[]; hoop: number[] }
}

export type EngineConfig = typeof defaults
export const defaultConfig: EngineConfig = defaults

export interface Make {
  /** Seconds from the start of the video. */
  t: number
  source: 'auto' | 'manual'
}
