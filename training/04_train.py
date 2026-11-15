"""Step 4: fine-tune YOLO26 on your dataset.

On a laptop without a GPU this is slow; use train_colab.ipynb for a free GPU.

    python 04_train.py
    python 04_train.py --model yolo26s.pt --epochs 150
"""
import argparse
from pathlib import Path

from common import DATA, ROOT

ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
ap.add_argument("--data", default=DATA / "dataset" / "dataset.yaml", type=Path)
ap.add_argument("--model", default="yolo26n.pt", help="yolo26n.pt (phone-friendly) or yolo26s.pt (4x bigger)")
ap.add_argument("--epochs", default=100, type=int)
ap.add_argument("--imgsz", default=640, type=int)
ap.add_argument("--batch", default=16, type=int)
ap.add_argument("--name", default="baller")
ap.add_argument("--device", default=None, help="e.g. 0 for the first GPU, cpu to force CPU")
ap.add_argument("--workers", default=4, type=int)
args = ap.parse_args()

if __name__ == "__main__":  # needed on Windows, where data loading starts new processes
    from ultralytics import YOLO

    model = YOLO(args.model)
    model.train(
        data=str(args.data),
        epochs=args.epochs,
        imgsz=args.imgsz,
        batch=args.batch,
        patience=20,  # stop early when validation stops improving
        seed=42,
        project=str(ROOT / "runs"),
        name=args.name,
        exist_ok=True,
        device=args.device,
        workers=args.workers,
        # The camera is upright and fixed: no vertical flips, only a little rotation.
        flipud=0.0,
        fliplr=0.5,
        degrees=5.0,
        # The ball is small; a wide scale range teaches it at many apparent sizes.
        scale=0.6,
    )

    best = ROOT / "runs" / args.name / "weights" / "best.pt"
    metrics = YOLO(best).val(
        data=str(args.data), split="test", imgsz=args.imgsz, workers=args.workers,
        project=str(ROOT / "runs"), name=f"{args.name}_test", exist_ok=True,
    )
    print("\nScores on the held-out TEST videos:")
    for j, i in enumerate(metrics.box.ap_class_index):
        print(f"  {metrics.names[i]:5s} mAP50 {metrics.box.ap50[j]:.3f}   recall {metrics.box.r[j]:.3f}   precision {metrics.box.p[j]:.3f}")
    print(f"\nBest weights: {best}\nNext: python 05_export.py")
