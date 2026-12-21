"""Check final PNG dimensions and non-background pixel bounds."""
from __future__ import annotations

import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parents[3]
OUT = ROOT / "artifacts" / "skill-studio-next-architecture-ppt"
TARGETS = [
    OUT / "01-overall-product-architecture-ppt.png",
    OUT / "01-overall-product-architecture-ppt-4k.png",
    OUT / "01-overall-product-architecture-slide-with-title.png",
    OUT / "previews" / "01-overall-product-architecture-ppt-1280x720.png",
    OUT / "previews" / "01-overall-product-architecture-ppt-960x540.png",
]
RESULT = OUT / "evidence" / "final" / "image-boundary-check.json"


def main() -> int:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    results = []
    for path in TARGETS:
        image = Image.open(path).convert("RGB")
        array = np.asarray(image).astype(int)
        height, width, _ = array.shape
        luminance = array.mean(axis=2)
        saturation = array.max(axis=2) - array.min(axis=2)
        ink = (luminance < 150) | (saturation > 55)
        ys, xs = np.where(ink)
        margins = (
            [int(xs.min()), int(ys.min()), int(width - 1 - xs.max()), int(height - 1 - ys.max())]
            if len(xs)
            else None
        )
        results.append({
            "file": str(path.relative_to(OUT)).replace("\\", "/"),
            "width": width,
            "height": height,
            "aspect": round(width / height, 6),
            "is16by9": width * 9 == height * 16,
            "contentBoundingBox": [int(xs.min()), int(ys.min()), int(xs.max()), int(ys.max())] if len(xs) else None,
            "edgeMarginsPx": margins,
            "touchesCanvasEdge": bool(margins and min(margins) <= 1),
        })
    result = {
        "method": "Pillow image size + dark/saturated pixel bounds; not a perceptual review",
        "images": results,
        "all16by9": all(item["is16by9"] for item in results),
        "noEdgeTouch": all(not item["touchesCanvasEdge"] for item in results),
        "passed": all(item["is16by9"] for item in results) and all(not item["touchesCanvasEdge"] for item in results),
    }
    RESULT.write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps(result, ensure_ascii=False, indent=2))
    return 0 if result["passed"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
