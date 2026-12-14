// Real VS Code Extension Host acceptance for the installed theme VSIX.
// This module runs inside the host started by scripts/theme-vscode/verify-vsix-install.mjs.
// It proves that the installed extension is a native, code-free theme
// contribution that VS Code can discover, read and apply as the active theme.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vscode = require("vscode");

const EXTENSION_ID = "odango-chan.skill-studio-theme";
const THEME_LABEL = "SKILL Studio Light";
// VS Code 1.150 ships the "Dark 2026" theme as its default dark theme.
const DARK_THEME = "Dark 2026";

function waitFor(predicate, timeoutMs, description) {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve, reject) => {
    const tick = () => {
      let value;
      try {
        value = predicate();
      } catch (error) {
        reject(error);
        return;
      }
      if (value) {
        resolve(value);
        return;
      }
      if (Date.now() > deadline) {
        reject(new Error(`timed out after ${timeoutMs}ms waiting for ${description}`));
        return;
      }
      setTimeout(tick, 50);
    };
    tick();
  });
}

function selectedTheme(configuration) {
  // In VS Code 1.150 the resolved `workbench.colorTheme` getter can report the
  // built-in default while the user-level setting is the selected theme. Read
  // the real written value from `inspect().globalValue` instead.
  // Limitation: the public API only exposes ColorThemeKind (Light/Dark/HC), not
  // the theme label. Theme identity is additionally evidenced by the native
  // theme picker screenshot and the written setting value; no private API is used.
  return configuration.inspect("workbench.colorTheme")?.globalValue;
}

exports.run = async function run() {
  const extension = vscode.extensions.getExtension(EXTENSION_ID);
  assert.ok(extension, `installed theme extension ${EXTENSION_ID} must be discoverable`);
  assert.equal(
    extension.isActive,
    false,
    "a declarative theme extension must not need an activation entry point",
  );

  const themes = extension.packageJSON.contributes?.themes ?? [];
  assert.equal(themes.length, 1, "the installed VSIX must contribute exactly one theme");
  assert.equal(themes[0].label, THEME_LABEL);
  assert.equal(themes[0].uiTheme, "vs");
  assert.equal(themes[0].path, "./themes/skill-studio-light-color-theme.json");

  const installedThemeFile = path.join(extension.extensionPath, themes[0].path);
  assert.ok(
    fs.existsSync(installedThemeFile),
    "the installed VSIX must contain the theme JSON it declares",
  );
  const theme = JSON.parse(fs.readFileSync(installedThemeFile, "utf8"));
  assert.equal(theme.name, THEME_LABEL);
  assert.equal(theme.type, "light");
  assert.ok(
    Object.keys(theme.colors).length > 100,
    "the installed theme must carry a full palette",
  );
  assert.ok(Array.isArray(theme.tokenColors) && theme.tokenColors.length > 0);
  assert.equal(theme.semanticHighlighting, true);

  const configuration = vscode.workspace.getConfiguration();
  const previousGlobalValue = selectedTheme(configuration);
  try {
    await configuration.update(
      "workbench.colorTheme",
      THEME_LABEL,
      vscode.ConfigurationTarget.Global,
    );
    await waitFor(
      () => vscode.window.activeColorTheme.kind === vscode.ColorThemeKind.Light,
      15000,
      `${THEME_LABEL} to become the active light theme`,
    );
    assert.equal(selectedTheme(configuration), THEME_LABEL);

    await configuration.update(
      "workbench.colorTheme",
      DARK_THEME,
      vscode.ConfigurationTarget.Global,
    );
    await waitFor(
      () => vscode.window.activeColorTheme.kind === vscode.ColorThemeKind.Dark,
      15000,
      `${DARK_THEME} to become the active dark theme`,
    );
    assert.equal(selectedTheme(configuration), DARK_THEME);
  } finally {
    await configuration.update(
      "workbench.colorTheme",
      previousGlobalValue,
      vscode.ConfigurationTarget.Global,
    );
  }
};
