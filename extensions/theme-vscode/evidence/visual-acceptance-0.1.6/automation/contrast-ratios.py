#!/usr/bin/env python3
"""Compute WCAG contrast ratios from the Light theme tokens.

This is an analysis helper for contrast-report.md. It does not decide visual
acceptance by itself: screenshot evidence and a role-specific interpretation
(normal text, large text, icon, non-text boundary, disabled) are required.
"""

from __future__ import annotations

import json
from pathlib import Path


REPO_ROOT = Path(__file__).resolve().parents[5]
THEME_PATH = (
    REPO_ROOT
    / "extensions"
    / "theme-vscode"
    / "themes"
    / "skill-studio-light-color-theme.json"
)


def linear(channel: float) -> float:
    channel = channel / 255.0
    if channel <= 0.04045:
        return channel / 12.92
    return ((channel + 0.055) / 1.055) ** 2.4


def luminance(hex_color: str) -> float:
    value = hex_color.lstrip("#")
    red, green, blue = (int(value[index : index + 2], 16) for index in (0, 2, 4))
    return (
        0.2126 * linear(red)
        + 0.7152 * linear(green)
        + 0.0722 * linear(blue)
    )


def contrast(foreground: str, background: str) -> float:
    first = luminance(foreground)
    second = luminance(background)
    lighter, darker = max(first, second), min(first, second)
    return (lighter + 0.05) / (darker + 0.05)


def token(theme: dict, name: str) -> str:
    value = theme["colors"].get(name)
    if not value:
        raise KeyError(f"theme color token is missing: {name}")
    return value


def token_color(theme: dict, scope: str) -> str:
    for rule in theme["tokenColors"]:
        scopes = rule.get("scope", [])
        if isinstance(scopes, str):
            scopes = [scopes]
        if scope in scopes:
            foreground = rule.get("settings", {}).get("foreground")
            if foreground:
                return foreground
    raise KeyError(f"TextMate scope is missing: {scope}")


def semantic_color(theme: dict, name: str) -> str:
    value = theme["semanticTokenColors"].get(name)
    if isinstance(value, dict):
        value = value.get("foreground")
    if not value:
        raise KeyError(f"semantic token is missing: {name}")
    return value


def pair(item, foreground, background, role, note):
    ratio = contrast(foreground, background)
    return {
        "item": item,
        "foreground": foreground,
        "background": background,
        "ratio": round(ratio, 2),
        "role": role,
        "note": note,
    }


def main() -> None:
    theme = json.loads(THEME_PATH.read_text(encoding="utf-8"))
    editor_background = token(theme, "editor.background")
    rows = [
        pair(
            "Line numbers",
            token(theme, "editorLineNumber.foreground"),
            editor_background,
            "normal text",
            "Inactive line numbers on the editor surface.",
        ),
        pair(
            "Inactive editor tab",
            token(theme, "tab.inactiveForeground"),
            token(theme, "tab.inactiveBackground"),
            "normal text",
            "Tab label in the inactive tab strip.",
        ),
        pair(
            "Breadcrumb",
            token(theme, "breadcrumb.foreground"),
            token(theme, "breadcrumb.background"),
            "normal text",
            "Editor breadcrumb path suffix.",
        ),
        pair(
            "Description",
            token(theme, "descriptionForeground"),
            editor_background,
            "normal text",
            "Settings and secondary descriptive text.",
        ),
        pair(
            "Disabled",
            token(theme, "disabledForeground"),
            token(theme, "input.background"),
            "disabled",
            "Disabled controls are outside the WCAG 1.4.3 text contrast minimum, but must still be recognizable.",
        ),
        pair(
            "Error notifier foreground",
            token(theme, "errorForeground"),
            editor_background,
            "non-text icon / possible text",
            "Problems/error icons use the 3:1 non-text reference; using this token for normal text would require 4.5:1.",
        ),
        pair(
            "Information notifier foreground",
            token(theme, "editorInfo.foreground"),
            editor_background,
            "non-text icon / possible text",
            "Informational icons use the 3:1 non-text reference; using this token for normal text would require 4.5:1.",
        ),
        pair(
            "Focus border",
            token(theme, "focusBorder"),
            editor_background,
            "non-text boundary",
            "Keyboard focus indicator on a white surface.",
        ),
        pair(
            "Link",
            token(theme, "textLink.foreground"),
            editor_background,
            "normal text",
            "Markdown Preview links and text links.",
        ),
        pair(
            "Link hover/active",
            token(theme, "textLink.activeForeground"),
            editor_background,
            "normal text",
            "Hover and active state of text links. Transient but still text.",
        ),
        pair(
            "Status Bar",
            token(theme, "statusBar.foreground"),
            token(theme, "statusBar.background"),
            "normal text",
            "Status Bar labels and background.",
        ),
        pair(
            "Activity Bar inactive icon",
            token(theme, "activityBar.inactiveForeground"),
            token(theme, "activityBar.background"),
            "non-text icon",
            "Inactive Activity Bar icons.",
        ),
        pair(
            "Input placeholder",
            token(theme, "input.placeholderForeground"),
            token(theme, "input.background"),
            "normal text",
            "Quick Open and other input placeholders.",
        ),
        pair(
            "Side Bar section header",
            token(theme, "sideBarSectionHeader.foreground"),
            token(theme, "sideBarSectionHeader.background"),
            "normal text",
            "OUTLINE / TIMELINE style section headers.",
        ),
        pair(
            "Panel title inactive",
            token(theme, "panelTitle.inactiveForeground"),
            token(theme, "panel.background"),
            "normal text",
            "Inactive panel and terminal tab labels.",
        ),
        pair(
            "H1/H2 heading",
            token(theme, "textLink.foreground"),
            editor_background,
            "large text",
            "Preview H1/H2 headings use the link accent; large text reference is 3:1.",
        ),
        pair(
            "Comment",
            token_color(theme, "comment"),
            editor_background,
            "normal text",
            "Editor comment token; italic and smaller than display text.",
        ),
        pair(
            "String",
            token_color(theme, "string"),
            editor_background,
            "normal text",
            "Editor string token.",
        ),
        pair(
            "Number / boolean",
            token_color(theme, "constant.numeric"),
            editor_background,
            "normal text",
            "Editor numeric and constant tokens.",
        ),
        pair(
            "Keyword",
            token_color(theme, "keyword"),
            editor_background,
            "normal text",
            "Editor keyword token.",
        ),
        pair(
            "Function",
            token_color(theme, "entity.name.function"),
            editor_background,
            "normal text",
            "Editor function-name token.",
        ),
        pair(
            "Type",
            token_color(theme, "entity.name.type"),
            editor_background,
            "normal text",
            "Editor type-name token.",
        ),
        pair(
            "Parameter (semantic)",
            semantic_color(theme, "parameter"),
            editor_background,
            "normal text",
            "Semantic parameter token from Pylance.",
        ),
        pair(
            "Punctuation",
            token_color(theme, "punctuation"),
            editor_background,
            "normal text",
            "Editor punctuation token; incidental but visible in code.",
        ),
    ]
    terminal_background = token(theme, "terminal.background")
    for name, token_name in [
        ("Terminal ANSI black", "terminal.ansiBlack"),
        ("Terminal ANSI red", "terminal.ansiRed"),
        ("Terminal ANSI green", "terminal.ansiGreen"),
        ("Terminal ANSI yellow", "terminal.ansiYellow"),
        ("Terminal ANSI blue", "terminal.ansiBlue"),
        ("Terminal ANSI magenta", "terminal.ansiMagenta"),
        ("Terminal ANSI cyan", "terminal.ansiCyan"),
        ("Terminal ANSI white", "terminal.ansiWhite"),
    ]:
        rows.append(
            pair(
                name,
                token(theme, token_name),
                terminal_background,
                "normal text",
                "Terminal ANSI foreground role; bright roles are not defined by this theme and fall back to the host.",
            )
        )

    print(json.dumps(rows, indent=2))


if __name__ == "__main__":
    main()
