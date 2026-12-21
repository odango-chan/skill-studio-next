"""Check actual 1920×1080 DOM text geometry for overlaps and SVG overflow."""
from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
OUT = ROOT / "artifacts" / "skill-studio-next-architecture-ppt"
INSPECT = OUT / "evidence" / "final" / "html-inspect-1920x1080.json"
RESULT = OUT / "evidence" / "final" / "render-geometry-check.json"


def main() -> int:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    data = json.loads(INSPECT.read_text(encoding="utf-8-sig"))
    texts = data["text"]
    svg = data["svg"]["rect"]
    overlaps = []
    for i, left in enumerate(texts):
        for right in texts[i + 1 :]:
            overlap_x = min(left["x"] + left["width"], right["x"] + right["width"]) - max(left["x"], right["x"])
            overlap_y = min(left["y"] + left["height"], right["y"] + right["height"]) - max(left["y"], right["y"])
            if overlap_x > 2 and overlap_y > 2:
                overlaps.append({
                    "left": left["text"],
                    "right": right["text"],
                    "overlapPx": [round(overlap_x, 1), round(overlap_y, 1)],
                })
    outside = []
    for item in texts:
        if (
            item["x"] < svg["x"] - 0.5
            or item["y"] < svg["y"] - 0.5
            or item["x"] + item["width"] > svg["x"] + svg["width"] + 0.5
            or item["y"] + item["height"] > svg["y"] + svg["height"] + 0.5
        ):
            outside.append(item)
    result = {
        "method": "mdn getBoundingClientRect on all SVG text elements in real Chrome at 1920x1080; not a pixel/OCR check",
        "source": "html-inspect-1920x1080.json",
        "viewport": data["viewport"],
        "svgViewBox": data["svg"]["viewBox"],
        "textElementCount": len(texts),
        "pairwiseOverlapsLargerThan2px": len(overlaps),
        "overlaps": overlaps,
        "outsideSvgTextElements": len(outside),
        "outside": outside,
        "cards": {
            "display": data["cards"]["display"],
            "childCount": data["cards"]["children"],
            "rect": data["cards"]["rect"],
            "partiallyVisibleInFirstViewport": data["cards"]["rect"]["top"] < data["viewport"]["height"],
            "fullyVisibleInFirstViewport": data["cards"]["rect"]["bottom"] <= data["viewport"]["height"],
        },
        "passed": len(overlaps) == 0 and len(outside) == 0,
        "visualReview": "not-requested",
    }
    RESULT.write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps(result, ensure_ascii=False, indent=2))
    return 0 if result["passed"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
