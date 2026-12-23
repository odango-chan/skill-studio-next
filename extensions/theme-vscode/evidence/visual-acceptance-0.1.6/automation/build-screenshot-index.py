#!/usr/bin/env python3
"""Build a human-readable screenshot index from screenshot-manifest.json."""

from __future__ import annotations

import json
from collections import Counter
from pathlib import Path


EVIDENCE = Path(__file__).resolve().parents[1]
MANIFEST = EVIDENCE / "screenshot-manifest.json"
OUTPUT = EVIDENCE / "screenshot-index.md"


def main() -> None:
    manifest = json.loads(MANIFEST.read_text(encoding="utf-8"))
    themes = Counter(entry["theme"] for entry in manifest)
    scenarios = Counter(entry["scenario"] for entry in manifest)
    lines = [
        "# 截图清单",
        "",
        "全部条目均来自真实 VS Code 1.151.0 窗口，扩展版本为",
        "`odango-chan.skill-studio-theme@0.1.6`。逐张尺寸、时间、SHA-256 与",
        "完整状态见 [`screenshot-manifest.json`](screenshot-manifest.json)。",
        "",
        "## 汇总",
        "",
        f"- 共 **{len(manifest)}** 张 PNG。",
        "",
        "| 主题 | 张数 |",
        "| --- | ---: |",
    ]
    for theme, count in themes.items():
        lines.append(f"| {theme} | {count} |")
    lines.extend(["", "## 按场景", "", "| 场景 | 张数 |", "| --- | ---: |"])
    for scenario, count in sorted(scenarios.items()):
        lines.append(f"| {scenario} | {count} |")
    lines.extend(
        [
            "",
            "## 逐张索引",
            "",
            "| # | 文件 | 主题 | 场景 | 状态 |",
            "| ---: | --- | --- | --- | --- |",
        ]
    )
    for entry in manifest:
        state = entry["state"].replace("|", "\\|")
        lines.append(
            f"| {entry['sequence']} | [{entry['file']}]({entry['file']}) | "
            f"{entry['theme']} | {entry['scenario']} | {state} |"
        )
    lines.append("")
    OUTPUT.write_text("\n".join(lines), encoding="utf-8")
    print(f"wrote {OUTPUT} ({len(manifest)} entries)")


if __name__ == "__main__":
    main()
