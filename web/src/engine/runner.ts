import type { Detector } from './detector.ts'
import { BallPicker, ShotDetector, hoopRoi, type MakeEvent } from './shotDetector.ts'
import type { Box, Detection, EngineConfig, Make } from './types.ts'

export interface FrameResult {
  ball: Detection | null
  make: MakeEvent | null
  roi: Box
}

/** Runs ball detection around the hoop frame by frame and counts makes. Shared by live and upload. */
export class SessionRunner {
  readonly makes: Make[] = []
  readonly roi: Box
  frames = 0
  private detector: Detector
  private cfg: EngineConfig
  private picker: BallPicker
  private shots: ShotDetector
  private busy = false
  private startedAt = performance.now()

  constructor(detector: Detector, hoop: Box, frameW: number, frameH: number, cfg: EngineConfig) {
    this.detector = detector
    this.cfg = cfg
    this.roi = hoopRoi(hoop, frameW, frameH, cfg.roi)
    this.picker = new BallPicker(hoop, cfg.ball)
    this.shots = new ShotDetector(hoop, cfg.shot)
  }

  /** Frames analysed per second of wall-clock time. */
  get fps(): number {
    return this.frames / Math.max((performance.now() - this.startedAt) / 1000, 0.001)
  }

  /** Returns null if the previous frame is still being analysed (the frame is skipped). */
  async process(source: CanvasImageSource, t: number): Promise<FrameResult | null> {
    if (this.busy) return null
    this.busy = true
    try {
      const { dets } = await this.detector.detect(source, this.roi, 'roi', this.cfg.ball.minScore)
      const balls = dets.filter((d) => this.detector.meta.classes.ball.includes(d.cls))
      const ball = this.picker.pick(t, balls)
      const make = this.shots.update(t, ball)
      if (make) this.makes.push({ t: make.t, source: 'auto' })
      this.frames++
      return { ball, make, roi: this.roi }
    } finally {
      this.busy = false
    }
  }
}

/** Finds the hoop in a full frame, if the model has a hoop class. */
export async function findHoop(detector: Detector, source: CanvasImageSource, w: number, h: number): Promise<Box | null> {
  if (!detector.canFindHoop) return null
  const { dets } = await detector.detect(source, { x: 0, y: 0, w, h }, 'full', 0.3)
  const hoops = dets.filter((d) => detector.meta.classes.hoop.includes(d.cls)).sort((a, b) => b.score - a.score)
  const best = hoops[0]
  return best ? { x: best.x, y: best.y, w: best.w, h: best.h } : null
}
