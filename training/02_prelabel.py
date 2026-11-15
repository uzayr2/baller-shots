"""Step 2: draw first-guess boxes so labelling is correcting, not starting from zero.

 - Hoop: the camera does not move, so the hoop box you placed in the app
   (saved in the video's .json) is copied onto every frame of that video.
 - Ball: guessed by a model. By default YOLOE-26 zero-shot with a text prompt;
   once you have trained a model of your own, pass it with --model for much
   better guesses (each round of labelling gets faster).

    python 02_prelabel.py
    python 02_prelabel.py --model runs/baller/weights/best.pt

Output is YOLO format (one .txt per image + classes.txt), which Roboflow,
CVAT and Label Studio can all import.
"""
import argparse
import shutil
from pathlib import Path

import cv2

from common import CLASSES, DATA, sidecar, video_id, videos, write_labels

ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
ap.add_argument("--frames", default=DATA / "frames", type=Path)
ap.add_argument("--raw", default=DATA / "raw", type=Path)
ap.add_argument("--out", default=DATA / "prelabels", type=Path)
ap.add_argument("--model", default="yoloe-26s-seg.pt", help="YOLOE weights (zero-shot) or your own trained .pt")
ap.add_argument("--conf", default=0.15, type=float)
ap.add_argument("--imgsz", default=1280, type=int, help="big on purpose: this runs offline, accuracy matters more than speed")
args = ap.parse_args()

from ultralytics import YOLO, YOLOE

if "yoloe" in Path(args.model).name.lower():
    model = YOLOE(args.model)
    prompts = ["basketball", "basketball hoop"]
    model.set_classes(prompts, model.get_text_pe(prompts))
    to_class = {0: 0, 1: 1}
else:
    model = YOLO(args.model)
    to_class = {}
    for i, n in model.names.items():
        if "ball" in n.lower():
            to_class[i] = 0
        elif "hoop" in n.lower() or "rim" in n.lower():
            to_class[i] = 1

hoops = {v.stem: (sidecar(v) or {}).get("hoop") for v in videos(args.raw)}
labels_dir = args.out / "labels"
images_dir = args.out / "images"
images_dir.mkdir(parents=True, exist_ok=True)

frames = sorted(args.frames.glob("*.jpg"))
for i, frame in enumerate(frames):
    img = cv2.imread(str(frame))
    h, w = img.shape[:2]
    rows = []
    known = hoops.get(video_id(frame))
    if known:
        rows.append((1, (known["x"] + known["w"] / 2) / w, (known["y"] + known["h"] / 2) / h, known["w"] / w, known["h"] / h))
    result = model.predict(img, imgsz=args.imgsz, conf=args.conf, verbose=False)[0]
    best_hoop = None
    for box, cls, conf in zip(result.boxes.xywhn.tolist(), result.boxes.cls.tolist(), result.boxes.conf.tolist()):
        c = to_class.get(int(cls))
        if c == 0:
            rows.append((0, *box))
        elif c == 1 and not known and (best_hoop is None or conf > best_hoop[0]):
            best_hoop = (conf, box)
    if best_hoop:
        rows.append((1, *best_hoop[1]))
    write_labels(labels_dir / f"{frame.stem}.txt", rows)
    shutil.copy2(frame, images_dir / frame.name)
    if (i + 1) % 50 == 0 or i + 1 == len(frames):
        print(f"{i + 1}/{len(frames)}")

(args.out / "classes.txt").write_text("\n".join(CLASSES) + "\n")
print(f"\nPre-labels written to {args.out}.")
print("Import images + labels into your labelling tool, fix them, then export in YOLO format")
print(f"to {DATA / 'labelled'} (with images/ and labels/ inside).")
