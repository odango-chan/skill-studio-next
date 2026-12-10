# Rebuild roadmap

> Goal: rebuild the next SKILL Studio architecture in TypeScript, starting from the smallest independently useful VS Code Extension. Do not port the old implementation wholesale.

## Stage 0 — Baseline and repository foundation

- [x] Import the accepted A/B architecture, API v1, Dependency contract, packaging rules and Demo Gates.
- [x] Preserve the old repository and its evidence as a historical source.
- [ ] Confirm the minimal TypeScript workspace layout, package manager, build/test scripts and Extension Host test harness.
- [ ] Establish a small Windows VS Code Desktop smoke workflow.
- [ ] Add no runtime abstraction until the first Extension requires it.

**Exit:** one clean TypeScript build/test skeleton, no product code duplication, and explicit package boundaries.

## Stage 1 — Package Explorer (first vertical slice)

Implement only the independent, read-only base Extension.

- [ ] Standalone install works without Skill Python and without DSH.
- [ ] Own Activity Bar View Container; Skills and Dependencies are separate semantic views.
- [ ] Real Workspace discovery and navigation; files open in the native editor.
- [ ] Dependency metadata is read from the language-neutral contract, including Lock / Snapshot / Manifest / Digest integrity.
- [ ] Public API v1 is versioned, Project-scoped, read-only and consumable by another Extension.
- [ ] No file writes, imports, Procedure generation, Runtime execution or DSH integration.

**Exit:** Demo Gate 1 passes with standalone install, real Workspace evidence, API contract tests and Windows Desktop acceptance.

## Stage 2 — Skill Python

Add the functional Extension only after Package Explorer's API is stable.

- [ ] Declared extension dependency on Package Explorer.
- [ ] Python DSL syntax semantics, completion, navigation and diagnostics.
- [ ] Skill-aware Python Preview as a read-only virtual document.
- [ ] Schema/OpenAPI importer preserves raw source content and local reference closure.
- [ ] Dependency Service owns import and dependency mutation workflows; Package Explorer remains read-only.
- [ ] No Schema-to-Python generator and no Procedure generator.

**Exit:** Demo Gates 2–4 pass with extension-host tests, real Windows Desktop evidence and cross-extension contract tests.

## Stage 3 — Broader A-line TypeScript migration

- [ ] Re-evaluate existing DSH/legacy Studio capabilities against the accepted A contracts.
- [ ] Migrate only capabilities that belong in Package Explorer or Skill Python.
- [ ] Retire replaced implementations instead of keeping parallel paths.
- [ ] Keep the Pack install-only.

**Exit:** all migrated capabilities have one owner, one public contract and no legacy compatibility path.

## Stage 4 — B-line DSH integration (separate workstream)

- [ ] Re-plan Cordis Bundle / DSH Client integration against current DSH public APIs.
- [ ] Decide how the DSH Chat, Theme and Workspace Bridge fit without adding DSH runtime dependencies to A.
- [ ] Carry Issue #16 / #29 / #30 / #31 as separate scoped work.
- [ ] Re-run lifecycle, security, multi-window, workspace and GUI acceptance on the new implementation.

**Exit:** B integrates with A only through explicitly designed contracts; no accidental coupling.

## Working rules

- Complete one vertical slice before broad refactoring.
- No old-version compatibility or automatic migration.
- No unverified "PASS"; design approval, unit tests, Extension Host tests, GUI verification and release are separate states.
- Every substantial design change receives an independent review and a separate integration review.
