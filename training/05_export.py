"""Step 5: convert the trained model for the website and install it.

Writes web/public/models/model.onnx and model.json. The website picks them up
on the next page load (and finds the hoop automatically from then on).

    python 05_export.py
    python 05_export.py --weights runs/baller/weights/best.pt --roi-imgsz 416
"""
import argparse
import json
import shutil
from datetime import date
from pathlib import Path

from common import ROOT, WEB

ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
ap.add_argument("--weights", default=ROOT / "runs" / "baller" / "weights" / "best.pt", type=Path)
ap.add_argument("--version", default=None, help="name shown in the app and stored with every session")
ap.add_argument("--imgsz", default=640, type=int, help="long side for whole-frame detection (finding the hoop)")
ap.add_argument("--roi-imgsz", default=320, type=int, help="size of the hoop crop while counting; bigger = more accurate, slower")
ap.add_argument("--out", default=WEB / "public" / "models", type=Path)
args = ap.parse_args()

from ultralytics import YOLO

model = YOLO(args.weights)
onnx = Path(model.export(format="onnx", imgsz=args.imgsz, dynamic=True, simplify=True, opset=17))

names = {int(i): n.lower() for i, n in model.names.items()}
classes = {
    "ball": [i for i, n in names.items() if "ball" in n],
    "hoop": [i for i, n in names.items() if "hoop" in n or "rim" in n],
}
if not classes["ball"]:
    raise SystemExit(f"No ball class found in the model's classes: {names}")

version = args.version or f"baller-{date.today():%Y%m%d}-{args.weights.parent.parent.name}"
meta = {"version": version, "file": "model.onnx", "imgsz": args.imgsz, "roiImgsz": args.roi_imgsz, "dynamic": True, "classes": classes}

args.out.mkdir(parents=True, exist_ok=True)
shutil.copy2(onnx, args.out / "model.onnx")
(args.out / "model.json").write_text(json.dumps(meta, indent=2) + "\n")

archive = ROOT / "exports"
archive.mkdir(exist_ok=True)
shutil.copy2(onnx, archive / f"{version}.onnx")
(archive / f"{version}.json").write_text(json.dumps(meta, indent=2) + "\n")
print(f"\nInstalled {version} -> {args.out}")
print(f"A copy is kept in {archive} so you can roll back.")
