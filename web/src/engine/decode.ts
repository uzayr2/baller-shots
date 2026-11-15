import type { Detection } from './types.ts'

/**
 * Decodes an Ultralytics YOLO detection output into boxes in model-input pixels.
 * Handles both export layouts:
 *   - raw:     [1, 4 + numClasses, anchors]  (cx, cy, w, h, class scores...) -> needs NMS
 *   - end2end: [1, maxDets, 6]               (x1, y1, x2, y2, score, class)  -> already final
 * Only the classes in `wanted` are looked at.
 */
export function decodeYolo(
  data: Float32Array,
  dims: readonly number[],
  wanted: readonly number[],
  minScore: number,
  iou = 0.5,
): Detection[] {
  const a = dims[1]
  const b = dims[2]
  const out: Detection[] = []

  if (b < a) {
    // end2end: rows are detections
    for (let i = 0; i < a; i++) {
      const o = i * b
      const score = data[o + 4]
      if (score < minScore) continue
      const cls = Math.round(data[o + 5])
      if (!wanted.includes(cls)) continue
      out.push({ x: data[o], y: data[o + 1], w: data[o + 2] - data[o], h: data[o + 3] - data[o + 1], score, cls })
    }
    return out
  }

  // raw: channels first, `b` anchors
  for (let i = 0; i < b; i++) {
    let score = 0
    let cls = -1
    for (const c of wanted) {
      const s = data[(4 + c) * b + i]
      if (s > score) {
        score = s
        cls = c
      }
    }
    if (score < minScore) continue
    const w = data[2 * b + i]
    const h = data[3 * b + i]
    out.push({ x: data[i] - w / 2, y: data[b + i] - h / 2, w, h, score, cls })
  }
  return nms(out, iou)
}

export function nms(dets: Detection[], iouThresh: number): Detection[] {
  dets.sort((p, q) => q.score - p.score)
  const keep: Detection[] = []
  for (const d of dets) {
    if (keep.every((k) => k.cls !== d.cls || iou(k, d) < iouThresh)) keep.push(d)
  }
  return keep
}

function iou(p: Detection, q: Detection): number {
  const x1 = Math.max(p.x, q.x)
  const y1 = Math.max(p.y, q.y)
  const x2 = Math.min(p.x + p.w, q.x + q.w)
  const y2 = Math.min(p.y + p.h, q.y + q.h)
  const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1)
  return inter / (p.w * p.h + q.w * q.h - inter + 1e-9)
}
