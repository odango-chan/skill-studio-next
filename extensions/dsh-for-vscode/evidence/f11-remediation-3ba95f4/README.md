# F11 独立复核整改证据（R01–R04）

> 本目录是实施者本地真实执行证据，不是独立复核结论。独立验收状态：**NOT_RUN**。

## 1. 绑定

| 项目 | 值 |
| --- | --- |
| PR base（main） | `35530a113eb23e5a944c1662bda25e4dfb043403` |
| 本轮修复 / 验收脚本提交（实际测试 Head） | `3ba95f40e35e629e88551297337431ec7a76b96e` |
| 干净 checkout | 在独立 detached git worktree 上检出 `3ba95f4`；执行前 `git status --porcelain` 为空 |
| VS Code | 1.151.1 |
| DSH（本次 GUI / 生命周期） | `0.2.2-rc.5`（`SSN_DSH_LAUNCHER` 指向本机 pinned npm 安装） |
| 干净构建的 VSIX SHA-256 | `0d79d25d73ba4dd96ac64b4af5c449d2e02783fb8b6b7a6207ac48f8dbffc9e3` |
| VSIX 内 `extension/dist/src/extension.js` SHA-256 | `b1d7a79bcb784c0f15778685ea04f20aca02b15e9e944e8bbd0e4067d35edbf4` |
| 安装后 `dist/src/extension.js` SHA-256 | 同上（`matchesVsixEntry=true`） |

`clean-vsix-evidence.json` 汇总了上述绑定与测试结果。GUI 测试通过隔离 profile 的
`--install-extension <clean VSIX>` 安装被测扩展，启动时不再传
`--extensionDevelopmentPath`。

## 2. 命令

```powershell
# 干净 worktree 中
pnpm install --frozen-lockfile
pnpm run build:extension
Push-Location extensions/dsh-for-vscode
pnpm exec vsce package --no-dependencies --allow-missing-repository -o <temp>\skill-studio-dsh.vsix
Pop-Location

$env:SSN_F10_EXTENSION_VSIX = "<temp>\skill-studio-dsh.vsix"
$env:SSN_F10_VSIX_ENTRY_SHA256 = "b1d7a79bcb784c0f15778685ea04f20aca02b15e9e944e8bbd0e4067d35edbf4"
$env:SSN_DSH_LAUNCHER = "<temp>\dsh-pinned-0.2.2-rc.5\node_modules\.bin\dsh.cmd"
$env:SSN_DSH_VERSION = "0.2.2-rc.5"

$env:SSN_F10_TF_TJ_SCENARIO = "tj"
node scripts/dsh-for-vscode/f10-tf-tj-gui-acceptance.mjs
$env:SSN_F10_TF_TJ_SCENARIO = "tf"
node scripts/dsh-for-vscode/f10-tf-tj-gui-acceptance.mjs

pnpm run test:extension-lifecycle
node scripts/dsh-for-vscode/instance-concurrency.mjs --no-evidence
pnpm exec vitest run extensions/dsh-for-vscode/test/unit
```

## 3. 结果摘要

| 检查 | 结果 | 证据 |
| --- | --- | --- |
| 干净 VSIX T-J（DSH 0.2.2-rc.5） | **16/16 PASS**，exit 0 | `tj-dsh-0.2.2-clean-vsix/` |
| 干净 VSIX T-F（DSH 0.2.2-rc.5） | **24/24 PASS**，exit 0 | `tf-dsh-0.2.2-clean-vsix/` |
| 干净 VSIX T-J（DSH 0.3.0-rc.2，回归对照） | **16/16 PASS**，exit 0 | `tj-dsh-0.3.0-clean-vsix/` |
| 真实 DSH 生命周期 | **15/15 PASS**，C1.02 版本探针 PASS | `lifecycle-dsh-0.2.2/` |
| 真实跨进程并发 | **12/12 PASS** | `concurrency-dsh-0.2.2-run.log` |
| 扩展单元测试 | **36 passed / 1 skipped** 文件，**503 passed / 5 skipped** 测试 | `unit.log` |
| 类型检查 / 范围 Lint | exit 0；仅 2 条既有 warning | `typecheck.log`、`biome.log` |

### T-J 关键值

- 初始 / 最终 DSH PID：`69416` / `69416`
- instanceId：`463edd17b5f53286934f7c0e`
- windowId：`vw-1654ac56618071439f83e4e1`
- Session ID：`session-3a9782d2-8499-4755-ad88-938c6c53eaeb`
- Chat 历史 token：`TJ-HISTORY-9e742286-0dc1-439e-8123-d0af7f37e821`
- 日志：`extension.activation-adoption` → `dshChat.session.restore-requested` →
  `dshChat.session.restore-confirmed`

### T-F 关键值

- 初始 / 最终 DSH PID：`18764` / `18764`
- instanceId：`3a7944fd3cdf3fca140110e8`
- windowId：`vw-e670396f4d4aae4c66648e9b`
- Session ID：`session-02e17e17-1119-496e-85e4-504f7da534fb`
- Chat 历史 token：`TF-HISTORY-01aac244-00a2-452c-b6f1-3dd899a6e440`

## 4. 文件

- `clean-vsix-evidence.json`：绑定、VSIX、结果与关键值汇总；
- `tj-dsh-0.2.2-clean-vsix/`：T-J `diagnostic.json`、扩展输出、exthost、运行日志、截图；
- `tf-dsh-0.2.2-clean-vsix/`：T-F 同上；
- `tj-dsh-0.3.0-clean-vsix/`：DSH 0.3.0-rc.2 的干净 VSIX T-J 回归证据；
- `lifecycle-dsh-0.2.2/`：真实 DSH 生命周期 JSON 与日志；
- 根目录日志：`build.log`、`package-vsix.log`、`unit.log`、`typecheck.log`、
  `biome.log`、`concurrency-dsh-0.2.2-run.log`。

旧 `f10-*` 目录仍保留为历史 F10 证据，未被本轮覆盖。
