/**
 * The DSH Chat Webview: the real DeepSeek Harness Chat inside the VS Code
 * Secondary Side Bar, framed through the loopback adapter.
 *
 * This module owns only the view-level state machine. The managed instance
 * lifecycle lives in `shared-host/supervisor.ts`; the DSH-native Session Cookie bootstrap in
 * `transport/dsh-auth.ts`; the loopback bridge in
 * `transport/local-adapter.ts`; the HTML shell in `chat/shell.ts`.
 *
 * Non-negotiables (C2):
 *  - the embedded document is the REAL DSH Web UI: this view never renders chat
 *    messages itself and never injects a renderer into the DSH document;
 *  - hiding or disposing the view never stops the managed instance, so reopening
 *    the Chat resumes the same DSH session;
 *  - the launch token/cookie never enters the Webview URL, the shell HTML or the
 *    logs: only the adapter's per-start secret reaches the frame navigation.
 */

import { randomBytes } from "node:crypto";
import { realpathSync } from "node:fs";
import { realpath, stat } from "node:fs/promises";
import path from "node:path";
import * as vscode from "vscode";
import { EditorBridge } from "../bridge/editor-bridge.js";
import type { EditorBridgeContext } from "../bridge/protocol.js";
import {
  describeEditorOpenError,
  EDITOR_BRIDGE_PROTOCOL_VERSION,
  EDITOR_BRIDGE_SOURCE,
  EDITOR_OPEN_MESSAGE,
  EDITOR_OPEN_RESULT_MESSAGE,
  UNSUPPORTED_OPERATION_REASON,
} from "../bridge/protocol.js";
import { InstanceUnverifiedError } from "../instance/contracts.js";
import type { DshHostManager } from "../instance/host-manager.js";
import type { ManagerHostInfo } from "../instance/manager.js";
import type { LocaleSync } from "../locale/sync.js";
import {
  parseThemeMetrics,
  THEME_METRICS_MESSAGE,
  THEME_METRICS_REQUEST,
  VSCODE_COLOR_IDS,
} from "../theme/protocol.js";
import type { ThemeSync } from "../theme/sync.js";
import type { AuthenticatedHost } from "../transport/dsh-auth.js";
import type { LocalAdapter } from "../transport/local-adapter.js";
import { startLocalAdapter } from "../transport/local-adapter.js";
import type { WorkspaceSync } from "../workspace/sync.js";
import type { WorkspaceBinding } from "../workspace/workspace-binding.js";
import { MESSAGE, renderShell } from "./shell.js";
import { classifyManagedStop, stopAllowsRestart } from "./stop-outcome.js";

/** Contributed view id. */
export const VIEW_ID = "skillStudio.dshChat";
/** How long the shell may take to report readiness before diagnostics say so. */
const RENDER_TIMEOUT_MS = 20_000;
/**
 * How long a rebuilt Webview may take to report the restored DSH Session before
 * the restore is reported as unconfirmed. The B workspace bridge polls every
 * ~1.2 s; this budget also covers a slow Extension Host / Webview cold start.
 */
const SESSION_RESTORE_TIMEOUT_MS = 60_000;

/**
 * Canonical text form of a local path for same-file checks.
 *
 * Resolves 8.3 short names and junctions where possible so two path spellings of
 * the same file are recognised; falls back to a resolved lower-case path.
 */
function canonicalPathText(value: string): string {
  try {
    return realpathSync.native(value).toLowerCase();
  } catch {
    return path.resolve(value).toLowerCase();
  }
}

export type ChatLogSink = (event: string, data?: Record<string, unknown>) => void;

export interface ChatViewOptions {
  context: vscode.ExtensionContext;
  manager: DshHostManager;
  binding: WorkspaceBinding;
  log: ChatLogSink;
  output: vscode.OutputChannel;
  /** Redeem the managed instance's launch token for its browser-session cookie. */
  authenticate: () => Promise<AuthenticatedHost | null>;
  /** A pending activation adoption that `connect` must not race. */
  activationAdoption?: Promise<unknown> | null;
  /** Observes actual view visibility; disposal itself is not a user close. */
  onVisibilityChanged?: (visible: boolean) => void;
  getAdapterPort?: () => number;
  /** Per-window theme/font state owner (C ThemeSync). */
  themeSync?: ThemeSync;
  /** Per-window dynamic workspace binding owner (C3 WorkspaceSync). */
  workspaceSync?: WorkspaceSync;
  /** Per-window VS Code display-language state owner (locale channel). */
  localeSync?: LocaleSync;
}

export interface ConnectResult {
  reused?: boolean;
  baseUrl?: string;
  upstream?: string;
  ownsHost?: boolean;
  error?: string;
}

/** Webview view provider for the real DSH Chat. */
export class DshChatView implements vscode.WebviewViewProvider {
  static readonly viewType = VIEW_ID;

  private readonly context: vscode.ExtensionContext;
  private readonly manager: DshHostManager;
  private readonly binding: WorkspaceBinding;
  private readonly log: ChatLogSink;
  private readonly output: vscode.OutputChannel;
  private readonly authenticate: () => Promise<AuthenticatedHost | null>;
  private readonly onVisibilityChanged?: (visible: boolean) => void;
  private readonly getAdapterPort: () => number;
  private readonly themeSync: ThemeSync | null;
  private readonly workspaceSync: WorkspaceSync | null;
  private readonly localeSync: LocaleSync | null;
  private readonly bridge: EditorBridge;
  /** Routing nonce the controlled DSH client must echo in bridge messages. */
  readonly bridgeNonce: string;
  private lastBridgeResult: { requestId: string | null; ok: boolean; error?: string } | null = null;
  private readonly stopHostChanges: (() => void) | null;

  webviewView: vscode.WebviewView | null = null;
  webview: vscode.Webview | null = null;
  adapter: LocalAdapter | null = null;
  hostInfo: AuthenticatedHost | null = null;
  rendered = false;
  frameLoaded = false;
  visible = false;
  htmlAssigned = false;
  renderError: string | null = null;
  lastCspSource = "";
  lastError: string | null = null;
  private disposables: vscode.Disposable[] = [];
  private connecting: Promise<ConnectResult> | null = null;
  private connectingEpoch = -1;
  /**
   * Generation of the desired Chat connection. Stop/extension dispose increment
   * it, so async Connect work started before the Stop can never install an
   * adapter, overwrite hostInfo or post a stale "connected" state afterwards.
   */
  private connectionEpoch = 0;
  private activationAdoption: Promise<unknown> | null = null;
  private renderWatchdog: NodeJS.Timeout | null = null;
  /** The frame URL last sent to the current shell (may carry a Session bootstrap). */
  private frameUrl: string | null = null;
  /** Adapter that owns `frameUrl`; a new adapter must produce a new URL. */
  private frameAdapter: LocalAdapter | null = null;
  /** Wall-clock start of the current Webview shell document, before its ready message. */
  private shellLoadStartedAt: number | null = null;
  /** Correlates readiness messages to the currently assigned shell document. */
  private shellRenderId: string | null = null;
  private lastShellReadyMs: number | null = null;
  private lastShellReadyAt: number | null = null;
  private frameLoadStartedAt: number | null = null;
  private lastFrameLoadMs: number | null = null;
  private lastFrameLoadedAt: number | null = null;
  private progressiveLoad = false;
  private lastSessionRestoreMs: number | null = null;
  /** Total resume-request-to-observation time, including DSH iframe loading. */
  private lastSessionRestoreTotalMs: number | null = null;
  private lastSessionRestoreAt: number | null = null;
  private lastSessionRestoreStatus: "pending" | "confirmed" | "failed" | null = null;
  private lastConnectTiming: {
    reason: string;
    totalMs: number;
    activationAdoptionWaitMs: number;
    instanceEnsureMs: number;
    authenticationMs: number;
    adapterStartMs: number;
    adapterHealthMs: number;
    reused: boolean;
  } | null = null;
  /** A restore requested for a newly (re)loaded frame, pending a B ack. */
  private sessionRestore: {
    sessionId: string;
    requestedAt: number;
    frameLoadedAt: number | null;
    observedAt: number | null;
    timer: NodeJS.Timeout;
  } | null = null;
  /** Exact restore eligibility used for the most recent frame URL. */
  private lastSessionRestoreTarget: { sessionId: string | null; reason: string | null } | null =
    null;

  constructor(options: ChatViewOptions) {
    this.context = options.context;
    this.manager = options.manager;
    this.binding = options.binding;
    this.log = options.log;
    this.output = options.output;
    this.authenticate = options.authenticate;
    this.onVisibilityChanged = options.onVisibilityChanged;
    this.getAdapterPort = options.getAdapterPort ?? (() => 0);
    this.themeSync = options.themeSync ?? null;
    this.workspaceSync = options.workspaceSync ?? null;
    this.localeSync = options.localeSync ?? null;
    this.activationAdoption = options.activationAdoption ?? null;
    this.bridgeNonce = randomBytes(16).toString("hex");
    this.bridge = new EditorBridge({
      getContext: () => this.bridgeContext(),
      getBinding: () => this.binding,
      realpath: async (target) => realpath(target),
      statFile: async (target) => stat(target),
      openDocument: async (request) => this.openDocument(request),
      log: (event, data) => this.log(`bridge.${event}`, data),
    });
    this.stopHostChanges =
      this.manager.onHostChange?.((event) => {
        this.log("dshChat.shared-host.change", {
          type: event.type,
          hostGeneration: event.hostGeneration,
          manualStop: event.manualStop,
        });
        // A shared-host supervisor replaces the Host generation in place. Only a
        // successful restart/recovery reloads this window's frame; an explicit
        // Stop and the owner's manual action are never auto-restarted here.
        if (
          (event.type === "host-restarted" || event.type === "host-ready") &&
          event.status.host?.lifecycle === "running" &&
          this.adapter !== null &&
          this.hostInfo !== null
        ) {
          void this.connect({ reason: `shared-host-${event.type}`, force: true });
        }
      }) ?? null;
  }

  /** The exact context a bridge message must match, or null when unbound. */
  bridgeContext(): EditorBridgeContext | null {
    const record = this.manager.record;
    if (!record || !this.adapter) return null;
    return {
      instanceId: record.instanceId,
      nonce: this.bridgeNonce,
      source: EDITOR_BRIDGE_SOURCE,
      frameOrigin: this.adapter.origin,
    };
  }

  /**
   * Open one already-validated workspace file in the central editor.
   *
   * The editor group is the ACTIVE one (never a new/third column), the document is
   * the original file on disk (no copy), and a dirty buffer is reused rather than
   * replaced, so unsaved user edits are never overwritten.
   */
  private async openDocument(request: {
    fsPath: string;
    uri: string;
    line: number;
    column: number;
  }): Promise<{ ok: boolean; error?: string }> {
    const groupsBefore = vscode.window.tabGroups.all.length;
    try {
      // Never replace an existing buffer for the same real file: a document may be
      // open through a different path spelling (8.3 short name, symlinked folder)
      // and may hold unsaved edits. Reuse that document instead of opening the file
      // from disk again.
      const target = canonicalPathText(request.fsPath);
      const existing = vscode.workspace.textDocuments.find(
        (document) =>
          document.uri.scheme === "file" && canonicalPathText(document.uri.fsPath) === target,
      );
      const document = await vscode.window.showTextDocument(
        existing?.uri ?? vscode.Uri.file(request.fsPath),
        {
          preview: false,
          preserveFocus: false,
          viewColumn: vscode.ViewColumn.Active,
        },
      );
      const groupsAfter = vscode.window.tabGroups.all.length;
      if (groupsAfter > Math.max(groupsBefore, 1)) {
        return { ok: false, error: "extra-editor-column" };
      }
      if (request.line > 0) {
        const position = new vscode.Position(
          Math.max(0, request.line - 1),
          Math.max(0, request.column - 1),
        );
        document.selection = new vscode.Selection(position, position);
        await vscode.commands.executeCommand("revealLine", {
          lineNumber: position.line,
          at: "center",
        });
      }
      return { ok: true };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  }

  /** Let the extension hand over a still-running activation adoption. */
  setActivationAdoption(promise: Promise<unknown> | null): void {
    this.activationAdoption = promise;
  }

  /** Register as the provider for the contributed view. */
  register(): vscode.Disposable {
    return vscode.window.registerWebviewViewProvider(DshChatView.viewType, this, {
      webviewOptions: { retainContextWhenHidden: true },
    });
  }

  version(): string {
    const plain = this.context.extension?.packageJSON as { version?: unknown } | undefined;
    return typeof plain?.version === "string" ? plain.version : "0.0.0";
  }

  // ------------------------------------------------------------- webview

  resolveWebviewView(webviewView: vscode.WebviewView): void {
    this.webviewView = webviewView;
    this.webview = webviewView.webview;
    this.visible = webviewView.visible;
    // An initially hidden view is not evidence that the user closed it.
    if (this.visible) this.onVisibilityChanged?.(true);
    this.clearWatchdog();
    this.disposeListeners();
    this.webview.options = { enableScripts: true };
    this.disposables.push(webviewView.onDidDispose(() => this.handleDispose()));
    this.disposables.push(
      this.webview.onDidReceiveMessage((message: unknown) => {
        void this.handleMessage(message);
      }),
    );
    this.disposables.push(
      webviewView.onDidChangeVisibility(() => {
        const changed = this.visible !== webviewView.visible;
        this.visible = webviewView.visible;
        if (changed) this.onVisibilityChanged?.(this.visible);
        this.log("dshChat.view.visibility", { visible: webviewView.visible });
        if (webviewView.visible) {
          if (!this.adapter || !this.hostInfo) void this.connect({ reason: "visible" });
          else
            this.postState({
              status: "connected",
              url: this.chooseFrameUrl(this.adapter),
              label: this.connectedLabel(),
            });
        }
      }),
    );
    this.frameUrl = null;
    this.frameAdapter = null;
    this.frameLoadStartedAt = null;
    this.clearSessionRestore();
    try {
      this.webview.html = this.renderShellHtml();
      this.htmlAssigned = true;
    } catch (error) {
      this.renderError = `${error instanceof Error ? error.message : String(error)} (cspSource=${JSON.stringify(this.lastCspSource)})`;
      this.log("dshChat.view.render-failed", { error: this.renderError });
    }
    this.log("dshChat.view.assigned", { viewId: VIEW_ID, htmlAssigned: this.htmlAssigned });
    this.startWatchdog();
    // Restoring the view must restore the conversation: connect immediately
    // instead of waiting for a click.
    void this.connect({ reason: "resolve" });
  }

  /** Clear a pending restored-Session confirmation (dispose/stop/reconnect). */
  private clearSessionRestore(): void {
    if (this.sessionRestore !== null) {
      clearTimeout(this.sessionRestore.timer);
      this.sessionRestore = null;
    }
  }

  /** Require the validated B bridge to observe this Session after a frame load. */
  private beginSessionRestore(sessionId: string): void {
    this.clearSessionRestore();
    const timer = setTimeout(() => {
      const pending = this.sessionRestore;
      if (pending === null || pending.sessionId !== sessionId) return;
      const failedAt = Date.now();
      const totalElapsedMs = Math.max(0, failedAt - pending.requestedAt);
      this.sessionRestore = null;
      this.lastSessionRestoreMs = null;
      this.lastSessionRestoreTotalMs = totalElapsedMs;
      this.lastSessionRestoreAt = failedAt;
      this.lastSessionRestoreStatus = "failed";
      this.log("dshChat.session.restore-failed", {
        expectedSessionId: sessionId,
        reason: "no-session-observed",
        totalElapsedMs,
        frameElapsedMs:
          pending.frameLoadedAt === null ? null : Math.max(0, failedAt - pending.frameLoadedAt),
      });
      this.notifySessionRestoreFailure("no-session-observed", sessionId, null);
    }, SESSION_RESTORE_TIMEOUT_MS);
    timer.unref?.();
    this.lastSessionRestoreStatus = "pending";
    this.sessionRestore = {
      sessionId,
      requestedAt: Date.now(),
      frameLoadedAt: null,
      observedAt: null,
      timer,
    };
  }

  /**
   * Choose the URL for the next frame load.
   *
   * A live shell keeps the URL it already loaded so a visibility change never
   * navigates it. A newly resolved Webview, or a new adapter, gets a fresh choice
   * based on the record that is currently verified for this window.
   */
  private chooseFrameUrl(adapter: LocalAdapter): string {
    if (this.frameUrl !== null && this.frameAdapter === adapter) return this.frameUrl;
    this.resetFrameState();
    this.frameLoadStartedAt = Date.now();
    const restorable = this.manager.restorableSession();
    this.lastSessionRestoreTarget = restorable;
    if (restorable.sessionId !== null) {
      const resumeUrl = adapter.resumeUrl(restorable.sessionId);
      if (resumeUrl !== adapter.frameUrl) {
        this.frameUrl = resumeUrl;
        this.frameAdapter = adapter;
        this.beginSessionRestore(restorable.sessionId);
        this.log("dshChat.session.restore-requested", { sessionId: restorable.sessionId });
        return this.frameUrl;
      }
      this.log("dshChat.session.restore-unavailable", { reason: "adapter-refused-resume" });
    } else if (
      restorable.reason !== null &&
      restorable.reason !== "no-instance" &&
      restorable.reason !== "no-observed-session"
    ) {
      this.log("dshChat.session.restore-unavailable", { reason: restorable.reason });
      this.notifySessionRestoreFailure(restorable.reason);
    }
    this.frameUrl = adapter.frameUrl;
    this.frameAdapter = adapter;
    return this.frameUrl;
  }

  /**
   * Consume the DSH main-view Session reported by the validated B bridge.
   *
   * The first non-null main-view Session after a requested restore either is the
   * restored Session or proves that DSH opened a different one. Both outcomes are
   * recorded explicitly; an unconfirmed restore never becomes a silent success.
   */
  private handleObservedSession(sessionId: string): void {
    const pending = this.sessionRestore;
    if (pending !== null && pending.sessionId !== sessionId) {
      // A stale observation can arrive while DSH is switching to the Session
      // encoded in the resume URL. Keep waiting for the expected id; only the
      // bounded restore timeout can turn a missing confirmation into failure.
      this.log("dshChat.session.restore-observation-ignored", {
        expectedSessionId: pending.sessionId,
        observedSessionId: sessionId,
        elapsedMs: Math.max(0, Date.now() - pending.requestedAt),
      });
      return;
    }
    if (pending !== null) {
      pending.observedAt = Date.now();
      this.completeSessionRestoreIfReady();
    }
    void this.manager.rememberSession(sessionId).catch((error: unknown) => {
      this.log("dshChat.session.remember-failed", { error: String(error) });
    });
  }

  /** Complete restore timing only after both the iframe load and Session observation. */
  private completeSessionRestoreIfReady(): void {
    const pending = this.sessionRestore;
    if (pending === null || pending.frameLoadedAt === null || pending.observedAt === null) return;
    const elapsedMs = Math.max(0, pending.observedAt - pending.frameLoadedAt);
    const totalElapsedMs = Math.max(0, pending.observedAt - pending.requestedAt);
    this.lastSessionRestoreMs = elapsedMs;
    this.lastSessionRestoreTotalMs = totalElapsedMs;
    this.lastSessionRestoreAt = pending.observedAt;
    this.lastSessionRestoreStatus = "confirmed";
    this.clearSessionRestore();
    this.log("dshChat.session.restore-confirmed", {
      sessionId: pending.sessionId,
      elapsedMs,
      totalElapsedMs,
      frameLoaded: true,
    });
  }

  private notifySessionRestoreFailure(
    reason: string,
    expectedSessionId?: string | null,
    observedSessionId?: string | null,
  ): void {
    this.lastError = `The previous DSH Session could not be restored (${reason}).`;
    const different =
      typeof observedSessionId === "string" &&
      observedSessionId !== "" &&
      observedSessionId !== expectedSessionId;
    if (typeof vscode.window?.showWarningMessage === "function") {
      void vscode.window.showWarningMessage(
        `SKILL Studio: the previous DSH Chat Session could not be restored (${reason}).` +
          (different ? " The Chat is using a different Session." : ""),
      );
    }
  }

  private handleDispose(): void {
    this.clearWatchdog();
    this.clearSessionRestore();
    this.frameUrl = null;
    this.frameAdapter = null;
    this.disposeListeners();
    this.webview = null;
    this.webviewView = null;
    this.visible = false;
    this.rendered = false;
    // The adapter and the managed DSH host outlive the view on purpose: that is
    // what makes "close the Side Bar and open it again" resume the same session.
    this.log("dshChat.view.disposed", {
      adapterAlive: Boolean(this.adapter),
      hostAlive: this.manager.ownsHost,
    });
  }

  private disposeListeners(): void {
    const listeners = this.disposables;
    this.disposables = [];
    for (const listener of listeners) {
      try {
        listener.dispose();
      } catch {
        // listener disposal must not break the view lifecycle
      }
    }
  }

  private startWatchdog(): void {
    this.clearWatchdog();
    this.renderWatchdog = setTimeout(() => {
      if (this.rendered) return;
      this.log("dshChat.view.render-timeout", {});
      this.lastError = "The DSH Chat Webview did not report readiness in time.";
      this.output.appendLine(`${new Date().toISOString()} dshChat.view.render-timeout`);
    }, RENDER_TIMEOUT_MS);
  }

  private clearWatchdog(): void {
    if (this.renderWatchdog) {
      clearTimeout(this.renderWatchdog);
      this.renderWatchdog = null;
    }
  }

  private connectedLabel(): string {
    return this.hostInfo ? `DSH connected (${this.hostInfo.authority})` : "DSH connected";
  }

  private renderShellHtml(): string {
    const cspSource = this.webview?.cspSource ?? "";
    this.lastCspSource = cspSource;
    const nonce = randomBytes(16).toString("base64");
    const renderId = randomBytes(16).toString("hex");
    this.shellRenderId = renderId;
    this.shellLoadStartedAt = Date.now();
    this.lastShellReadyMs = null;
    this.lastShellReadyAt = null;
    this.rendered = false;
    if (this.frameUrl !== null) {
      this.frameLoaded = false;
      this.frameLoadStartedAt = Date.now();
      this.lastFrameLoadMs = null;
      this.lastFrameLoadedAt = null;
      if (this.sessionRestore !== null) {
        this.sessionRestore.frameLoadedAt = null;
        this.sessionRestore.observedAt = null;
      }
    }
    return renderShell({
      nonce,
      renderId,
      cspSource,
      version: this.version(),
      frameUrl: this.frameUrl ?? "",
      colorIds: VSCODE_COLOR_IDS,
      title: "Connecting to local DSH...",
      detail: "Connecting to this window's managed DSH instance.",
    });
  }

  /** Re-render the shell for the current connection state. */
  private rerenderShell(): void {
    if (!this.webview) return;
    this.webview.html = this.renderShellHtml();
    this.startWatchdog();
  }

  // ------------------------------------------------------------- connect

  /**
   * Restore or start this window's managed DSH instance, authenticate it, start
   * the loopback adapter and point the frame at the real DSH Chat.
   */
  async connect(options: { reason?: string; force?: boolean } = {}): Promise<ConnectResult> {
    if (this.connecting && this.connectingEpoch === this.connectionEpoch) return this.connecting;
    const epoch = this.connectionEpoch;
    this.connectingEpoch = epoch;
    const attempt = this.connectInner(options, epoch).finally(() => {
      if (this.connecting === attempt) {
        this.connecting = null;
        this.connectingEpoch = -1;
      }
    });
    this.connecting = attempt;
    return attempt;
  }

  private async connectInner(
    options: {
      reason?: string;
      force?: boolean;
    },
    epoch: number,
  ): Promise<ConnectResult> {
    const reason = options.reason ?? "manual";
    const force = options.force === true;
    const connectStartedAt = Date.now();
    let activationAdoptionWaitMs = 0;
    let instanceEnsureMs = 0;
    let authenticationMs = 0;
    let adapterStartMs = 0;
    let adapterHealthMs = 0;
    const superseded = (): boolean => epoch !== this.connectionEpoch;
    const supersededResult = (): ConnectResult => {
      this.log("dshChat.connect.superseded", { reason, epoch });
      return { error: "connection-superseded" };
    };
    this.lastConnectTiming = null;
    this.log("dshChat.connect.started", { reason, force, epoch });
    if (this.activationAdoption) {
      const adoptionStartedAt = Date.now();
      try {
        await this.activationAdoption;
      } catch {
        // Activation adoption already reported its own outcome.
      } finally {
        activationAdoptionWaitMs = Date.now() - adoptionStartedAt;
        this.log("dshChat.connect.adoption-settled", {
          elapsedMs: activationAdoptionWaitMs,
        });
      }
      this.activationAdoption = null;
    }
    if (superseded()) return supersededResult();
    this.lastError = null;

    // A startup reveal can race the initial connect. Check reuse BEFORE posting
    // "connecting": showing the overlay again masks the first paint, and a
    // same-URL frame will not emit another load event to clear it.
    if (!force && this.adapter && this.hostInfo) {
      const health = await this.adapter.health();
      if (superseded()) return supersededResult();
      if (health.ok) {
        const totalMs = Date.now() - connectStartedAt;
        this.lastConnectTiming = {
          reason,
          totalMs,
          activationAdoptionWaitMs,
          instanceEnsureMs: 0,
          authenticationMs: 0,
          adapterStartMs: 0,
          adapterHealthMs: 0,
          reused: true,
        };
        this.log("dshChat.connect.reused", {
          upstream: this.hostInfo.authority,
          elapsedMs: totalMs,
        });
        const frameUrl = this.chooseFrameUrl(this.adapter);
        this.postState({
          status: "connected",
          url: frameUrl,
          label: this.connectedLabel(),
        });
        return { reused: true, baseUrl: this.adapter.baseUrl, upstream: this.hostInfo.authority };
      }
      this.hostInfo = null;
    }

    // Opening the view can race its automatic initial navigation. A healthy
    // adapter only replays the URL and must not mask a frame already painting.
    this.postState({ status: "connecting", label: "Connecting to local DSH..." });
    const replacingFrame = this.frameUrl !== null;
    this.disposeAdapter();
    let instance: ManagerHostInfo;
    const instanceEnsureStartedAt = Date.now();
    try {
      instance = await this.manager.ensureInstance();
      instanceEnsureMs = Date.now() - instanceEnsureStartedAt;
      this.log("dshChat.connect.instance-ready", {
        instanceId: instance.instanceId,
        started: instance.started,
        source: "shared-host-window-context",
        elapsedMs: instanceEnsureMs,
      });
    } catch (error) {
      if (superseded()) return supersededResult();
      const message = error instanceof Error ? error.message : String(error);
      instanceEnsureMs = Date.now() - instanceEnsureStartedAt;
      this.log("dshChat.connect.instance-failed", {
        error: message,
        unverified: error instanceof InstanceUnverifiedError,
        elapsedMs: instanceEnsureMs,
        totalElapsedMs: Date.now() - connectStartedAt,
      });
      this.fail(
        "Cannot start local DSH",
        "Check whether DSH is installed, or read the instance diagnostics in the output panel.",
        message,
      );
      return { error: message };
    }

    let authenticated: AuthenticatedHost | null;
    const authenticationStartedAt = Date.now();
    try {
      authenticated = await this.authenticate();
      authenticationMs = Date.now() - authenticationStartedAt;
      this.log("dshChat.connect.authenticated", {
        elapsedMs: authenticationMs,
        source: authenticated?.source ?? null,
      });
    } catch (error) {
      authenticated = null;
      authenticationMs = Date.now() - authenticationStartedAt;
      if (superseded()) return supersededResult();
      const message = error instanceof Error ? error.message : String(error);
      this.log("dshChat.connect.auth-failed", {
        error: message,
        elapsedMs: authenticationMs,
        totalElapsedMs: Date.now() - connectStartedAt,
      });
      this.fail(
        "Cannot authenticate the managed DSH instance",
        "The launch token printed by the managed instance could not be redeemed for a session cookie.",
        message,
      );
      return { error: message };
    }
    if (superseded()) return supersededResult();
    if (!authenticated) {
      const message = "the managed DSH instance has no redeemable launch token";
      this.fail(
        "Cannot authenticate the managed DSH instance",
        "The extension refused to load the Chat without a verified browser session.",
        message,
      );
      return { error: message };
    }
    let adapter: LocalAdapter | null = null;
    const adapterStartStartedAt = Date.now();
    try {
      const configuredPort = Number(this.getAdapterPort());
      const rememberedPort = this.manager.record?.adapterPort;
      const preferredPort =
        Number.isInteger(configuredPort) && configuredPort > 0
          ? configuredPort
          : typeof rememberedPort === "number" && rememberedPort > 0
            ? rememberedPort
            : undefined;
      adapter = await startLocalAdapter({
        host: {
          authority: authenticated.authority,
          port: authenticated.port,
          cookie: authenticated.cookie,
        },
        token: randomBytes(12).toString("hex"),
        preferredPort,
        log: (event, data) => this.log(`adapter.${event}`, data),
        themeBridge:
          this.themeSync === null
            ? undefined
            : {
                state: () =>
                  this.themeSync?.state() ?? { status: 503, body: { status: "no-instance" } },
                ack: (raw) =>
                  this.themeSync?.acceptAck(raw) ?? { status: 409, body: { error: "no-instance" } },
                noteServed: (revision) => this.themeSync?.noteServed(revision),
              },
        workspaceBridge:
          this.workspaceSync === null
            ? undefined
            : {
                state: () =>
                  this.workspaceSync?.state() ?? { status: 503, body: { status: "no-instance" } },
                ack: (raw) =>
                  this.workspaceSync?.acceptAck(raw) ?? {
                    status: 409,
                    body: { error: "no-instance" },
                  },
                sessionObserved: (raw) => {
                  const answer = this.workspaceSync?.acceptSessionObserved(raw) ?? {
                    status: 409,
                    body: { error: "no-instance" },
                  };
                  if (answer.status === 204) {
                    const observed = this.workspaceSync?.lastObservedSessionId() ?? null;
                    if (observed !== null) this.handleObservedSession(observed);
                  }
                  return answer;
                },
              },
        localeBridge:
          this.localeSync === null
            ? undefined
            : {
                state: () =>
                  this.localeSync?.state() ?? { status: 503, body: { status: "no-instance" } },
                ack: (raw) =>
                  this.localeSync?.acceptAck(raw) ?? {
                    status: 409,
                    body: { error: "no-instance" },
                  },
              },
        // Keep request-level traces available to the real acceptance harness and
        // development diagnostics. Installed production builds collect none.
        requestTraceLimit:
          this.context.extensionMode === vscode.ExtensionMode?.Production ? 0 : 256,
      });
      if (superseded()) {
        adapter.dispose();
        return supersededResult();
      }
      this.adapter = adapter;
      this.themeSync?.setBridge(true, this.manager.record?.instanceId ?? null);
      this.workspaceSync?.setBridge(true, this.manager.record?.instanceId ?? null);
      this.localeSync?.setBridge(true, this.manager.record?.instanceId ?? null);
      adapterStartMs = Date.now() - adapterStartStartedAt;
      this.log("dshChat.connect.adapter-ready", {
        adapterPort: adapter.port,
        elapsedMs: adapterStartMs,
      });
    } catch (error) {
      adapterStartMs = Date.now() - adapterStartStartedAt;
      if (this.adapter === adapter) this.adapter = null;
      if (adapter) {
        try {
          adapter.dispose();
        } catch {
          // best effort
        }
      }
      if (superseded()) return supersededResult();
      const message = error instanceof Error ? error.message : String(error);
      this.log("dshChat.adapter-failed", {
        error: message,
        elapsedMs: adapterStartMs,
        totalElapsedMs: Date.now() - connectStartedAt,
      });
      this.fail(
        "Cannot start the DSH connection bridge",
        "The loopback adapter could not listen locally.",
        message,
      );
      return { error: message };
    }

    if (!adapter || this.adapter !== adapter || superseded()) return supersededResult();
    const adapterHealthStartedAt = Date.now();
    // A newly published Host can briefly fail its first bootstrap GET. The
    // supervisor may already be healthy and never emit another ready event.
    // Probe only this adapter, bypassing cached failures. Never restart DSH.
    let health = await adapter.health();
    for (const delayMs of [250, 500]) {
      if (health.ok || ![0, 502, 503, 504].includes(health.status)) break;
      if (superseded() || this.adapter !== adapter) return supersededResult();
      this.log("dshChat.connect.probe-retry", { status: health.status, delayMs });
      await new Promise((resolve) => setTimeout(resolve, delayMs));
      if (superseded() || this.adapter !== adapter) return supersededResult();
      health = await adapter.health({ fresh: true });
    }
    adapterHealthMs = Date.now() - adapterHealthStartedAt;
    this.log("dshChat.connect.health-checked", {
      ok: health.ok,
      status: health.status,
      elapsedMs: adapterHealthMs,
    });
    if (superseded() || this.adapter !== adapter) {
      // Stop won the race while this generation was checking its adapter. The
      // Stop path owns disposal of whatever adapter was installed; do not post a
      // connected state for the stale generation.
      return supersededResult();
    }
    if (!health.ok) {
      const message = health.error || `HTTP ${health.status}`;
      this.log("dshChat.connect.unhealthy", { error: message });
      this.disposeAdapter();
      this.fail(
        "DSH is not ready",
        "The managed DSH is running but its Web UI did not answer.",
        message,
      );
      return { error: message };
    }
    // No await between this final check, the hostInfo assignment and the
    // connected state post below: a Stop cannot interleave in that synchronous
    // block. Earlier awaits always check the epoch before mutating connection
    // state.
    this.hostInfo = authenticated;
    const totalMs = Date.now() - connectStartedAt;
    this.lastConnectTiming = {
      reason,
      totalMs,
      activationAdoptionWaitMs,
      instanceEnsureMs,
      authenticationMs,
      adapterStartMs,
      adapterHealthMs,
      reused: false,
    };

    this.log("dshChat.connect.connected", {
      upstream: authenticated.authority,
      instanceId: instance.instanceId,
      adapterPort: adapter.port,
      elapsedMs: totalMs,
      phases: {
        activationAdoptionWaitMs,
        instanceEnsureMs,
        authenticationMs,
        adapterStartMs,
        adapterHealthMs,
      },
    });
    const url = this.chooseFrameUrl(adapter);
    if (replacingFrame && this.webview && this.rendered) {
      // A replacement needs a fresh render id to reject the previous frame's events.
      // The new document already includes the URL. Never navigate the outgoing one.
      this.rerenderShell();
    } else {
      // The initial shell accepts the URL through STATE and replays it on SHELL_READY.
      this.postState({
        status: "connected",
        url,
        label: this.connectedLabel(),
        ownsHost: this.manager.ownsHost,
      });
    }
    // The adapter is already serving Chat. Remembering its preferred port is
    // optional metadata and must not delay the connected state or first paint.
    void this.manager
      .touchRecord({ adapterPort: adapter.port })
      .then((record) => {
        this.log(
          record ? "dshChat.connect.adapter-port-saved" : "dshChat.connect.adapter-port-skipped",
          { adapterPort: adapter.port },
        );
      })
      .catch((error: unknown) => {
        this.log("dshChat.connect.adapter-port-save-failed", {
          adapterPort: adapter.port,
          error: String(error),
        });
      });
    return {
      baseUrl: adapter.baseUrl,
      upstream: authenticated.authority,
      ownsHost: this.manager.ownsHost,
    };
  }

  /** Force a fresh connection; the managed instance is re-verified first. */
  async reconnect(): Promise<ConnectResult> {
    return this.connect({ reason: "reconnect", force: true });
  }

  /**
   * Stop the adapter and the managed host this extension started.
   *
   * Only a proven service exit is reported as stopped. A `killed` request whose
   * exit was not confirmed keeps the adapter, host info, record and launch token
   * (via the manager) and reports a retryable "not confirmed" state instead of
   * idle, so the user is never told DSH stopped when it may still be running.
   */
  async stopManagedHost(): Promise<{
    stopped: boolean;
    confirmed: boolean;
    restartSafe: boolean;
    reason: string;
  }> {
    // Invalidate every in-flight Connect/Reconnect generation immediately. A
    // result that resolves after this point may not install an adapter, rewrite
    // hostInfo or post a connected state.
    this.connectionEpoch += 1;
    const result = await this.manager.stop("stop-command");
    const outcome = classifyManagedStop(result);
    this.log("dshChat.host.stop", {
      action: result.action,
      status: result.status,
      reason: result.reason,
      killed: result.killed,
      cleaned: result.cleaned,
      exitConfirmed: result.exitConfirmed,
      state: outcome.state,
    });
    if (outcome.confirmed) {
      this.disposeAdapter();
      this.hostInfo = null;
      this.postState({ status: "idle", label: outcome.label, detail: outcome.detail });
    } else {
      // A refused or unconfirmed stop leaves the instance (and its Chat) running.
      // Keep the adapter, host info and retry context; never pretend the Chat is
      // idle or dispose the connection the user may still need.
      this.lastError = `${outcome.label} (${result.reason})`;
      this.postState({
        status: "error",
        label: outcome.label,
        detail: outcome.detail,
        error: result.reason,
        retryable: outcome.retryable,
      });
    }
    return {
      stopped: outcome.confirmed,
      confirmed: outcome.confirmed,
      restartSafe: stopAllowsRestart(result),
      reason: result.reason,
    };
  }

  /** Restart the managed host and reconnect. */
  async restart(): Promise<ConnectResult> {
    const stop = await this.stopManagedHost();
    if (!stop.restartSafe) {
      // Refusing the restart is the only safe answer: the old instance could not be
      // proven stopped, so starting a second one would create a duplicate.
      const message = `cannot restart: the managed DSH instance was not proven stopped (${stop.reason})`;
      this.log("dshChat.restart.refused", { reason: stop.reason });
      return { error: message };
    }
    return this.connect({ reason: "restart", force: true });
  }

  /** URL a normal browser can open for the same DSH host. */
  browserUrl(): string | null {
    return this.manager.browserUrl();
  }

  isConnected(): boolean {
    return Boolean(this.adapter) && Boolean(this.hostInfo);
  }

  baseUrl(): string | null {
    return this.adapter ? this.adapter.baseUrl : null;
  }

  private resetFrameState(): void {
    this.clearSessionRestore();
    this.frameLoaded = false;
    this.frameLoadStartedAt = null;
    this.lastFrameLoadMs = null;
    this.lastFrameLoadedAt = null;
    this.lastSessionRestoreMs = null;
    this.lastSessionRestoreTotalMs = null;
    this.lastSessionRestoreAt = null;
    this.lastSessionRestoreStatus = null;
    this.lastSessionRestoreTarget = null;
  }

  disposeAdapter(): void {
    this.resetFrameState();
    this.frameUrl = null;
    this.frameAdapter = null;
    this.hostInfo = null;
    if (!this.adapter) return;
    this.themeSync?.setBridge(false, null);
    this.workspaceSync?.setBridge(false, null);
    this.localeSync?.setBridge(false, null);
    try {
      this.adapter.dispose();
    } catch {
      // disposal is best effort
    }
    this.adapter = null;
  }

  /** Extension shutdown: dispose the adapter, never stop the instance here. */
  dispose(): void {
    this.connectionEpoch += 1;
    this.stopHostChanges?.();
    this.clearWatchdog();
    this.clearSessionRestore();
    this.frameUrl = null;
    this.frameAdapter = null;
    this.disposeListeners();
    this.disposeAdapter();
    this.hostInfo = null;
    this.webview = null;
    this.webviewView = null;
  }

  // ------------------------------------------------------------- messages

  async handleMessage(message: unknown): Promise<void> {
    if (!message || typeof message !== "object") return;
    const payload = message as { type?: unknown; [key: string]: unknown };
    if (typeof payload.type !== "string") return;
    switch (payload.type) {
      case MESSAGE.SHELL_READY: {
        if (payload.renderId !== this.shellRenderId) {
          this.log("dshChat.shell.ready-ignored", { reason: "stale-render" });
          return;
        }
        if (this.shellLoadStartedAt === null) {
          this.log("dshChat.shell.ready-ignored", { reason: "duplicate" });
          return;
        }
        this.rendered = true;
        const shellReadyAt = Date.now();
        this.lastShellReadyMs = Math.max(0, shellReadyAt - this.shellLoadStartedAt);
        this.lastShellReadyAt = shellReadyAt;
        this.shellLoadStartedAt = null;
        this.clearWatchdog();
        this.log("dshChat.shell.ready", { elapsedMs: this.lastShellReadyMs });
        if (this.adapter && this.hostInfo) {
          this.postState({
            status: "connected",
            url: this.chooseFrameUrl(this.adapter),
            label: this.connectedLabel(),
          });
          this.postMessage({ type: THEME_METRICS_REQUEST });
        }
        return;
      }
      case THEME_METRICS_MESSAGE: {
        const parsed = parseThemeMetrics(payload.metrics);
        if (!parsed.ok) {
          this.log("dshChat.theme.metrics-refused", { reason: parsed.reason });
          return;
        }
        this.themeSync?.setMetrics(parsed.metrics);
        this.log("dshChat.theme.metrics", {
          colors: Object.keys(parsed.metrics.colors).length,
          uiFontMeasured: parsed.metrics.uiFontFamily.trim() !== "",
          uiSizeMeasured: parsed.metrics.uiFontSizePx !== null,
        });
        return;
      }
      case MESSAGE.FRAME_LOADED: {
        if (payload.renderId !== this.shellRenderId) return;
        this.frameLoaded = true;
        const elapsedMs =
          this.frameLoadStartedAt === null
            ? null
            : Math.max(0, Date.now() - this.frameLoadStartedAt);
        this.frameLoadStartedAt = null;
        this.lastFrameLoadMs = elapsedMs;
        const frameLoadedAt = Date.now();
        this.lastFrameLoadedAt = frameLoadedAt;
        this.progressiveLoad = payload.progressive === true;
        if (this.sessionRestore !== null) {
          this.sessionRestore.frameLoadedAt = frameLoadedAt;
          this.completeSessionRestoreIfReady();
        }
        this.log("dshChat.frame.loaded", {
          elapsedMs,
          sessionRestorePending: this.sessionRestore !== null,
        });
        this.lastError = null;
        return;
      }
      case MESSAGE.FRAME_ERROR:
        if (payload.renderId !== this.shellRenderId) return;
        this.log("dshChat.frame.error", { message: payload.message ?? null });
        this.lastError =
          typeof payload.message === "string" ? payload.message : "Unknown webview error";
        return;
      case MESSAGE.RETRY:
        if (payload.renderId !== this.shellRenderId) return;
        await vscode.commands.executeCommand("skillStudio.reconnectDshChat");
        return;
      case EDITOR_OPEN_MESSAGE: {
        // The shell already proved this message came from the framed DSH document's
        // exact loopback origin; the bridge proves it is addressed to this window's
        // controlled instance with the right nonce before any path is touched.
        const response = await this.bridge.handle(payload);
        this.lastBridgeResult = {
          requestId: typeof payload.requestId === "string" ? payload.requestId : null,
          ok: response.ok,
          error: response.error,
        };
        this.postMessage(response as unknown as Record<string, unknown>);
        return;
      }
      default: {
        // An unsupported `ca/*` operation must get an explicit correlated refusal
        // instead of silence, so the DSH client can report it.
        if (payload.type.startsWith("ca/")) {
          const requestId = typeof payload.requestId === "string" ? payload.requestId : "";
          this.lastBridgeResult = {
            requestId,
            ok: false,
            error: UNSUPPORTED_OPERATION_REASON,
          };
          this.log("dshChat.message.unsupported", { type: payload.type.slice(0, 80) });
          this.postMessage({
            type: EDITOR_OPEN_RESULT_MESSAGE,
            protocolVersion: EDITOR_BRIDGE_PROTOCOL_VERSION,
            requestId,
            instanceId: this.manager.record?.instanceId ?? null,
            ok: false,
            error: UNSUPPORTED_OPERATION_REASON,
            message: `${describeEditorOpenError(UNSUPPORTED_OPERATION_REASON)} (${payload.type.slice(0, 80)})`,
          });
          return;
        }
        this.log("dshChat.message.unknown", { type: payload.type });
      }
    }
  }

  postMessage(payload: Record<string, unknown>): void {
    if (!this.webview) return;
    void this.webview.postMessage(payload);
  }

  postState(payload: Record<string, unknown>): void {
    this.postMessage({ type: MESSAGE.STATE, ...payload });
  }

  private fail(label: string, detail: string, error: string): void {
    this.lastError = error || label;
    this.postState({ status: "error", label, detail, error: String(this.lastError) });
    this.output.appendLine(
      `${new Date().toISOString()} dshChat.error ${JSON.stringify({ label, error })}`,
    );
  }

  /** Full diagnostics record; contains no cookie or launch token. */
  async diagnostics(): Promise<Record<string, unknown>> {
    const adapter = this.adapter;
    const health = adapter
      ? await adapter.health()
      : { ok: false, status: 0, error: "adapter not started" };
    return {
      viewId: VIEW_ID,
      viewResolved: Boolean(this.webview),
      visible: this.visible,
      htmlAssigned: this.htmlAssigned,
      renderError: this.renderError,
      cspSource: this.lastCspSource,
      rendered: this.rendered,
      shellReadyElapsedMs:
        this.shellLoadStartedAt === null ? null : Math.max(0, Date.now() - this.shellLoadStartedAt),
      lastShellReadyMs: this.lastShellReadyMs,
      lastShellReadyAt: this.lastShellReadyAt,
      frameLoaded: this.frameLoaded,
      frameLoadElapsedMs:
        this.frameLoadStartedAt === null ? null : Math.max(0, Date.now() - this.frameLoadStartedAt),
      lastFrameLoadMs: this.lastFrameLoadMs,
      frameLoadedAt: this.lastFrameLoadedAt,
      progressiveLoad: this.lastFrameLoadedAt !== null && this.progressiveLoad,
      sessionRestorePending: this.sessionRestore !== null,
      sessionRestoreExpectedSessionId: this.sessionRestore?.sessionId ?? null,
      sessionRestoreTarget: this.lastSessionRestoreTarget,
      sessionRestoreElapsedMs:
        this.sessionRestore === null || this.sessionRestore.frameLoadedAt === null
          ? null
          : Math.max(0, Date.now() - this.sessionRestore.frameLoadedAt),
      sessionRestoreTotalElapsedMs:
        this.sessionRestore === null
          ? null
          : Math.max(0, Date.now() - this.sessionRestore.requestedAt),
      lastSessionRestoreMs: this.lastSessionRestoreMs,
      lastSessionRestoreTotalMs: this.lastSessionRestoreTotalMs,
      lastSessionRestoreAt: this.lastSessionRestoreAt,
      lastSessionRestoreStatus: this.lastSessionRestoreStatus,
      connectTiming: this.lastConnectTiming,
      connected: this.isConnected() && this.adapter === adapter && health.ok,
      upstream: this.hostInfo?.authority ?? null,
      adapterOrigin: this.adapter?.origin ?? null,
      adapterPort: this.adapter?.port ?? null,
      adapterPrefix: this.adapter?.prefix ?? null,
      adapterTraffic: this.adapter?.stats() ?? null,
      adapterRequestTraces: this.adapter?.requestTraces?.() ?? [],
      ownsHost: this.manager.ownsHost,
      plugins: this.manager.plugins,
      bridge: {
        state: this.bridge.lastContextState(),
        contextConfigured: this.bridgeContext() !== null,
        lastResult: this.lastBridgeResult,
      },
      themeSync: this.themeSync?.diagnostics() ?? null,
      workspaceSync: this.workspaceSync?.diagnostics() ?? null,
      localeSync: this.localeSync?.diagnostics() ?? null,
      workspaceBinding: this.binding.snapshot(),
      instance: await this.manager.diagnostics(),
      health,
      lastError: this.lastError,
      version: this.version(),
      vscodeVersion: vscode.version,
      platform: `${process.platform}-${process.arch}`,
    };
  }
}
