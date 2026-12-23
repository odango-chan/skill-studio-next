// GENERATED FILE - do not edit.
// Source: dsh/plugins/ca-mode/src/{contract,runtime,i18n,locale-sync,workspace-session-navigation,client}.ts
// Regenerate with: pnpm run build:ca-mode-plugin
window.__ModuleLoader__.load({
  id: "@skill-studio-next/ca-mode",
  factory(outerRequire) {
    "use strict";
    var __modules = Object.create(null);
    var __cache = Object.create(null);
    __modules["./contract.js"] = function (module, exports) {
      "use strict";
      /**
       * SKILL Studio CA Mode workspace bridge contract (B side, pure).
       *
       * The C-line VS Code extension serves one workspace revision through its
       * existing loopback adapter. This browser-side runtime reads that state, asks
       * the Host half to move the current DSH Session with the native
       * `ctx.workingDirectory.set(agent, path)` API, and acknowledges the observed
       * Session directory back to C.
       *
       * This package deliberately owns only the C3 workspace binding bridge. It does
       * not implement an editor hook, a theme, a Session manager or a second port.
       */
      Object.defineProperty(exports, "__esModule", { value: true });
      exports.WORKSPACE_HOST_FENCE_PATH = exports.WORKSPACE_HOST_STATUS_PATH = exports.WORKSPACE_HOST_SET_PATH = exports.WORKSPACE_ACK_PATH = exports.WORKSPACE_STATE_PATH = exports.CLIENT_PLUGIN_VERSION = exports.WORKSPACE_ACK_SOURCE = exports.WORKSPACE_BRIDGE_SOURCE = exports.WORKSPACE_BRIDGE_PROTOCOL_VERSION = void 0;
      exports.parseWorkspaceState = parseWorkspaceState;
      exports.parseHostStatus = parseHostStatus;
      exports.parseHostSetResult = parseHostSetResult;
      exports.parseHostFenceResponse = parseHostFenceResponse;
      exports.buildAck = buildAck;
      exports.bridgeUrls = bridgeUrls;
      /** Version of the C↔B workspace wire contract. */
      exports.WORKSPACE_BRIDGE_PROTOCOL_VERSION = "1.0";
      /** Source marker carried by C's state. */
      exports.WORKSPACE_BRIDGE_SOURCE = "skill-studio-vscode";
      /** Source marker this plugin echoes in an acknowledgement. */
      exports.WORKSPACE_ACK_SOURCE = "ca-mode";
      /** Client plugin version reported to C. */
      exports.CLIENT_PLUGIN_VERSION = "0.1.0";
      /** Paths relative to the adapter prefix. */
      exports.WORKSPACE_STATE_PATH = "__skill-studio/workspace-state";
      exports.WORKSPACE_ACK_PATH = "__skill-studio/workspace-state/ack";
      /** Host routes; the adapter strips its `/dsh-<token>` prefix before proxying. */
      exports.WORKSPACE_HOST_SET_PATH = "/__skill-studio/ca/workspace/set";
      exports.WORKSPACE_HOST_STATUS_PATH = "/__skill-studio/ca/workspace/status";
      /**
       * Host route that advances the Session's latest C revision without moving the
       * directory. It is the fence for states that intentionally have no target
       * (`apply=false`, manual, unsupported, no Session) and must invalidate an older
       * in-flight set.
       */
      exports.WORKSPACE_HOST_FENCE_PATH = "/__skill-studio/ca/workspace/fence";
      function isRecord(value) {
          return typeof value === "object" && value !== null && !Array.isArray(value);
      }
      function boundedText(value, max) {
          return typeof value === "string" && value.length > 0 && value.length <= max;
      }
      function isNonNegativeInteger(value) {
          return typeof value === "number" && Number.isInteger(value) && value >= 0;
      }
      /** Validate one state revision. Unknown extra diagnostic fields are tolerated. */
      function parseWorkspaceState(raw) {
          if (!isRecord(raw))
              return { ok: false, reason: "not-an-object" };
          if (raw.protocolVersion !== exports.WORKSPACE_BRIDGE_PROTOCOL_VERSION) {
              return { ok: false, reason: "protocol-version" };
          }
          if (raw.source !== exports.WORKSPACE_BRIDGE_SOURCE)
              return { ok: false, reason: "source" };
          if (!boundedText(raw.instanceId, 128))
              return { ok: false, reason: "instance-id" };
          if (!boundedText(raw.bridgeGeneration, 128))
              return { ok: false, reason: "bridge-generation" };
          if (!isNonNegativeInteger(raw.revision))
              return { ok: false, reason: "revision" };
          if (!isNonNegativeInteger(raw.revisionIssuedAt)) {
              return { ok: false, reason: "revision-issued-at" };
          }
          if (!boundedText(raw.ackToken, 128))
              return { ok: false, reason: "ack-token" };
          if (!isNonNegativeInteger(raw.resumeEpoch))
              return { ok: false, reason: "resume-epoch" };
          if (typeof raw.apply !== "boolean")
              return { ok: false, reason: "apply" };
          const targetPath = raw.targetPath;
          if (targetPath !== null && !boundedText(targetPath, 4096)) {
              return { ok: false, reason: "target-path" };
          }
          if (!boundedText(raw.bindingState, 64))
              return { ok: false, reason: "binding-state" };
          if (!boundedText(raw.state, 64))
              return { ok: false, reason: "state" };
          if (typeof raw.manual !== "boolean")
              return { ok: false, reason: "manual" };
          if (!boundedText(raw.reason, 256))
              return { ok: false, reason: "reason" };
          return {
              ok: true,
              state: {
                  protocolVersion: exports.WORKSPACE_BRIDGE_PROTOCOL_VERSION,
                  source: exports.WORKSPACE_BRIDGE_SOURCE,
                  instanceId: raw.instanceId,
                  bridgeGeneration: raw.bridgeGeneration,
                  revision: raw.revision,
                  revisionIssuedAt: raw.revisionIssuedAt,
                  ackToken: raw.ackToken,
                  resumeEpoch: raw.resumeEpoch,
                  apply: raw.apply,
                  targetPath,
                  bindingState: raw.bindingState,
                  state: raw.state,
                  manual: raw.manual,
                  reason: raw.reason,
              },
          };
      }
      /** Parse the Host status route. */
      function parseHostStatus(raw) {
          if (!isRecord(raw))
              return null;
          if (typeof raw.supported !== "boolean" || typeof raw.live !== "boolean")
              return null;
          if (!boundedText(raw.sessionId, 128))
              return null;
          const cwd = raw.cwd;
          if (cwd !== null && !boundedText(cwd, 4096))
              return null;
          const external = parseExternal(raw.external);
          if (external === undefined)
              return null;
          return {
              supported: raw.supported,
              live: raw.live,
              sessionId: raw.sessionId,
              cwd,
              external,
          };
      }
      /** Parse the Host set route. */
      function parseHostSetResult(raw) {
          if (!isRecord(raw))
              return null;
          if (typeof raw.ok !== "boolean" ||
              typeof raw.supported !== "boolean" ||
              typeof raw.changed !== "boolean" ||
              typeof raw.verified !== "boolean") {
              return null;
          }
          if (!boundedText(raw.sessionId, 128))
              return null;
          const cwd = raw.cwd;
          if (cwd !== null && !boundedText(cwd, 4096))
              return null;
          const external = parseExternal(raw.external);
          if (external === undefined)
              return null;
          const error = raw.error;
          if (error !== null && !boundedText(error, 512))
              return null;
          const reason = raw.reason;
          if (reason !== null && !boundedText(reason, 256))
              return null;
          return {
              ok: raw.ok,
              supported: raw.supported,
              sessionId: raw.sessionId,
              cwd,
              changed: raw.changed,
              verified: raw.verified,
              error,
              reason,
              external,
          };
      }
      function optionalBoundedText(value, max) {
          if (value === null || value === undefined)
              return null;
          if (typeof value === "string" && value.length <= max)
              return value;
          return undefined;
      }
      function optionalNonNegativeInteger(value) {
          if (value === null || value === undefined)
              return null;
          if (isNonNegativeInteger(value))
              return value;
          return undefined;
      }
      function optionalExternal(value) {
          if (value === undefined)
              return null;
          return parseExternal(value);
      }
      function parseHostFenceStamp(value) {
          if (!isRecord(value))
              return null;
          if (!boundedText(value.instanceId, 128))
              return null;
          if (!boundedText(value.bridgeGeneration, 128))
              return null;
          if (!isNonNegativeInteger(value.revision))
              return null;
          if (!isNonNegativeInteger(value.revisionIssuedAt))
              return null;
          if (!boundedText(value.ackToken, 128))
              return null;
          if (value.kind !== "set" && value.kind !== "fence")
              return null;
          const fenceScope = value.fenceScope === undefined || value.fenceScope === null
              ? null
              : value.fenceScope === "state" || value.fenceScope === "session-switch"
                  ? value.fenceScope
                  : undefined;
          if (fenceScope === undefined)
              return null;
          return {
              instanceId: value.instanceId,
              bridgeGeneration: value.bridgeGeneration,
              revision: value.revision,
              revisionIssuedAt: value.revisionIssuedAt,
              ackToken: value.ackToken,
              kind: value.kind,
              fenceScope,
          };
      }
      /** Parse the Host fence route without treating a malformed body as accepted. */
      function parseHostFenceResponse(raw) {
          if (!isRecord(raw))
              return null;
          if (typeof raw.ok !== "boolean" || typeof raw.supported !== "boolean")
              return null;
          const settled = raw.settled === undefined ? false : raw.settled;
          if (typeof settled !== "boolean")
              return null;
          const sessionId = optionalBoundedText(raw.sessionId, 128);
          const cwd = optionalBoundedText(raw.cwd, 4096);
          const revision = optionalNonNegativeInteger(raw.revision);
          const revisionIssuedAt = optionalNonNegativeInteger(raw.revisionIssuedAt);
          const ackToken = optionalBoundedText(raw.ackToken, 128);
          const instanceId = optionalBoundedText(raw.instanceId, 128);
          const bridgeGeneration = optionalBoundedText(raw.bridgeGeneration, 128);
          const error = optionalBoundedText(raw.error, 512);
          const reason = optionalBoundedText(raw.reason, 256);
          const external = optionalExternal(raw.external);
          if (sessionId === undefined ||
              cwd === undefined ||
              revision === undefined ||
              revisionIssuedAt === undefined ||
              ackToken === undefined ||
              instanceId === undefined ||
              bridgeGeneration === undefined ||
              error === undefined ||
              reason === undefined ||
              external === undefined) {
              return null;
          }
          let latest = null;
          if (raw.latest !== undefined && raw.latest !== null) {
              const parsed = parseHostFenceStamp(raw.latest);
              if (parsed === null)
                  return null;
              latest = parsed;
          }
          return {
              ok: raw.ok,
              supported: raw.supported,
              settled,
              sessionId,
              cwd,
              revision,
              revisionIssuedAt,
              ackToken,
              instanceId,
              bridgeGeneration,
              error,
              reason,
              external,
              latest,
          };
      }
      function parseExternal(value) {
          if (value === null)
              return null;
          if (!isRecord(value))
              return undefined;
          if (!boundedText(value.cwd, 4096))
              return undefined;
          if (typeof value.at !== "number" || !Number.isFinite(value.at))
              return undefined;
          return { cwd: value.cwd, at: value.at };
      }
      /** Build one ack with the exact wire field set C validates. */
      function buildAck(input) {
          return {
              protocolVersion: exports.WORKSPACE_BRIDGE_PROTOCOL_VERSION,
              source: exports.WORKSPACE_ACK_SOURCE,
              instanceId: input.state.instanceId,
              revision: input.state.revision,
              ackToken: input.state.ackToken,
              status: input.status,
              sessionId: input.sessionId,
              cwd: input.cwd,
              targetPath: input.targetPath,
              external: input.external,
              verified: input.verified,
              reason: input.reason,
              error: input.error,
              pluginVersion: exports.CLIENT_PLUGIN_VERSION,
          };
      }
      /** Resolve the bridge endpoints from the framed page path. */
      function bridgeUrls(pathname) {
          const match = /^\/(dsh-[A-Za-z0-9-]{8,64})(?:\/|$)/u.exec(pathname);
          if (match === null)
              return null;
          const prefix = `/${match[1] ?? ""}`;
          return {
              stateUrl: `${prefix}/${exports.WORKSPACE_STATE_PATH}`,
              ackUrl: `${prefix}/${exports.WORKSPACE_ACK_PATH}`,
              hostSetUrl: `${prefix}${exports.WORKSPACE_HOST_SET_PATH}`,
              hostStatusUrl: `${prefix}${exports.WORKSPACE_HOST_STATUS_PATH}`,
              hostFenceUrl: `${prefix}${exports.WORKSPACE_HOST_FENCE_PATH}`,
          };
      }

    };
    __modules["./runtime.js"] = function (module, exports, require) {
      "use strict";
      /**
       * Browser-side CA Mode workspace runtime.
       *
       * It is deliberately environment-injected: the real client plugin supplies
       * fetch, timers and the current DSH Session id, while tests supply fakes. It
       * never touches the DOM, never manages Sessions and never opens a port.
       *
       * Every poll reads C's desired revision, reads the Host's observed Session
       * directory, and only then applies the target through the Host's native
       * `workingDirectory.set` route. Success is acknowledged only with the Host's
       * read-back. A manual DSH-side directory choice is reported as `manual` and is
       * never overwritten until C publishes a new `resumeEpoch`.
       */
      Object.defineProperty(exports, "__esModule", { value: true });
      exports.WorkspaceRuntime = exports.WORKSPACE_REDISCOVERY_INTERVAL_MS = exports.WORKSPACE_FAILURE_THRESHOLD = exports.WORKSPACE_REQUEST_TIMEOUT_MS = exports.WORKSPACE_POLL_INTERVAL_MS = void 0;
      const contract_js_1 = require("./contract.js");
      /** Default poll interval; one same-origin state read. */
      exports.WORKSPACE_POLL_INTERVAL_MS = 1200;
      /** A request taking longer than this is abandoned; the next poll retries. */
      exports.WORKSPACE_REQUEST_TIMEOUT_MS = 4000;
      /** Consecutive transport failures before reporting a disconnected link. */
      exports.WORKSPACE_FAILURE_THRESHOLD = 3;
      /** Slower retry interval after the bridge route disappeared. */
      exports.WORKSPACE_REDISCOVERY_INTERVAL_MS = 5000;
      class WorkspaceRuntime {
          env;
          now;
          timer = null;
          pollDelay = exports.WORKSPACE_POLL_INTERVAL_MS;
          stopped = false;
          activeControllers = new Set();
          failures = 0;
          lastState = null;
          /**
           * The newest state this runtime observed. Older responses can arrive after
           * newer ones because a Host set may be blocked; they must not win.
           */
          observedState = null;
          inFlightApplyKeys = new Set();
          inFlightFences = new Map();
          settledFenceKeys = new Set();
          fenceFailureCounts = new Map();
          sessionManualStates = new Map();
          lastSentSignature = null;
          previousSessionId = null;
          lastResumeEpoch = null;
          lastInstanceId = null;
          lastBridgeGeneration = null;
          lastError = null;
          lastAckStatus = null;
          lastFence = null;
          link = "unmanaged";
          constructor(environment) {
              this.env = environment;
              this.now = environment.now ?? (() => Date.now());
          }
          /** Begin managed discovery. Returns an idempotent disposer. */
          start() {
              if (this.stopped || this.env.stateUrl === "")
                  return () => { };
              this.schedulePoll(exports.WORKSPACE_POLL_INTERVAL_MS);
              void this.poll();
              return () => this.dispose();
          }
          /** Stop polling and abandon in-flight work. */
          dispose() {
              if (this.stopped)
                  return;
              this.stopped = true;
              this.stopPoll();
              for (const controller of this.activeControllers)
                  controller.abort();
              this.activeControllers.clear();
          }
          /** Diagnostics for tests and the optional debug channel. */
          diagnostics() {
              return {
                  link: this.link,
                  revision: this.lastState?.revision ?? null,
                  instanceId: this.lastState?.instanceId ?? null,
                  lastAck: this.lastAckStatus,
                  lastError: this.lastError,
                  manualBlocked: this.diagnosticsManualBlocked(),
                  manualReason: this.diagnosticsManualReason(),
                  sessionId: this.previousSessionId,
                  lastFence: this.lastFence,
              };
          }
          /** Fetch, reconcile and acknowledge once. Never throws. */
          async poll() {
              if (this.stopped)
                  return;
              try {
                  await this.pollInner();
              }
              catch (error) {
                  this.noteFailure(error instanceof Error ? error.message : String(error));
              }
          }
          async pollInner() {
              const state = await this.readState();
              if (this.stopped || state === null)
                  return;
              if (state === "absent") {
                  this.link = this.link === "managed" ? "reconnecting" : "unmanaged";
                  this.setPollInterval(exports.WORKSPACE_REDISCOVERY_INTERVAL_MS);
                  return;
              }
              if (state === "no-instance") {
                  this.link = "reconnecting";
                  this.setPollInterval(exports.WORKSPACE_POLL_INTERVAL_MS);
                  return;
              }
              this.link = "managed";
              this.failures = 0;
              this.lastError = null;
              if (!this.observeState(state))
                  return;
              this.lastState = state;
              // Resolve the DSH-native Workspace and restore its own last-used Session
              // before reading the active Session identity for the C3 fence/set protocol.
              // MANUAL and apply=false states deliberately do not navigate.
              try {
                  await this.env.prepareWorkspaceTarget?.(state.apply && !state.manual ? state.targetPath : null);
              }
              catch (error) {
                  this.env.log?.("workspace.navigation.failed", {
                      error: error instanceof Error ? error.message : String(error),
                  });
              }
              if (this.stopped || !this.isStateCurrent(state))
                  return;
              const currentSessionId = this.env.getCurrentSessionId();
              this.resetForState(state, currentSessionId);
              // Leaving a Session must fence it before touching the new Session. The
              // old identity stays in previousSessionId until that fence is settled;
              // failures are retried on later polls and suppress every ACK meanwhile.
              let switched = false;
              if (this.previousSessionId !== null && this.previousSessionId !== currentSessionId) {
                  const fence = await this.fenceHost(state, this.previousSessionId, "session-switch");
                  if (this.stopped || !this.isStateCurrent(state))
                      return;
                  if (!isSettledFence(fence))
                      return;
                  if (currentSessionId !== null) {
                      this.previousSessionId = currentSessionId;
                      switched = true;
                  }
              }
              else if (this.previousSessionId === null && currentSessionId !== null) {
                  this.previousSessionId = currentSessionId;
              }
              if (currentSessionId === null) {
                  await this.sendAck((0, contract_js_1.buildAck)({
                      state,
                      status: "no-session",
                      sessionId: null,
                      cwd: null,
                      targetPath: state.apply ? state.targetPath : null,
                      external: null,
                      verified: false,
                      reason: "no-active-session",
                      error: null,
                  }));
                  return;
              }
              if (!state.apply || state.targetPath === null) {
                  // A state with no target cannot use the set route. Fence immediately so
                  // an older Host set still in flight cannot commit after this state.
                  const fence = await this.fenceHost(state, currentSessionId);
                  if (this.stopped || !this.isStateCurrent(state))
                      return;
                  if (!isSettledFence(fence))
                      return;
              }
              const status = await this.readHostStatus(currentSessionId);
              if (this.stopped || !this.isStateCurrent(state) || !this.isSessionCurrent(currentSessionId)) {
                  return;
              }
              if (status === "unavailable") {
                  await this.sendAck((0, contract_js_1.buildAck)({
                      state,
                      status: "unsupported",
                      sessionId: currentSessionId,
                      cwd: null,
                      targetPath: state.apply ? state.targetPath : null,
                      external: null,
                      verified: false,
                      reason: "workspace-bridge-route-missing",
                      error: "workspace-bridge-route-missing",
                  }));
                  return;
              }
              if (status === "failure") {
                  await this.sendAck((0, contract_js_1.buildAck)({
                      state,
                      status: "failed",
                      sessionId: currentSessionId,
                      cwd: null,
                      targetPath: state.apply ? state.targetPath : null,
                      external: null,
                      verified: false,
                      reason: "host-status-failed",
                      error: this.lastError ?? "host-status-failed",
                  }));
                  return;
              }
              if (!status.supported) {
                  await this.sendAck((0, contract_js_1.buildAck)({
                      state,
                      status: "unsupported",
                      sessionId: currentSessionId,
                      cwd: status.cwd,
                      targetPath: state.apply ? state.targetPath : null,
                      external: status.external,
                      verified: false,
                      reason: "dsh-working-directory-unsupported",
                      error: "dsh-working-directory-unsupported",
                  }));
                  return;
              }
              if (!status.live) {
                  await this.sendAck((0, contract_js_1.buildAck)({
                      state,
                      status: "no-session",
                      sessionId: currentSessionId,
                      cwd: null,
                      targetPath: state.apply ? state.targetPath : null,
                      external: null,
                      verified: false,
                      reason: "session-not-live",
                      error: null,
                  }));
                  return;
              }
              const manualState = this.manualStateFor(currentSessionId);
              if (switched &&
                  !state.manual &&
                  state.apply &&
                  state.targetPath !== null &&
                  !samePathText(status.cwd, state.targetPath)) {
                  // The user opened a different DSH Session whose directory is not the
                  // VS Code workspace. Treat that as a manual workspace choice.
                  manualState.manualBlocked = true;
                  manualState.manualReason = "session-switched";
              }
              if (state.manual) {
                  await this.sendAck((0, contract_js_1.buildAck)({
                      state,
                      status: "manual",
                      sessionId: currentSessionId,
                      cwd: status.cwd,
                      targetPath: state.apply ? state.targetPath : null,
                      external: status.external,
                      verified: false,
                      reason: "dsh-manual-override",
                      error: null,
                  }));
                  return;
              }
              if (status.external === null) {
                  manualState.manualBlockEpoch = null;
              }
              else if (state.apply) {
                  if (manualState.manualBlockEpoch === null)
                      manualState.manualBlockEpoch = state.resumeEpoch;
                  if (state.resumeEpoch <= manualState.manualBlockEpoch) {
                      manualState.manualBlocked = true;
                      manualState.manualReason = "external-cwd-change";
                  }
                  else {
                      // C published a new resume epoch after the manual choice: the user asked
                      // to follow again, so the Host set route may clear its external marker.
                      manualState.manualBlocked = false;
                      manualState.manualReason = null;
                  }
              }
              if (manualState.manualBlocked) {
                  await this.sendAck((0, contract_js_1.buildAck)({
                      state,
                      status: "manual",
                      sessionId: currentSessionId,
                      cwd: status.cwd,
                      targetPath: state.targetPath,
                      external: status.external ?? { cwd: status.cwd ?? "", at: this.now() },
                      verified: false,
                      reason: manualState.manualReason ?? "dsh-manual-override",
                      error: null,
                  }));
                  return;
              }
              const targetPath = state.targetPath;
              if (!state.apply || targetPath === null) {
                  await this.sendAck((0, contract_js_1.buildAck)({
                      state,
                      status: "observed",
                      sessionId: currentSessionId,
                      cwd: status.cwd,
                      targetPath: null,
                      external: status.external,
                      verified: false,
                      reason: state.reason,
                      error: null,
                  }));
                  return;
              }
              const applyKey = `${currentSessionId}:${this.stateKey(state)}`;
              if (this.inFlightApplyKeys.has(applyKey))
                  return;
              this.inFlightApplyKeys.add(applyKey);
              try {
                  const applied = await this.applyTarget(state, currentSessionId, targetPath);
                  if (this.stopped)
                      return;
                  await this.acknowledgeApplyResult(state, status, currentSessionId, targetPath, applied);
              }
              finally {
                  this.inFlightApplyKeys.delete(applyKey);
              }
          }
          async acknowledgeApplyResult(state, status, sessionId, targetPath, applied) {
              if (applied === "unavailable") {
                  await this.sendAck((0, contract_js_1.buildAck)({
                      state,
                      status: "unsupported",
                      sessionId,
                      cwd: status.cwd,
                      targetPath,
                      external: status.external,
                      verified: false,
                      reason: "workspace-bridge-route-missing",
                      error: "workspace-bridge-route-missing",
                  }));
                  return;
              }
              if (applied === "failure") {
                  await this.sendAck((0, contract_js_1.buildAck)({
                      state,
                      status: "failed",
                      sessionId,
                      cwd: status.cwd,
                      targetPath,
                      external: status.external,
                      verified: false,
                      reason: "host-set-failed",
                      error: this.lastError ?? "host-set-failed",
                  }));
                  return;
              }
              if (!applied.supported) {
                  await this.sendAck((0, contract_js_1.buildAck)({
                      state,
                      status: "unsupported",
                      sessionId,
                      cwd: status.cwd,
                      targetPath,
                      external: status.external,
                      verified: false,
                      reason: applied.error ?? "dsh-working-directory-unsupported",
                      error: applied.error ?? "dsh-working-directory-unsupported",
                  }));
                  return;
              }
              if (!applied.ok) {
                  const manualHostResult = applied.error === "manual-override" ||
                      applied.error === "external-change-during-set" ||
                      (applied.external !== null &&
                          (applied.reason === "external-cwd-change" ||
                              applied.error === "external-change-during-set"));
                  if (manualHostResult) {
                      await this.sendAck((0, contract_js_1.buildAck)({
                          state,
                          status: "manual",
                          sessionId,
                          cwd: applied.cwd ?? status.cwd,
                          targetPath: state.targetPath,
                          external: applied.external,
                          verified: false,
                          reason: applied.error ?? "external-cwd-change",
                          error: null,
                      }));
                      return;
                  }
                  await this.sendAck((0, contract_js_1.buildAck)({
                      state,
                      status: applied.error === "session-not-live" ? "no-session" : "failed",
                      sessionId,
                      cwd: status.cwd,
                      targetPath: state.targetPath,
                      external: status.external,
                      verified: false,
                      reason: applied.error ?? applied.reason ?? "set-failed",
                      error: applied.error ?? null,
                  }));
                  return;
              }
              if (!applied.verified || applied.cwd === null) {
                  await this.sendAck((0, contract_js_1.buildAck)({
                      state,
                      status: "failed",
                      sessionId,
                      cwd: applied.cwd,
                      targetPath: state.targetPath,
                      external: null,
                      verified: false,
                      reason: "not-verified",
                      error: "not-verified",
                  }));
                  return;
              }
              await this.sendAck((0, contract_js_1.buildAck)({
                  state,
                  status: applied.changed ? "applied" : "already-matched",
                  sessionId,
                  cwd: applied.cwd,
                  targetPath,
                  external: null,
                  verified: true,
                  reason: null,
                  error: null,
              }));
              if (this.isStateCurrent(state) && this.isSessionCurrent(sessionId)) {
                  const manualState = this.sessionManualStates.get(sessionId);
                  if (manualState !== undefined)
                      manualState.manualBlockEpoch = null;
              }
          }
          resetForState(state, sessionId) {
              if (this.lastInstanceId !== state.instanceId) {
                  this.lastInstanceId = state.instanceId;
                  this.lastBridgeGeneration = state.bridgeGeneration;
                  this.previousSessionId = null;
                  this.sessionManualStates.clear();
                  this.lastResumeEpoch = state.resumeEpoch;
                  this.lastSentSignature = null;
                  this.lastAckStatus = null;
                  return;
              }
              const manualSessionId = sessionId ?? this.previousSessionId;
              const manualState = manualSessionId === null ? undefined : this.sessionManualStates.get(manualSessionId);
              if (this.lastBridgeGeneration !== state.bridgeGeneration) {
                  // The C Extension Host reloaded. Its resume counter restarted while the
                  // DSH page kept the user's manual choice: keep the block, rebase the
                  // counter, and make the next real "follow again" action able to clear it.
                  this.lastBridgeGeneration = state.bridgeGeneration;
                  if (manualState !== undefined && manualState.manualBlockEpoch !== null) {
                      manualState.manualBlockEpoch = Math.min(manualState.manualBlockEpoch, state.resumeEpoch);
                  }
                  this.lastResumeEpoch = state.resumeEpoch;
                  this.lastSentSignature = null;
                  this.lastAckStatus = null;
                  return;
              }
              if (this.lastResumeEpoch === null) {
                  this.lastResumeEpoch = state.resumeEpoch;
              }
              else if (state.resumeEpoch > this.lastResumeEpoch) {
                  // Explicit user "follow again": clear the manual block and allow the
                  // current Session to be moved to C's current target.
                  this.lastResumeEpoch = state.resumeEpoch;
                  if (manualState !== undefined) {
                      manualState.manualBlocked = false;
                      manualState.manualReason = null;
                  }
                  // Do not clear previousSessionId here: an unresolved switch fence must
                  // keep protecting the old Session across a C state update.
              }
              else if (state.resumeEpoch < this.lastResumeEpoch) {
                  // C's state owner restarted (for example an Extension Host reload) and
                  // its in-memory counter starts at zero. Do not mistake that reset for an
                  // explicit resume: keep the manual block until the user actually resumes.
                  this.lastResumeEpoch = state.resumeEpoch;
                  if (manualState !== undefined && manualState.manualBlockEpoch !== null) {
                      manualState.manualBlockEpoch = Math.min(manualState.manualBlockEpoch, state.resumeEpoch);
                  }
              }
          }
          manualStateFor(sessionId) {
              const existing = this.sessionManualStates.get(sessionId);
              if (existing !== undefined)
                  return existing;
              const created = {
                  manualBlocked: false,
                  manualReason: null,
                  manualBlockEpoch: null,
              };
              this.sessionManualStates.set(sessionId, created);
              return created;
          }
          diagnosticsManualBlocked() {
              const sessionId = this.env.getCurrentSessionId() ?? this.previousSessionId;
              if (sessionId === null)
                  return false;
              return this.sessionManualStates.get(sessionId)?.manualBlocked ?? false;
          }
          diagnosticsManualReason() {
              const sessionId = this.env.getCurrentSessionId() ?? this.previousSessionId;
              if (sessionId === null)
                  return null;
              return this.sessionManualStates.get(sessionId)?.manualReason ?? null;
          }
          stateKey(state) {
              return JSON.stringify([
                  state.instanceId,
                  state.bridgeGeneration,
                  state.revision,
                  state.revisionIssuedAt,
                  state.ackToken,
                  state.resumeEpoch,
                  state.apply,
                  state.targetPath,
                  state.manual,
              ]);
          }
          /**
           * Accept a state observation only when it is not older than the newest one
           * already seen. Concurrent polls are intentional: a newer revision must be
           * able to fence an older blocked set.
           */
          observeState(incoming) {
              const current = this.observedState;
              if (current === null) {
                  this.observedState = incoming;
                  return true;
              }
              const sameLifetime = current.instanceId === incoming.instanceId &&
                  current.bridgeGeneration === incoming.bridgeGeneration;
              if (sameLifetime) {
                  if (incoming.revision < current.revision)
                      return false;
                  if (incoming.revision === current.revision &&
                      incoming.revisionIssuedAt < current.revisionIssuedAt) {
                      return false;
                  }
              }
              else if (incoming.revisionIssuedAt < current.revisionIssuedAt) {
                  return false;
              }
              this.observedState = incoming;
              return true;
          }
          isStateCurrent(state) {
              const current = this.observedState;
              return current !== null && this.stateKey(current) === this.stateKey(state);
          }
          isSessionCurrent(sessionId) {
              return this.env.getCurrentSessionId() === sessionId;
          }
          isAckCurrent(ack) {
              const current = this.observedState;
              return (current !== null &&
                  current.instanceId === ack.instanceId &&
                  current.revision === ack.revision &&
                  current.ackToken === ack.ackToken);
          }
          /**
           * Advance Host's revision fence for a state that will not use the set route.
           * This is the apply=false/manual/unsupported protection: it cancels an older
           * in-flight native set before it can commit. A failure is never cached: the
           * next poll retries it and callers withhold ACKs until the fence is settled.
           */
          async fenceHost(state, sessionId, purpose = "state") {
              if (this.stopped || state === null) {
                  return {
                      outcome: "RETRYABLE_FAILURE",
                      sessionId,
                      revision: state?.revision ?? null,
                      reason: this.stopped ? "stopped" : "no-state",
                      retryable: !this.stopped,
                  };
              }
              const key = `${sessionId}:${purpose}:${this.stateKey(state)}`;
              if (this.settledFenceKeys.has(key)) {
                  return {
                      outcome: "ACCEPTED",
                      sessionId,
                      revision: state.revision,
                      reason: "already-settled",
                      retryable: false,
                  };
              }
              const existing = this.inFlightFences.get(key);
              if (existing !== undefined)
                  return existing;
              const promise = this.performFence(state, sessionId, purpose, key);
              this.inFlightFences.set(key, promise);
              try {
                  return await promise;
              }
              finally {
                  if (this.inFlightFences.get(key) === promise)
                      this.inFlightFences.delete(key);
              }
          }
          async performFence(state, sessionId, purpose, key) {
              let result;
              try {
                  const response = await this.http(this.env.hostFenceUrl, {
                      method: "POST",
                      headers: { "content-type": "application/json" },
                      body: JSON.stringify({
                          protocolVersion: state.protocolVersion,
                          source: contract_js_1.WORKSPACE_ACK_SOURCE,
                          instanceId: state.instanceId,
                          bridgeGeneration: state.bridgeGeneration,
                          revision: state.revision,
                          revisionIssuedAt: state.revisionIssuedAt,
                          ackToken: state.ackToken,
                          resumeEpoch: state.resumeEpoch,
                          sessionId,
                          purpose,
                      }),
                  });
                  result = this.classifyFenceResponse(response, state, sessionId);
              }
              catch (error) {
                  result = {
                      outcome: "RETRYABLE_FAILURE",
                      sessionId,
                      revision: state.revision,
                      reason: error instanceof Error ? error.message : String(error),
                      retryable: true,
                  };
              }
              const previousFailures = this.fenceFailureCounts.get(key) ?? 0;
              if (isSettledFence(result)) {
                  this.settledFenceKeys.add(key);
                  this.fenceFailureCounts.delete(key);
                  if (this.lastError?.startsWith("fence-") === true)
                      this.lastError = null;
                  this.log("caMode.workspace.fence-confirmed", {
                      sessionId,
                      revision: state.revision,
                      purpose,
                      outcome: result.outcome,
                      reason: result.reason,
                      retried: previousFailures > 0,
                      attempts: previousFailures + 1,
                  });
              }
              else {
                  const attempts = previousFailures + 1;
                  this.fenceFailureCounts.set(key, attempts);
                  this.lastError = `fence-${result.outcome.toLowerCase()}:${result.reason ?? "unknown"}`;
                  this.log("caMode.workspace.fence-failed", {
                      sessionId,
                      revision: state.revision,
                      purpose,
                      outcome: result.outcome,
                      reason: result.reason,
                      retryable: result.retryable,
                      attempts,
                  });
              }
              this.lastFence = result;
              return result;
          }
          classifyFenceResponse(response, state, sessionId) {
              const failed = (outcome, reason, retryable = true) => ({
                  outcome,
                  sessionId,
                  revision: state.revision,
                  reason,
                  retryable,
              });
              const matchesIdentity = (parsed) => parsed.sessionId === sessionId &&
                  parsed.instanceId === state.instanceId &&
                  parsed.bridgeGeneration === state.bridgeGeneration &&
                  parsed.revision === state.revision &&
                  parsed.revisionIssuedAt === state.revisionIssuedAt &&
                  parsed.ackToken === state.ackToken;
              if (response.ok) {
                  const parsed = (0, contract_js_1.parseHostFenceResponse)(response.body);
                  if (parsed === null)
                      return failed("CONFLICT", "fence-response-invalid");
                  if (parsed.ok && parsed.supported && matchesIdentity(parsed)) {
                      return {
                          outcome: "ACCEPTED",
                          sessionId,
                          revision: state.revision,
                          reason: "host-accepted",
                          retryable: false,
                      };
                  }
                  return failed("CONFLICT", "fence-response-mismatch");
              }
              const parsed = (0, contract_js_1.parseHostFenceResponse)(response.body);
              if (response.status === 404) {
                  return failed("UNSUPPORTED", "host-fence-route-missing");
              }
              if (response.status === 400) {
                  return failed("CONFLICT", parsed?.error ?? "bad-request");
              }
              if (response.status === 409) {
                  const error = parsed?.error ?? null;
                  if (error === "stale-revision") {
                      const latest = parsed?.latest ?? null;
                      if (latest !== null && fenceStampSupersedes(latest, state)) {
                          return {
                              outcome: "SUPERSEDED_BY_NEWER",
                              sessionId,
                              revision: state.revision,
                              reason: "stale-revision",
                              retryable: false,
                          };
                      }
                      return failed("CONFLICT", "stale-revision-unverified");
                  }
                  return failed("CONFLICT", error ?? "revision-conflict");
              }
              if (response.status === 501) {
                  if (parsed === null)
                      return failed("CONFLICT", "fence-response-invalid");
                  if (parsed.ok === false &&
                      parsed.supported === false &&
                      parsed.settled === true &&
                      matchesIdentity(parsed)) {
                      // The Host has no native working-directory service, but it advanced
                      // this Session's request state and confirmed that no older operation
                      // is outstanding. That explicit proof is the only way UNSUPPORTED may
                      // settle the fence; a generic 404/4xx or a foreign 501 must not.
                      return {
                          outcome: "UNSUPPORTED",
                          sessionId,
                          revision: state.revision,
                          reason: parsed.reason ?? parsed.error ?? "dsh-working-directory-unsupported",
                          retryable: false,
                      };
                  }
                  return failed("CONFLICT", parsed.settled ? "fence-response-mismatch" : "fence-unsupported-unsettled");
              }
              if (response.status === 503 || response.status >= 500) {
                  return failed("RETRYABLE_FAILURE", `host-fence-http-${response.status}`);
              }
              return failed("CONFLICT", parsed?.error ?? `host-fence-http-${response.status}`);
          }
          async readState() {
              const result = await this.http(this.env.stateUrl, { method: "GET" });
              if (result.status === 404)
                  return "absent";
              if (result.status === 503)
                  return "no-instance";
              if (!result.ok) {
                  this.noteFailure(`state-http-${result.status}`);
                  return null;
              }
              const parsed = (0, contract_js_1.parseWorkspaceState)(result.body);
              if (!parsed.ok) {
                  this.noteFailure(`state-${parsed.reason}`);
                  return null;
              }
              return parsed.state;
          }
          async readHostStatus(sessionId) {
              const url = `${this.env.hostStatusUrl}?sessionId=${encodeURIComponent(sessionId)}`;
              const result = await this.http(url, { method: "GET" });
              if (result.status === 404)
                  return "unavailable";
              if (!result.ok) {
                  this.lastError = `host-status-http-${result.status}`;
                  return "failure";
              }
              const status = (0, contract_js_1.parseHostStatus)(result.body);
              if (status === null) {
                  this.lastError = "host-status-invalid";
                  return "failure";
              }
              return status;
          }
          async applyTarget(state, sessionId, targetPath) {
              const result = await this.http(this.env.hostSetUrl, {
                  method: "POST",
                  headers: { "content-type": "application/json" },
                  body: JSON.stringify({
                      protocolVersion: state.protocolVersion,
                      source: "ca-mode",
                      instanceId: state.instanceId,
                      bridgeGeneration: state.bridgeGeneration,
                      revision: state.revision,
                      revisionIssuedAt: state.revisionIssuedAt,
                      ackToken: state.ackToken,
                      resumeEpoch: state.resumeEpoch,
                      sessionId,
                      path: targetPath,
                  }),
              });
              if (result.status === 404)
                  return "unavailable";
              const parsed = (0, contract_js_1.parseHostSetResult)(result.body);
              if (parsed === null) {
                  this.lastError = result.ok ? "host-set-invalid" : `host-set-http-${result.status}`;
                  return "failure";
              }
              return parsed;
          }
          async sendAck(ack) {
              // Never let an older poll acknowledge a revision that a newer poll (or a
              // bridge reconnect) has already superseded. `ack` carries the revision it
              // was built from, so its identity is enough to reject it here.
              if (this.link !== "managed" || !this.isAckCurrent(ack))
                  return;
              // An old Session's result must never acknowledge on behalf of the Session
              // the user has switched to (or while no Session is selected).
              if (!this.isSessionCurrent(ack.sessionId))
                  return;
              if (ack.status !== "applied" && ack.status !== "already-matched" && ack.sessionId !== null) {
                  // Every C state that does not apply through the set route still advances
                  // Host's revision fence so an older native set cannot commit after it.
                  const state = this.observedState;
                  if (state === null)
                      return;
                  const fence = await this.fenceHost(state, ack.sessionId);
                  if (!isSettledFence(fence))
                      return;
              }
              if (this.link !== "managed" ||
                  !this.isAckCurrent(ack) ||
                  !this.isSessionCurrent(ack.sessionId)) {
                  return;
              }
              const signature = JSON.stringify(ack);
              if (signature === this.lastSentSignature)
                  return;
              const result = await this.http(this.env.ackUrl, {
                  method: "POST",
                  headers: { "content-type": "application/json" },
                  body: JSON.stringify(ack),
              });
              // 2xx means accepted. A 4xx is terminal for this revision: C has already
              // moved to another revision or rejected a malformed/foreign ack, so retrying
              // the same payload would loop forever.
              if (result.ok || (result.status >= 400 && result.status < 500)) {
                  this.lastSentSignature = signature;
                  this.lastAckStatus = ack.status;
                  this.lastError = result.ok ? null : `ack-http-${result.status}`;
              }
              else {
                  this.lastError = `ack-http-${result.status}`;
              }
          }
          async http(url, init) {
              const controller = new AbortController();
              this.activeControllers.add(controller);
              const timer = (this.env.setTimeout ?? globalThis.setTimeout)(() => controller.abort(), exports.WORKSPACE_REQUEST_TIMEOUT_MS);
              try {
                  const response = await this.env.fetch(url, { ...init, signal: controller.signal });
                  let body;
                  try {
                      body = await response.json();
                  }
                  catch {
                      body = null;
                  }
                  return { ok: response.ok, status: response.status, body };
              }
              finally {
                  (this.env.clearTimeout ?? globalThis.clearTimeout)(timer);
                  this.activeControllers.delete(controller);
              }
          }
          noteFailure(reason) {
              this.failures += 1;
              this.lastError = reason;
              if (this.failures >= exports.WORKSPACE_FAILURE_THRESHOLD) {
                  this.link = "disconnected";
                  this.log("caMode.workspace.transport-failures", { failures: this.failures, reason });
              }
          }
          schedulePoll(delay) {
              if (this.stopped)
                  return;
              this.stopPoll();
              this.pollDelay = delay;
              const setIntervalFn = this.env.setInterval ?? ((callback, ms) => setInterval(callback, ms));
              this.timer = setIntervalFn(() => {
                  void this.poll();
              }, delay);
          }
          stopPoll() {
              if (this.timer !== null) {
                  (this.env.clearInterval ??
                      ((handle) => clearInterval(handle)))(this.timer);
              }
              this.timer = null;
          }
          setPollInterval(delay) {
              if (this.pollDelay === delay)
                  return;
              this.schedulePoll(delay);
          }
          log(event, data) {
              this.env.log?.(event, data);
          }
      }
      exports.WorkspaceRuntime = WorkspaceRuntime;
      function isSettledFence(result) {
          return (result.outcome === "ACCEPTED" ||
              result.outcome === "SUPERSEDED_BY_NEWER" ||
              (result.outcome === "UNSUPPORTED" && !result.retryable));
      }
      /**
       * Verify the Host's reported latest stamp really supersedes this state before
       * accepting a 409 stale response. This mirrors the Host's revision ordering
       * across C lifetimes instead of treating every conflict as success.
       */
      function fenceStampSupersedes(latest, state) {
          const sameLifetime = latest.instanceId === state.instanceId && latest.bridgeGeneration === state.bridgeGeneration;
          if (sameLifetime) {
              if (latest.revision > state.revision)
                  return true;
              if (latest.revision < state.revision) {
                  return latest.revisionIssuedAt >= state.revisionIssuedAt;
              }
              return false;
          }
          return latest.revisionIssuedAt >= state.revisionIssuedAt;
      }
      /** Compare two paths well enough to detect an unchanged directory across hosts. */
      function samePathText(left, right) {
          if (left === null)
              return false;
          const normalize = (value) => value.replaceAll("\\", "/").replace(/\/+$/u, "");
          const a = normalize(left);
          const b = normalize(right);
          if (a === b)
              return true;
          const windowsPath = /^[A-Za-z]:\//u.test(a) || /^[A-Za-z]:\//u.test(b);
          return windowsPath && a.toLowerCase() === b.toLowerCase();
      }

    };
    __modules["./i18n.js"] = function (module, exports, require) {
      "use strict";
      /**
       * CA Mode client copy.
       *
       * This module owns the namespace passed to DSH's native locale service. The
       * renderer binds the same namespace through the official `t` seat, so slot
       * copy follows the active DSH locale without a second i18n runtime.
       */
      Object.defineProperty(exports, "__esModule", { value: true });
      exports.zh = exports.en = exports.CA_MODE_LOCALE_NAMESPACE = void 0;
      /** The single locale namespace owned by this plugin. */
      exports.CA_MODE_LOCALE_NAMESPACE = "skillStudio.caMode";
      /** English (also the fallback for every unsupported DSH locale). */
      exports.en = {
          "home.subtitle": "From Business Intent to Deterministic Execution",
          "home.tagline": "Agentic Core · Skill Authoring · Execution Verification",
          "home.guide": "Describe your core network requirements. CA Agent helps you design, implement, and validate Skills.",
      };
      /** Simplified Chinese. */
      exports.zh = {
          "home.subtitle": "从业务意图，到确定性执行",
          "home.tagline": "智能核心网 · 技能开发 · 执行验证",
          "home.guide": "描述你的核心网业务需求，CA Agent 将帮助你完成 Skill 的设计、实现与验证。",
      };

    };
    __modules["./locale-sync.js"] = function (module, exports, require) {
      "use strict";
      /**
       * Browser-side managed-locale sync.
       *
       * In a managed DSH instance, C serves the VS Code display language on the
       * existing same-origin bridge. This runtime reads that state, calls DSH's
       * official `ctx.locale.setLocale()` only when the active locale differs, and
       * posts the observed result back. A standalone DSH answers 404 on the bridge
       * path; this runtime then stays inert and the plugin follows DSH's own stored
       * locale. It never restarts DSH, recreates the iframe or touches Sessions.
       */
      Object.defineProperty(exports, "__esModule", { value: true });
      exports.LocaleSyncRuntime = exports.LOCALE_POLL_INTERVAL_MS = exports.PLUGIN_VERSION = exports.LOCALE_ACK_PATH = exports.LOCALE_STATE_PATH = exports.LOCALE_ACK_SOURCE = exports.LOCALE_BRIDGE_SOURCE = exports.LOCALE_BRIDGE_PROTOCOL_VERSION = void 0;
      exports.parseManagedLocaleState = parseManagedLocaleState;
      exports.localeBridgeUrls = localeBridgeUrls;
      /** Version of the C↔B locale wire contract. */
      exports.LOCALE_BRIDGE_PROTOCOL_VERSION = "1.0";
      /** Source marker carried by C's state. */
      exports.LOCALE_BRIDGE_SOURCE = "skill-studio-vscode";
      /** Source marker this plugin echoes in an acknowledgement. */
      exports.LOCALE_ACK_SOURCE = "ca-mode";
      /** Paths relative to the adapter prefix. */
      exports.LOCALE_STATE_PATH = "__skill-studio/locale-state";
      exports.LOCALE_ACK_PATH = "__skill-studio/locale-state/ack";
      /** Client plugin version reported to C. */
      exports.PLUGIN_VERSION = "0.1.0";
      /** Poll interval for the same-origin C state route. */
      exports.LOCALE_POLL_INTERVAL_MS = 2000;
      function isRecord(value) {
          return typeof value === "object" && value !== null && !Array.isArray(value);
      }
      function boundedText(value, max) {
          return typeof value === "string" && value.length > 0 && value.length <= max;
      }
      function isNonNegativeInteger(value) {
          return typeof value === "number" && Number.isInteger(value) && value >= 0;
      }
      function isLocale(value) {
          return value === "zh" || value === "en";
      }
      /** Validate one managed locale state revision. Extra fields are tolerated. */
      function parseManagedLocaleState(raw) {
          if (!isRecord(raw))
              return { ok: false, reason: "not-an-object" };
          if (raw.protocolVersion !== exports.LOCALE_BRIDGE_PROTOCOL_VERSION) {
              return { ok: false, reason: "protocol-version" };
          }
          if (raw.source !== exports.LOCALE_BRIDGE_SOURCE)
              return { ok: false, reason: "source" };
          if (!boundedText(raw.instanceId, 128))
              return { ok: false, reason: "instance-id" };
          if (!boundedText(raw.bridgeGeneration, 128)) {
              return { ok: false, reason: "bridge-generation" };
          }
          if (!isNonNegativeInteger(raw.revision))
              return { ok: false, reason: "revision" };
          if (!boundedText(raw.ackToken, 128))
              return { ok: false, reason: "ack-token" };
          if (typeof raw.vscodeLanguage !== "string" || raw.vscodeLanguage.length > 128) {
              return { ok: false, reason: "vscode-language" };
          }
          if (!isLocale(raw.locale))
              return { ok: false, reason: "locale" };
          if (typeof raw.supported !== "boolean")
              return { ok: false, reason: "supported" };
          if (typeof raw.fallback !== "boolean")
              return { ok: false, reason: "fallback" };
          return {
              ok: true,
              state: {
                  protocolVersion: exports.LOCALE_BRIDGE_PROTOCOL_VERSION,
                  source: exports.LOCALE_BRIDGE_SOURCE,
                  instanceId: raw.instanceId,
                  bridgeGeneration: raw.bridgeGeneration,
                  revision: raw.revision,
                  ackToken: raw.ackToken,
                  vscodeLanguage: raw.vscodeLanguage,
                  locale: raw.locale,
                  supported: raw.supported,
                  fallback: raw.fallback,
              },
          };
      }
      /** Locale bridge endpoints for a managed page path. */
      function localeBridgeUrls(pathname) {
          const match = /^\/(dsh-[A-Za-z0-9-]{8,64})(?:\/|$)/u.exec(pathname);
          if (match === null)
              return null;
          const prefix = `/${match[1] ?? ""}`;
          return {
              stateUrl: `${prefix}/${exports.LOCALE_STATE_PATH}`,
              ackUrl: `${prefix}/${exports.LOCALE_ACK_PATH}`,
          };
      }
      /**
       * Poll C's managed locale state and converge DSH on it.
       *
       * The runtime is deliberately inert when the route is absent: a 404 or a
       * non-200 answer never calls `setLocale`, so a standalone DSH keeps its own
       * preference. A write happens only when the observed active locale differs.
       */
      class LocaleSyncRuntime {
          environment;
          pluginVersion;
          timer = null;
          clearIntervalFn = null;
          running = false;
          /** Every start (and stop) advances this; a poll may only write for its own generation. */
          generation = 0;
          /** Generations with a poll still awaiting a network/JSON response. */
          inFlightGenerations = new Set();
          controllers = new Map();
          lastAckSignature = null;
          lastError = null;
          lastApplied = null;
          constructor(environment) {
              this.environment = environment;
              this.pluginVersion = environment.pluginVersion ?? exports.PLUGIN_VERSION;
          }
          start() {
              if (this.running)
                  return this.disposerFor(this.generation);
              this.running = true;
              const generation = ++this.generation;
              const setIntervalFn = this.environment.setInterval ??
                  ((callback, ms) => setInterval(callback, ms));
              const clearIntervalFn = this.environment.clearInterval ??
                  ((handle) => clearInterval(handle));
              this.clearIntervalFn = clearIntervalFn;
              this.timer = setIntervalFn(() => {
                  if (!this.isCurrent(generation))
                      return;
                  void this.poll(generation);
              }, exports.LOCALE_POLL_INTERVAL_MS);
              void this.poll(generation);
              return this.disposerFor(generation);
          }
          stop() {
              if (!this.running) {
                  this.clearTimer();
                  return;
              }
              this.running = false;
              this.generation += 1;
              // Abort outstanding requests, but keep their generation records until
              // their polls settle: clearing an in-flight marker would hide a request
              // that is still running and let a stop/start pair lose track of it.
              for (const controller of this.controllers.values())
                  controller.abort();
              this.controllers.clear();
              this.clearTimer();
          }
          diagnostics() {
              return {
                  link: this.lastError === null ? "managed-or-standalone" : "error",
                  active: this.environment.locale.getLocale().active,
                  lastAck: this.lastAckSignature,
                  lastApplied: this.lastApplied,
                  lastError: this.lastError,
              };
          }
          disposerFor(generation) {
              return () => {
                  if (this.running && this.generation === generation)
                      this.stop();
              };
          }
          clearTimer() {
              if (this.timer === null)
                  return;
              const timer = this.timer;
              this.timer = null;
              this.clearIntervalFn?.(timer);
          }
          isCurrent(generation) {
              return this.running && this.generation === generation;
          }
          async poll(generation) {
              if (!this.isCurrent(generation) || this.inFlightGenerations.has(generation))
                  return;
              this.inFlightGenerations.add(generation);
              const controller = new AbortController();
              this.controllers.set(generation, controller);
              try {
                  const response = await this.environment.fetch(this.environment.stateUrl, {
                      method: "GET",
                      headers: { accept: "application/json" },
                      signal: controller.signal,
                  });
                  if (!this.isCurrent(generation))
                      return;
                  if (response.status !== 200) {
                      // 404 is the expected standalone answer; 503 means C has no live
                      // instance yet. Neither may change the native DSH preference.
                      return;
                  }
                  let raw;
                  try {
                      raw = await response.json();
                  }
                  catch {
                      if (this.isCurrent(generation))
                          this.lastError = "state-json";
                      return;
                  }
                  if (!this.isCurrent(generation))
                      return;
                  const parsed = parseManagedLocaleState(raw);
                  if (!parsed.ok) {
                      this.lastError = parsed.reason;
                      return;
                  }
                  const state = parsed.state;
                  let applied = true;
                  let error = null;
                  try {
                      if (this.environment.locale.getLocale().active !== state.locale) {
                          this.environment.locale.setLocale(state.locale);
                      }
                  }
                  catch (caught) {
                      applied = false;
                      error = caught instanceof Error ? caught.message : String(caught);
                  }
                  if (!this.isCurrent(generation))
                      return;
                  const active = this.environment.locale.getLocale().active;
                  if (active !== state.locale)
                      applied = false;
                  this.lastApplied = { revision: state.revision, active, applied };
                  this.lastError = error;
                  const signature = `${state.instanceId}:${state.bridgeGeneration}:${state.revision}:${state.ackToken}:${state.locale}:${active}`;
                  if (this.lastAckSignature === signature && applied)
                      return;
                  if (!this.isCurrent(generation))
                      return;
                  const ackResponse = await this.environment.fetch(this.environment.ackUrl, {
                      method: "POST",
                      headers: {
                          accept: "application/json",
                          "content-type": "application/json",
                      },
                      body: JSON.stringify({
                          protocolVersion: exports.LOCALE_BRIDGE_PROTOCOL_VERSION,
                          source: exports.LOCALE_ACK_SOURCE,
                          instanceId: state.instanceId,
                          bridgeGeneration: state.bridgeGeneration,
                          revision: state.revision,
                          ackToken: state.ackToken,
                          requested: state.locale,
                          active,
                          applied,
                          pluginVersion: this.pluginVersion,
                          error,
                      }),
                      signal: controller.signal,
                  });
                  if (!this.isCurrent(generation))
                      return;
                  if (ackResponse.status === 204) {
                      this.lastAckSignature = signature;
                      this.lastError = applied ? null : error;
                      this.environment.log?.("ca-mode.locale.sync", {
                          revision: state.revision,
                          requested: state.locale,
                          active,
                          applied,
                      });
                  }
              }
              catch (caught) {
                  if (!this.isCurrent(generation))
                      return;
                  this.lastError = caught instanceof Error ? caught.message : String(caught);
              }
              finally {
                  this.inFlightGenerations.delete(generation);
                  if (this.controllers.get(generation) === controller)
                      this.controllers.delete(generation);
              }
          }
      }
      exports.LocaleSyncRuntime = LocaleSyncRuntime;

    };
    __modules["./workspace-session-navigation.js"] = function (module, exports, require) {
      "use strict";
      Object.defineProperty(exports, "__esModule", { value: true });
      exports.WorkspaceSessionNavigation = void 0;
      const STORAGE_KEY = "skill-studio.ca-mode.workspace-session.v1";
      function normalizePath(value, platform) {
          let result = value.replaceAll("\\", "/").replace(/\/+$/, "");
          if (platform === "win32")
              result = result.toLocaleLowerCase("en-US");
          return result;
      }
      function readMap(storage) {
          if (!storage)
              return {};
          try {
              const raw = storage.getItem(STORAGE_KEY);
              if (!raw)
                  return {};
              const parsed = JSON.parse(raw);
              if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed))
                  return {};
              const result = {};
              for (const [key, value] of Object.entries(parsed)) {
                  if (typeof value === "string" && key !== "" && value !== "")
                      result[key] = value;
              }
              return result;
          }
          catch {
              return {};
          }
      }
      class WorkspaceSessionNavigation {
          env;
          platform;
          lastUsed;
          targetPath = null;
          appliedWorkspaceId = null;
          disposed = false;
          reconcileAgain = false;
          activeReconcile = null;
          readyWaiters = new Set();
          sessionReadyWaiters = new Set();
          targetRevision = 0;
          targetChangeWaiters = new Set();
          constructor(environment) {
              this.env = environment;
              this.platform =
                  environment.platform ?? (typeof process === "undefined" ? "" : process.platform);
              this.lastUsed = readMap(environment.storage);
          }
          start() {
              const stops = [
                  this.env.workspaces.list.subscribe(() => {
                      this.resolveReadyWaiters();
                      void this.reconcile();
                  }),
                  this.env.sessions.list.subscribe(() => {
                      this.resolveSessionReadyWaiters();
                      this.rememberCurrent();
                      void this.reconcile();
                  }),
              ];
              // The current main-view selection is an Observable snapshot owned by DSH UI.
              const current = this.env.currentSelection;
              if (current)
                  stops.push(current.subscribe(() => this.rememberCurrent()));
              void this.reconcile();
              return () => {
                  if (this.disposed)
                      return;
                  this.disposed = true;
                  for (const stop of stops)
                      stop();
                  this.resolveReadyWaiters();
                  this.resolveSessionReadyWaiters();
                  for (const resolve of this.targetChangeWaiters)
                      resolve();
                  this.targetChangeWaiters.clear();
              };
          }
          setTargetPath(path) {
              if (this.disposed)
                  return Promise.resolve();
              const nextPath = typeof path === "string" && path.trim() !== "" ? path : null;
              if (nextPath !== this.targetPath) {
                  this.targetPath = nextPath;
                  this.targetRevision += 1;
                  for (const resolve of this.targetChangeWaiters)
                      resolve();
                  this.targetChangeWaiters.clear();
              }
              if (this.targetPath === null)
                  this.appliedWorkspaceId = null;
              return this.reconcile();
          }
          resolveReadyWaiters() {
              if (this.env.workspaces.list.getSnapshot().phase !== "ready" && !this.disposed)
                  return;
              for (const resolve of this.readyWaiters)
                  resolve();
              this.readyWaiters.clear();
          }
          async waitForWorkspaceReady(revision) {
              if (this.disposed || this.env.workspaces.list.getSnapshot().phase === "ready")
                  return;
              await new Promise((resolve) => {
                  const finish = () => {
                      this.readyWaiters.delete(finish);
                      this.targetChangeWaiters.delete(finish);
                      resolve();
                  };
                  this.readyWaiters.add(finish);
                  this.targetChangeWaiters.add(finish);
                  // Close the subscribe/check race if the baseline arrived just before registration.
                  this.resolveReadyWaiters();
                  if (this.disposed || revision !== this.targetRevision)
                      finish();
              });
          }
          resolveSessionReadyWaiters() {
              if (this.env.sessions.list.getSnapshot().phase !== "ready" && !this.disposed)
                  return;
              for (const resolve of this.sessionReadyWaiters)
                  resolve();
              this.sessionReadyWaiters.clear();
          }
          async waitForSessionReady(revision) {
              if (this.disposed || this.env.sessions.list.getSnapshot().phase === "ready")
                  return;
              await new Promise((resolve) => {
                  const finish = () => {
                      this.sessionReadyWaiters.delete(finish);
                      this.targetChangeWaiters.delete(finish);
                      resolve();
                  };
                  this.sessionReadyWaiters.add(finish);
                  this.targetChangeWaiters.add(finish);
                  this.resolveSessionReadyWaiters();
                  if (this.disposed || revision !== this.targetRevision)
                      finish();
              });
          }
          async waitForTargetChange(revision) {
              if (this.disposed || revision !== this.targetRevision)
                  return;
              await new Promise((resolve) => {
                  this.targetChangeWaiters.add(resolve);
                  if (this.disposed || revision !== this.targetRevision) {
                      this.targetChangeWaiters.delete(resolve);
                      resolve();
                  }
              });
          }
          persist() {
              try {
                  this.env.storage?.setItem(STORAGE_KEY, JSON.stringify(this.lastUsed));
              }
              catch {
                  /* storage is optional */
              }
          }
          rememberCurrent() {
              if (this.disposed)
                  return;
              const sessionId = this.env.getCurrentSessionId();
              if (!sessionId || this.appliedWorkspaceId === null)
                  return;
              const snapshot = this.env.workspaces.list.getSnapshot();
              if (snapshot.phase === "pending")
                  return;
              if (snapshot.archivedSessionIds.includes(sessionId))
                  return;
              const workspace = snapshot.items.find((item) => item.sessionIds.includes(sessionId));
              if (!workspace || workspace.workspaceId !== this.appliedWorkspaceId)
                  return;
              if (this.lastUsed[workspace.workspaceId] === sessionId)
                  return;
              this.lastUsed[workspace.workspaceId] = sessionId;
              this.persist();
          }
          reconcile() {
              if (this.disposed)
                  return Promise.resolve();
              this.reconcileAgain = true;
              if (this.activeReconcile !== null)
                  return this.activeReconcile;
              this.activeReconcile = (async () => {
                  while (this.reconcileAgain && !this.disposed) {
                      this.reconcileAgain = false;
                      await this.reconcileOnce();
                  }
              })().finally(() => {
                  this.activeReconcile = null;
                  if (this.reconcileAgain && !this.disposed)
                      void this.reconcile();
              });
              return this.activeReconcile;
          }
          async reconcileOnce() {
              const path = this.targetPath;
              const revision = this.targetRevision;
              if (path === null)
                  return;
              await this.waitForWorkspaceReady(revision);
              if (this.disposed || this.targetPath !== path || this.targetRevision !== revision)
                  return;
              await this.waitForSessionReady(revision);
              if (this.disposed || this.targetPath !== path || this.targetRevision !== revision)
                  return;
              const snapshot = this.env.workspaces.list.getSnapshot();
              let target = snapshot.items.find((item) => normalizePath(item.path, this.platform) === normalizePath(path, this.platform));
              if (!target) {
                  this.appliedWorkspaceId = null;
                  this.env.log?.("ca-mode.workspace-session.register", {});
                  try {
                      // DSH's native Workspace Controller is idempotent by canonical path.
                      target = await this.env.workspaces.create({ path });
                  }
                  catch (error) {
                      this.env.log?.("ca-mode.workspace-session.register-failed", {
                          error: error instanceof Error ? error.message : String(error),
                      });
                      return;
                  }
                  if (this.disposed || this.targetPath !== path || this.targetRevision !== revision)
                      return;
              }
              if (this.appliedWorkspaceId === target.workspaceId)
                  return;
              const current = this.env.getCurrentSessionId();
              const archived = new Set(snapshot.archivedSessionIds);
              const remembered = this.lastUsed[target.workspaceId];
              const rememberedExists = remembered !== undefined &&
                  target.sessionIds.includes(remembered) &&
                  !archived.has(remembered) &&
                  this.env.sessions.list.getSnapshot().byId[remembered] !== undefined;
              if (current &&
                  target.sessionIds.includes(current) &&
                  !archived.has(current) &&
                  (!rememberedExists || remembered === current)) {
                  this.appliedWorkspaceId = target.workspaceId;
                  this.rememberCurrent();
                  return;
              }
              this.appliedWorkspaceId = target.workspaceId;
              if (rememberedExists) {
                  this.env.log?.("ca-mode.workspace-session.restore", {
                      workspaceId: target.workspaceId,
                      source: "last-used",
                  });
                  this.env.uiWorkspace.openSession(remembered);
                  return;
              }
              if (remembered !== undefined) {
                  delete this.lastUsed[target.workspaceId];
                  this.persist();
              }
              this.env.log?.("ca-mode.workspace-session.connect", {
                  workspaceId: target.workspaceId,
                  source: "native-workspace",
              });
              try {
                  await Promise.race([
                      this.env.uiWorkspace.openWorkspace(target.workspaceId),
                      this.waitForTargetChange(revision),
                  ]);
              }
              catch (error) {
                  if (this.targetPath === path && !this.disposed)
                      this.appliedWorkspaceId = null;
                  this.env.log?.("ca-mode.workspace-session.connect-failed", {
                      workspaceId: target.workspaceId,
                      error: error instanceof Error ? error.message : String(error),
                  });
              }
          }
      }
      exports.WorkspaceSessionNavigation = WorkspaceSessionNavigation;

    };
    __modules["./client.js"] = function (module, exports, require) {
      "use strict";
      /**
       * Browser half of CA Mode.
       *
       * DSH's client-module loader materializes the generated `lib/client.js` from
       * this file. The plugin runs the existing C3 workspace bridge, synchronizes
       * the managed DSH locale through the official `ctx.locale` service, and
       * contributes the CA Mode-specific home copy through official UI slots. It
       * never implements an Agent loop, Session, tool, permission or second port.
       */
      Object.defineProperty(exports, "__esModule", { value: true });
      exports.CA_MODE_AGENT_PRESET_ID = void 0;
      exports.currentSessionId = currentSessionId;
      exports.isCaModeBlankHome = isCaModeBlankHome;
      const contract_js_1 = require("./contract.js");
      const i18n_js_1 = require("./i18n.js");
      const locale_sync_js_1 = require("./locale-sync.js");
      const runtime_js_1 = require("./runtime.js");
      const workspace_session_navigation_js_1 = require("./workspace-session-navigation.js");
      function browserWindow() {
          const scope = globalThis;
          return scope.window ?? null;
      }
      /** The preset id this bundle declares in `cordis.patch.yml`. */
      exports.CA_MODE_AGENT_PRESET_ID = "ca";
      /** React is supplied by the DSH browser module table, not bundled here. */
      const React = require("react");
      /** The current DSH main-view Session id, or null when no Session is selected. */
      function currentSessionId(ctx) {
          const ui = typeof ctx.get === "function"
              ? ctx.get("uiSession")
              : undefined;
          const current = ui?.adapter?.current?.getSnapshot?.();
          const fromUi = current?.props?.sessionId ?? current?.key;
          if (typeof fromUi === "string" && fromUi !== "")
              return fromUi;
          const list = ctx.sessions?.list.getSnapshot();
          if (list === undefined)
              return null;
          for (const [id, summary] of Object.entries(list.byId)) {
              if (summary === undefined)
                  continue;
              const retained = summary.retainedBy;
              const mainView = retained === undefined ? 0 : (retained.mainView ?? 0);
              if (mainView > 0)
                  return id;
          }
          return null;
      }
      /** True only for the blank home of a Session using the CA preset. */
      function isCaModeBlankHome(ctx, sessionId) {
          if (sessionId === undefined)
              return false;
          const summary = ctx.sessions?.list.getSnapshot().byId[sessionId];
          const preset = summary?.projectionValues?.agentPreset;
          return (summary?.blank === true &&
              // A new blank Session may not have a recorded preset yet. This bundle
              // declares CA as the profile default, so the unrecorded blank home is CA
              // Mode; an explicit Standard/Chat selection records its id and hides it.
              (preset === undefined || preset === exports.CA_MODE_AGENT_PRESET_ID));
      }
      function useCaModeBlankHome(ctx, sessionId) {
          const list = ctx.sessions?.list;
          if (list === undefined)
              return false;
          return React.useSyncExternalStore((listener) => list.subscribe(listener), () => isCaModeBlankHome(ctx, sessionId));
      }
      function mountCaModeHome(ctx) {
          const slots = ctx.slots;
          const locale = ctx.locale;
          if (slots === undefined || locale === undefined)
              return;
          /** The CA Mode guide is the only placeholder shown for a blank CA Session. */
          const CaModeGuide = (props) => {
              const active = useCaModeBlankHome(ctx, props.sessionId);
              if (!active)
                  return null;
              return props.t?.("home.guide") ?? null;
          };
          /** A compact CA Mode intro above the composer, using DSH theme tokens only. */
          const CaModeHomeDock = (props) => {
              const active = useCaModeBlankHome(ctx, props.sessionId);
              if (!active)
                  return null;
              const t = props.t;
              if (t === undefined)
                  return null;
              return React.createElement("div", {
                  "data-skill-studio": "ca-mode-home",
                  style: {
                      display: "flex",
                      flexDirection: "column",
                      alignItems: "center",
                      gap: "4px",
                      maxWidth: "100%",
                      padding: "0 16px 8px",
                      textAlign: "center",
                      fontFamily: "inherit",
                      lineHeight: 1.45,
                  },
              }, React.createElement("div", {
                  style: {
                      color: "var(--dsw-alias-label-primary)",
                      fontSize: "14px",
                      fontWeight: 600,
                      overflowWrap: "anywhere",
                  },
              }, t("home.subtitle")), React.createElement("div", {
                  style: {
                      color: "var(--dsw-alias-label-secondary)",
                      fontSize: "12px",
                      overflowWrap: "anywhere",
                  },
              }, t("home.tagline")));
          };
          ctx.effect(() => locale.register(i18n_js_1.CA_MODE_LOCALE_NAMESPACE, { zh: i18n_js_1.zh, en: i18n_js_1.en }), "ca-mode: locale dictionary");
          // `slots.inject()` returns the controller for one declaration-bound
          // contribution, and the callback returns the registration disposer. Both
          // disposers must belong to the plugin effect so a plugin unload / re-enable
          // tears the contribution down before the next activation registers it.
          ctx.effect(() => slots.inject("conversation.input.placeholder", () => slots.register({
              name: "conversation.input.placeholder",
              id: "skill-studio-ca-mode-guide",
              locale: i18n_js_1.CA_MODE_LOCALE_NAMESPACE,
              select: (owner) => isCaModeBlankHome(ctx, owner.sessionId) ? { sessionId: owner.sessionId } : null,
          }, CaModeGuide)), "ca-mode: conversation guide slot");
          ctx.effect(() => slots.inject("conversation.input.dock", () => slots.register({
              name: "conversation.input.dock",
              id: "skill-studio-ca-mode-home",
              order: 5,
              locale: i18n_js_1.CA_MODE_LOCALE_NAMESPACE,
          }, CaModeHomeDock)), "ca-mode: conversation home dock slot");
      }
      const plugin = {
          name: "skill-studio-ca-mode",
          inject: ["sessions", "slots", "locale", "workspaces", "uiWorkspace"],
          apply(ctx) {
              const page = browserWindow();
              if (page === null)
                  return;
              // The CA Mode locale dictionary and home slots work in standalone DSH too.
              mountCaModeHome(ctx);
              const workspaceService = typeof ctx.get === "function"
                  ? ctx.get("workspaces")
                  : undefined;
              const uiWorkspace = typeof ctx.get === "function"
                  ? ctx.get("uiWorkspace")
                  : undefined;
              const uiSession = typeof ctx.get === "function" ? ctx.get("uiSession") : undefined;
              let storage;
              try {
                  storage = page.localStorage;
              }
              catch {
                  storage = undefined;
              }
              const workspaceNavigation = workspaceService !== undefined && uiWorkspace !== undefined && ctx.sessions !== undefined
                  ? new workspace_session_navigation_js_1.WorkspaceSessionNavigation({
                      workspaces: workspaceService,
                      sessions: ctx.sessions,
                      uiWorkspace,
                      getCurrentSessionId: () => currentSessionId(ctx),
                      currentSelection: uiSession?.adapter?.current,
                      storage,
                      platform: typeof process === "undefined" ? "" : process.platform,
                  })
                  : undefined;
              if (workspaceNavigation !== undefined) {
                  ctx.effect(() => workspaceNavigation.start(), "ca-mode: per-workspace Session navigation");
              }
              const urls = (0, contract_js_1.bridgeUrls)(page.location.pathname);
              if (urls !== null) {
                  ctx.effect(() => {
                      const environment = {
                          ...urls,
                          fetch: (url, init) => page.fetch(url, init),
                          getCurrentSessionId: () => currentSessionId(ctx),
                          prepareWorkspaceTarget: (targetPath) => workspaceNavigation?.setTargetPath(targetPath ?? null),
                          now: () => Date.now(),
                          setInterval: (callback, ms) => setInterval(callback, ms),
                          clearInterval: (handle) => clearInterval(handle),
                          setTimeout: (callback, ms) => setTimeout(callback, ms),
                          clearTimeout: (handle) => clearTimeout(handle),
                          log: () => { },
                      };
                      const runtime = new runtime_js_1.WorkspaceRuntime(environment);
                      return runtime.start();
                  }, "ca-mode: workspace binding bridge");
              }
              // Managed display-language synchronization. A standalone page never
              // constructs this runtime; even on a managed path, a 404 means the route
              // is absent and no `setLocale` call is made.
              const localeUrls = (0, locale_sync_js_1.localeBridgeUrls)(page.location.pathname);
              if (localeUrls !== null) {
                  const locale = ctx.locale;
                  if (locale !== undefined) {
                      ctx.effect(() => {
                          const runtime = new locale_sync_js_1.LocaleSyncRuntime({
                              ...localeUrls,
                              fetch: (url, init) => page.fetch(url, init),
                              locale: {
                                  getLocale: () => locale.getLocale(),
                                  setLocale: (id) => locale.setLocale(id),
                              },
                              now: () => Date.now(),
                              setInterval: (callback, ms) => setInterval(callback, ms),
                              clearInterval: (handle) => clearInterval(handle),
                              log: () => { },
                          });
                          return runtime.start();
                      }, "ca-mode: managed locale sync");
                  }
              }
          },
      };
      exports.default = plugin;

    };
    function __require(id) {
      if (__modules[id] === undefined) return outerRequire(id);
      var cached = __cache[id];
      if (cached !== undefined) return cached.exports;
      var module = { exports: {} };
      __cache[id] = module;
      __modules[id](module, module.exports, __require);
      return module.exports;
    }
    var entry = __require("./client.js");
    return entry.default !== undefined ? entry.default : entry;
  },
});
