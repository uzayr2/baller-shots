/**
 * Scores the make-counting rule against videos whose makes a person has checked.
 * Uses the exact same code the website runs (src/engine), so what you measure
 * here is what users get.
 *
 *   npm run eval-shots -- ../training/data/eval            score with the current config
 *   npm run eval-shots -- ../training/data/eval --grid     also search for better rule settings
 *
 * Input: the .json files written by training/06_dump_detections.py.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { BallPicker, ShotDetector } from '../src/engine/shotDetector.ts'
import { defaultConfig, type Box, type Detection, type EngineConfig } from '../src/engine/types.ts'

interface Dump {
  video: string
  hoop: Box
  reviewed: boolean
  makes: number[]
  frames: Array<{ t: number; balls: Array<Box & { score: number }> }>
}

const MATCH_SEC = 1.0 // a detected make counts if it is within this of a labelled one

function countMakes(d: Dump, cfg: EngineConfig): number[] {
  const picker = new BallPicker(d.hoop, cfg.ball)
  const shots = new ShotDetector(d.hoop, cfg.shot)
  const found: number[] = []
  for (const f of d.frames) {
    const dets: Detection[] = f.balls.map((b) => ({ ...b, cls: 0 }))
    const make = shots.update(f.t, picker.pick(f.t, dets))
    if (make) found.push(make.t)
  }
  return found
}

function score(truth: number[], found: number[]) {
  const left = [...truth]
  let tp = 0
  for (const t of found) {
    const i = left.findIndex((g) => Math.abs(g - t) <= MATCH_SEC)
    if (i >= 0) {
      left.splice(i, 1)
      tp++
    }
  }
  return { tp, fp: found.length - tp, fn: left.length }
}

function evaluate(dumps: Dump[], cfg: EngineConfig) {
  const rows = dumps.map((d) => ({ video: d.video, truth: d.makes.length, ...score(d.makes, countMakes(d, cfg)) }))
  const sum = rows.reduce((a, r) => ({ tp: a.tp + r.tp, fp: a.fp + r.fp, fn: a.fn + r.fn }), { tp: 0, fp: 0, fn: 0 })
  const precision = sum.tp / Math.max(1, sum.tp + sum.fp)
  const recall = sum.tp / Math.max(1, sum.tp + sum.fn)
  const f1 = (2 * precision * recall) / Math.max(1e-9, precision + recall)
  return { rows, ...sum, precision, recall, f1 }
}

const args = process.argv.slice(2)
const dir = args.find((a) => !a.startsWith('--'))
if (!dir) {
  console.error('Usage: npm run eval-shots -- <folder of detection dumps> [--grid] [--all]')
  process.exit(1)
}
const all: Dump[] = readdirSync(dir)
  .filter((f) => f.endsWith('.json'))
  .map((f) => JSON.parse(readFileSync(join(dir, f), 'utf8')))
const dumps = args.includes('--all') ? all : all.filter((d) => d.reviewed)
if (dumps.length < all.length) console.log(`Skipping ${all.length - dumps.length} video(s) whose makes have not been checked (pass --all to include them).`)
if (!dumps.length) {
  console.error('No reviewed videos to score. In the app: check the count on the summary screen, then "Save for training".')
  process.exit(1)
}

const base = evaluate(dumps, defaultConfig)
console.table(base.rows.map((r) => ({ video: r.video, 'real makes': r.truth, counted: r.tp + r.fp, correct: r.tp, 'false makes': r.fp, missed: r.fn })))
const pct = (v: number) => `${(v * 100).toFixed(1)}%`
console.log(`Precision ${pct(base.precision)} (counted makes that were real)   Recall ${pct(base.recall)} (real makes that were counted)   F1 ${pct(base.f1)}`)

if (args.includes('--grid')) {
  const grid = {
    minScore: [0.1, 0.2, 0.3, 0.4],
    belowDepth: [0.4, 0.6, 0.8],
    rimTolerance: [0.3, 0.4, 0.5],
    exitTolerance: [0.5, 0.6, 0.8],
    maxGapSec: [0.6, 1.0, 1.4],
    minAbovePoints: [1, 2],
  }
  let best = { f1: base.f1, cfg: defaultConfig }
  let tried = 0
  for (const minScore of grid.minScore)
    for (const belowDepth of grid.belowDepth)
      for (const rimTolerance of grid.rimTolerance)
        for (const exitTolerance of grid.exitTolerance)
          for (const maxGapSec of grid.maxGapSec)
            for (const minAbovePoints of grid.minAbovePoints) {
              const cfg: EngineConfig = {
                ...defaultConfig,
                ball: { ...defaultConfig.ball, minScore },
                shot: { ...defaultConfig.shot, belowDepth, rimTolerance, exitTolerance, maxGapSec, minAbovePoints },
              }
              const r = evaluate(dumps, cfg)
              tried++
              if (r.f1 > best.f1 + 1e-9) best = { f1: r.f1, cfg }
            }
  console.log(`\nTried ${tried} settings.`)
  if (best.cfg === defaultConfig) {
    console.log('The current settings are already the best of them.')
  } else {
    console.log(`Best F1 ${pct(best.f1)} (now ${pct(base.f1)}). To use it, put these values in web/src/engine/config.json:`)
    console.log(JSON.stringify({ ball: { minScore: best.cfg.ball.minScore }, shot: best.cfg.shot }, null, 2))
    console.log('Tune on some videos and confirm on others, or the improvement may not hold up on new courts.')
  }
}
