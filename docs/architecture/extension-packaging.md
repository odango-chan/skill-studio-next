# SKILL Studio Extension 打包与安装设计

> 状态：DRAFT（设计定义；安装验证矩阵全部 NOT_RUN） · 修订日期：2026-12-09
> 跟踪：[Issue #23](https://github.com/odango-chan/dsh-skill-studio/issues/23) · 关联 PR #24
> 关联：[Package Explorer 设计](package-explorer-extension.md) · [Skill Python 设计](skill-python-extension.md) · [公共 API](extension-api.md) · [Dependency 契约](dependency-contract.md) · [Demo Gate](demo-gates.md)

本文固定三个交付单元的 Extension ID、manifest 骨架、`extensionDependencies` / `extensionPack` 语义差异，以及 Windows VS Code Desktop 的安装/启用/禁用/卸载/重启验证矩阵。本轮只定义验证方法，**不宣称已实测通过**。

## 1. 目的与已确认 ID

| 单元 | 角色 | Extension ID | manifest `name` | `displayName` | Demo 版本 | 可独立安装 |
|---|---|---|---|---|---|---|
| Package Explorer | 只读基础 Extension | `odango-chan.skill-package-explorer` | `skill-package-explorer` | `SKILL Studio Package Explorer` | `0.1.0` | 是 |
| Skill Python | 功能 Extension | `odango-chan.skill-python` | `skill-python` | `SKILL Studio Skill Python` | `0.1.0` | 需 Package Explorer |
| SKILL Studio Pack | 安装分组 | `odango-chan.skill-studio-pack` | `skill-studio-pack` | `SKILL Studio Pack` | `0.1.0` | 是（仅安装分组） |

- Publisher 统一为 `odango-chan`；VS Code Extension ID 为 `<publisher>.<name>`。
- 两个 Extension 的源码与测试均用 TypeScript；Pack 只有 manifest 元数据、无运行时代码；两个 Extension 均不依赖 DSH Client/Core/Session/Workspace Bridge 作为运行时依赖。
- Pack **无业务逻辑、无第三个运行时服务**，只组合安装两个 Extension。

## 2. 现有 manifest 证据

现有分支 `feat/vscode-ui-round` 的 `vscode-extension/package.json` 是 publisher / name / version / engines 的真实证据：

| 字段 | 值 |
|---|---|
| `publisher` | `odango-chan` |
| `name` | `skill-studio` |
| `version` | `0.4.0` |
| `engines.vscode` | `^1.91.0` |
| 对应 Extension ID | `odango-chan.skill-studio` |
| 产品性质 | 并行的 DSH 集成产品线（主题/文件图标 + DSH Chat 右侧栏 + 本地 DSH 启动） |

结论：

- `odango-chan.skill-studio` **不属于**本次三单元，**禁止占用、覆盖或改写**；两个新 Extension 使用新 `name`，不复用该 ID。
- 新 Extension 的 `engines.vscode` 沿用 `^1.91.0` 基线；实现阶段若需提高下限，必须单独记录兼容性影响，不在本设计 PR 变更。
- Marketplace 发布、publisher 验证、签名不在本轮范围（NOT_RUN）；Demo 使用本地 VSIX。

## 3. Package Explorer manifest 骨架

```jsonc
{
  "name": "skill-package-explorer",
  "displayName": "SKILL Studio Package Explorer",
  "publisher": "odango-chan",
  "version": "0.1.0",
  "engines": { "vscode": "^1.91.0" },
  "main": "./dist/extension.js",
  "activationEvents": [
    "onView:skillPackageExplorer.skills",
    "onView:skillPackageExplorer.dependencies",
    "onCommand:skillPackageExplorer.openResource",
    "onCommand:skillPackageExplorer.revealInFiles",
    "onCommand:skillPackageExplorer.copyRelativePath",
    "onCommand:skillPackageExplorer.refresh",
    "onCommand:skillPackageExplorer.inspectPackage",
    "onCommand:skillPackageExplorer.inspectDependencySnapshot"
  ],
  "contributes": {
    "viewsContainers": {
      "activitybar": [
        { "id": "skillPackageExplorer", "title": "Package Explorer", "icon": "media/package-explorer.svg" }
      ]
    },
    "views": {
      "skillPackageExplorer": [
        { "id": "skillPackageExplorer.skills", "name": "Skills" },
        { "id": "skillPackageExplorer.dependencies", "name": "Dependencies" }
      ]
    },
    "commands": [
      { "command": "skillPackageExplorer.openResource", "title": "Open Resource", "category": "Package Explorer" },
      { "command": "skillPackageExplorer.revealInFiles", "title": "Reveal in Files Explorer", "category": "Package Explorer" },
      { "command": "skillPackageExplorer.copyRelativePath", "title": "Copy Relative Path", "category": "Package Explorer" },
      { "command": "skillPackageExplorer.refresh", "title": "Refresh", "category": "Package Explorer", "icon": "$(refresh)" },
      { "command": "skillPackageExplorer.inspectPackage", "title": "Inspect Package", "category": "Package Explorer" },
      { "command": "skillPackageExplorer.inspectDependencySnapshot", "title": "Inspect Dependency Snapshot", "category": "Package Explorer" }
    ],
    "menus": {
      "view/title": [
        { "command": "skillPackageExplorer.refresh", "when": "view == skillPackageExplorer.skills", "group": "navigation" },
        { "command": "skillPackageExplorer.refresh", "when": "view == skillPackageExplorer.dependencies", "group": "navigation" }
      ],
      "view/item/context": [
        { "command": "skillPackageExplorer.openResource", "when": "view == skillPackageExplorer.skills && viewItem == packageResource", "group": "inline" },
        { "command": "skillPackageExplorer.revealInFiles", "when": "view == skillPackageExplorer.skills && viewItem == packageResource" },
        { "command": "skillPackageExplorer.copyRelativePath", "when": "view == skillPackageExplorer.skills && viewItem == packageResource" },
        { "command": "skillPackageExplorer.revealInFiles", "when": "view == skillPackageExplorer.skills && viewItem == skillPackage" },
        { "command": "skillPackageExplorer.copyRelativePath", "when": "view == skillPackageExplorer.skills && viewItem == skillPackage" },
        { "command": "skillPackageExplorer.revealInFiles", "when": "view == skillPackageExplorer.dependencies && viewItem == dependencySnapshot" },
        { "command": "skillPackageExplorer.copyRelativePath", "when": "view == skillPackageExplorer.dependencies && viewItem == dependencySnapshot" },
        { "command": "skillPackageExplorer.inspectPackage", "when": "view == skillPackageExplorer.skills && viewItem == skillPackage" },
        { "command": "skillPackageExplorer.inspectDependencySnapshot", "when": "view == skillPackageExplorer.dependencies && viewItem == dependencySnapshot" }
      ]
    }
  }
}
```

说明：

- 只有 Package Explorer 自己的 6 个只读/导航命令；**没有** Import / New / Update / Remove / Generate 命令。
- 稳定 `contextValue` 以 [Package Explorer 设计](package-explorer-extension.md) §8 为准（`skillPackage`、`dependency`、`dependencySnapshot`、`packageResource`）；骨架中的菜单 `when` 只是示意，实现时必须与该节一致。
- 容器/view ID、图标路径为已定值（`skillPackageExplorer`、`skillPackageExplorer.skills`、`skillPackageExplorer.dependencies`、`media/package-explorer.svg`）。
- 除 `view/title` 与 `view/item/context` 外不使用其他菜单贡献点。

## 4. Skill Python manifest 骨架

```jsonc
{
  "name": "skill-python",
  "displayName": "SKILL Studio Skill Python",
  "publisher": "odango-chan",
  "version": "0.1.0",
  "engines": { "vscode": "^1.91.0" },
  "main": "./dist/extension.js",
  "extensionDependencies": ["odango-chan.skill-package-explorer"],
  "activationEvents": [
    "onStartupFinished",
    "onCommand:skillPython.importResource",
    "onCommand:skillPython.previewAsPython",
    "onCommand:skillPython.verifyDependencies"
  ],
  "contributes": {
    "commands": [
      { "command": "skillPython.importResource", "title": "Import Schema / OpenAPI…", "category": "SKILL Studio" },
      { "command": "skillPython.previewAsPython", "title": "Preview as Python", "category": "SKILL Studio" },
      { "command": "skillPython.verifyDependencies", "title": "Verify Dependencies", "category": "SKILL Studio" }
    ],
    "menus": {
      "view/title": [
        { "command": "skillPython.importResource", "when": "view == skillPackageExplorer.skills", "group": "navigation" },
        { "command": "skillPython.importResource", "when": "view == skillPackageExplorer.dependencies", "group": "navigation" }
      ],
      "view/item/context": [
        { "command": "skillPython.importResource", "when": "view == skillPackageExplorer.skills && viewItem == skillPackage", "group": "inline" }
      ]
    }
  }
}
```

说明：

- **不贡献 `views` / `viewsContainers`**：不建第二个 Activity Bar，不复制 Package Explorer 的树。
- `onStartupFinished` 只用于注册补充只读 ResourceProvider；不得阻塞启动或做重活。
- 两类 Import 入口（标题菜单，在两视图各贡献一次；Skill 右键菜单）共三条菜单条目，全部调用同一个 `skillPython.importResource`；菜单只由本扩展贡献，PE-only 安装时不出现。
- 命令与菜单贡献的去留由 VS Code 对“已启用扩展”的加载决定（Gate 2 实测确认）。

## 5. SKILL Studio Pack manifest 骨架

```jsonc
{
  "name": "skill-studio-pack",
  "displayName": "SKILL Studio Pack",
  "publisher": "odango-chan",
  "version": "0.1.0",
  "engines": { "vscode": "^1.91.0" },
  "categories": ["Extension Packs"],
  "extensionPack": [
    "odango-chan.skill-package-explorer",
    "odango-chan.skill-python"
  ]
}
```

说明：

- 只有 `extensionPack` 安装分组；**不写** `main`、`activationEvents`、`contributes`、`extensionDependencies`。
- Pack 不锁定成员版本；Marketplace 安装时按当前可用版本安装成员。
- Pack 离线 VSIX 不包含成员扩展本体，不会替用户下载成员（见 §6/§7）。

## 6. `extensionDependencies` 与 `extensionPack` 的区别

| 维度 | `extensionDependencies` | `extensionPack` |
|---|---|---|
| 声明方 | Skill Python | SKILL Studio Pack |
| 语义 | **功能依赖**：没有依赖就无法正常工作 | **安装组合**：一次安装多个扩展，不构成运行时依赖 |
| 依赖缺失时 | 依赖扩展未安装/无法满足时，Skill Python 不能正常激活，并提示缺失（预期，NOT_RUN） | Pack 本身可显示为已安装，但成员功能不完整；Pack 不提供运行时兜底 |
| 依赖被禁用时 | 功能依赖不满足，Skill Python 不可用或无法激活（预期，NOT_RUN） | 禁用/启用 Pack 不改变成员扩展的启用状态（预期，NOT_RUN） |
| 卸载依赖/成员 | 卸载 Package Explorer 后 Skill Python 不具备可用依赖 | 卸载 Pack 只移除 Pack 自身；成员是否保留以 VS Code 实际行为为准（NOT_RUN） |
| 版本约束 | 只写 Extension ID，无版本范围；兼容性靠近运行时的 `apiVersion` 检查 | 只写 Extension ID，无版本锁定 |
| 升级 | Package Explorer 独立升级；Skill Python 启动时检查 `apiVersion` | 升级 Pack 不强制升级成员；成员可独立升级 |
| Marketplace 安装 | 安装 Skill Python 时 VS Code 自动带入已声明的依赖（预期） | 安装 Pack 时 VS Code 安装全部成员（预期） |
| 离线 VSIX | 不能离线自动获取依赖；必须先安装 Package Explorer VSIX | 不能离线获取成员；必须按顺序分别安装成员 VSIX |
| 设计用途 | 表达“Skill Python 需要 Package Explorer” | 表达“一键安装首期体验” |

关键规则：

- `extensionDependencies` 是功能依赖，不是安装组合；不得用它表达“推荐同时安装”。
- `extensionPack` 是安装组合，不构成运行时依赖；Pack 不得被两个 Extension 反向依赖。
- 离线 VSIX 顺序：**先 Package Explorer VSIX，再 Skill Python VSIX，最后 Pack VSIX**。Marketplace 安装 Pack 时可由 VS Code 自动安装成员。

## 7. 安装/启用/禁用/卸载/重启验证矩阵

环境：Windows VS Code Desktop；记录 `code --version`、OS 版本、三个 VSIX 的 SHA-256。状态全部 **NOT_RUN**；PASS/FAIL 由对应 Gate（Gate 1 安装/共存、Gate 2 集成）实施时填入证据。

| # | 场景 | 操作 | 期望结果 | 状态 |
|---|---|---|---|---|
| M-01 | Marketplace 仅安装 PE | Install Package Explorer | 出现独立 Activity Bar 容器与 Skills/Dependencies；无 Import 入口 | NOT_RUN |
| M-02 | Marketplace 安装 Skill Python | Install Skill Python | 自动安装 PE；两扩展均出现；Import 两处入口出现 | NOT_RUN |
| M-03 | Marketplace 安装 Pack | Install SKILL Studio Pack | PE 与 Skill Python 均安装为独立扩展；Pack 仅作为安装分组 | NOT_RUN |
| M-04 | 离线正确顺序 | PE VSIX → Skill Python VSIX → Pack VSIX | 三者安装；功能与 M-02/M-03 一致 | NOT_RUN |
| M-05 | 离线错误顺序 | 先装 Skill Python VSIX（PE 未安装） | 依赖不满足：安装被拒或安装后不可用并提示；装 PE 后恢复 | NOT_RUN |
| M-06 | Pack 离线无成员 | 仅安装 Pack VSIX | Pack 显示已安装但成员缺失；不出现伪功能 | NOT_RUN |
| M-07 | 禁用 PE | Extensions 视图 → Disable Package Explorer → `Developer: Reload Window` | PE 视图消失；Skill Python 不可用并提示依赖缺失 | NOT_RUN |
| M-08 | 重新启用 PE | Extensions 视图 → Enable Package Explorer → `Developer: Reload Window` | PE 视图恢复；Skill Python 恢复 | NOT_RUN |
| M-09 | 禁用 Skill Python | Extensions 视图 → Disable Skill Python → `Developer: Reload Window` | Import 菜单与命令消失；PE 只读浏览与依赖读取正常 | NOT_RUN |
| M-10 | 卸载 Skill Python | Uninstall Skill Python，重载窗口 | PE 保持可用；无残留 Import 入口与报错 | NOT_RUN |
| M-11 | 卸载 PE | Uninstall Package Explorer（Skill Python 仍在） | PE 视图消失；Skill Python 报依赖缺失且不伪装成功 | NOT_RUN |
| M-12 | 卸载 Pack | Uninstall SKILL Studio Pack | Pack 消失；成员保留状态按 VS Code 实际行为记录 | NOT_RUN |
| M-13 | 重启/重载稳定性 | 关闭并重启 VS Code、Developer: Reload Window | 视图、命令、Provider 注册与禁用状态保持一致；无重复节点 | NOT_RUN |
| M-14 | 版本不一致 | 旧 PE + 新 Skill Python | Skill Python 检测 `apiVersion !== 1` 失败关闭并提示升级；PE 保持可用 | NOT_RUN |

## 8. Windows VS Code Desktop 验证步骤

1. 记录环境：`code --version`、`[System.Environment]::OSVersion.VersionString`、VS Code 安装路径；截图保存到 `docs/evidence/pr24-gate2/`。
2. 记录产物：对每个 VSIX 运行 `Get-FileHash <file>.vsix -Algorithm SHA256`，保存输出。
3. 干净环境（可选但推荐）：用独立 profile 目录启动，避免污染本机扩展：`code --user-data-dir <tmp>\user --extensions-dir <tmp>\ext`。
4. 离线安装：`code --install-extension .\artifacts\skill-package-explorer-0.1.0.vsix`，再 `skill-python-0.1.0.vsix`，最后 `skill-studio-pack-0.1.0.vsix`；每一步记录退出码与输出。
5. 列表核对：`code --list-extensions --show-versions`，确认三个 ID 与版本；保存输出。
6. 窗口验证：在 VS Code 中执行 `Developer: Reload Window`；按 §7 矩阵逐项检查视图、命令、菜单、Provider 节点。
7. 启用/禁用：**在 Extensions 视图中对目标扩展执行 Disable / Enable**，随后执行 `Developer: Reload Window`，每次记录 Before/After 截图与当前扩展状态。注意：`code --disable-extension <id>` 只对**该次新开窗口**生效且不持久（VS Code CLI 说明），不得用它验证“禁用后重载仍保持禁用”；本版 `code --help` 也没有 `--enable-extension` 选项，不得写入验证步骤。
8. 卸载：`code --uninstall-extension <id>`，重载后记录视图与菜单变化。
9. 证据落盘：每个场景一张截图 + 命令输出文本 + 简短记录（场景、预期、实际、结论）；文件名含场景编号（如 `M-05-wrong-order.png`）。
10. 若 `code` 不在 PATH，使用 `%LOCALAPPDATA%\Programs\Microsoft VS Code\bin\code.cmd` 并记录实际命令。

## 9. 版本与兼容策略

- **API 版本**：Package Explorer 公共 API `apiVersion: 1`；Skill Python 精确校验 `apiVersion === 1`，未知主版本失败关闭。
- **兼容窗口**：同一主版本内允许新增可选字段/方法；破坏性变更必须发布 `apiVersion: 2` 并保留迁移窗口（详见 [公共 API](extension-api.md) §1）。
- **独立版本**：PE 与 Skill Python 各自独立版本；Demo 使用 0.1.0；发布节奏互不绑定。
- **Pack 不锁定版本**：Pack 只表达安装组合；可复现性依赖归档的 VSIX 与其 SHA-256，而不是 Pack manifest。
- **引擎基线**：三者 `engines.vscode` 均为 `^1.91.0`；若实现需要更高版本，需单独评审兼容性。
- **未决能力声明**：`capabilities.untrustedWorkspaces` / `virtualWorkspaces` 本轮不冻结；Demo 在受信任的本地 `file:` Workspace 验证。强制只读或虚拟工作区支持如需要，另立设计（NEW DESIGN）。
- **发布约束**：Marketplace 发布、publisher 验证、签名、自动更新不在本 PR；执行发布需要用户明确授权。

## 10. 失败模式

| 失败模式 | 用户可见行为（预期） | 设计响应 | 状态 |
|---|---|---|---|
| Package Explorer 未安装 | Skill Python 不可用；提示安装依赖 | 不静默降级；不伪造 PE 视图 | NOT_RUN |
| Package Explorer 被禁用 | PE 视图与 API 均不可用；Skill Python 提示依赖被禁用 | 失败关闭，不重复实现 PE 功能 | NOT_RUN |
| PE API 版本过旧/未知 | Skill Python 提示“Package Explorer 版本不兼容”，业务命令不可用 | `apiVersion !== 1` 拒绝使用；PE 保持自身可用 | NOT_RUN |
| Skill Python 被禁用 | Import 菜单/命令消失；PE 只读浏览正常 | 菜单由 VS Code 按启用状态加载；PE 不依赖 Skill Python | NOT_RUN |
| 命令未注册/激活失败 | 菜单项可能仍显示但调用报错 | 命令处理器先检查依赖与 API 可用性，返回可操作错误 | NOT_RUN |
| 离线安装顺序错误 | 依赖不满足提示；功能不可用 | 文档强制顺序：PE → Skill Python → Pack；Gate 2 验证 | NOT_RUN |
| Pack 成员缺失（离线） | Pack 已安装但成员不存在 | Pack 不提供兜底；提示按顺序安装成员 | NOT_RUN |
| 旧 Skill Python 与新 PE | API 主版本不匹配 | 失败关闭并提示升级 | NOT_RUN |
| 安装后未重载 | 视图/命令可能未出现 | 验证步骤固定执行 Reload Window；不作为缺陷 | NOT_RUN |

## 11. 声明边界

- 本文是 **docs-only 设计**：不包含 Extension 实现、VSIX 构建、Marketplace 发布或 Windows 实测。
- §7 矩阵全部为 NOT_RUN；本 PR **不宣称** Gate 2 通过，也不提供伪造截图/日志。
- VS Code 的具体提示文案、是否需要重载、禁用状态的表现可能随版本变化；实施验证时以实际版本记录为准，并回填本文与 [Demo Gate](demo-gates.md)。
- Issue #23 仍为 DRAFT；设计接受 ≠ 实现 ≠ 验收 PASS（遵循仓库治理规则）。

## 12. 修订记录

| 日期 | 版本 | 修改 | 原因 |
|---|---|---|---|
| 2026-12-09 | 0.1.0 | 固定三单元 Extension ID、manifest 骨架、依赖/安装组合语义、Windows 验证矩阵与命令 | PR #24 第二轮评审 R04 |
