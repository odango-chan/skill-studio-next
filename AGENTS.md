# SKILL Studio Next — Repository Instructions

## Scope and source of truth

This repository is the only active development baseline for the next SKILL Studio architecture. The archived legacy repository is a source of historical behavior and evidence only. Do not copy its JavaScript implementation wholesale, do not preserve obsolete architecture for compatibility, and do not keep two competing implementations.

## Product-line boundaries

- **A — VS Code Extension Suite:** Package Explorer + Skill Python + an install-only Extension Pack.
- **B — DSH product line:** DSH Cordis Plugin Bundle, CA Mode Agent Preset, DSH Web Studio and the VS Code DSH Chat integration.
- A must not depend at runtime on DSH Client/Core/Session/Profile/Workspace Bridge/IDE Bridge. Package Explorer is not the DSH Workspace Navigator.
- B may use DSH native Agent / Session / Tool / Permission / Plugin lifecycle APIs. B integration must remain a separate boundary.

## Accepted architecture constraints

1. Package Explorer is the independent, read-only base Extension. It owns its Activity Bar container, Skills / Dependencies views, real Workspace navigation and versioned Project-scoped public API v1.
2. Skill Python is a separate functional Extension and depends on Package Explorer through VS Code extension dependency metadata.
3. The Pack only groups installation; it is not a third runtime service.
4. Package Explorer remains useful when Skill Python is absent or disabled. Dependency data is read from the language-neutral Project contract.
5. Skill Python owns Python DSL language services, raw Schema/OpenAPI import and the first Dependency Service implementation.
6. Schema import preserves original YAML/JSON content and the required local reference closure. Schema-to-Python generation is DEFERRED.
7. Neither A Extension generates or modifies Procedure. Procedure is authored by the user or by the B-line DSH CA Mode author workflow.
8. Dependency declaration, Lock, Snapshot, Manifest, Digest and lifecycle semantics must follow the accepted historical contract and ADR-0004; do not invent a parallel Dependency model.
9. Runtime, Compiler, Host/Owner/Provider, Evidence, Receipt and Reconcile semantics remain owned by their authoritative upstream projects. The Studio consumes their public contracts; it does not recreate them.
10. Only the latest accepted contract is supported. Do not add legacy compatibility or automatic migrations unless the user explicitly changes this decision.

## Engineering and review rules

- Keep the first vertical slice small. Avoid speculative framework layers, unnecessary DFX, or broad migration before Package Explorer is independently usable.
- TypeScript is the maintained source language for A. JavaScript is build output only.
- Use the repo's chosen package manager, formatter, linter and test commands once established in the TypeScript Foundation issue; do not silently introduce a second toolchain.
- Verify behavior in unit tests, VS Code Extension Host tests and real Windows VS Code Desktop where the gate requires it.
- Distinguish design, implementation, automated tests, GUI verification and release. Never mark a Gate PASS without its required evidence.
- Every substantial design change gets one independent review and a separate integration review. Do not use DeepSeek as the reviewer.
- The PR author must not self-APPROVE. Use review comments to record findings; only authorized reviewers submit APPROVE.
- Do not claim that a merge, release, tag, deployment or external side effect succeeded until the host confirms it.
