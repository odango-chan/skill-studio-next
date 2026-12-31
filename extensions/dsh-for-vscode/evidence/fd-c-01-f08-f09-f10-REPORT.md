# FD-C-01｜PR #18 第二轮定点整改报告（F08 / F09 / F10）

## 1. 范围、基线与交付状态

- 仓库：`odango-chan/skill-studio-next`
- PR：[#18](https://github.com/odango-chan/skill-studio-next/pull/18)（OPEN / Draft，本轮未合并、未转 Ready、未打 Tag、未发布）
- Issue：[#17](https://github.com/odango-chan/skill-studio-next/issues/17)
- 分支：`feat/c3-workspace-binding-dynamic-sync-20261221`
- 独立复核基线 / 整改前 Head：
  `a74f0604d3f12ec53377f926ea48b0f90cc47140`
- 本轮代码 / tooling Head：
  `dca869704e1ae011511a72c1d4b037bd4a3f98e1`
- F08 / F09 修复提交：
  `3b9e440c6e2d1e7b5c1b7944ee084dc70c03e8bb`
- F10 证据提交：
  `66259dc13d196ad7bbd6bb698b5ebbd2bf7244af`
- 复核意见：
  https://github.com/odango-chan/skill-studio-next/pull/18#issuecomment-7939246325
- 本轮范围：F08、F09 的实际代码修复与测试；F10 VS Code 1.151.1 真实 GUI 证据。
  未引入新的 Workspace Manager、Theme Manager 或跨宿主 Runtime；未修改 main；未重构
  Webview 生命周期。

## 2. Finding 根因与整改

### F08 — 已关闭旧 Session 的 Session-switch Fence 无法结算（P1）

**根因**

Host `fenceHandler` 在解析请求后先检查 `agents.get(sessionId)`；Session 已关闭时直接
返回 `409 session-not-live`，发生在 `sessionState(sessionId)`、stamp 分类、
`state.latest` 更新与 `abortActive` 之前。Runtime 将该 409 分类为 `CONFLICT`，
`previousSessionId` 一直保留旧 Session A，B 永远无法继续同步。

**整改**

1. Host 先建立/读取该 Session 的 `SessionState`，执行完整的 stamp 校验与排序；
   已关闭 Session 不再直接返回 `session-not-live`。
2. 对可接受的新 stamp 推进 `state.latest`，并统一调用 `abortActive` 取消旧 set。
3. 对已关闭 Session 和 `session-switch` Fence，等待 `state.tail` 上的排队/执行中 set
   完成取消/恢复后再响应；响应前再次确认该 stamp 仍是最新请求，否则返回
   `409 stale-revision` 和最新 Host stamp。
4. 无活动请求的已关闭 Session 在完整身份匹配后返回 200 accepted 结算；已提交但响应
   未返回的旧 set 先完成恢复，旧 Session 的迟到 set 也不能再改动目录。
5. 已关闭 Session 的迟到 set 仍返回 `409 session-not-live`，不能修改目录。

### F09 — 501 Unsupported Fence 无法完成状态闭环（P2）

**根因**

Host 在缺少 `workingDirectory` 原生服务时返回的 501 没有完整请求身份；Runtime 没有
显式处理 501，将其归入 5xx `RETRYABLE_FAILURE`/`CONFLICT`；`isSettledFence()` 不接受
`UNSUPPORTED`。`sendAck()` 因此持续抑制 unsupported ACK，C 长期停留在 `SYNCING`。

**整改**

1. Host 在无原生服务时仍先推进该 Session 的请求 stamp、取消并排空已由 Host 管理的旧
   set，确认没有未决操作后再返回 HTTP 501。
2. 501 响应包含完整身份：`instanceId`、`bridgeGeneration`、`revision`、
   `revisionIssuedAt`、`ackToken`、`sessionId`，并携带 `supported:false`、
   `settled:true` 作为 Host 的明确安全结算证明。
3. Runtime 仅在 `ok:false`、`supported:false`、`settled:true` 且上述全部身份字段匹配
   请求时，才把 501 分类为可结算的 `UNSUPPORTED`（`retryable:false`）。
4. `isSettledFence()` 只接受不可重试的 `UNSUPPORTED`；普通 404、400、其他 4xx、
   身份不匹配的 501 与未证明 settled 的 501 仍不结算、继续重试。
5. `sendAck()` 在 unsupported 路径完成一次可验证的 Fence 结算后发送明确 ACK；C 收到后
   从 `SYNCING` 进入 `UNSUPPORTED_WORKSPACE`，且不会清除已有的 DSH 手动工作目录选择。

## 3. 修改文件及实际 Diff

完整实际 Diff 已保存为：
[fd-c-01-f08-f09-f10-changes.patch](fd-c-01-f08-f09-f10-changes.patch)
（`git diff a74f0604d3f12ec53377f926ea48b0f90cc47140..dca869704e1ae011511a72c1d4b037bd4a3f98e1`，
共 12 个文件、+1255 / -120 行）。

| 文件 | 修改内容 |
| --- | --- |
| `dsh/plugins/ca-mode/src/index.ts` | F08/F09 Host Fence：推进 stamp、不再对已关闭 Session 提前 409、取消/排空、完整身份、`settled:true` |
| `dsh/plugins/ca-mode/src/runtime.ts` | F09 显式 501 分类、身份匹配、UNSUPPORTED 结算规则 |
| `dsh/plugins/ca-mode/src/contract.ts` | `HostFenceResponse.settled` 字段与解析 |
| `dsh/plugins/ca-mode/lib/index.js` | 从 `src/` 重新生成 |
| `dsh/plugins/ca-mode/lib/contract.js` | 从 `src/` 重新生成 |
| `dsh/plugins/ca-mode/lib/client.js` | 从 `src/` 重新生成 |
| `dsh/plugins/ca-mode/test/host.test.ts` | F08/F09 Host 异步 gate 测试 |
| `dsh/plugins/ca-mode/test/runtime.test.ts` | F08/F09 Runtime 异步 gate / 响应身份测试 |
| `dsh/plugins/ca-mode/test/contract.test.ts` | 501 settled 身份解析测试 |
| `extensions/dsh-for-vscode/test/unit/workspace-sync.test.ts` | C 侧 unsupported 闭环与手动选择保留测试 |
| `dsh/plugins/ca-mode/README.md` | Fence 语义文档 |
| `scripts/dsh-for-vscode/gui-chat-acceptance.mjs` | F10 版本/证据/截图/耗时/Session ID 记录能力 |

### 关键源码 Diff

```diff
diff --git a/dsh/plugins/ca-mode/src/contract.ts b/dsh/plugins/ca-mode/src/contract.ts
index 66a0936..160cb4b 100644
--- a/dsh/plugins/ca-mode/src/contract.ts
+++ b/dsh/plugins/ca-mode/src/contract.ts
@@ -115,6 +115,12 @@ export interface HostFenceStamp {
 export interface HostFenceResponse {
   readonly ok: boolean;
   readonly supported: boolean;
+  /**
+   * True only when the Host explicitly proved that this fence is safely
+   * settled. An unsupported fence (HTTP 501) is accepted only with this flag
+   * and a complete matching identity.
+   */
+  readonly settled: boolean;
   readonly sessionId: string | null;
   readonly cwd: string | null;
   readonly revision: number | null;
@@ -320,6 +326,8 @@ function parseHostFenceStamp(value: unknown): HostFenceStamp | null {
 export function parseHostFenceResponse(raw: unknown): HostFenceResponse | null {
   if (!isRecord(raw)) return null;
   if (typeof raw.ok !== "boolean" || typeof raw.supported !== "boolean") return null;
+  const settled = raw.settled === undefined ? false : raw.settled;
+  if (typeof settled !== "boolean") return null;
   const sessionId = optionalBoundedText(raw.sessionId, 128);
   const cwd = optionalBoundedText(raw.cwd, 4096);
   const revision = optionalNonNegativeInteger(raw.revision);
@@ -353,6 +361,7 @@ export function parseHostFenceResponse(raw: unknown): HostFenceResponse | null {
   return {
     ok: raw.ok,
     supported: raw.supported,
+    settled,
     sessionId,
     cwd,
     revision,
```

```diff
diff --git a/dsh/plugins/ca-mode/src/index.ts b/dsh/plugins/ca-mode/src/index.ts
index 94bd669..415026a 100644
--- a/dsh/plugins/ca-mode/src/index.ts
+++ b/dsh/plugins/ca-mode/src/index.ts
@@ -16,6 +16,7 @@
 import { realpathSync } from "node:fs";
 import { isAbsolute } from "node:path";
 import {
+  type HostFenceStamp,
   WORKSPACE_ACK_SOURCE,
   WORKSPACE_BRIDGE_PROTOCOL_VERSION,
   WORKSPACE_HOST_FENCE_PATH,
@@ -908,29 +909,6 @@ export function apply(ctx: HostContext): void {
     const fenceScope: WorkspaceFencePurpose =
       purpose === "session-switch" ? "session-switch" : "state";
     const { agents, workingDirectory } = services();
-    if (agents === undefined || workingDirectory === undefined) {
-      writeJson(res, 501, {
-        ok: false,
-        supported: false,
-        sessionId,
-        cwd: null,
-        error: "working-directory-service-missing",
-        reason: "dsh-working-directory-unsupported",
-      });
-      return;
-    }
-    const agent = agents.get(sessionId);
-    if (agent === undefined) {
-      writeJson(res, 409, {
-        ok: false,
-        supported: true,
-        sessionId,
-        cwd: null,
-        error: "session-not-live",
-        reason: "session-not-live",
-      });
-      return;
-    }
     const state = sessionState(sessionId);
     const stamp: RequestStamp = {
       bridgeGeneration,
@@ -944,28 +922,21 @@ export function apply(ctx: HostContext): void {
       path: null,
     };
     const order = classifyRequest(state.latest, stamp);
-    const latestStamp =
-      state.latest === null
-        ? null
-        : {
-            instanceId: state.latest.instanceId,
-            bridgeGeneration: state.latest.bridgeGeneration,
-            revision: state.latest.revision,
-            revisionIssuedAt: state.latest.revisionIssuedAt,
-            ackToken: state.latest.ackToken,
-            kind: state.latest.kind,
-            fenceScope: state.latest.fenceScope,
-          };
+    const liveAgent = agents?.get(sessionId);
+    const reportCwd = (): string | null =>
+      workingDirectory !== undefined && liveAgent !== undefined
+        ? currentCwd(workingDirectory, liveAgent)
+        : null;
     if (order === "stale" || order === "conflict") {
       writeJson(res, 409, {
         ok: false,
-        supported: true,
+        supported: agents !== undefined && workingDirectory !== undefined,
         sessionId,
-        cwd: currentCwd(workingDirectory, agent),
+        cwd: reportCwd(),
         error: order === "stale" ? "stale-revision" : "revision-conflict",
         reason: order === "stale" ? "stale-revision" : "revision-conflict",
         external: publicExternal(state.external),
-        latest: latestStamp,
+        latest: latestFenceStamp(state),
       });
       return;
     }
@@ -976,14 +947,97 @@ export function apply(ctx: HostContext): void {
           state.latest.instanceId !== stamp.instanceId);
       state.latest = stamp;
       if (lifecycleChanged) state.manualEpoch = 0;
-      // Fencing is the cancellation point for any older in-flight set.
-      abortActive(state, "fenced");
+    }
+    // Fencing is the cancellation point for any older in-flight set. A closed
+    // Session still has to fence its old request state before it can settle.
+    abortActive(state, "fenced");
+    // A closed Session (or a Host without the native service) has no later set
+    // that would serialize behind the cancelled work. Wait until every set that
+    // was already queued or executing has finished its abort/restore before
+    // reporting the fence as settled; otherwise a late native commit could
+    // still land after the caller believed the old Session was safely fenced.
+    const drainPendingSets = async (): Promise<void> => {
+      await state.tail;
+    };
+    const fenceWasSuperseded = (): boolean => !isCurrent(state, stamp);
+    const reportSupersededAfterDrain = (): void => {
+      writeJson(res, 409, {
+        ok: false,
+        supported: agents !== undefined && workingDirectory !== undefined,
+        sessionId,
+        cwd: reportCwd(),
+        error: "stale-revision",
+        reason: "stale-revision",
+        external: publicExternal(state.external),
+        latest: latestFenceStamp(state),
+      });
+    };
+    const identity = {
+      instanceId: stamp.instanceId,
+      bridgeGeneration: stamp.bridgeGeneration,
+      revision: stamp.revision,
+      revisionIssuedAt: stamp.revisionIssuedAt,
+      ackToken: stamp.ackToken,
+    };
+    if (workingDirectory === undefined || agents === undefined) {
+      await drainPendingSets();
+      if (fenceWasSuperseded()) {
+        reportSupersededAfterDrain();
+        return;
+      }
+      writeJson(res, 501, {
+        ok: false,
+        supported: false,
+        settled: true,
+        sessionId,
+        cwd: null,
+        ...identity,
+        error: "working-directory-service-missing",
+        reason: "dsh-working-directory-unsupported",
+      });
+      return;
+    }
+    if (liveAgent === undefined) {
+      await drainPendingSets();
+      if (fenceWasSuperseded()) {
+        reportSupersededAfterDrain();
+        return;
+      }
+      writeJson(res, 200, {
+        ok: true,
+        supported: true,
+        settled: true,
+        sessionId,
+        cwd: null,
+        ...identity,
+        error: null,
+        reason: null,
+        external: publicExternal(state.external),
+      });
+      return;
+    }
+    if (fenceScope === "session-switch") {
+      await drainPendingSets();
+      if (fenceWasSuperseded()) {
+        reportSupersededAfterDrain();
+        return;
+      }
     }
     writeJson(res, 200, {
       ok: true,
       supported: true,
       sessionId,
-      cwd: currentCwd(workingDirectory, agent),
+      cwd: currentCwd(workingDirectory, liveAgent),
       instanceId: stamp.instanceId,
       bridgeGeneration: stamp.bridgeGeneration,
       revision: stamp.revision,
```

```diff
diff --git a/dsh/plugins/ca-mode/src/runtime.ts b/dsh/plugins/ca-mode/src/runtime.ts
index 20345e0..70e7ac2 100644
--- a/dsh/plugins/ca-mode/src/runtime.ts
+++ b/dsh/plugins/ca-mode/src/runtime.ts
@@ -14,6 +14,7 @@
 
 import {
   buildAck,
+  type HostFenceResponse,
   type HostFenceStamp,
   type HostSetResult,
   type HostStatus,
@@ -780,19 +781,17 @@ export class WorkspaceRuntime {
       reason,
       retryable,
     });
+    const matchesIdentity = (parsed: HostFenceResponse): boolean =>
+      parsed.sessionId === sessionId &&
+      parsed.instanceId === state.instanceId &&
+      parsed.bridgeGeneration === state.bridgeGeneration &&
+      parsed.revision === state.revision &&
+      parsed.revisionIssuedAt === state.revisionIssuedAt &&
+      parsed.ackToken === state.ackToken;
     if (response.ok) {
       const parsed = parseHostFenceResponse(response.body);
       if (parsed === null) return failed("CONFLICT", "fence-response-invalid");
-      if (
-        parsed.ok &&
-        parsed.supported &&
-        parsed.sessionId === sessionId &&
-        parsed.instanceId === state.instanceId &&
-        parsed.bridgeGeneration === state.bridgeGeneration &&
-        parsed.revision === state.revision &&
-        parsed.revisionIssuedAt === state.revisionIssuedAt &&
-        parsed.ackToken === state.ackToken
-      ) {
+      if (parsed.ok && parsed.supported && matchesIdentity(parsed)) {
         return {
           outcome: "ACCEPTED",
           sessionId,
@@ -827,6 +826,31 @@ export class WorkspaceRuntime {
       }
       return failed("CONFLICT", error ?? "revision-conflict");
     }
+    if (response.status === 501) {
+      if (parsed === null) return failed("CONFLICT", "fence-response-invalid");
+      if (
+        parsed.ok === false &&
+        parsed.supported === false &&
+        parsed.settled === true &&
+        matchesIdentity(parsed)
+      ) {
+        // The Host has no native working-directory service, but it advanced
+        // this Session's request state and confirmed that no older operation
+        // is outstanding. That explicit proof is the only way UNSUPPORTED may
+        // settle the fence; a generic 404/4xx or a foreign 501 must not.
+        return {
+          outcome: "UNSUPPORTED",
+          sessionId,
+          revision: state.revision,
+          reason: parsed.reason ?? parsed.error ?? "dsh-working-directory-unsupported",
+          retryable: false,
+        };
+      }
+      return failed(
+        "CONFLICT",
+        parsed.settled ? "fence-response-mismatch" : "fence-unsupported-unsettled",
+      );
+    }
     if (response.status === 503 || response.status >= 500) {
       return failed("RETRYABLE_FAILURE", `host-fence-http-${response.status}`);
     }
@@ -1000,7 +1024,11 @@ export class WorkspaceRuntime {
 }
 
 function isSettledFence(result: WorkspaceFenceResult): boolean {
-  return result.outcome === "ACCEPTED" || result.outcome === "SUPERSEDED_BY_NEWER";
+  return (
+    result.outcome === "ACCEPTED" ||
+    result.outcome === "SUPERSEDED_BY_NEWER" ||
+    (result.outcome === "UNSUPPORTED" && !result.retryable)
+  );
 }
 
 /**
```

## 4. 新增/补充测试与结果

### Host（真实 loopback HTTP + 真实异步 gate）

新增 7 个用例（`dsh/plugins/ca-mode/test/host.test.ts`）：

- `F08 closed Session fencing`
  - fences a live A before switching and keeps its directory while B syncs
  - drains a live A's executing set before confirming the session-switch fence
  - settles a closed Session fence with full identity when no set is active
  - aborts and drains an executing set before settling a closed Session fence
  - restores a committed set after a closed Session is fenced before B syncs
  - 覆盖：A 正常运行切换 B；A set 执行中关闭 A；A set 已提交但响应未返回时关闭 A；
    A 无活动请求时关闭；旧 Session 迟到 set 不能修改目录；B 最终正常 set。
- `F09 Host unsupported fence settlement`
  - returns a settled 501 with full identity and advances the fence without the native service
  - drains an outstanding set before answering an unsupported fence
  - 覆盖：无原生服务且无活动任务；无原生服务且存在活动任务；stamp 推进；
    完整身份与 `settled:true`。

### Runtime（真实异步 gate 控制并发时序）

新增 12 个用例（含参数化 6 个身份字段；`dsh/plugins/ca-mode/test/runtime.test.ts`）：

- `F08 closed Session fencing`
  - accepts a closed A fence with full identity and null cwd, then syncs B
  - waits for closed A's executing set and never acknowledges A after switching
  - suppresses A's delayed committed response after B already synced
- `F09 unsupported fence settlement`
  - settles a fully matched 501 unsupported fence and delivers the unsupported ACK
  - it.each：sessionId / instanceId / bridgeGeneration / revision / revisionIssuedAt /
    ackToken 任一不匹配的 501 均不结算
  - does not treat an ordinary 404 or 400 fence as an unsupported settlement
  - never applies a target when the Host is unsupported and C reports manual
- 另扩展 `contract.test.ts`：解析 `settled:true` 的 501 完整身份响应，拒绝非法 `settled` 类型。

### C（Extension Host 侧）

新增 1 个用例（`extensions/dsh-for-vscode/test/unit/workspace-sync.test.ts`）：

- settles unsupported feedback out of SYNCING without losing a manual choice：
  unsupported ACK 后进入 `UNSUPPORTED_WORKSPACE`（不永久停留 `SYNCING`），
  同时保留 DSH MANUAL 状态与 `/work/other` 手动目录，后续显式 resume 可恢复 FOLLOW。

### 测试结果

```text
pnpm exec vitest run dsh/plugins/ca-mode/test extensions/dsh-for-vscode/test/unit/workspace-sync.test.ts
 Test Files  4 passed (4)
      Tests  102 passed (102)
```

```text
pnpm run test
 Test Files  43 passed | 1 skipped (44)
      Tests  657 passed | 5 skipped (662)
```

说明：在同时运行 `build:extension` / 其他重负载任务时，两次全量并行运行曾出现
`extensions/dsh-for-vscode/test/unit/local-adapter-theme.test.ts` 的既有
`refuses a malformed ack body and an oversized one` 用例 ECONNRESET；单独运行该文件与
单独运行全量 `pnpm run test` 均通过（657 passed / 5 skipped）。该用例与 F08/F09 无关，
CI 的 Windows/Ubuntu Foundation job 均通过。

## 5. 全量检查、构建与 CI

- `pnpm run typecheck`：PASS（根工程 + `extensions/dsh-for-vscode`）
- `pnpm run build:extension`：PASS
- `pnpm run check:ca-mode-plugin`：PASS（`ca-mode plugin artifacts are up to date`）
- Biome：
  - CI 的 `Strict typecheck, unit tests, Biome, VS Code test build` 与
    `Repeat checks after build artifacts exist` 均 PASS（Windows / Ubuntu）。
  - 本地 `pnpm run lint` 因本机被 `.gitignore` 忽略的
    `.agents/worktrees/*/biome.json` 嵌套配置目录而被 Biome 阻断（非仓库配置问题）；
    对仓库配置覆盖的 140 个已跟踪文件执行 Biome 检查得到 0 error、3 个既有 warning。
- CI Run（代码 / tooling Head `dca8697`）：
  - `TypeScript Foundation (candidate)` Run ID `51004381741`：**success**
    - Demo VSIX artifact / windows-latest：success
    - Foundation / windows-latest：success
    - Foundation / ubuntu-latest：success
    - https://github.com/odango-chan/skill-studio-next/actions/runs/51004381741
  - `governance-check` PR Run ID `51004381714`：**success**
    - https://github.com/odango-chan/skill-studio-next/actions/runs/51004381714

## 6. F10 — VS Code 1.151.1 真实 GUI 验证

**实际环境（非模拟）**

| 项目 | 实测值 |
| --- | --- |
| 平台 | Windows 11 / win32-x64 |
| VS Code | **1.151.1**，本机安装 `C:\Users\<user>\AppData\Local\Programs\Microsoft VS Code\Code.exe`（`source:"env"`） |
| DSH | `0.3.0-rc.2` |
| Node / Chromium / Electron | v24.18.0 / Chrome 150.0.7871.250 / Electron 43.8.13 |
| 证据来源 | commit `dca869704e1ae011511a72c1d4b037bd4a3f98e1`，`worktree.dirty=false` |
| 运行命令 | `pnpm run test:extension-gui`（脚本允许 `SSN_VSCODE_VERSION=1.151.1` 与本机 executable，实际通过 `SSN_VSCODE_EXECUTABLE` 打开 1.151.1） |
| 证据文件 | [gui-chat-vscode-1.151.1.json](gui-chat-vscode-1.151.1.json) |
| 测试日志 | [f10-vscode-1.151.1/run.log](f10-vscode-1.151.1/run.log) |
| 截图 | [初始 workbench](f10-vscode-1.151.1/f10-workbench-initial.png) / [A→B 后 workbench](f10-vscode-1.151.1/f10-workbench-after-switch-b.png) |

**初始 Workspace 启动**：GUI.02 真实 VS Code 1.151.1 Desktop 窗口启动并附上 CDP；
GUI.03 真实键盘命令面板打开 DSH Chat；GUI.04 真实 DSH Web UI 经 loopback adapter 嵌入；
GUI.05/06 真实输入并收到真实 Agent 回复（`FD-C-01-C2-GUI-OK`）；全部 PASS。

**A→B Workspace 切换实测（GUI.11）**

| 指标 | 实测值 |
| --- | --- |
| 切换前目标 | `project-a`（临时隔离目录） |
| 切换后最终目标 | `project-b`，`SYNCED` |
| Webview 是否重建 | **是**（`webviewPagePersisted=false`，`webviewRebuilt=true`） |
| 恢复到可交互耗时 | `syncedElapsedMs=25427`，`interactiveElapsedMs=25428`（从切换开始到 DSH composer 可交互，真实计时） |
| DSH PID 切换前/后 | `66108` / `66108`（未重启） |
| Session ID 切换前/后 | `session-8c64748b-5069-4005-b4b5-b1fa1c19ed29` / 同一 ID（`sessionPreserved=true`） |
| Chat 历史 | 切换后仍渲染（`chatStillRendered=true`） |
| 新 Workspace marker | 真实 Agent 读取到 `PROJECT-B-MARKER` |
| 其他 | B→C、MANUAL 保留、Restore Follow、双窗口独立实例等既有 GUI 步骤在本 1.151.1 运行中全部 PASS；证据总结果 16 passed / 0 failed / 0 blocked / 0 not run |

截图已实际保存到 `extensions/dsh-for-vscode/evidence/f10-vscode-1.151.1/`（两份真实
VS Code workbench 截图，PNG，1805×1132）。本次运行未声称 Webview 重建“无感”或未发生；
报告中的 `webviewRebuilt=true` 与 `interactiveElapsedMs=25428` 即为实际观测。

## 7. 尚存风险与未解决问题

1. **Webview 生命周期未改动**：按本轮约束未做架构重构；A→B 切换仍会重建 Webview，
   实测恢复可交互约 25.4 秒。该体验问题需另行提出方案并经 Owner 确认。
2. **真实 DSH 多 Session 关闭专项**：F08 的已关闭 Session 场景由 Host/Runtime 真实
   异步 gate 测试覆盖；真实 GUI 验证覆盖的是同一 DSH Session 的 Workspace 切换，
   未新增真实 GUI 多 Session 关闭专项。
3. **DSH 原生服务缺失**：真实 DSH 0.3.0-rc.2 提供 `workingDirectory`，无不支持服务环境；
   F09 的 501 路径由 Host loopback HTTP 测试 + Runtime 响应测试覆盖，未在真实 DSH GUI
   中构造缺失原生服务环境。
4. **既有并发 flake**：`local-adapter-theme.test.ts` 在重负载并行运行时偶发 ECONNRESET；
   与 F08/F09 无直接关系，单独运行及 CI 通过。若后续全量并行仍出现，应另行处理。
5. **本地 lint 环境差异**：本机被忽略的 `.agents/worktrees/*/biome.json` 导致根
   `pnpm run lint` 无法直接扫描；CI 的 Biome 检查为 PASS，配置覆盖文件检查为 0 error。
6. PR 仍保持 **OPEN / Draft**，未合并、未转 Ready、未打 Tag、未发布；等待独立复核新 Head。

## 8. 证据清单

- 代码修复：`3b9e440`（F08/F09）
- F10 tooling：`dca8697`
- 完整 Diff：`fd-c-01-f08-f09-f10-changes.patch`
- F10 证据 JSON：`gui-chat-vscode-1.151.1.json`
- F10 日志：`f10-vscode-1.151.1/run.log`
- F10 截图：`f10-vscode-1.151.1/f10-workbench-initial.png`、
  `f10-vscode-1.151.1/f10-workbench-after-switch-b.png`
- 保留了上一轮 `gui-chat.json`（1.150.0）与其他历史证据，未删除失败/历史证据。
