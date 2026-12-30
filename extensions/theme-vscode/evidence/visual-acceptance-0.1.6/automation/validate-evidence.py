#!/usr/bin/env python3
"""Validate the generated 0.1.6 visual acceptance evidence set.

Checks:
- manifest entries exist, have the recorded dimensions, and matching SHA-256;
- every PNG under screenshots/ and markdown-preview/ is present in the manifest;
- every entry names extension version 0.1.6;
- environment.json records the expected VSIX size/entry count/version;
- duplicate screenshot content is reported for review;
- the Code YAML preview screenshot exposes the expected YAML code text through
  Windows OCR, not the blank overscroll state an earlier capture approach produced.
"""

from __future__ import annotations

import hashlib
import json
import re
import subprocess
from collections import defaultdict
from pathlib import Path

from PIL import Image


EVIDENCE = Path(__file__).resolve().parents[1]
MANIFEST = EVIDENCE / "screenshot-manifest.json"
ENVIRONMENT = EVIDENCE / "environment.json"
OCR_SCRIPT = EVIDENCE / "automation" / "ocr.ps1"


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for block in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def ocr_text(path: Path) -> str:
    result = subprocess.run(
        [
            "powershell.exe",
            "-NoProfile",
            "-ExecutionPolicy",
            "Bypass",
            "-File",
            str(OCR_SCRIPT),
            "-Path",
            str(path),
        ],
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=120,
    )
    return result.stdout if result.returncode == 0 else ""


def main() -> None:
    manifest = json.loads(MANIFEST.read_text(encoding="utf-8"))
    environment = json.loads(ENVIRONMENT.read_text(encoding="utf-8"))
    errors: list[str] = []
    warnings: list[str] = []
    by_hash: dict[str, list[str]] = defaultdict(list)
    files = {entry["file"] for entry in manifest}

    for entry in manifest:
        path = EVIDENCE / entry["file"]
        if not path.is_file():
            errors.append(f"missing screenshot: {entry['file']}")
            continue
        if entry.get("extensionVersion") != "0.1.6":
            errors.append(f"unexpected extension version in manifest: {entry['file']}")
        with Image.open(path) as image:
            if image.size != (entry["width"], entry["height"]):
                errors.append(
                    f"dimension mismatch: {entry['file']} "
                    f"{image.size} != {(entry['width'], entry['height'])}"
                )
        digest = sha256(path)
        if digest != entry.get("sha256"):
            errors.append(f"sha256 mismatch: {entry['file']}")
        by_hash[digest].append(entry["file"])

    actual = {
        path.relative_to(EVIDENCE).as_posix()
        for root_name in ("screenshots", "markdown-preview")
        for path in (EVIDENCE / root_name).rglob("*.png")
    }
    missing_from_manifest = sorted(actual - files)
    missing_files = sorted(files - actual)
    for item in missing_from_manifest:
        warnings.append(f"png exists but is not in manifest: {item}")
    for item in missing_files:
        warnings.append(f"manifest entry is not a png under the output roots: {item}")

    for digest, names in by_hash.items():
        if len(names) > 1:
            warnings.append(f"duplicate screenshot content: {names}")

    if environment.get("extensionVersion") != "0.1.6":
        errors.append("environment extensionVersion is not 0.1.6")
    if environment.get("vsixBytes") != 10186:
        errors.append(f"unexpected VSIX size: {environment.get('vsixBytes')}")
    if environment.get("vsixEntryCount") != 7:
        errors.append(f"unexpected VSIX entry count: {environment.get('vsixEntryCount')}")
    if environment.get("otherThemeExtensions"):
        errors.append("another theme extension was installed")
    if not environment.get("vsCodeVersionConsistent"):
        warnings.append("CLI VS Code version and running VS Code version differ")

    for theme in ("light", "dark", "high-contrast"):
        code_yaml = EVIDENCE / "markdown-preview" / theme / "code-yaml.png"
        if not code_yaml.is_file():
            errors.append(f"missing YAML preview screenshot for {theme}")
            continue
        text = re.sub(r"[^a-z0-9]+", "", ocr_text(code_yaml).casefold())
        if "skillstudiovisualacceptance" not in text and "pendingvisualconfirmation" not in text:
            errors.append(
                f"YAML preview screenshot does not expose the expected code text "
                f"for {theme} (OCR check)"
            )

    report = {
        "manifestEntries": len(manifest),
        "pngFiles": len(actual),
        "errors": errors,
        "warnings": warnings,
        "ok": not errors,
    }
    print(json.dumps(report, indent=2))
    if errors:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
