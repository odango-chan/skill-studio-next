import assert from "node:assert/strict";
import {
  copyFileSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  ADAPTED_COLOR_KEYS,
  APPROVED_ADAPTED_COLOR_OVERRIDES,
  APPROVED_LEGACY_COLOR_OVERRIDES,
  APPROVED_LEGACY_SEMANTIC_OVERRIDES,
  APPROVED_LEGACY_TOKEN_OVERRIDES,
  BRIGHT_ANSI_COLOR_KEYS,
  EXPECTED_EXTENSION_ID,
  EXPECTED_PREVIEW_STYLE_PATH,
  EXPECTED_THEME_LABEL,
  LEGACY_THEME_SHA256,
  PROVENANCE_COLORS,
  THEME_EXTENSION_REL,
  validateThemeExtension,
} from "../../scripts/theme-vscode/validate-theme.mjs";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const SOURCE_EXTENSION = path.join(REPO_ROOT, THEME_EXTENSION_REL);
const LEGACY_FIXTURE = path.join(
  REPO_ROOT,
  "tests/theme-vscode/fixtures/legacy-skill-studio-light-color-theme.json",
);
const PREVIEW_STYLE_REL = "styles/markdown-preview.css";

/** Copy the real extension and the legacy fixture into an isolated temp repo. */
function tempRepo(t) {
  const root = mkdtempSync(path.join(tmpdir(), "ssn-theme-check-"));
  mkdirSync(path.join(root, "extensions"), { recursive: true });
  cpSync(SOURCE_EXTENSION, path.join(root, THEME_EXTENSION_REL), { recursive: true });
  const fixtureDir = path.join(root, "tests/theme-vscode/fixtures");
  mkdirSync(fixtureDir, { recursive: true });
  copyFileSync(LEGACY_FIXTURE, path.join(fixtureDir, "legacy-skill-studio-light-color-theme.json"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const extensionDir = path.join(root, THEME_EXTENSION_REL);
  return { root, extensionDir };
}

function readJson(file) {
  return JSON.parse(readFileSync(file, "utf8"));
}

function writeJson(file, value) {
  writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

function mutateManifest(extensionDir, mutate) {
  const file = path.join(extensionDir, "package.json");
  const manifest = readJson(file);
  mutate(manifest);
  writeJson(file, manifest);
}

function mutateTheme(extensionDir, mutate) {
  const file = path.join(extensionDir, "themes/skill-studio-light-color-theme.json");
  const theme = readJson(file);
  mutate(theme);
  writeJson(file, theme);
}

function mutatePreviewStyle(extensionDir, mutate) {
  const file = path.join(extensionDir, PREVIEW_STYLE_REL);
  writeFileSync(file, mutate(readFileSync(file, "utf8")), "utf8");
}

function codes(report) {
  return report.errors.map((error) => error.code);
}

function hasError(report, code, fragment) {
  return report.errors.some(
    (error) => error.code === code && (!fragment || error.message.includes(fragment)),
  );
}

test("delivers one standalone, code-free VS Code theme", () => {
  const report = validateThemeExtension({ root: REPO_ROOT });
  assert.equal(report.ok, true, JSON.stringify(report.errors, null, 2));
  assert.deepEqual(codes(report), []);
  assert.equal(report.facts.extensionId, EXPECTED_EXTENSION_ID);
  assert.equal(report.facts.version, "0.1.7");
  assert.deepEqual(report.facts.themeLabels, [EXPECTED_THEME_LABEL]);
  assert.equal(report.facts.themePath, "./themes/skill-studio-light-color-theme.json");
  assert.deepEqual(report.facts.previewStylePaths, [EXPECTED_PREVIEW_STYLE_PATH]);
  assert.equal(report.facts.colorCount, 149);
  assert.equal(report.facts.tokenRuleCount, 16);
  assert.equal(report.facts.semanticTokenCount, 26);
  assert.equal(report.facts.legacyColorCount, 134);
  assert.equal(report.facts.legacyThemeSha256, LEGACY_THEME_SHA256);
  assert.deepEqual(report.facts.adaptedColorKeys, [...ADAPTED_COLOR_KEYS]);
  assert.deepEqual(report.facts.brightAnsiColorKeys, [...BRIGHT_ANSI_COLOR_KEYS]);
  assert.deepEqual(report.facts.approvedLegacyColorOverrides, {
    ...APPROVED_LEGACY_COLOR_OVERRIDES,
  });
  assert.deepEqual(report.facts.approvedAdaptedColorOverrides, {
    ...APPROVED_ADAPTED_COLOR_OVERRIDES,
  });
});

test("declares a static native Markdown Preview stylesheet that follows host tokens", () => {
  const manifest = readJson(path.join(SOURCE_EXTENSION, "package.json"));
  assert.deepEqual(manifest.contributes["markdown.previewStyles"], [EXPECTED_PREVIEW_STYLE_PATH]);
  const css = readFileSync(path.join(SOURCE_EXTENSION, PREVIEW_STYLE_REL), "utf8");
  assert.match(css, /--vscode-editor-background/);
  assert.match(css, /--vscode-textLink-foreground/);
  assert.match(css, /--vscode-textBlockQuote-background/);
  assert.match(css, /--vscode-textCodeBlock-background/);
  assert.match(css, /--vscode-list-hoverBackground/);
  const primaryHeadingRule = css.match(/h1,\s*h2\s*\{([^}]*)\}/)?.[1] ?? "";
  assert.match(
    primaryHeadingRule,
    /color:\s*var\(--vscode-textLink-foreground/,
    "H1/H2 must use the active theme's accent token rather than editor foreground",
  );
  const headingBaseRule = css.match(/h1,\s*h2,\s*h3,\s*h4,\s*h5,\s*h6\s*\{([^}]*)\}/)?.[1] ?? "";
  assert.match(headingBaseRule, /color:\s*var\(--vscode-editor-foreground/);
  const h3Rule = css.match(/h3\s*\{([^}]*)\}/)?.[1] ?? "";
  assert.match(h3Rule, /border-left:\s*2px solid var\(--vscode-focusBorder/);
  const tableHeaderRule =
    css.match(/table:not\(\.frontmatter\)\s+thead th\s*\{([^}]*)\}/)?.[1] ?? "";
  assert.match(
    tableHeaderRule,
    /background-color:\s*var\(--vscode-sideBarSectionHeader-background/,
  );
  assert.match(
    tableHeaderRule,
    /color-mix\(\s*in srgb,\s*var\(--vscode-focusBorder\) 6%,\s*var\(--vscode-agentsChatInput-background, var\(--vscode-input-background, var\(--vscode-editor-background\)\)\)\s*\)/,
    "Table header must match the native chat information notice tint",
  );
  assert.doesNotMatch(tableHeaderRule, /--vscode-textLink-foreground/);
  assert.match(css, /@media\s*\(forced-colors:\s*active\)/);
  const previewSyntaxTokens = [
    "--vscode-terminal-ansiMagenta",
    "--vscode-terminal-ansiGreen",
    "--vscode-terminal-ansiYellow",
    "--vscode-terminal-ansiBlue",
    "--vscode-terminal-ansiCyan",
    "--vscode-disabledForeground",
    "--vscode-descriptionForeground",
    "--vscode-gitDecoration-addedResourceForeground",
    "--vscode-gitDecoration-deletedResourceForeground",
  ];
  for (const token of previewSyntaxTokens) {
    assert.ok(css.includes(token), `Preview syntax mapping must consume ${token}`);
  }
  for (const scope of [
    ".hljs-keyword",
    ".hljs-string",
    ".hljs-number",
    ".hljs-type",
    ".hljs-comment",
    ".hljs-attr",
  ]) {
    assert.ok(css.includes(scope), `Preview syntax mapping must cover ${scope}`);
  }
  const previewFixture = readFileSync(
    path.join(REPO_ROOT, "tests/fixtures/theme-vscode-demo/skill.md"),
    "utf8",
  );
  assert.ok(previewFixture.includes("```yaml"));
  assert.ok(previewFixture.includes("```python"));
  const tableRule = css.match(/table:not\(\.frontmatter\)\s*\{([^}]*)\}/)?.[1] ?? "";
  assert.match(tableRule, /display:\s*grid/);
  assert.match(
    tableRule,
    /grid-template-columns:\s*repeat\(var\(--md-table-column-count\),\s*minmax\(84px,\s*auto\)\)/,
  );
  assert.match(tableRule, /width:\s*100%/);
  assert.match(tableRule, /overflow-x:\s*auto/);
  assert.match(css, /grid-template-columns:\s*subgrid/);
  assert.match(css, /grid-column:\s*1\s*\/\s*-1/);
  assert.match(tableRule, /--md-table-column-count:\s*1/);
  assert.match(css, /--md-table-column-count:\s*2/);
  assert.match(css, /--md-table-column-count:\s*8/);
  assert.doesNotMatch(
    css,
    /max-width:\s*(28|36)ch|table-layout:\s*fixed|width:\s*16%|width:\s*112px/,
  );
  assert.ok(
    previewFixture.includes("是否支持 h2c"),
    "Preview must exercise a compact middle column",
  );
  assert.ok(
    previewFixture.includes("Status in first column"),
    "Preview must exercise a compact first column",
  );
  assert.doesNotMatch(css, /#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})\b/i);
  assert.doesNotMatch(css, /@import\b|url\s*\(|@font-face\b|!important\b/i);
  assert.doesNotMatch(css, /(?:^|})\s*body\s*\{[^}]*\b(?:font-family|font-size|line-height)\s*:/i);
});

test("preserves legacy theme structure with explicit evidence-backed contrast overrides", () => {
  const report = validateThemeExtension({ root: REPO_ROOT });
  assert.equal(report.ok, true, JSON.stringify(report.errors, null, 2));
  const theme = readJson(path.join(SOURCE_EXTENSION, "themes/skill-studio-light-color-theme.json"));
  for (const [key, value] of Object.entries(PROVENANCE_COLORS)) {
    assert.equal(theme.colors[key], value, key);
  }
  const legacy = readJson(LEGACY_FIXTURE);
  for (const [key, value] of Object.entries(legacy.colors)) {
    assert.equal(theme.colors[key], APPROVED_LEGACY_COLOR_OVERRIDES[key] ?? value, key);
  }
  for (const [key, value] of Object.entries(APPROVED_ADAPTED_COLOR_OVERRIDES)) {
    assert.equal(theme.colors[key], value, key);
  }
  const added = Object.keys(theme.colors).filter((key) => !(key in legacy.colors));
  assert.deepEqual(added.sort(), [...ADAPTED_COLOR_KEYS, ...BRIGHT_ANSI_COLOR_KEYS].sort());
  assert.equal(theme.semanticHighlighting, true);

  const expectedTokenColors = JSON.parse(JSON.stringify(legacy.tokenColors));
  for (const rule of expectedTokenColors) {
    const scopes = Array.isArray(rule.scope) ? rule.scope : [rule.scope];
    for (const [scope, foreground] of Object.entries(APPROVED_LEGACY_TOKEN_OVERRIDES)) {
      if (scopes.includes(scope)) rule.settings.foreground = foreground;
    }
  }
  assert.deepEqual(theme.tokenColors, expectedTokenColors);

  const expectedSemantic = JSON.parse(JSON.stringify(legacy.semanticTokenColors));
  for (const [selector, foreground] of Object.entries(APPROVED_LEGACY_SEMANTIC_OVERRIDES)) {
    if (selector === "comment" && typeof expectedSemantic.comment === "object") {
      expectedSemantic.comment.foreground = foreground;
    } else {
      expectedSemantic[selector] = foreground;
    }
  }
  assert.deepEqual(theme.semanticTokenColors, expectedSemantic);
});

function relativeLuminance(hex) {
  const channels = [1, 3, 5].map((index) => Number.parseInt(hex.slice(index, index + 2), 16) / 255);
  const linear = channels.map((value) =>
    value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4,
  );
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
}

function contrastRatio(foreground, background) {
  const values = [relativeLuminance(foreground), relativeLuminance(background)].sort(
    (a, b) => b - a,
  );
  return (values[0] + 0.05) / (values[1] + 0.05);
}

test("remediated Light UI text, focus, syntax and all 16 ANSI roles meet role thresholds", () => {
  const theme = readJson(path.join(SOURCE_EXTENSION, "themes/skill-studio-light-color-theme.json"));
  const colors = theme.colors;
  const textPairs = [
    ["editorLineNumber.foreground", "editor.background"],
    ["tab.inactiveForeground", "tab.inactiveBackground"],
    ["breadcrumb.foreground", "breadcrumb.background"],
    ["descriptionForeground", "editor.background"],
    ["input.placeholderForeground", "input.background"],
    ["sideBarSectionHeader.foreground", "sideBarSectionHeader.background"],
    ["panelTitle.inactiveForeground", "panel.background"],
    ["textLink.activeForeground", "editor.background"],
  ];
  for (const [foreground, background] of textPairs) {
    assert.ok(
      contrastRatio(colors[foreground], colors[background]) >= 4.5,
      `${foreground} must meet 4.5:1`,
    );
  }
  assert.ok(
    contrastRatio(colors["activityBar.inactiveForeground"], colors["activityBar.background"]) >= 3,
  );
  assert.ok(contrastRatio(colors.focusBorder, colors["editor.background"]) >= 3);

  const tokenForeground = (scope) =>
    theme.tokenColors.find((entry) =>
      (Array.isArray(entry.scope) ? entry.scope : [entry.scope]).includes(scope),
    ).settings.foreground;
  for (const scope of ["comment", "punctuation", "entity.name.type"]) {
    assert.ok(contrastRatio(tokenForeground(scope), colors["editor.background"]) >= 4.5, scope);
  }
  for (const selector of ["comment", "namespace", "type", "class", "property"]) {
    const declaration = theme.semanticTokenColors[selector];
    const foreground = typeof declaration === "string" ? declaration : declaration.foreground;
    assert.ok(contrastRatio(foreground, colors["editor.background"]) >= 4.5, selector);
  }
  const ansiKeys = [
    "terminal.ansiBlack",
    "terminal.ansiRed",
    "terminal.ansiGreen",
    "terminal.ansiYellow",
    "terminal.ansiBlue",
    "terminal.ansiMagenta",
    "terminal.ansiCyan",
    "terminal.ansiWhite",
    ...BRIGHT_ANSI_COLOR_KEYS,
  ];
  for (const key of ansiKeys) {
    assert.ok(contrastRatio(colors[key], colors["terminal.background"]) >= 4.5, key);
  }
});

test("fails when the manifest references a missing theme JSON", (t) => {
  const { root, extensionDir } = tempRepo(t);
  mutateManifest(extensionDir, (manifest) => {
    manifest.contributes.themes[0].path = "./themes/missing-theme.json";
  });
  const report = validateThemeExtension({ root });
  assert.equal(report.ok, false);
  assert.ok(hasError(report, "THM-004", "does not resolve to a file"));
});

test("fails when a theme path tries to escape the extension", (t) => {
  const { root, extensionDir } = tempRepo(t);
  mutateManifest(extensionDir, (manifest) => {
    manifest.contributes.themes[0].path = "./themes/../outside.json";
  });
  const report = validateThemeExtension({ root });
  assert.equal(report.ok, false);
  assert.ok(hasError(report, "THM-004", "must stay inside the extension"));
});

test("fails when the theme label or uiTheme drifts", (t) => {
  const { root, extensionDir } = tempRepo(t);
  mutateManifest(extensionDir, (manifest) => {
    manifest.contributes.themes[0].label = "SKILL Studio Dark";
    manifest.contributes.themes[0].uiTheme = "vs-dark";
  });
  const report = validateThemeExtension({ root });
  assert.equal(report.ok, false);
  assert.ok(hasError(report, "THM-004", "theme label must be"));
  assert.ok(hasError(report, "THM-004", 'uiTheme "vs"'));
});

test("fails when the theme contribution is removed", (t) => {
  const { root, extensionDir } = tempRepo(t);
  mutateManifest(extensionDir, (manifest) => {
    delete manifest.contributes;
  });
  const report = validateThemeExtension({ root });
  assert.equal(report.ok, false);
  assert.ok(hasError(report, "THM-004", "contributes.themes"));
  assert.ok(hasError(report, "THM-009", 'only "themes" and "markdown.previewStyles"'));
});

test("fails when an activation entry or runtime dependency is added", (t) => {
  const { root, extensionDir } = tempRepo(t);
  mutateManifest(extensionDir, (manifest) => {
    manifest.main = "./dist/extension.js";
    manifest.activationEvents = ["onStartupFinished"];
    manifest.dependencies = { "dsh-theme": "1.0.0" };
  });
  const report = validateThemeExtension({ root });
  assert.equal(report.ok, false);
  assert.ok(hasError(report, "THM-009", '"main"'));
  assert.ok(hasError(report, "THM-009", '"activationEvents"'));
  assert.ok(hasError(report, "THM-009", '"dependencies"'));
  assert.ok(hasError(report, "THM-009", "dsh-theme"));
});

test("fails when the Markdown Preview stylesheet is missing", (t) => {
  const { root, extensionDir } = tempRepo(t);
  mutateManifest(extensionDir, (manifest) => {
    delete manifest.contributes["markdown.previewStyles"];
  });
  const report = validateThemeExtension({ root });
  assert.equal(report.ok, false);
  assert.ok(hasError(report, "THM-022", 'contributes["markdown.previewStyles"]'));
});

test("fails when the Markdown Preview stylesheet path escapes the extension", (t) => {
  const { root, extensionDir } = tempRepo(t);
  mutateManifest(extensionDir, (manifest) => {
    manifest.contributes["markdown.previewStyles"] = ["./styles/../../outside.css"];
  });
  const report = validateThemeExtension({ root });
  assert.equal(report.ok, false);
  assert.ok(hasError(report, "THM-022", "must stay inside the extension"));
});

test("fails when Preview CSS hard-codes colors or loads external resources", (t) => {
  const { root, extensionDir } = tempRepo(t);
  mutatePreviewStyle(extensionDir, (css) =>
    css.replace(
      "background-color: var(--vscode-editor-background);",
      "background-color: #ffffff; background-image: url(https://example.com/theme.png);",
    ),
  );
  const report = validateThemeExtension({ root });
  assert.equal(report.ok, false);
  assert.ok(hasError(report, "THM-022", "hard-coded hex colors"));
  assert.ok(hasError(report, "THM-022", "external resources"));
});

test("fails when the manifest is not valid JSON", (t) => {
  const { root, extensionDir } = tempRepo(t);
  writeFileSync(path.join(extensionDir, "package.json"), '{ "name": ', "utf8");
  const report = validateThemeExtension({ root });
  assert.equal(report.ok, false);
  assert.ok(hasError(report, "THM-001"));
});

test("fails when the theme JSON is not valid JSON", (t) => {
  const { root, extensionDir } = tempRepo(t);
  writeFileSync(
    path.join(extensionDir, "themes/skill-studio-light-color-theme.json"),
    '{ "name": ',
    "utf8",
  );
  const report = validateThemeExtension({ root });
  assert.equal(report.ok, false);
  assert.ok(hasError(report, "THM-005"));
});

test("fails when a color value is not a valid hex color", (t) => {
  const { root, extensionDir } = tempRepo(t);
  mutateTheme(extensionDir, (theme) => {
    theme.colors["textLink.foreground"] = "#GGGGGG";
  });
  const report = validateThemeExtension({ root });
  assert.equal(report.ok, false);
  assert.ok(hasError(report, "THM-006", "textLink.foreground"));
});

test("fails when a validated legacy color is dropped or changed", (t) => {
  const { root, extensionDir } = tempRepo(t);
  mutateTheme(extensionDir, (theme) => {
    delete theme.colors["terminal.ansiGreen"];
    theme.colors["statusBar.background"] = "#FFFFFF";
  });
  const report = validateThemeExtension({ root });
  assert.equal(report.ok, false);
  assert.ok(hasError(report, "THM-020", "legacy color token was dropped: terminal.ansiGreen"));
  assert.ok(hasError(report, "THM-020", 'legacy color "statusBar.background" must be'));
});

test("fails when an undocumented color token is added", (t) => {
  const { root, extensionDir } = tempRepo(t);
  mutateTheme(extensionDir, (theme) => {
    theme.colors["editor.findMatchBackground"] = "#F9E3A0";
  });
  const report = validateThemeExtension({ root });
  assert.equal(report.ok, false);
  assert.ok(hasError(report, "THM-021", "Preview ADAPT + Bright ANSI set"));
});

test("fails when a syntax token rule or semantic color is changed", (t) => {
  const { root, extensionDir } = tempRepo(t);
  mutateTheme(extensionDir, (theme) => {
    theme.tokenColors.pop();
    theme.semanticTokenColors.function = "#123456";
  });
  const report = validateThemeExtension({ root });
  assert.equal(report.ok, false);
  assert.ok(
    hasError(report, "THM-020", "legacy tokenColors changed outside approved contrast overrides"),
  );
  assert.ok(
    hasError(
      report,
      "THM-020",
      "legacy semanticTokenColors changed outside approved contrast overrides",
    ),
  );
});

test("fails when a syntax token rule uses an invalid foreground", (t) => {
  const { root, extensionDir } = tempRepo(t);
  mutateTheme(extensionDir, (theme) => {
    theme.tokenColors[0].settings.foreground = "blue";
  });
  const report = validateThemeExtension({ root });
  assert.equal(report.ok, false);
  assert.ok(hasError(report, "THM-007", "tokenColors[0].settings.foreground must be a hex color"));
});

test("fails when the theme is not marked as a light theme with semantic highlighting", (t) => {
  const { root, extensionDir } = tempRepo(t);
  mutateTheme(extensionDir, (theme) => {
    theme.type = "dark";
    theme.semanticHighlighting = false;
  });
  const report = validateThemeExtension({ root });
  assert.equal(report.ok, false);
  assert.ok(hasError(report, "THM-005", 'type must be "light"'));
  assert.ok(hasError(report, "THM-005", "semanticHighlighting must be true"));
});

test("fails when the theme references a network resource", (t) => {
  const { root, extensionDir } = tempRepo(t);
  mutateTheme(extensionDir, (theme) => {
    theme.remoteAsset = "https://example.com/theme.png";
  });
  const report = validateThemeExtension({ root });
  assert.equal(report.ok, false);
  assert.ok(hasError(report, "THM-010"));
});

test("fails when the VSIX packaging hygiene files are missing", (t) => {
  const { root, extensionDir } = tempRepo(t);
  rmSync(path.join(extensionDir, "README.md"));
  writeFileSync(path.join(extensionDir, ".vscodeignore"), "*.vsix\n", "utf8");
  const report = validateThemeExtension({ root });
  assert.equal(report.ok, false);
  assert.ok(hasError(report, "THM-019", "README.md"));
  assert.ok(hasError(report, "THM-019", "evidence/**"));
});

test("fails when the legacy provenance fixture is missing", (t) => {
  const { root } = tempRepo(t);
  rmSync(path.join(root, "tests/theme-vscode/fixtures/legacy-skill-studio-light-color-theme.json"));
  const report = validateThemeExtension({ root });
  assert.equal(report.ok, false);
  assert.ok(hasError(report, "THM-020", "legacy provenance fixture is missing"));
});

test("fails when the legacy provenance fixture drifts", (t) => {
  const { root } = tempRepo(t);
  const fixture = path.join(
    root,
    "tests/theme-vscode/fixtures/legacy-skill-studio-light-color-theme.json",
  );
  writeFileSync(fixture, `${readFileSync(fixture, "utf8")}\n`, "utf8");
  const report = validateThemeExtension({ root });
  assert.equal(report.ok, false);
  assert.ok(hasError(report, "THM-020", "legacy fixture drift"));
});
