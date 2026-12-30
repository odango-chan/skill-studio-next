// Evidence-only VS Code extension used by the 0.1.6 visual acceptance run.
// It is installed only into an isolated capture profile and is never shipped
// as a SKILL Studio product. All UI is opened through public VS Code commands,
// settings, and extension APIs; no DOM or CSS is injected into the workbench.
const fs = require("node:fs");
const path = require("node:path");
const vscode = require("vscode");

const CONTROL_DIR = process.env.VISUAL_ACCEPTANCE_CONTROL_DIR;
const WORKSPACE_DIR = process.env.VISUAL_ACCEPTANCE_WORKSPACE;
const REQUEST_FILE = CONTROL_DIR ? path.join(CONTROL_DIR, "request.json") : "";
const RESPONSE_PREFIX = CONTROL_DIR ? path.join(CONTROL_DIR, "response-") : "";

let lastRequestId = "";
let notifications = [];
let terminal = undefined;

function sleep(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value, null, 2), "utf8");
}

function resolveWorkspaceFile(relativePath) {
  if (!WORKSPACE_DIR) throw new Error("VISUAL_ACCEPTANCE_WORKSPACE is required");
  if (path.isAbsolute(relativePath)) return relativePath;
  return path.join(WORKSPACE_DIR, relativePath);
}

function targetFor(name) {
  if (name === "workspace") return vscode.ConfigurationTarget.Workspace;
  if (name === "workspaceFolder") return vscode.ConfigurationTarget.WorkspaceFolder;
  return vscode.ConfigurationTarget.Global;
}

async function openFile(relativePath) {
  const document = await vscode.workspace.openTextDocument(
    vscode.Uri.file(resolveWorkspaceFile(relativePath)),
  );
  const editor = await vscode.window.showTextDocument(document, { preview: false });
  await sleep(300);
  return editor;
}

async function openDiff(action) {
  const renderSideBySide = action.sideBySide !== false;
  await vscode.workspace
    .getConfiguration("diffEditor")
    .update("renderSideBySide", renderSideBySide, vscode.ConfigurationTarget.Global);
  const left = vscode.Uri.file(resolveWorkspaceFile(action.left));
  const right = vscode.Uri.file(resolveWorkspaceFile(action.right));
  await vscode.commands.executeCommand(
    "vscode.diff",
    left,
    right,
    action.title || "Visual Acceptance Diff",
    { preview: false },
  );
  await sleep(700);
}

async function openPreview(action) {
  const uri = vscode.Uri.file(resolveWorkspaceFile(action.path));
  if (action.toSide === false) {
    await vscode.commands.executeCommand("markdown.showPreview", uri);
  } else {
    await vscode.commands.executeCommand("markdown.showPreviewToSide", uri);
  }
  await sleep(1200);
}

async function showNotification(action) {
  const message = action.message || "Visual acceptance notification";
  const handlers = {
    info: vscode.window.showInformationMessage,
    warning: vscode.window.showWarningMessage,
    error: vscode.window.showErrorMessage,
  };
  const show = handlers[action.level || "info"];
  if (!show) throw new Error(`unknown notification level: ${action.level}`);
  const promise = show(message, ...(action.buttons || []));
  notifications.push(promise);
  promise.catch(() => {});
  await sleep(250);
}

async function showQuickPick(action) {
  const items = (action.items || []).map((item) =>
    typeof item === "string" ? item : item,
  );
  const options = {
    placeHolder: action.placeholder || "",
    title: action.title || undefined,
    matchOnDescription: true,
    matchOnDetail: true,
    ignoreFocusOut: true,
  };
  const promise = vscode.window.showQuickPick(items, options);
  notifications.push(promise);
  promise.catch(() => {});
  await sleep(200);
}

async function showInputBox(action) {
  const promise = vscode.window.showInputBox({
    prompt: action.prompt || undefined,
    placeHolder: action.placeholder || undefined,
    value: action.value || undefined,
    ignoreFocusOut: true,
  });
  notifications.push(promise);
  promise.catch(() => {});
  await sleep(200);
}

async function ensureTerminal(action) {
  if (!terminal) {
    terminal = vscode.window.createTerminal({ name: action.name || "Visual Acceptance" });
  }
  terminal.show(true);
  if (action.command) {
    terminal.sendText(action.command, true);
    await sleep(900);
  }
  await sleep(400);
}

async function setSelection(action) {
  const editor = vscode.window.activeTextEditor;
  if (!editor) throw new Error("no active text editor for selection");
  const start = new vscode.Position(action.startLine ?? 0, action.startCharacter ?? 0);
  const end = new vscode.Position(action.endLine ?? start.line, action.endCharacter ?? 0);
  const selection = new vscode.Selection(start, end);
  editor.selection = selection;
  editor.revealRange(selection, vscode.TextEditorRevealType.InCenterIfOutsideViewport);
  await sleep(150);
}

async function setCursor(action) {
  const editor = vscode.window.activeTextEditor;
  if (!editor) throw new Error("no active text editor for cursor");
  const position = new vscode.Position(action.line ?? 0, action.character ?? 0);
  editor.selection = new vscode.Selection(position, position);
  await sleep(150);
}

async function revealLine(action) {
  const editor = vscode.window.activeTextEditor;
  if (!editor) throw new Error("no active text editor for reveal");
  const line = Math.max(0, (action.line ?? 1) - 1);
  const range = new vscode.Range(line, 0, line, 0);
  editor.revealRange(range, vscode.TextEditorRevealType.InCenter);
  await sleep(200);
}

async function executeAction(action) {
  switch (action.type) {
    case "sleep":
      await sleep(action.ms ?? 500);
      return { type: "sleep" };
    case "openFile":
      await openFile(action.path);
      return { type: "openFile", path: action.path };
    case "openDiff":
      await openDiff(action);
      return { type: "openDiff" };
    case "openPreview":
      await openPreview(action);
      return { type: "openPreview", path: action.path };
    case "execute": {
      const args = action.args || [];
      if (action.nowait) {
        void Promise.resolve(vscode.commands.executeCommand(action.command, ...args)).catch(() => {});
        await sleep(action.settleMs ?? 250);
      } else {
        const result = await vscode.commands.executeCommand(action.command, ...args);
        await sleep(action.settleMs ?? 250);
        return { type: "execute", command: action.command, result: result ?? null };
      }
      return { type: "execute", command: action.command };
    }
    case "setSetting": {
      const configuration = vscode.workspace.getConfiguration();
      await configuration.update(
        action.key,
        action.value,
        targetFor(action.target || "global"),
      );
      await sleep(action.settleMs ?? 150);
      return { type: "setSetting", key: action.key };
    }
    case "notification":
      await showNotification(action);
      return { type: "notification", level: action.level };
    case "quickPick":
      await showQuickPick(action);
      return { type: "quickPick" };
    case "inputBox":
      await showInputBox(action);
      return { type: "inputBox" };
    case "terminal":
      await ensureTerminal(action);
      return { type: "terminal" };
    case "setSelection":
      await setSelection(action);
      return { type: "setSelection" };
    case "setCursor":
      await setCursor(action);
      return { type: "setCursor" };
    case "revealLine":
      await revealLine(action);
      return { type: "revealLine" };
    case "closeNotifications":
      await vscode.commands.executeCommand("notifications.clearAll").catch(() => {});
      await sleep(300);
      return { type: "closeNotifications" };
    case "closeQuickOpen":
      await vscode.commands.executeCommand("workbench.action.closeQuickOpen").catch(() => {});
      await sleep(300);
      return { type: "closeQuickOpen" };
    case "state": {
      const extension = vscode.extensions.getExtension("odango-chan.skill-studio-theme");
      const configuration = vscode.workspace.getConfiguration();
      return {
        type: "state",
        vscodeVersion: vscode.version,
        extensionVersion: extension?.packageJSON?.version ?? null,
        extensionDisplayName: extension?.packageJSON?.displayName ?? null,
        extensionPath: extension?.extensionPath ?? null,
        activeColorThemeKind: vscode.window.activeColorTheme.kind,
        colorThemeSetting: configuration.get("workbench.colorTheme"),
        statusBarVisible: configuration.get("workbench.statusBar.visible"),
        markdownFontFamily: configuration.get("markdown.preview.fontFamily"),
        markdownFontSize: configuration.get("markdown.preview.fontSize"),
        markdownStyles: configuration.get("markdown.styles"),
        workspaceFolders: vscode.workspace.workspaceFolders?.map((folder) => folder.name) ?? [],
        visibleEditors: vscode.window.visibleTextEditors.map((editor) =>
          path.relative(WORKSPACE_DIR || "", editor.document.uri.fsPath),
        ),
        tabs: vscode.window.tabGroups.all.flatMap((group) =>
          group.tabs.map((tab) => ({
            label: tab.label,
            isActive: tab.isActive,
            isDirty: tab.isDirty,
            preview: tab.isPreview,
          })),
        ),
      };
    }
    default:
      throw new Error(`unknown action type: ${action.type}`);
  }
}

async function processRequest(request) {
  const results = [];
  for (const action of request.actions || []) {
    results.push(await executeAction(action));
  }
  return { id: request.id, ok: true, results };
}

async function poll() {
  for (;;) {
    if (!fs.existsSync(REQUEST_FILE)) {
      await sleep(100);
      continue;
    }
    let request;
    try {
      request = JSON.parse(fs.readFileSync(REQUEST_FILE, "utf8"));
    } catch {
      await sleep(100);
      continue;
    }
    if (!request || !request.id || request.id === lastRequestId) {
      await sleep(100);
      continue;
    }
    lastRequestId = request.id;
    try {
      const response = await processRequest(request);
      writeJson(`${RESPONSE_PREFIX}${request.id}.json`, response);
    } catch (error) {
      writeJson(`${RESPONSE_PREFIX}${request.id}.json`, {
        id: request.id,
        ok: false,
        error: error instanceof Error ? (error.stack ?? error.message) : String(error),
      });
    }
  }
}

function activate(context) {
  if (!CONTROL_DIR || !WORKSPACE_DIR) {
    return;
  }
  fs.mkdirSync(CONTROL_DIR, { recursive: true });
  writeJson(path.join(CONTROL_DIR, "environment.json"), {
    vscodeVersion: vscode.version,
    extensionVersion: vscode.extensions.getExtension("odango-chan.skill-studio-theme")
      ?.packageJSON?.version,
    activeColorThemeKind: vscode.window.activeColorTheme.kind,
    colorTheme: vscode.workspace.getConfiguration().get("workbench.colorTheme"),
    statusBarVisible: vscode.workspace.getConfiguration().get("workbench.statusBar.visible"),
    workspaceFolders: vscode.workspace.workspaceFolders?.map((folder) => folder.name) ?? [],
    uiKind: vscode.env.uiKind,
  });
  poll().catch((error) => {
    writeJson(path.join(CONTROL_DIR, "driver-error.json"), {
      error: error instanceof Error ? (error.stack ?? error.message) : String(error),
    });
  });
  context.subscriptions.push({
    dispose() {
      terminal?.dispose();
    },
  });
}

exports.activate = activate;
