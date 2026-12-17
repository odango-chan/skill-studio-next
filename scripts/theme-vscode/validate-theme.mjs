#!/usr/bin/env node
// Validates the standalone VS Code theme extension at extensions/theme-vscode.
//
// This check is intentionally dependency-free: a color theme is declarative
// JSON, so the product itself needs no TypeScript module. The check validates
// the real delivery form instead of a synthetic build:
//   - the VS Code extension manifest and its native theme/Markdown Preview contributions,
//   - the referenced theme JSON, colors, token colors and semantic token colors,
//   - the static Preview stylesheet, host-token usage and safe local asset path,
//   - the migrated legacy palette/provenance contract,
//   - independence from DSH and every other SKILL Studio extension.
//
// CLI: node scripts/theme-vscode/validate-theme.mjs [--root <dir>] [--json] [--quiet]
// Exit codes: 0 = pass (warnings allowed), 1 = violations, 2 = usage/IO/internal error.

import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const THEME_EXTENSION_REL = "extensions/theme-vscode";
export const LEGACY_THEME_REL =
  "tests/theme-vscode/fixtures/legacy-skill-studio-light-color-theme.json";
export const EXPECTED_EXTENSION_ID = "odango-chan.skill-studio-theme";
export const EXPECTED_PUBLISHER = "odango-chan";
export const EXPECTED_NAME = "skill-studio-theme";
export const EXPECTED_THEME_LABEL = "SKILL Studio Light";
export const EXPECTED_THEME_TYPE = "light";
export const EXPECTED_UI_THEME = "vs";
export const EXPECTED_THEME_PATH = "./themes/skill-studio-light-color-theme.json";
export const EXPECTED_PREVIEW_STYLE_PATH = "./styles/markdown-preview.css";

// The provenance fixture must stay byte-identical to the legacy theme blob.
// Old repository: odango-chan/ca-skill-studio-demo@9505e9f9
// Git blob sha1 and file sha256 of
// extensions/skill-studio-theme/themes/skill-studio-light-color-theme.json.
export const LEGACY_THEME_BLOB = "0d9a6e1bffb20f7422056338a68fa3ffc86b4b58";
export const LEGACY_THEME_SHA256 =
  "aca5efbf13615f682abfa1398ca21237bfb3cf458ca702b1a5fb505d78126084";

// Seven native Preview/text tokens adapted from legacy Markdown Preview fallbacks.
// Eight additional bright ANSI foreground tokens complete the Light terminal palette.
export const ADAPTED_COLOR_KEYS = Object.freeze([
  "textBlockQuote.background",
  "textBlockQuote.border",
  "textCodeBlock.background",
  "textLink.activeForeground",
  "textLink.foreground",
  "textPreformat.foreground",
  "textSeparator.foreground",
]);

// Explicit legacy value changes approved from 0.1.6 real-host visual evidence.
export const APPROVED_LEGACY_COLOR_OVERRIDES = Object.freeze({
  descriptionForeground: "#596F84",
  "activityBar.inactiveForeground": "#667788",
  focusBorder: "#1E8172",
  "editorLineNumber.foreground": "#596F84",
  "tab.inactiveForeground": "#596F84",
  "input.placeholderForeground": "#596F84",
  "sideBarSectionHeader.foreground": "#596F84",
  "panelTitle.inactiveForeground": "#596F84",
  "breadcrumb.foreground": "#596F84",
  "terminal.ansiRed": "#B04D4F",
  "terminal.ansiBlue": "#286CA8",
  "terminal.ansiCyan": "#247987",
  "terminal.ansiWhite": "#596F84",
});

export const APPROVED_ADAPTED_COLOR_OVERRIDES = Object.freeze({
  "textLink.activeForeground": "#286CA8",
});

export const BRIGHT_ANSI_COLOR_KEYS = Object.freeze([
  "terminal.ansiBrightBlack",
  "terminal.ansiBrightRed",
  "terminal.ansiBrightGreen",
  "terminal.ansiBrightYellow",
  "terminal.ansiBrightBlue",
  "terminal.ansiBrightMagenta",
  "terminal.ansiBrightCyan",
  "terminal.ansiBrightWhite",
]);

export const APPROVED_LEGACY_TOKEN_OVERRIDES = Object.freeze({
  comment: "#596F84",
  "entity.name.type": "#27699F",
  punctuation: "#5D7287",
});

export const APPROVED_LEGACY_SEMANTIC_OVERRIDES = Object.freeze({
  comment: "#596F84",
  namespace: "#27699F",
  type: "#27699F",
  class: "#27699F",
  property: "#27699F",
});

// Validated legacy tokens that must survive with only the explicit overrides above.
export const PROVENANCE_COLORS = Object.freeze({
  "activityBar.activeBorder": "#0C8E7B",
  descriptionForeground: "#596F84",
  "editor.background": "#FFFFFF",
  "editor.foreground": "#223851",
  "editor.selectionBackground": "#CDEDE2",
  "editorCursor.foreground": "#087E72",
  "editorError.foreground": "#C65D5D",
  "editorWarning.foreground": "#AD6517",
  focusBorder: "#1E8172",
  "list.inactiveSelectionBackground": "#F0F6F4",
  "sideBar.background": "#FFFFFF",
  "statusBar.background": "#F5F7FB",
  "statusBar.foreground": "#354C66",
  "tab.activeBorderTop": "#0C8E7B",
  "terminal.ansiGreen": "#16846F",
});

export const REQUIRED_COLOR_KEYS = Object.freeze([
  "button.background",
  "editor.background",
  "editor.foreground",
  "editor.selectionBackground",
  "editorCursor.foreground",
  "editorError.foreground",
  "editorInfo.foreground",
  "editorWarning.foreground",
  "focusBorder",
  "foreground",
  "list.activeSelectionBackground",
  "sideBar.background",
  "statusBar.background",
  "statusBar.foreground",
  "tab.activeBorderTop",
  "textBlockQuote.border",
  "textCodeBlock.background",
  "textLink.foreground",
]);

const VSCODE_EXTENSION_NAME = /^[a-z0-9][a-z0-9-]*$/;
const PUBLISHER_NAME = /^[a-zA-Z0-9][a-zA-Z0-9-]*$/;
const SEMVER = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const ENGINE_RANGE = /^\^\d+\.\d+\.\d+$/;
const HEX_COLOR = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
const COLOR_KEY = /^[A-Za-z0-9._-]+$/;
const FONT_STYLE =
  /^(?:(?:italic|bold|underline|strikethrough)(?: (?:italic|bold|underline|strikethrough))*)?$/;
const FORBIDDEN_DEPENDENCY_TEXT = [
  "dsh-theme",
  "ca-mode",
  "dsh-for-vscode",
  "package-explorer",
  "skill-python",
  "extension-pack",
];

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_ROOT = path.resolve(SCRIPT_DIR, "..", "..");
export const USAGE =
  "Usage: node scripts/theme-vscode/validate-theme.mjs [--root <dir>] [--json] [--quiet]";

function finding(code, file, message) {
  return { code, file, message };
}

function readText(file) {
  const buffer = readFileSync(file);
  const text = buffer.toString("utf8");
  if (text.includes("\uFFFD")) {
    throw new Error(`${file} is not valid UTF-8`);
  }
  return { text, bom: text.charCodeAt(0) === 0xfeff };
}

function readJson(file) {
  const error = [];
  let parsed;
  try {
    const { text } = readText(file);
    parsed = JSON.parse(text);
  } catch (cause) {
    error.push(cause instanceof Error ? cause.message : String(cause));
  }
  return { value: parsed, error: error.length ? error[0] : undefined };
}

function isNonEmptyString(value) {
  return typeof value === "string" && value.trim() !== "";
}

function validateManifestIdentity(manifest, errors) {
  for (const key of ["name", "displayName", "description", "version", "publisher", "license"]) {
    if (!isNonEmptyString(manifest[key])) {
      errors.push(finding("THM-002", "package.json", `missing or empty required field "${key}"`));
    }
  }
  if (typeof manifest.name === "string" && !VSCODE_EXTENSION_NAME.test(manifest.name)) {
    errors.push(
      finding(
        "THM-002",
        "package.json",
        `name "${manifest.name}" is not a valid VS Code extension name`,
      ),
    );
  }
  if (typeof manifest.publisher === "string" && !PUBLISHER_NAME.test(manifest.publisher)) {
    errors.push(
      finding(
        "THM-002",
        "package.json",
        `publisher "${manifest.publisher}" is not a valid VS Code publisher id`,
      ),
    );
  }
  if (typeof manifest.version === "string" && !SEMVER.test(manifest.version)) {
    errors.push(finding("THM-002", "package.json", `version "${manifest.version}" is not semver`));
  }
  if (typeof manifest.name !== "string" || typeof manifest.publisher !== "string") return;
  const id = `${manifest.publisher}.${manifest.name}`;
  if (id !== EXPECTED_EXTENSION_ID) {
    errors.push(
      finding(
        "THM-002",
        "package.json",
        `extension id must be "${EXPECTED_EXTENSION_ID}" (found "${id}")`,
      ),
    );
  }
  if (!Array.isArray(manifest.categories) || !manifest.categories.includes("Themes")) {
    errors.push(finding("THM-002", "package.json", 'categories must include "Themes"'));
  }
  if (!Array.isArray(manifest.keywords) || manifest.keywords.length === 0) {
    errors.push(finding("THM-002", "package.json", "keywords must be a non-empty array"));
  }
  if (typeof manifest.repository !== "object" || manifest.repository === null) {
    errors.push(finding("THM-002", "package.json", "repository metadata is required"));
  } else if (
    typeof manifest.repository.url !== "string" ||
    !manifest.repository.url.startsWith("https://")
  ) {
    errors.push(finding("THM-002", "package.json", "repository.url must be an https URL"));
  }
}

function validateEngines(manifest, errors) {
  const vscodeRange = manifest.engines?.vscode;
  if (typeof vscodeRange !== "string" || !ENGINE_RANGE.test(vscodeRange)) {
    errors.push(
      finding("THM-003", "package.json", 'engines.vscode must be a minimum range like "^1.100.0"'),
    );
  }
}

function validateIndependence(manifest, errors) {
  for (const key of ["main", "browser"]) {
    if (manifest[key] !== undefined) {
      errors.push(
        finding("THM-009", "package.json", `declarative theme must not declare "${key}"`),
      );
    }
  }
  for (const key of [
    "dependencies",
    "devDependencies",
    "optionalDependencies",
    "peerDependencies",
    "extensionDependencies",
    "extensionPack",
    "activationEvents",
  ]) {
    const value = manifest[key];
    const empty =
      value === undefined ||
      (Array.isArray(value) && value.length === 0) ||
      (typeof value === "object" && value !== null && Object.keys(value).length === 0);
    if (!empty) {
      errors.push(finding("THM-009", "package.json", `standalone theme must not declare "${key}"`));
    }
  }
  const contributes = manifest.contributes;
  const keys = contributes && typeof contributes === "object" ? Object.keys(contributes) : [];
  const allowedContributions = ["themes", "markdown.previewStyles"];
  if (
    keys.length !== allowedContributions.length ||
    allowedContributions.some((key) => !keys.includes(key))
  ) {
    errors.push(
      finding(
        "THM-009",
        "package.json",
        `contributes must contain only "themes" and "markdown.previewStyles" (found: ${keys.length ? keys.join(", ") : "nothing"})`,
      ),
    );
  }
  const serialized = JSON.stringify(manifest).toLowerCase();
  for (const forbidden of FORBIDDEN_DEPENDENCY_TEXT) {
    if (serialized.includes(forbidden)) {
      errors.push(
        finding(
          "THM-009",
          "package.json",
          `manifest references a non-standalone product: ${forbidden}`,
        ),
      );
    }
  }
}

function safeThemePath(extensionDir, themePath, errors, label) {
  if (typeof themePath !== "string" || themePath.trim() === "") {
    errors.push(finding("THM-004", "package.json", `theme "${label}" is missing its path`));
    return undefined;
  }
  if (!themePath.startsWith("./")) {
    errors.push(
      finding(
        "THM-004",
        "package.json",
        `theme "${label}" path must start with "./" (found "${themePath}")`,
      ),
    );
    return undefined;
  }
  if (path.isAbsolute(themePath) || themePath.split(/[\\/]+/).includes("..")) {
    errors.push(
      finding("THM-004", "package.json", `theme "${label}" path must stay inside the extension`),
    );
    return undefined;
  }
  const resolved = path.resolve(extensionDir, themePath);
  const relative = path.relative(extensionDir, resolved);
  if (relative.startsWith("..") || path.isAbsolute(relative)) {
    errors.push(finding("THM-004", "package.json", `theme "${label}" path escapes the extension`));
    return undefined;
  }
  if (!existsSync(resolved) || !statSync(resolved).isFile()) {
    errors.push(
      finding(
        "THM-004",
        "package.json",
        `theme "${label}" path does not resolve to a file: ${themePath}`,
      ),
    );
    return undefined;
  }
  return resolved;
}

function safePreviewStylePath(extensionDir, stylePath, errors) {
  if (typeof stylePath !== "string" || stylePath.trim() === "") {
    errors.push(finding("THM-022", "package.json", "Markdown Preview stylesheet path is missing"));
    return undefined;
  }
  if (!stylePath.startsWith("./")) {
    errors.push(
      finding(
        "THM-022",
        "package.json",
        `Markdown Preview stylesheet path must start with "./" (found "${stylePath}")`,
      ),
    );
    return undefined;
  }
  if (path.isAbsolute(stylePath) || stylePath.split(/[\\/]+/).includes("..")) {
    errors.push(
      finding(
        "THM-022",
        "package.json",
        "Markdown Preview stylesheet path must stay inside the extension",
      ),
    );
    return undefined;
  }
  const resolved = path.resolve(extensionDir, stylePath);
  const relative = path.relative(extensionDir, resolved);
  if (relative.startsWith("..") || path.isAbsolute(relative)) {
    errors.push(
      finding("THM-022", "package.json", "Markdown Preview stylesheet path escapes the extension"),
    );
    return undefined;
  }
  if (!existsSync(resolved) || !statSync(resolved).isFile()) {
    errors.push(
      finding(
        "THM-022",
        "package.json",
        `Markdown Preview stylesheet does not resolve to a file: ${stylePath}`,
      ),
    );
    return undefined;
  }
  return resolved;
}

function validatePreviewStyles(manifest, extensionDir, errors) {
  const styles = manifest.contributes?.["markdown.previewStyles"];
  if (!Array.isArray(styles) || styles.length !== 1) {
    errors.push(
      finding(
        "THM-022",
        "package.json",
        'contributes["markdown.previewStyles"] must contain exactly one stylesheet',
      ),
    );
    return [];
  }
  if (styles[0] !== EXPECTED_PREVIEW_STYLE_PATH) {
    errors.push(
      finding(
        "THM-022",
        "package.json",
        `Markdown Preview stylesheet must be "${EXPECTED_PREVIEW_STYLE_PATH}" (found "${styles[0]}")`,
      ),
    );
  }
  const resolved = safePreviewStylePath(extensionDir, styles[0], errors);
  if (!resolved) return [];
  const { text, bom } = readText(resolved);
  if (bom) {
    errors.push(finding("THM-022", styles[0], "Markdown Preview CSS must not start with a BOM"));
  }
  if (text.includes("\r\n")) {
    errors.push(finding("THM-022", styles[0], "Markdown Preview CSS must use LF line endings"));
  }
  if (/@import\b|url\s*\(|@font-face\b/i.test(text)) {
    errors.push(
      finding(
        "THM-022",
        styles[0],
        "Markdown Preview CSS must not import or reference external resources",
      ),
    );
  }
  if (/#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})\b/i.test(text)) {
    errors.push(
      finding(
        "THM-022",
        styles[0],
        "Markdown Preview CSS must consume host theme tokens instead of hard-coded hex colors",
      ),
    );
  }
  if (/!important\b/i.test(text)) {
    errors.push(
      finding(
        "THM-022",
        styles[0],
        "Markdown Preview CSS must not block user markdown.styles overrides with !important",
      ),
    );
  }
  const bodyRule = text.match(/(?:^|})\s*body\s*\{([^}]*)\}/i);
  if (bodyRule && /\b(?:font-family|font-size|line-height)\s*:/i.test(bodyRule[1])) {
    errors.push(
      finding(
        "THM-022",
        styles[0],
        "body must inherit VS Code Markdown Preview font family, size and line height settings",
      ),
    );
  }
  const requiredTokens = [
    "--vscode-editor-background",
    "--vscode-editor-foreground",
    "--vscode-textLink-foreground",
    "--vscode-textLink-activeForeground",
    "--vscode-focusBorder",
    "--vscode-textBlockQuote-background",
    "--vscode-textBlockQuote-border",
    "--vscode-textPreformat-foreground",
    "--vscode-textCodeBlock-background",
    "--vscode-panel-border",
    "--vscode-textSeparator-foreground",
    "--vscode-sideBarSectionHeader-background",
    "--vscode-list-hoverBackground",
    "--vscode-terminal-ansiMagenta",
    "--vscode-terminal-ansiGreen",
    "--vscode-terminal-ansiYellow",
    "--vscode-terminal-ansiBlue",
    "--vscode-terminal-ansiCyan",
    "--vscode-disabledForeground",
    "--vscode-descriptionForeground",
    "--vscode-gitDecoration-addedResourceForeground",
    "--vscode-gitDecoration-deletedResourceForeground",
    "--vscode-contrastBorder",
  ];
  for (const token of requiredTokens) {
    if (!text.includes(token)) {
      errors.push(
        finding("THM-022", styles[0], `Markdown Preview CSS is missing host token ${token}`),
      );
    }
  }
  return [{ path: styles[0], resolved }];
}

function validateContributions(manifest, extensionDir, errors, warnings) {
  const themes = manifest.contributes?.themes;
  if (!Array.isArray(themes) || themes.length === 0) {
    errors.push(finding("THM-004", "package.json", "contributes.themes must be a non-empty array"));
    return [];
  }
  if (themes.length !== 1) {
    errors.push(
      finding(
        "THM-004",
        "package.json",
        `exactly one validated theme is expected (found ${themes.length})`,
      ),
    );
  }
  const labels = new Set();
  const paths = new Set();
  const resolvedThemes = [];
  for (const [index, theme] of themes.entries()) {
    const label = theme?.label;
    if (!isNonEmptyString(label)) {
      errors.push(finding("THM-004", "package.json", `theme #${index + 1} is missing a label`));
      continue;
    }
    if (labels.has(label)) {
      errors.push(finding("THM-004", "package.json", `duplicate theme label "${label}"`));
    }
    labels.add(label);
    if (theme.uiTheme !== EXPECTED_UI_THEME) {
      errors.push(
        finding(
          "THM-004",
          "package.json",
          `theme "${label}" must declare uiTheme "${EXPECTED_UI_THEME}"`,
        ),
      );
    }
    if (label !== EXPECTED_THEME_LABEL) {
      errors.push(
        finding(
          "THM-004",
          "package.json",
          `theme label must be "${EXPECTED_THEME_LABEL}" (found "${label}")`,
        ),
      );
    }
    const resolved = safeThemePath(extensionDir, theme.path, errors, label);
    if (resolved) {
      if (paths.has(resolved)) {
        errors.push(
          finding("THM-004", "package.json", `theme path is declared twice: ${theme.path}`),
        );
      }
      paths.add(resolved);
      resolvedThemes.push({ label, uiTheme: theme.uiTheme, path: theme.path, resolved });
    }
  }
  const themesDir = path.join(extensionDir, "themes");
  if (existsSync(themesDir)) {
    for (const file of readdirSync(themesDir)) {
      if (!file.toLowerCase().endsWith(".json")) continue;
      if (!resolvedThemes.some((theme) => path.basename(theme.resolved) === file)) {
        warnings.push(
          finding("THM-019", `themes/${file}`, "theme JSON file is not referenced by package.json"),
        );
      }
    }
  }
  return resolvedThemes;
}

function validateColors(colors, errors) {
  if (typeof colors !== "object" || colors === null || Array.isArray(colors)) {
    errors.push(finding("THM-006", "theme", "colors must be an object"));
    return 0;
  }
  const entries = Object.entries(colors);
  for (const [key, value] of entries) {
    if (!COLOR_KEY.test(key)) {
      errors.push(finding("THM-006", "theme", `invalid color key "${key}"`));
    }
    if (typeof value !== "string" || !HEX_COLOR.test(value)) {
      errors.push(
        finding(
          "THM-006",
          "theme",
          `color "${key}" must be a hex color (found "${String(value)}")`,
        ),
      );
    }
  }
  for (const key of REQUIRED_COLOR_KEYS) {
    if (!Object.hasOwn(colors, key)) {
      errors.push(finding("THM-030", "theme", `required color token is missing: ${key}`));
    }
  }
  for (const [key, value] of Object.entries(PROVENANCE_COLORS)) {
    if (colors[key] !== value) {
      errors.push(
        finding(
          "THM-020",
          "theme",
          `validated legacy color "${key}" must stay "${value}" (found "${colors[key]}")`,
        ),
      );
    }
  }
  return entries.length;
}

function validateTokenColors(tokenColors, errors) {
  if (!Array.isArray(tokenColors) || tokenColors.length === 0) {
    errors.push(finding("THM-007", "theme", "tokenColors must be a non-empty array"));
    return 0;
  }
  for (const [index, rule] of tokenColors.entries()) {
    const label = `tokenColors[${index}]`;
    if (typeof rule !== "object" || rule === null || Array.isArray(rule)) {
      errors.push(finding("THM-007", "theme", `${label} must be an object`));
      continue;
    }
    const scopes = Array.isArray(rule.scope) ? rule.scope : [rule.scope];
    if (
      scopes.length === 0 ||
      !scopes.every((scope) => typeof scope === "string" && scope.trim() !== "")
    ) {
      errors.push(
        finding("THM-007", "theme", `${label}.scope must be a string or non-empty string array`),
      );
    }
    const settings = rule.settings;
    if (typeof settings !== "object" || settings === null || Array.isArray(settings)) {
      errors.push(finding("THM-007", "theme", `${label}.settings must be an object`));
      continue;
    }
    for (const key of ["foreground", "background"]) {
      if (settings[key] !== undefined && !HEX_COLOR.test(String(settings[key]))) {
        errors.push(finding("THM-007", "theme", `${label}.settings.${key} must be a hex color`));
      }
    }
    if (settings.fontStyle !== undefined && !FONT_STYLE.test(String(settings.fontStyle))) {
      errors.push(
        finding(
          "THM-007",
          "theme",
          `${label}.settings.fontStyle must use italic/bold/underline/strikethrough only`,
        ),
      );
    }
  }
  return tokenColors.length;
}

function validateSemanticTokenColors(semanticTokenColors, errors) {
  if (typeof semanticTokenColors !== "object" || semanticTokenColors === null) {
    errors.push(finding("THM-008", "theme", "semanticTokenColors must be an object"));
    return 0;
  }
  const entries = Object.entries(semanticTokenColors);
  for (const [selector, declaration] of entries) {
    if (!/^[A-Za-z][A-Za-z0-9.]*$/.test(selector)) {
      errors.push(finding("THM-008", "theme", `invalid semantic token selector "${selector}"`));
      continue;
    }
    if (typeof declaration === "string") {
      if (!HEX_COLOR.test(declaration)) {
        errors.push(
          finding("THM-008", "theme", `semantic token "${selector}" must use a hex color`),
        );
      }
      continue;
    }
    if (typeof declaration !== "object" || declaration === null || Array.isArray(declaration)) {
      errors.push(finding("THM-008", "theme", `semantic token "${selector}" has an invalid style`));
      continue;
    }
    for (const key of ["foreground", "background"]) {
      if (declaration[key] !== undefined && !HEX_COLOR.test(String(declaration[key]))) {
        errors.push(
          finding("THM-008", "theme", `semantic token "${selector}".${key} must be a hex color`),
        );
      }
    }
    for (const key of ["bold", "italic", "underline", "strikethrough"]) {
      if (declaration[key] !== undefined && typeof declaration[key] !== "boolean") {
        errors.push(
          finding("THM-008", "theme", `semantic token "${selector}".${key} must be a boolean`),
        );
      }
    }
  }
  return entries.length;
}

function validateThemeJson(theme, errors) {
  const facts = {
    name: theme?.name,
    type: theme?.type,
    colorCount: 0,
    tokenRuleCount: 0,
    semanticTokenCount: 0,
  };
  if (isNonEmptyString(theme.name) === false) {
    errors.push(finding("THM-005", "theme", "theme name is required"));
  }
  if (theme.name !== EXPECTED_THEME_LABEL) {
    errors.push(
      finding(
        "THM-005",
        "theme",
        `theme name must be "${EXPECTED_THEME_LABEL}" (found "${theme.name}")`,
      ),
    );
  }
  if (theme.type !== EXPECTED_THEME_TYPE) {
    errors.push(
      finding(
        "THM-005",
        "theme",
        `theme type must be "${EXPECTED_THEME_TYPE}" (found "${theme.type}")`,
      ),
    );
  }
  if (theme.semanticHighlighting !== true) {
    errors.push(finding("THM-005", "theme", "semanticHighlighting must be true"));
  }
  facts.colorCount = validateColors(theme.colors, errors);
  facts.tokenRuleCount = validateTokenColors(theme.tokenColors, errors);
  facts.semanticTokenCount = validateSemanticTokenColors(theme.semanticTokenColors, errors);
  return facts;
}

function validateProvenance(theme, legacy, errors) {
  if (!legacy) return { legacyColorCount: 0 };
  if (legacy.name !== theme.name) {
    errors.push(
      finding("THM-020", "legacy", `legacy theme name "${legacy.name}" was not preserved`),
    );
  }
  if (legacy.type !== theme.type) {
    errors.push(
      finding("THM-020", "legacy", `legacy theme type "${legacy.type}" was not preserved`),
    );
  }
  if (legacy.semanticHighlighting !== theme.semanticHighlighting) {
    errors.push(
      finding("THM-020", "legacy", "legacy semanticHighlighting setting was not preserved"),
    );
  }
  const legacyColors = legacy.colors ?? {};
  const currentColors = theme.colors ?? {};
  for (const [key, value] of Object.entries(legacyColors)) {
    if (!Object.hasOwn(currentColors, key)) {
      errors.push(finding("THM-020", "theme", `legacy color token was dropped: ${key}`));
      continue;
    }
    const expected = APPROVED_LEGACY_COLOR_OVERRIDES[key] ?? value;
    if (currentColors[key] !== expected) {
      errors.push(
        finding(
          "THM-020",
          "theme",
          `legacy color "${key}" must be "${expected}" after approved contrast remediation (found "${currentColors[key]}")`,
        ),
      );
    }
  }
  for (const [key, value] of Object.entries(APPROVED_ADAPTED_COLOR_OVERRIDES)) {
    if (currentColors[key] !== value) {
      errors.push(
        finding(
          "THM-020",
          "theme",
          `adapted color "${key}" must be "${value}" after contrast remediation`,
        ),
      );
    }
  }
  const added = Object.keys(currentColors).filter((key) => !Object.hasOwn(legacyColors, key));
  const expectedAdded = [...ADAPTED_COLOR_KEYS, ...BRIGHT_ANSI_COLOR_KEYS].sort();
  const actualAdded = [...added].sort();
  if (JSON.stringify(actualAdded) !== JSON.stringify(expectedAdded)) {
    errors.push(
      finding(
        "THM-021",
        "theme",
        `added color tokens must equal the documented Preview ADAPT + Bright ANSI set; expected [${expectedAdded.join(", ")}], found [${actualAdded.join(", ")}]`,
      ),
    );
  }
  const expectedTokenColors = JSON.parse(JSON.stringify(legacy.tokenColors));
  for (const rule of expectedTokenColors) {
    const scopes = Array.isArray(rule.scope) ? rule.scope : [rule.scope];
    for (const [scope, foreground] of Object.entries(APPROVED_LEGACY_TOKEN_OVERRIDES)) {
      if (scopes.includes(scope)) rule.settings.foreground = foreground;
    }
  }
  if (JSON.stringify(expectedTokenColors) !== JSON.stringify(theme.tokenColors)) {
    errors.push(
      finding(
        "THM-020",
        "theme",
        "legacy tokenColors changed outside approved contrast overrides or were reordered",
      ),
    );
  }
  const expectedSemantic = JSON.parse(JSON.stringify(legacy.semanticTokenColors));
  for (const [selector, foreground] of Object.entries(APPROVED_LEGACY_SEMANTIC_OVERRIDES)) {
    if (selector === "comment" && typeof expectedSemantic.comment === "object") {
      expectedSemantic.comment.foreground = foreground;
    } else {
      expectedSemantic[selector] = foreground;
    }
  }
  if (JSON.stringify(expectedSemantic) !== JSON.stringify(theme.semanticTokenColors)) {
    errors.push(
      finding(
        "THM-020",
        "theme",
        "legacy semanticTokenColors changed outside approved contrast overrides",
      ),
    );
  }
  return { legacyColorCount: Object.keys(legacyColors).length };
}

function validateFileIntegrity(extensionDir, themeResolved, errors) {
  const themeRead = readText(themeResolved);
  if (themeRead.bom) {
    errors.push(
      finding("THM-010", path.basename(themeResolved), "theme JSON must not start with a BOM"),
    );
  }
  if (themeRead.text.includes("\r\n")) {
    errors.push(
      finding("THM-010", path.basename(themeResolved), "theme JSON must use LF line endings"),
    );
  }
  if (/https?:\/\//i.test(themeRead.text) || /url\(\s*["']?https?:/i.test(themeRead.text)) {
    errors.push(
      finding(
        "THM-010",
        path.basename(themeResolved),
        "theme JSON must not reference network resources",
      ),
    );
  }
  const ignorePath = path.join(extensionDir, ".vscodeignore");
  if (!existsSync(ignorePath)) {
    errors.push(finding("THM-019", ".vscodeignore", "packaging ignore file is required"));
  } else {
    const ignore = readFileSync(ignorePath, "utf8");
    if (!/^evidence\/\*\*$/m.test(ignore)) {
      errors.push(
        finding("THM-019", ".vscodeignore", "evidence/** must be excluded from the VSIX"),
      );
    }
  }
  const readmePath = path.join(extensionDir, "README.md");
  if (!existsSync(readmePath)) {
    errors.push(
      finding("THM-019", "README.md", "README.md is required for the packaged extension"),
    );
  }
}

/**
 * Validate the theme extension.
 * @param {{root?: string, extensionRel?: string, legacyRel?: string|null}} [options]
 */
export function validateThemeExtension(options = {}) {
  const root = path.resolve(options.root ?? DEFAULT_ROOT);
  const extensionRel = options.extensionRel ?? THEME_EXTENSION_REL;
  const extensionDir = path.join(root, extensionRel);
  const errors = [];
  const warnings = [];
  const facts = { root, extensionRel, extensionId: EXPECTED_EXTENSION_ID };

  if (!existsSync(extensionDir) || !statSync(extensionDir).isDirectory()) {
    errors.push(finding("THM-001", extensionRel, "theme extension directory is missing"));
    return { check: "theme-vscode", ok: false, errors, warnings, facts };
  }

  const manifestRead = readJson(path.join(extensionDir, "package.json"));
  if (manifestRead.error || typeof manifestRead.value !== "object" || manifestRead.value === null) {
    errors.push(
      finding("THM-001", "package.json", manifestRead.error ?? "manifest must be a JSON object"),
    );
    return { check: "theme-vscode", ok: false, errors, warnings, facts };
  }
  const manifest = manifestRead.value;
  facts.version = manifest.version;
  facts.themeLabels = [];

  validateManifestIdentity(manifest, errors);
  validateEngines(manifest, errors);
  validateIndependence(manifest, errors);

  const themes = validateContributions(manifest, extensionDir, errors, warnings);
  facts.themeLabels = themes.map((theme) => theme.label);
  const previewStyles = validatePreviewStyles(manifest, extensionDir, errors);
  facts.previewStylePaths = previewStyles.map((style) => style.path);

  if (themes.length === 1) {
    const themeRead = readJson(themes[0].resolved);
    if (themeRead.error || typeof themeRead.value !== "object" || themeRead.value === null) {
      errors.push(
        finding("THM-005", themes[0].path, themeRead.error ?? "theme JSON must be an object"),
      );
    } else {
      const themeFacts = validateThemeJson(themeRead.value, errors);
      facts.themePath = themes[0].path;
      facts.colorCount = themeFacts.colorCount;
      facts.tokenRuleCount = themeFacts.tokenRuleCount;
      facts.semanticTokenCount = themeFacts.semanticTokenCount;

      const legacyRel = options.legacyRel === undefined ? LEGACY_THEME_REL : options.legacyRel;
      let legacy;
      if (!legacyRel) {
        errors.push(finding("THM-020", "legacy", "legacy provenance fixture may not be skipped"));
      } else {
        const legacyAbs = path.join(root, legacyRel);
        if (!existsSync(legacyAbs)) {
          errors.push(finding("THM-020", legacyRel, "legacy provenance fixture is missing"));
        } else {
          const legacyBytes = readFileSync(legacyAbs);
          const legacySha256 = createHash("sha256").update(legacyBytes).digest("hex");
          if (legacySha256 !== LEGACY_THEME_SHA256) {
            errors.push(
              finding(
                "THM-020",
                legacyRel,
                `legacy fixture drift: sha256 must be ${LEGACY_THEME_SHA256} (found ${legacySha256})`,
              ),
            );
          }
          const legacyRead = readJson(legacyAbs);
          if (legacyRead.error) {
            errors.push(
              finding(
                "THM-020",
                legacyRel,
                `legacy theme fixture is unreadable: ${legacyRead.error}`,
              ),
            );
          } else {
            legacy = legacyRead.value;
          }
        }
      }
      const provenance = validateProvenance(themeRead.value, legacy, errors);
      facts.legacyColorCount = provenance.legacyColorCount;
      facts.legacyThemeBlob = LEGACY_THEME_BLOB;
      facts.legacyThemeSha256 = LEGACY_THEME_SHA256;
      facts.adaptedColorKeys = [...ADAPTED_COLOR_KEYS];
      facts.brightAnsiColorKeys = [...BRIGHT_ANSI_COLOR_KEYS];
      facts.approvedLegacyColorOverrides = { ...APPROVED_LEGACY_COLOR_OVERRIDES };
      facts.approvedAdaptedColorOverrides = { ...APPROVED_ADAPTED_COLOR_OVERRIDES };
      validateFileIntegrity(extensionDir, themes[0].resolved, errors);
    }
  }

  return { check: "theme-vscode", ok: errors.length === 0, errors, warnings, facts };
}

function parseArgs(argv) {
  const options = { root: DEFAULT_ROOT, json: false, quiet: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--root") {
      const value = argv[index + 1];
      if (!value) throw new Error("--root requires a directory");
      options.root = path.resolve(value);
      index += 1;
    } else if (arg === "--json") {
      options.json = true;
    } else if (arg === "--quiet") {
      options.quiet = true;
    } else if (arg === "--help" || arg === "-h") {
      options.help = true;
    } else {
      throw new Error(`unknown argument: ${arg}`);
    }
  }
  return options;
}

function runCli() {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    console.error(USAGE);
    return 2;
  }
  if (options.help) {
    console.log(USAGE);
    return 0;
  }
  const report = validateThemeExtension({ root: options.root });
  if (options.json) {
    console.log(JSON.stringify(report, null, 2));
  } else if (!options.quiet) {
    console.log(`theme-vscode: ${report.ok ? "PASS" : "FAIL"}`);
    console.log(
      `  theme=${EXPECTED_THEME_LABEL} colors=${report.facts.colorCount ?? 0} tokenRules=${report.facts.tokenRuleCount ?? 0} semanticTokens=${report.facts.semanticTokenCount ?? 0}`,
    );
    for (const error of report.errors) {
      console.error(`  ERROR ${error.code} ${error.file}: ${error.message}`);
    }
    for (const warning of report.warnings) {
      console.warn(`  WARN  ${warning.code} ${warning.file}: ${warning.message}`);
    }
  }
  return report.ok ? 0 : 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = runCli();
}
