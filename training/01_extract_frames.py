"""Step 1: pull still frames out of your raw videos, ready for labelling.

Takes one frame every --every seconds, plus many more around each make listed in
the video's label file (those are the frames where the ball is at the hoop,
which is what the model most needs to see).

    python 01_extract_frames.py
"""
import argparse
import csv
from pathlib import Path

import cv2

from common import DATA, SEP, sidecar, videos

ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
ap.add_argument("--raw", default=DATA / "raw", type=Path, help="folder of videos (+ .json label files from the app)")
ap.add_argument("--out", default=DATA / "frames", type=Path)
ap.add_argument("--every", default=0.5, type=float, help="seconds between frames in general")
ap.add_argument("--dense-every", default=0.1, type=float, help="seconds between frames around a make")
ap.add_argument("--dense-window", default=1.5, type=float, help="seconds before and after a make to sample densely")
args = ap.parse_args()

args.out.mkdir(parents=True, exist_ok=True)
index = []
for video in videos(args.raw):
    meta = sidecar(video) or {}
    make_times = [m["t"] for m in meta.get("makes", []) + meta.get("removed", []) if m["t"] >= 0]
    cap = cv2.VideoCapture(str(video))
    kept, last, n = 0, -1e9, 0
    while True:
        ok, frame = cap.read()
        if not ok:
            break
        t = cap.get(cv2.CAP_PROP_POS_MSEC) / 1000
        near_make = any(abs(t - m) <= args.dense_window for m in make_times)
        if t - last >= (args.dense_every if near_make else args.every) - 1e-6:
            name = f"{video.stem}{SEP}{n:06d}.jpg"
            cv2.imwrite(str(args.out / name), frame, [cv2.IMWRITE_JPEG_QUALITY, 92])
            index.append((name, video.name, f"{t:.3f}"))
            kept, last = kept + 1, t
        n += 1
    cap.release()
    print(f"{video.name}: {kept} frames" + ("" if meta else "  (no label file: no hoop box, no dense sampling)"))

with open(args.out / "index.csv", "w", newline="") as f:
    csv.writer(f).writerows([("frame", "video", "t"), *index])
print(f"\n{len(index)} frames in {args.out}")
