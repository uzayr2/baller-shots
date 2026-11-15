import { describe, expect, it } from 'vitest'
import { decodeYolo } from './decode.ts'
import { BallPicker, ShotDetector, hoopRoi } from './shotDetector.ts'
import { defaultConfig, type Box, type Detection } from './types.ts'

// Hoop 100 px wide, rim line at y = 300, centre x = 500.
const hoop: Box = { x: 450, y: 300, w: 100, h: 90 }
const ball = (cx: number, cy: number, size = 52, score = 0.8): Detection => ({
  x: cx - size / 2,
  y: cy - size / 2,
  w: size,
  h: size,
  score,
  cls: 0,
})

/** Feeds a path of [t, x, y] points (null = ball not detected) and returns the number of makes. */
function run(path: Array<[number, number, number] | [number, null]>, cfg = defaultConfig) {
  const picker = new BallPicker(hoop, cfg.ball)
  const shots = new ShotDetector(hoop, cfg.shot)
  let makes = 0
  for (const p of path) {
    const dets = p[1] === null ? [] : [ball(p[1], p[2] as number)]
    if (shots.update(p[0], picker.pick(p[0], dets))) makes++
  }
  return makes
}

describe('ShotDetector', () => {
  it('counts a clean swish', () => {
    expect(run([[0, 420, 120], [0.1, 460, 180], [0.2, 490, 250], [0.3, 500, 330], [0.4, 502, 400]])).toBe(1)
  })

  it('counts a make when the ball is hidden inside the net', () => {
    expect(run([[0, 480, 200], [0.1, 495, 270], [0.2, null], [0.3, null], [0.4, 500, 390]])).toBe(1)
  })

  it('ignores a ball that drops beside the hoop', () => {
    expect(run([[0, 560, 150], [0.1, 590, 250], [0.2, 610, 340], [0.3, 625, 420]])).toBe(0)
  })

  it('ignores a rim-out that crosses inside the rim but falls away to the side', () => {
    expect(run([[0, 500, 260], [0.1, 540, 310], [0.2, 590, 380]])).toBe(0)
  })

  it('ignores a ball passing underneath that never went above the rim', () => {
    expect(run([[0, 300, 420], [0.1, 400, 400], [0.2, 500, 390], [0.3, 600, 400]])).toBe(0)
  })

  it('ignores above-then-below sightings that are too far apart in time', () => {
    expect(run([[0, 500, 200], [2.0, 500, 400]])).toBe(0)
  })

  it('counts a make after a bounce on the rim', () => {
    expect(
      run([[0, 470, 200], [0.1, 485, 285], [0.2, 490, 230], [0.3, 498, 280], [0.4, 500, 340], [0.5, 500, 410]]),
    ).toBe(1)
  })

  it('counts two separate shots but not one shot twice', () => {
    const shot = (t: number): Array<[number, number, number]> => [[t, 490, 220], [t + 0.1, 498, 290], [t + 0.2, 500, 380], [t + 0.3, 500, 440]]
    expect(run([...shot(0), ...shot(3)])).toBe(2)
  })

  it('works the same at a different resolution (hoop units)', () => {
    const small: Box = { x: 225, y: 150, w: 50, h: 45 }
    const shots = new ShotDetector(small, defaultConfig.shot)
    const pts: Array<[number, number, number]> = [[0, 240, 100], [0.1, 248, 140], [0.2, 250, 195]]
    const makes = pts.filter(([t, x, y]) => shots.update(t, ball(x, y, 26))).length
    expect(makes).toBe(1)
  })
})

describe('BallPicker', () => {
  it('rejects detections that are the wrong size for a ball at the hoop', () => {
    const picker = new BallPicker(hoop, defaultConfig.ball)
    expect(picker.pick(0, [ball(500, 200, 200)])).toBeNull() // far too big: close to the camera
    expect(picker.pick(0, [ball(500, 200, 10)])).toBeNull() // far too small: background
    expect(picker.pick(0, [ball(500, 200, 52)])).not.toBeNull()
  })

  it('ignores something that never moves', () => {
    const picker = new BallPicker(hoop, defaultConfig.ball)
    let last: Detection | null = null
    for (let t = 0; t < 3; t += 0.1) last = picker.pick(t, [ball(500, 200)])
    expect(last).toBeNull()
  })

  it('a static false detection does not block or fake a make', () => {
    const picker = new BallPicker(hoop, defaultConfig.ball)
    const shots = new ShotDetector(hoop, defaultConfig.shot)
    const logo = ball(505, 180, 50, 0.9) // "ball" painted on the backboard, above the rim
    let makes = 0
    for (let t = 0; t < 4; t += 0.1) if (shots.update(t, picker.pick(t, [logo]))) makes++
    // a real ball now rolls underneath the hoop: must not pair with the logo above
    for (const [t, x] of [[4.0, 400], [4.1, 500], [4.2, 600]]) {
      if (shots.update(t, picker.pick(t, [logo, ball(x, 400, 52, 0.6)]))) makes++
    }
    expect(makes).toBe(0)
  })
})

describe('hoopRoi', () => {
  it('is a square of 6 hoop widths kept inside the frame', () => {
    const roi = hoopRoi({ x: 600, y: 100, w: 80, h: 70 }, 1280, 720, defaultConfig.roi)
    expect(roi.w).toBe(480)
    expect(roi.h).toBe(480)
    expect(roi.y).toBe(0)
    expect(roi.x).toBe(400)
  })
})

describe('decodeYolo', () => {
  it('decodes the raw [1, 4+nc, anchors] layout and applies NMS', () => {
    // 2 classes, 8 anchors. Anchors 0 and 1 overlap heavily; the rest are background.
    const anchors = 8
    const pad = (v: number[], fill: number) => [...v, ...Array(anchors - v.length).fill(fill)]
    const rows = [
      pad([100, 104], 300), // cx
      pad([100, 102], 300), // cy
      pad([40, 40], 20), // w
      pad([40, 40], 20), // h
      pad([0.9, 0.6], 0.01), // class 0
      pad([0.1, 0.1], 0.02), // class 1
    ]
    const data = new Float32Array(rows.flat())
    const dets = decodeYolo(data, [1, 6, anchors], [0, 1], 0.25)
    expect(dets).toHaveLength(1)
    expect(dets[0]).toMatchObject({ x: 80, y: 80, w: 40, h: 40, cls: 0 })
  })

  it('decodes the end2end [1, n, 6] layout', () => {
    const rows = Array.from({ length: 10 }, () => [0, 0, 0, 0, 0, 0])
    rows[0] = [10, 20, 50, 80, 0.7, 1]
    const dets = decodeYolo(new Float32Array(rows.flat()), [1, 10, 6], [1], 0.25)
    expect(dets).toEqual([{ x: 10, y: 20, w: 40, h: 60, score: expect.closeTo(0.7), cls: 1 }])
  })
})
