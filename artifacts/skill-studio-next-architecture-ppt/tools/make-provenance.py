"""Bind final exports to the Archify-delivered HTML by SHA-256 and metadata."""
from __future__ import annotations

import hashlib
import json
import sys
from datetime import datetime, timezone
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parents[3]
OUT = ROOT / "artifacts" / "skill-studio-next-architecture-ppt"
FINAL = OUT / "evidence" / "final"
RESULT = FINAL / "export-provenance.json"

FILES = [
    "01-overall-product-architecture-ppt.json",
    "01-overall-product-architecture-ppt.html",
    "01-overall-product-architecture-ppt.svg",
    "01-overall-product-architecture-ppt.png",
    "01-overall-product-architecture-ppt-4k.png",
    "01-overall-product-architecture-ppt.delivery.json",
    "01-overall-product-architecture-slide-with-title.png",
    "01-overall-product-architecture-slide-with-title-4k.png",
    "evidence/sources/01-overall-product-architecture-ppt-archify-viewer-figure.png",
    "previews/01-overall-product-architecture-ppt-1280x720.png",
    "previews/01-overall-product-architecture-ppt-960x540.png",
    "previews/00-before-after-comparison.png",
]


def digest(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def main() -> int:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    summary = json.loads((FINAL / "01-overall-product-architecture-ppt.finalize-summary.json").read_text(encoding="utf-8"))
    delivery = json.loads((OUT / "01-overall-product-architecture-ppt.delivery.json").read_text(encoding="utf-8"))
    files = []
    for rel in FILES:
        path = OUT / rel
        entry = {"file": rel, "bytes": path.stat().st_size, "sha256": digest(path)}
        if path.suffix.lower() == ".png":
            entry["dimensions"] = list(Image.open(path).size)
        files.append(entry)
    html_sha = digest(OUT / "01-overall-product-architecture-ppt.html")
    result = {
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "archifyVersion": summary.get("update", {}).get("installedVersion"),
        "baseline": {
            "branch": "docs/architecture-diagrams-v06-20261211",
            "commit": "3f1e9d443ee09f7d4bd2cf273abace167b93dfa1",
        },
        "pipeline": [
            "Archify finalize architecture --quality showcase",
            "Archify Viewer exportMenu.run('svg-light')",
            "Archify Viewer exportMenu.run('png')",
            "Chrome rasterization of the exported SVG at 1920x1080 and 3840x2160",
            "Pillow composition of the title-bearing slide PNG and smaller previews",
        ],
        "finalize": {
            "status": summary.get("status"),
            "gates": summary.get("gates"),
            "specificationSha256": summary.get("specification", {}).get("sha256"),
            "artifactSha256": summary.get("artifact", {}).get("sha256"),
        },
        "delivery": {
            "status": delivery.get("status"),
            "receiptId": delivery.get("receiptId"),
            "specificationSha256": delivery.get("specification", {}).get("sha256"),
            "artifactSha256": delivery.get("artifact", {}).get("sha256"),
        },
        "htmlSha256MatchesDelivery": html_sha == delivery.get("artifact", {}).get("sha256"),
        "sourceHtml": "01-overall-product-architecture-ppt.html",
        "sourceHtmlSha256": html_sha,
        "scripts": [
            "tools/export-ppt-figures.mjs",
            "tools/render-svg-png.mjs",
            "tools/make-previews.py",
            "tools/ocr-image.ps1",
            "tools/inspect-html.mjs",
            "tools/check-constraints.py",
            "tools/check-render-geometry.py",
            "tools/check-image-boundaries.py",
        ],
        "files": files,
        "note": "The SVG and PNG exports are bound to the delivered HTML by the above hashes; PNG dimensions are verified separately.",
    }
    RESULT.write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps(result, ensure_ascii=False, indent=2))
    return 0 if result["htmlSha256MatchesDelivery"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
