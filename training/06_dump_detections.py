"""Step 6: test the make counter on whole videos (not just boxes on frames).

Runs the model over each video the same way the website does (a crop around
the hoop, frame by frame) and saves the ball detections. Then score the make
rule against your checked make times:

    python 06_dump_detections.py
    cd ../web
    npm run eval-shots -- ../training/data/eval

Only videos whose label file says "reviewed": true are scored, because their
make times have been checked by a person.
"""
import argparse
import json
from pathlib import Path

import cv2

from common import DATA, ROOT, engine_config, hoop_roi, sidecar, videos

ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
ap.add_argument("--raw", default=DATA / "raw", type=Path)
ap.add_argument("--weights", default=ROOT / "runs" / "baller" / "weights" / "best.pt", type=Path)
ap.add_argument("--out", default=DATA / "eval", type=Path)
ap.add_argument("--roi-imgsz", default=320, type=int, help="match roiImgsz in web/public/models/model.json")
ap.add_argument("--stride", default=1, type=int, help="analyse every Nth frame (2 imitates a phone that manages half the frames)")
args = ap.parse_args()

from ultralytics import YOLO

model = YOLO(args.weights)
ball_ids = [i for i, n in model.names.items() if "ball" in n.lower()]
cfg = engine_config()
args.out.mkdir(parents=True, exist_ok=True)

for video in videos(args.raw):
    meta = sidecar(video)
    if not meta or not meta.get("hoop"):
        print(f"{video.name}: skipped (no label file with a hoop box)")
        continue
    cap = cv2.VideoCapture(str(video))
    W, H = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH)), int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
    x0, y0, side = hoop_roi(meta["hoop"], W, H, cfg)
    frames, n = [], 0
    while True:
        ok, frame = cap.read()
        if not ok:
            break
        t = cap.get(cv2.CAP_PROP_POS_MSEC) / 1000
        n += 1
        if (n - 1) % args.stride:
            continue
        result = model.predict(frame[y0 : y0 + side, x0 : x0 + side], imgsz=args.roi_imgsz, conf=0.05, classes=ball_ids, verbose=False)[0]
        balls = [
            {"x": round(x1 + x0, 1), "y": round(y1 + y0, 1), "w": round(x2 - x1, 1), "h": round(y2 - y1, 1), "score": round(s, 3)}
            for (x1, y1, x2, y2), s in zip(result.boxes.xyxy.tolist(), result.boxes.conf.tolist())
        ]
        frames.append({"t": round(t, 3), "balls": balls})
    cap.release()
    out = {
        "video": video.name,
        "width": W,
        "height": H,
        "hoop": meta["hoop"],
        "reviewed": bool(meta.get("reviewed")),
        "makes": sorted(m["t"] for m in meta.get("makes", []) if m["t"] >= 0),
        "frames": frames,
    }
    (args.out / f"{video.stem}.json").write_text(json.dumps(out))
    seen = sum(1 for f in frames if f["balls"])
    print(f"{video.name}: {len(frames)} frames, {seen} with a ball, {len(out['makes'])} labelled makes" + ("" if out["reviewed"] else "  (NOT reviewed)"))

print(f"\nNext: cd ../web && npm run eval-shots -- {args.out}")
