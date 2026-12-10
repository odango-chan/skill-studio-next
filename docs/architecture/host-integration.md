# Host integration boundaries

> Status: design baseline / historical implementation summary. This document preserves the host-specific decisions needed by the TypeScript refactor; it does not authorize a new DSH integration implementation by itself.

## Product line A — VS Code Extension Suite

A consists of Package Explorer, Skill Python and an install-only Extension Pack. These Extensions use VS Code and Workspace APIs directly. They do not depend at runtime on DSH Client/Core, DSH Session/Profile, Workspace Bridge or IDE Bridge.

- Package Explorer owns its independent Activity Bar container and read-only Skills / Dependencies views.
- Skill Python owns Python DSL language services, raw Schema/OpenAPI import and the first Dependency Service implementation.
- The Pack only groups installation.
- A files open in the central native VS Code editor. Do not add a second file tree or editor layout.
- Markdown uses VS Code's built-in Markdown Preview on demand. Text Editor remains the default; no automatic preview, no forced two-column layout, no third pane, and no second Markdown renderer.
- Domain Custom Editors are deferred until a specific resource view proves its value and passes real Desktop acceptance.

## Product line B — DSH integration

B includes the DSH Cordis Plugin Bundle, CA Mode Agent Preset, DSH Web Studio and the VS Code Secondary Side Bar DSH Chat integration.

- DSH Web / Cordis Client uses the DSH official Document Preview in its native Dock two-Pane layout (Source + Preview). This is a DSH host constraint, not a global layout rule.
- The VS Code DSH Chat view hosts the real DSH Web UI in a Webview iframe. The extension owns host discovery/start/stop, Loopback Adapter, authentication boundary, theme synchronization and view lifecycle; it does not reimplement Chat.
- Do not inject DOM/CSS into the DSH iframe, patch DSH upstream, or patch VS Code Workbench.
- VS Code 1.149.0 does not expose a supported API for an extension to hide another extension's individual View. The official Chat can be hidden manually through the native View menu; do not disable all Copilot features.
- The 0.4.0 implementation was merged into the legacy repository by PR #18 (merge commit f0eb145dd36540a04843decc09b924ca0d200471), passed documented Windows GUI and CI checks, and was not formally released.
- Extension Host Restart recovery of the same DSH service instance and Session passed in PR #18 final7. Direct window-close Reaper timing and uninstall cleanup remain incompletely verified; keep these as open follow-ups, not as completed acceptance.

## B-line follow-ups retained for later planning

- [Legacy Issue #16](https://github.com/odango-chan/dsh-skill-studio/issues/16): window-close / uninstall cleanup edges.
- [Legacy Issue #29](https://github.com/odango-chan/dsh-skill-studio/issues/29): Reaper service identity / PID recovery.
- [Legacy Issue #30](https://github.com/odango-chan/dsh-skill-studio/issues/30): shared Theme / Typography / corner-radius / Markdown table design.
- [Legacy Issue #31](https://github.com/odango-chan/dsh-skill-studio/issues/31): DSH Workspace follows the active VS Code Workspace.

These are B-line concerns. They must not block the first A-line Package Explorer vertical slice.
