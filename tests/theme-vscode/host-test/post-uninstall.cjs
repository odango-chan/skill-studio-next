// Real VS Code Extension Host acceptance after the theme VSIX was uninstalled.
// It proves uninstalling the theme does not disturb native theme selection:
// the theme contribution is gone and a built-in theme still applies normally.
const assert = require("node:assert/strict");
const vscode = require("vscode");

const EXTENSION_ID = "odango-chan.skill-studio-theme";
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

exports.run = async function run() {
  assert.equal(
    vscode.extensions.getExtension(EXTENSION_ID),
    undefined,
    "an uninstalled theme extension must not remain discoverable",
  );

  const configuration = vscode.workspace.getConfiguration();
  try {
    await configuration.update(
      "workbench.colorTheme",
      DARK_THEME,
      vscode.ConfigurationTarget.Global,
    );
    await waitFor(
      () => vscode.window.activeColorTheme.kind === vscode.ColorThemeKind.Dark,
      15000,
      `${DARK_THEME} to remain selectable after the theme extension is removed`,
    );
    assert.equal(
      configuration.inspect("workbench.colorTheme")?.globalValue,
      DARK_THEME,
      "native theme selection must still work after uninstall",
    );
  } finally {
    await configuration.update(
      "workbench.colorTheme",
      undefined,
      vscode.ConfigurationTarget.Global,
    );
  }
};
