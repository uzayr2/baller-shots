"""Helpers shared by the training scripts."""
from __future__ import annotations

import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent
WEB = ROOT.parent / "web"
DATA = ROOT / "data"
VIDEO_EXTS = {".mp4", ".mov", ".webm", ".mkv", ".m4v", ".avi"}
CLASSES = ["ball", "hoop"]  # class ids 0 and 1 everywhere in this project
SEP = "__f"  # frame files are named <video stem>__f<frame index>.jpg


def engine_config() -> dict:
    """The same config the website uses, so crops and rules match exactly."""
    return json.loads((WEB / "src" / "engine" / "config.json").read_text(encoding="utf8"))


def hoop_roi(hoop: dict, frame_w: int, frame_h: int, cfg: dict | None = None) -> tuple[int, int, int]:
    """Square crop around the hoop -> (x, y, side). Mirrors hoopRoi() in web/src/engine/shotDetector.ts."""
    roi = (cfg or engine_config())["roi"]
    side = min(hoop["w"] * roi["sizeInHoopWidths"], frame_w, frame_h)
    cx = hoop["x"] + hoop["w"] / 2
    cy = hoop["y"] - hoop["w"] * roi["centerAboveRim"]
    x = min(max(cx - side / 2, 0), frame_w - side)
    y = min(max(cy - side / 2, 0), frame_h - side)
    return round(x), round(y), round(side)


def videos(folder: Path) -> list[Path]:
    return sorted(p for p in folder.iterdir() if p.suffix.lower() in VIDEO_EXTS)


def sidecar(video: Path) -> dict | None:
    """The label file the app saves next to a video ("Save for training"), if there is one."""
    p = video.with_suffix(".json")
    return json.loads(p.read_text(encoding="utf8")) if p.exists() else None


def video_id(frame_file: Path) -> str:
    return frame_file.stem.split(SEP)[0]


def read_labels(path: Path) -> list[tuple[int, float, float, float, float]]:
    """YOLO txt -> [(class, cx, cy, w, h)] in 0..1."""
    if not path.exists():
        return []
    rows = []
    for line in path.read_text().splitlines():
        parts = line.split()
        if len(parts) >= 5:
            rows.append((int(float(parts[0])), *map(float, parts[1:5])))
    return rows


def write_labels(path: Path, rows) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text("".join(f"{c} {x:.6f} {y:.6f} {w:.6f} {h:.6f}\n" for c, x, y, w, h in rows))
