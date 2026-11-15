"""Step 3: turn your corrected labels into a train / val / test dataset.

 - Splits BY VIDEO, so frames from one session never land in both train and
   test (which would make the scores look better than they are).
 - Adds a crop around the hoop for every frame. The website only ever shows the
   model this crop while counting, so training on it means the ball is learned
   at the size it will really appear.

    python 03_build_dataset.py
"""
import argparse
import random
import shutil
from collections import Counter, defaultdict
from pathlib import Path

import cv2

from common import CLASSES, DATA, engine_config, hoop_roi, read_labels, video_id, write_labels

ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
ap.add_argument("--labelled", default=DATA / "labelled", type=Path, help="folder with images/ and labels/ (YOLO format)")
ap.add_argument("--out", default=DATA / "dataset", type=Path)
ap.add_argument("--val", default=0.15, type=float)
ap.add_argument("--test", default=0.15, type=float)
ap.add_argument("--seed", default=42, type=int)
ap.add_argument("--no-crops", action="store_true", help="skip the hoop crops (not recommended)")
args = ap.parse_args()

images = sorted(p for p in (args.labelled / "images").iterdir() if p.suffix.lower() in {".jpg", ".jpeg", ".png"})
if not images:
    raise SystemExit(f"No images in {args.labelled / 'images'}")

by_video = defaultdict(list)
for img in images:
    by_video[video_id(img)].append(img)
ids = sorted(by_video)
random.Random(args.seed).shuffle(ids)

split_of = {}
if len(ids) >= 3:
    n_test = max(1, round(len(ids) * args.test))
    n_val = max(1, round(len(ids) * args.val))
    split_of = {v: "test" for v in ids[:n_test]} | {v: "val" for v in ids[n_test : n_test + n_val]}
else:
    print(f"WARNING: only {len(ids)} video(s), so each one is split by time instead.")
    print("         Record on more courts before trusting the test scores.")


def assign(img: Path, i: int, n: int) -> str:
    if len(ids) >= 3:
        return split_of.get(video_id(img), "train")
    if i < n * (1 - args.val - args.test):
        return "train"
    return "val" if i < n * (1 - args.test) else "test"


if args.out.exists():
    shutil.rmtree(args.out)
cfg = engine_config()
counts = defaultdict(Counter)

for vid in ids:
    frames = by_video[vid]
    for i, img_path in enumerate(frames):
        split = assign(img_path, i, len(frames))
        rows = read_labels(args.labelled / "labels" / f"{img_path.stem}.txt")
        dst = args.out / "images" / split / img_path.name
        dst.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(img_path, dst)
        write_labels(args.out / "labels" / split / f"{img_path.stem}.txt", rows)
        counts[split]["images"] += 1
        for r in rows:
            counts[split][CLASSES[r[0]]] += 1

        hoops = [r for r in rows if r[0] == 1]
        if args.no_crops or not hoops:
            continue
        img = cv2.imread(str(img_path))
        H, W = img.shape[:2]
        _, hx, hy, hw, hh = hoops[0]
        hoop = {"x": (hx - hw / 2) * W, "y": (hy - hh / 2) * H, "w": hw * W, "h": hh * H}
        x0, y0, side = hoop_roi(hoop, W, H, cfg)
        crop_rows = []
        for c, cx, cy, bw, bh in rows:
            px, py = cx * W, cy * H
            if not (x0 <= px <= x0 + side and y0 <= py <= y0 + side):
                continue
            left, top = max(px - bw * W / 2, x0), max(py - bh * H / 2, y0)
            right, bottom = min(px + bw * W / 2, x0 + side), min(py + bh * H / 2, y0 + side)
            crop_rows.append((c, ((left + right) / 2 - x0) / side, ((top + bottom) / 2 - y0) / side, (right - left) / side, (bottom - top) / side))
        name = f"{img_path.stem}_roi"
        cv2.imwrite(str(args.out / "images" / split / f"{name}.jpg"), img[y0 : y0 + side, x0 : x0 + side], [cv2.IMWRITE_JPEG_QUALITY, 92])
        write_labels(args.out / "labels" / split / f"{name}.txt", crop_rows)
        counts[split]["crops"] += 1

yaml = args.out / "dataset.yaml"
yaml.write_text(
    f"path: {args.out.resolve().as_posix()}\ntrain: images/train\nval: images/val\ntest: images/test\n"
    "names:\n" + "".join(f"  {i}: {n}\n" for i, n in enumerate(CLASSES))
)
print(f"{len(ids)} videos")
for split in ("train", "val", "test"):
    c = counts[split]
    print(f"  {split:5s} {c['images']:5d} frames + {c['crops']:5d} hoop crops | {c['ball']:5d} ball boxes, {c['hoop']:5d} hoop boxes")
print(f"\nDataset ready: {yaml}")
