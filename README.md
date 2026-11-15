# Baller

A mobile website that counts your made basketball shots. Prop the phone on the
floor, record live (or upload a video), and it detects the ball going through
the hoop, counts out loud, and gives you a stat card and highlight clips to share.

Everything runs **on the phone, in the browser**. No video is uploaded anywhere
and there is no server to pay for.

```
web/        the website (Vite + React + TypeScript, ONNX Runtime Web)
training/   scripts to turn your own footage into a trained model for the website
```

## How it works

1. **Fixed camera, fixed hoop.** At the start the hoop box (rim + net) is set
   once: by hand with the placeholder model, automatically once your own model
   is trained.
2. **Look only around the hoop.** Each frame, a square crop around the hoop
   (6 hoop-widths wide) is sent to a YOLO26-nano detector. The ball is large in
   that crop even when the phone is far away or the video is 480p, and the
   model runs about 4x cheaper than on the full frame.
3. **Make rule.** Ball seen above the rim, then below the net within a second,
   crossing the rim line inside the rim and coming out under the net = a make.
   All distances are in hoop widths, so it does not depend on resolution.
   Detections that are the wrong size for a ball at the hoop, or that never
   move, are ignored. Code: [web/src/engine/shotDetector.ts](web/src/engine/shotDetector.ts),
   settings: [web/src/engine/config.json](web/src/engine/config.json).

## Run the website

```bash
cd web
npm install
npm run dev
```

Open http://localhost:5173. Uploading a video works straight away.

**Testing on your phone** needs https (browsers only allow the camera on secure
pages):

```bash
npm run dev:phone
```

Open the `https://192.168.x.x:5173` address it prints on your phone (same Wi-Fi)
and accept the certificate warning once.

Other commands: `npm test` (engine unit tests), `npm run build` (production
build into `web/dist`).

## The model

`web/public/models/` holds two files the website loads:

| File | What it is |
| --- | --- |
| `model.onnx` | the detector |
| `model.json` | its version, input sizes, and which class numbers mean ball / hoop |

It ships with a **placeholder**: stock YOLO26n trained on COCO, using its
"sports ball" class. It has no hoop class, so you place the hoop box by hand.
It is there so the whole app works while you collect footage; expect it to miss
balls. Replacing it with your own model is the point of `training/`.

## Getting training data, training, deploying

The full step-by-step is in [training/README.md](training/README.md). In short:

1. **Record** sessions with the app (or any camera app, then upload them).
2. On the summary screen, **check the count** (remove wrong makes, add missed
   ones), then tap **Save for training**. You get the video plus a small `.json`
   with the hoop box and the checked make times.
3. Put those files in `training/data/raw/` and run the numbered scripts:
   extract frames, pre-label, fix labels, build dataset, train, export.
4. `05_export.py` drops the new model into `web/public/models/`. Run
   `npm run build` and upload `web/dist` to your host.

## Deploying

`web/dist` is a plain static site. Any static host works:

- **GitHub Pages / Netlify / Vercel**: upload or connect the repo, build command
  `npm run build`, output folder `web/dist`.
- **Cloudflare Pages**: has a 25 MB per-file limit and the ONNX Runtime `.wasm`
  file is larger. Build with
  `VITE_ORT_WASM_BASE=https://cdn.jsdelivr.net/npm/onnxruntime-web@<version>/dist/`
  (the version in `web/package.json`) and delete `dist/ort` before uploading.

The host must serve over https (all of the above do), or the camera will not open.

## What is not built yet

- **Leaderboard / accounts (phase 2).** Each session is saved on the phone as a
  self-contained record (`Session` in [web/src/lib/db.ts](web/src/lib/db.ts)):
  mode, time limit, duration, make times, model version. A backend only needs
  to accept that record. The timed modes (1 min, 5 min) exist so scores will be
  comparable. Note that scores computed on the phone can be faked; a serious
  leaderboard would re-check the video on a server.
- **Attempts / shooting percentage, 2 vs 3 points.** Only makes are counted.
- **Sound in recordings.** Live recordings and clips are video only.
- **Offline use.** The site needs a connection to load; it does not yet install
  as an offline app.

## Licence note

YOLO26 (Ultralytics) is AGPL-3.0. If you deploy this publicly with a YOLO26
model, the project's source has to be public under AGPL-3.0 too (or you buy an
Ultralytics licence). The website only needs an ONNX file in the format
described in `model.json`, so the detector can be swapped later.
