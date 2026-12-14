// Evidence-only VS Code extension installed into the isolated capture profile.
// It drives real native UI states for theme screenshots and is never shipped as
// a SKILL Studio product. It reads its control directory and workspace path from
// THEME_CAPTURE_CONTROL_DIR / THEME_CAPTURE_WORKSPACE and hands each state to
// capture-evidence.ps1 through ready/done marker files.
const fs = require("node:fs");
const path = require("node:path");
const vscode = require("vscode");

const CONTROL_DIR = process.env.THEME_CAPTURE_CONTROL_DIR;
const WORKSPACE_DIR = process.env.THEME_CAPTURE_WORKSPACE;

function sleep(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function waitForFile(file, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve, reject) => {
    const tick = () => {
      if (fs.existsSync(file)) {
        resolve();
        return;
      }
      if (Date.now() > deadline) {
        reject(new Error(`timed out waiting for ${file}`));
        return;
      }
      setTimeout(tick, 100);
    };
    tick();
  });
}

async function captureState(name) {
  await vscode.commands.executeCommand("notifications.clearAll").catch(() => {});
  fs.writeFileSync(path.join(CONTROL_DIR, `${name}.ready`), "ready", "utf8");
  await waitForFile(path.join(CONTROL_DIR, `${name}.done`), 120000);
}

async function openFile(relativePath) {
  const document = await vscode.workspace.openTextDocument(
    vscode.Uri.file(path.join(WORKSPACE_DIR, relativePath)),
  );
  const editor = await vscode.window.showTextDocument(document, { preview: false });
  await sleep(400);
  return editor;
}

async function waitForColorTheme(kind, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (vscode.window.activeColorTheme.kind === kind) return;
    await sleep(100);
  }
  throw new Error(`timed out waiting for color theme kind ${kind}`);
}

async function ensureStatusBarVisible() {
  const configuration = vscode.workspace.getConfiguration();
  if (configuration.get("workbench.statusBar.visible") === false) {
    await vscode.commands.executeCommand("workbench.action.toggleStatusbarVisibility");
    await sleep(500);
  }
}

async function capture() {
  fs.mkdirSync(CONTROL_DIR, { recursive: true });
  const configuration = vscode.workspace.getConfiguration();
  fs.writeFileSync(
    path.join(CONTROL_DIR, "environment.json"),
    JSON.stringify(
      {
        statusBarVisible: configuration.get("workbench.statusBar.visible"),
        colorTheme: configuration.get("workbench.colorTheme"),
        activeColorThemeKind: vscode.window.activeColorTheme.kind,
        uiKind: vscode.env.uiKind,
        workspaceFolders: vscode.workspace.workspaceFolders?.map((folder) => folder.name) ?? [],
      },
      null,
      2,
    ),
    "utf8",
  );

  // Let the workbench finish restoring before the first capture.
  await sleep(4000);
  await ensureStatusBarVisible();

  // 01: YAML syntax colors, current line highlight and an active selection.
  const yamlEditor = await openFile("procedure.yaml");
  // End column beyond the line end so the last selected line highlights the
  // empty editor width; that area allows a clean selection-color pixel sample.
  const selection = new vscode.Selection(0, 0, 4, 200);
  yamlEditor.selection = selection;
  yamlEditor.revealRange(selection, vscode.TextEditorRevealType.InCenter);
  await sleep(600);
  await captureState("01-editor-yaml-selection-light");

  // 02: Python syntax colors and semantic highlighting.
  await openFile("runner.py");
  await sleep(800);
  await captureState("02-editor-python-syntax-light");

  // 03: built-in Markdown preview beside its source (native renderer only).
  const markdownEditor = await openFile("skill.md");
  await vscode.commands.executeCommand("markdown.showPreviewToSide", markdownEditor.document.uri);
  await sleep(3000);
  await captureState("03-markdown-preview-light");

  // 04: native "Preferences: Color Theme" picker (contributes.themes list).
  // The command resolves only after the quick pick closes, so do not await it.
  void vscode.commands.executeCommand("workbench.action.selectTheme");
  await sleep(2200);
  await captureState("04-native-theme-picker");
  await vscode.commands.executeCommand("workbench.action.closeQuickOpen");
  await sleep(600);

  // 05: JSON error and settings-schema warning in the native Problems panel.
  await openFile("broken.json");
  await openFile(".vscode/settings.json");
  await sleep(2500);
  await vscode.commands.executeCommand("workbench.actions.view.problems");
  await sleep(1800);
  await captureState("05-problems-error-warning");
  await vscode.commands.executeCommand("workbench.actions.view.problems");
  await sleep(600);

  // 06: editor find widget focus border.
  await openFile("procedure.yaml");
  await vscode.commands.executeCommand("actions.find");
  await sleep(1500);
  await captureState("06-find-widget-focus");
  await vscode.commands.executeCommand("closeFindWidget");
  await sleep(500);

  // 07: switch to a built-in dark theme through the native setting, then back.
  await configuration.update(
    "workbench.colorTheme",
    "Dark 2026",
    vscode.ConfigurationTarget.Global,
  );
  await waitForColorTheme(vscode.ColorThemeKind.Dark, 15000);
  await sleep(1200);
  await captureState("07-built-in-dark-theme-switch");
  await configuration.update(
    "workbench.colorTheme",
    "SKILL Studio Light",
    vscode.ConfigurationTarget.Global,
  );
  await sleep(800);
}

function activate(context) {
  const output = vscode.window.createOutputChannel("Theme Capture Driver");
  context.subscriptions.push(output);
  if (!CONTROL_DIR || !WORKSPACE_DIR) {
    fs.appendFileSync(
      path.join(process.env.TEMP ?? "/tmp", "theme-capture-driver-error.log"),
      "THEME_CAPTURE_CONTROL_DIR and THEME_CAPTURE_WORKSPACE are required\n",
      "utf8",
    );
    return;
  }
  capture()
    .then(() => {
      fs.writeFileSync(path.join(CONTROL_DIR, "driver.done"), "done", "utf8");
    })
    .catch((error) => {
      fs.writeFileSync(
        path.join(CONTROL_DIR, "driver.error"),
        error instanceof Error ? (error.stack ?? error.message) : String(error),
        "utf8",
      );
    });
}

exports.activate = activate;
