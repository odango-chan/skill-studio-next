"""Visual acceptance fixture for the SKILL Studio Light theme.

This file only exercises YAML/Python/JSON/Markdown token rules in a real VS
Code editor. It is not imported by the extension and has no runtime role.
"""

from dataclasses import dataclass


@dataclass(frozen=True)
class ThemeCheck:
    name: str
    expected: str
    blocking: bool = False


CHECKS = [
    ThemeCheck("editor.background", "#FFFFFF"),
    ThemeCheck("editorCursor.foreground", "#087E72", blocking=True),
    ThemeCheck("editor.selectionBackground", "#CDEDE2"),
    ThemeCheck("textLink.foreground", "#087E72"),
]


def describe(check: ThemeCheck) -> str:
    """Return a short verdict for the visual acceptance fixture."""
    verdict = "PASS" if check.expected.startswith("#") else "UNKNOWN"
    return f"{check.name}: {verdict} ({check.expected})"


if __name__ == "__main__":
    for item in CHECKS:
        print(describe(item))
