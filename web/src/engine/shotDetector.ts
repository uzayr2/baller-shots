import type { Box, Detection, EngineConfig } from './types.ts'

/**
 * Make detection for a FIXED camera and a FIXED hoop.
 *
 * Everything is measured in hoop widths relative to the rim, so the rule is
 * independent of resolution and of how far away the phone is:
 *
 *   u = (ballCentreX - hoopCentreX) / hoopWidth     (0 = middle of the rim)
 *   v = (ballCentreY - rimLineY)    / hoopWidth     (negative = above the rim)
 *
 * The hoop box is "rim + net": its top edge is the rim line.
 *
 * A make is: ball seen above the rim, then seen below the net within
 * `maxGapSec`, where the straight line between the last point above and the
 * first point at/below the rim crosses the rim line inside the rim
 * (`rimTolerance`) and the ball comes out underneath the net (`exitTolerance`).
 */

export interface BallPoint {
  t: number
  u: number
  v: number
  /** Ball size / hoop width. A ball at the hoop's depth is about 0.5. */
  ratio: number
  score: number
}

export interface MakeEvent {
  /** Time the ball crossed the rim line. */
  t: number
  /** Where it crossed, in hoop widths from the centre. */
  uCross: number
}

export function toBallPoint(hoop: Box, t: number, d: Detection): BallPoint {
  return {
    t,
    u: (d.x + d.w / 2 - (hoop.x + hoop.w / 2)) / hoop.w,
    v: (d.y + d.h / 2 - hoop.y) / hoop.w,
    ratio: Math.sqrt(d.w * d.h) / hoop.w,
    score: d.score,
  }
}

/**
 * Picks the ball for this frame: the highest-scoring detection whose size is
 * plausible for a ball at the hoop, ignoring anything that has not moved for
 * a while (a logo on the backboard, a light, a head in the background).
 */
export class BallPicker {
  private hoop: Box
  private cfg: EngineConfig['ball']
  /** cell key -> [first seen, last seen] */
  private cells = new Map<string, [number, number]>()

  constructor(hoop: Box, cfg: EngineConfig['ball']) {
    this.hoop = hoop
    this.cfg = cfg
  }

  pick(t: number, dets: Detection[]): Detection | null {
    const c = this.cfg
    let best: Detection | null = null
    const seen = new Set<string>()
    for (const d of dets) {
      if (d.score < c.minScore) continue
      const p = toBallPoint(this.hoop, t, d)
      if (p.ratio < c.minRatio || p.ratio > c.maxRatio) continue
      const key = `${Math.round(p.u / c.staticCell)},${Math.round(p.v / c.staticCell)}`
      seen.add(key)
      const span = this.cells.get(key)
      if (span) span[1] = t
      else this.cells.set(key, [t, t])
      const s = this.cells.get(key)!
      if (s[1] - s[0] >= c.staticSec) continue // has been sitting there: not a shot
      if (!best || d.score > best.score) best = d
    }
    // forget cells that have been empty for a moment
    for (const [key, span] of this.cells) {
      if (!seen.has(key) && t - span[1] > 0.5) this.cells.delete(key)
    }
    return best
  }
}

export class ShotDetector {
  private hoop: Box
  private cfg: EngineConfig['shot']
  private lastAbove: BallPoint | null = null
  private aboveCount = 0
  private cross: { u: number; t: number } | null = null
  private lastMakeT = -Infinity

  constructor(hoop: Box, cfg: EngineConfig['shot']) {
    this.hoop = hoop
    this.cfg = cfg
  }

  /** Feed the ball for one frame (or null if none). Returns a make if one just completed. */
  update(t: number, ball: Detection | null): MakeEvent | null {
    if (!ball) return null
    const c = this.cfg
    const p = toBallPoint(this.hoop, t, ball)

    if (p.v < -c.aboveMargin) {
      const a = this.lastAbove
      this.aboveCount = a && t - a.t <= c.maxGapSec ? this.aboveCount + 1 : 1
      this.lastAbove = p
      this.cross = null
      return null
    }

    const a = this.lastAbove
    if (!a) return null
    if (t - a.t > c.maxGapSec) {
      this.reset()
      return null
    }

    // First sighting at or below the rim: this pair gives the best estimate of
    // where the ball crossed the rim line.
    if (!this.cross) {
      const f = (0 - a.v) / (p.v - a.v)
      this.cross = { u: a.u + f * (p.u - a.u), t: a.t + f * (t - a.t) }
    }

    if (p.v < c.belowDepth) return null // still inside the net, keep waiting

    const cross = this.cross
    const enoughAbove = this.aboveCount >= c.minAbovePoints
    this.reset()

    if (!enoughAbove) return null
    if (Math.abs(cross.u) > c.rimTolerance) return null
    if (Math.abs(p.u) > c.exitTolerance) return null
    if (cross.t - this.lastMakeT < c.cooldownSec) return null
    this.lastMakeT = cross.t
    return { t: cross.t, uCross: cross.u }
  }

  private reset() {
    this.lastAbove = null
    this.aboveCount = 0
    this.cross = null
  }
}

/** Square crop around the hoop that the ball detector looks at, shifted to stay inside the frame. */
export function hoopRoi(hoop: Box, frameW: number, frameH: number, cfg: EngineConfig['roi']): Box {
  const side = Math.min(hoop.w * cfg.sizeInHoopWidths, frameW, frameH)
  const cx = hoop.x + hoop.w / 2
  const cy = hoop.y - hoop.w * cfg.centerAboveRim
  const x = Math.min(Math.max(cx - side / 2, 0), frameW - side)
  const y = Math.min(Math.max(cy - side / 2, 0), frameH - side)
  return { x, y, w: side, h: side }
}
