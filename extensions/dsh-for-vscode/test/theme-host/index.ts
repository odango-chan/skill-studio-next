/**
 * Real VS Code Desktop Extension Host acceptance for C ThemeSync capture.
 *
 * This focused suite proves the half that does not need a live managed DSH:
 *
 *  - the shipped extension activates in a real VS Code window;
 *  - opening the Chat renders the real Webview shell;
 *  - the shell reads the real resolved `--vscode-*` colours and the measured
 *    workbench UI font and reports them to ThemeSync;
 *  - a real `workbench.action.toggleLightDarkThemes` changes the ThemeSync kind
 *    and bumps the revision;
 *  - ThemeSync keeps the UI/code font facts separate and never reports a fake
 *    `applied` without an ack.
 *
 * The B-side application on a real DSH host is proven separately by
 * `scripts/dsh-for-vscode/theme-managed-acceptance.mjs`, because this macOS host
 * cannot start C's managed instance (the pre-existing instance probes are
 * Windows/Linux-only and refuse to record an identity without a creation time).
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import * as vscode from "vscode";
import { themeKindFor } from "../../src/theme/protocol.js";

const EXTENSION_ID = "odango-chan.skill-studio-dsh";
const OUTPUT = "vscode-theme-host.json";
const delay = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

interface ThemeDiagnostics {
  status: string;
  enabled: boolean;
  bridgeConnected: boolean;
  revision: number;
  themeKind: string;
  dark: boolean;
  highContrast: boolean;
  colorsCaptured: number;
  uiFontFamilyMeasured: boolean;
  uiFontSizeSource: "measured" | "zoom-scaling" | "unavailable";
  lastAck: unknown;
}

interface Hooks {
  diagnostics(): Promise<{ rendered: boolean; frameLoaded: boolean; viewResolved: boolean }>;
  themeSync(): ThemeDiagnostics;
}

export async function run(): Promise<void> {
  const steps: Array<{ name: string; status: string; detail?: unknown }> = [];
  const extension = vscode.extensions.getExtension(EXTENSION_ID);
  assert.ok(extension, `extension ${EXTENSION_ID} must be discoverable`);
  const exports = (await extension.activate()) as { __testHooks?: Hooks };
  const hooks = exports.__testHooks;
  assert.ok(hooks, "the extension must expose its test hooks");

  const step = (name: string, status: string, detail?: unknown): void => {
    steps.push({ name, status, detail });
    console.log(`${status}  ${name}${detail === undefined ? "" : ` (${JSON.stringify(detail)})`}`);
  };

  step("TH-HOST.01 the shipped extension activates in real VS Code", "PASS", {
    vscode: vscode.version,
  });

  const commands = await vscode.commands.getCommands(true);
  for (const command of [
    "skillStudio.themeSyncStatus",
    "skillStudio.resumeThemeFollowing",
    "skillStudio.toggleThemeSync",
  ]) {
    assert.ok(commands.includes(command), `missing command ${command}`);
  }
  step("TH-HOST.02 the theme commands are contributed", "PASS");

  await Promise.resolve(vscode.commands.executeCommand("workbench.action.focusAuxiliaryBar")).catch(
    () => undefined,
  );
  // The connect half may fail on this macOS host (see the file header); the shell
  // and its metrics are rendered before that, which is what this suite verifies.
  void Promise.resolve(vscode.commands.executeCommand("skillStudio.openDshChat")).catch(
    () => undefined,
  );

  const deadline = Date.now() + 45_000;
  let view = await hooks.diagnostics();
  let theme = hooks.themeSync();
  while (Date.now() < deadline && (theme.colorsCaptured === 0 || !view.rendered)) {
    await delay(500);
    view = await hooks.diagnostics();
    theme = hooks.themeSync();
  }
  assert.equal(view.rendered, true, "the Chat Webview shell did not run in the real host");
  assert.ok(theme.colorsCaptured > 0, "the shell reported no resolved --vscode-* colours");
  assert.equal(theme.uiFontFamilyMeasured, true, "the workbench UI font family was not measured");
  assert.notEqual(theme.uiFontSizeSource, "unavailable", "no UI font size source was available");
  assert.equal(
    theme.themeKind,
    themeKindFor(vscode.window.activeColorTheme.kind),
    "ThemeSync does not report the real activeColorTheme kind",
  );
  assert.equal(theme.lastAck, null, "ThemeSync reported an ack without a managed B page");
  step("TH-HOST.03 the real Webview reports resolved colours and the measured UI font", "PASS", {
    colorsCaptured: theme.colorsCaptured,
    uiFontSizeSource: theme.uiFontSizeSource,
    themeKind: theme.themeKind,
  });

  const beforeRevision = theme.revision;
  const beforeKind = theme.themeKind;
  await Promise.resolve(vscode.commands.executeCommand("workbench.action.toggleLightDarkThemes"));
  const kindDeadline = Date.now() + 20_000;
  while (Date.now() < kindDeadline) {
    theme = hooks.themeSync();
    if (theme.revision > beforeRevision && theme.themeKind !== beforeKind) break;
    await delay(250);
  }
  assert.ok(
    theme.revision > beforeRevision,
    `a real VS Code theme toggle did not bump ThemeSync (before=${beforeRevision}, after=${theme.revision})`,
  );
  assert.notEqual(theme.themeKind, beforeKind, "the ThemeSync kind did not change with the host");
  assert.equal(
    theme.themeKind,
    themeKindFor(vscode.window.activeColorTheme.kind),
    "ThemeSync kind disagrees with the real activeColorTheme after the toggle",
  );
  step("TH-HOST.04 a real VS Code Light↔Dark toggle updates ThemeSync without an ack", "PASS", {
    from: beforeKind,
    to: theme.themeKind,
    revision: theme.revision,
  });

  const editor = vscode.workspace.getConfiguration("editor");
  const beforeFont = editor.get<number>("fontSize", 14);
  await editor.update("fontSize", beforeFont + 1, vscode.ConfigurationTarget.Global);
  await delay(1_500);
  const afterFont = hooks.themeSync();
  assert.ok(
    afterFont.revision > theme.revision,
    "an editor.fontSize change did not bump the ThemeSync revision",
  );
  await editor.update("fontSize", beforeFont, vscode.ConfigurationTarget.Global);
  step("TH-HOST.05 a real editor.fontSize change bumps the ThemeSync revision", "PASS", {
    beforeFont,
    afterFont: beforeFont + 1,
    revision: afterFont.revision,
  });

  const evidence = {
    schema: 1,
    layer: "real VS Code Desktop Extension Host + real DSH Chat Webview shell (theme capture only)",
    at: new Date().toISOString(),
    environment: {
      vscode: vscode.version,
      platform: `${process.platform}-${process.arch}`,
      node: process.version,
    },
    summary: { status: "PASS", passed: steps.length, failed: 0 },
    steps,
    final: {
      themeKind: theme.themeKind,
      colorsCaptured: theme.colorsCaptured,
      uiFontFamilyMeasured: theme.uiFontFamilyMeasured,
      uiFontSizeSource: theme.uiFontSizeSource,
      revision: hooks.themeSync().revision,
      status: hooks.themeSync().status,
      lastAck: hooks.themeSync().lastAck,
    },
    limitation:
      "This macOS host cannot start C's managed DSH instance: the pre-existing instance probes are Windows/Linux-only and refuse an identity without a process creation time. B-side managed application is proven by scripts/dsh-for-vscode/theme-managed-acceptance.mjs.",
  };
  const directory = path.join(extension.extensionPath, "evidence");
  fs.mkdirSync(directory, { recursive: true });
  fs.writeFileSync(path.join(directory, OUTPUT), `${JSON.stringify(evidence, null, 2)}\n`, "utf8");
  console.log(`Theme host acceptance PASS -> evidence/${OUTPUT}`);
}
