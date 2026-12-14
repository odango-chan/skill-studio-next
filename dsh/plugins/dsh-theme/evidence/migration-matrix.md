# Legacy → Next migration matrix (B-line DSH Theme)

This file records exactly what the standalone DSH theme plugin keeps, rewrites,
adapts, removes or defers from the verified legacy companion. It is evidence, not
a design document; the authoritative design references remain the legacy
`docs/design/02-dsh-theme-productization.md` and `03-theme-token-mapping.md`.

## Provenance

| Item | Value |
| --- | --- |
| Legacy repository | `odango-chan/dsh-skill-studio` |
| Legacy worktree commit | `93e31b796c57d6634bc6cf42153e4d2d3df500c5` (`feat/theme-remediation`) |
| Legacy contract | `vscode-extension/dsh-companion/contract.cjs` — blob `65511e18adc59bbfbafe656610136b64f36171d5`, 884 lines, contract `2.0` |
| Legacy client | `vscode-extension/dsh-companion/client.template.js` — blob `8b9e3f6539c6339dbb0e6baf1b572022b3a883dc`, 705 lines |
| Legacy host half | `vscode-extension/dsh-companion/index.js` — blob `00118940d440a260daceaf5b42b316b187d95f4e` |
| Legacy bundle patch | `vscode-extension/dsh-companion/cordis.patch.yml` — blob `2ca505ba828e7291ffb708eb28937a056c098e47` |
| Legacy package | `vscode-extension/dsh-companion/package.json` — blob `f798c0a16ba945d6a7ecb1b1c8c17ded5ec2dd8d`, version `0.4.0` |
| Legacy token evidence | `docs/evidence/theme/dsh-0.2.2-rc.5-tokens.json` (155 alias/specific token names) |
| New product | `dsh/plugins/dsh-theme` (`@skill-studio-next/dsh-theme`) |
| Verified DSH version | `0.2.2-rc.5` (same release the legacy token mapping was verified against) |
| Legacy automation baseline | 101 appearance assertions + 13 transport + 10 tool-evidence = 124/124; 62/62 real-GUI assertions |

## Coverage summary

| Legacy capability | Legacy size | Migrated | Notes |
| --- | --- | --- | --- |
| Brand palette (Light/Dark) | 30 palette keys | **30/30 (100%)** | Values asserted byte-for-byte against a frozen fixture generated from the legacy contract |
| Token rules | 88 (brand 19 / neutral 26 / context 43) | **88/88 (100%)** | Every rule, probe id, `hc`/`ids` list and fallback tone preserved |
| DSH token allow-list | 155 names | **155/155 (100%)** | Parity-tested; `--dsw-static-*` still excluded |
| Fallback tones | 9 keys × 2 schemes | **9/9 × 2 (100%)** | Parity-tested |
| High-contrast resolution logic | `resolveRule`/`resolveOverrides` | **Preserved and parity-tested** | Applied only by the future managed bridge (C); standalone DSH has no HC scheme |
| Standalone brand layer | 45 tokens (19 brand + 26 neutral) | **45/45 (100%)** | Applied through `ctx.theme.overrideTokens` on activation |
| Apply / clear / dispose lifecycle | `applyStandaloneDefaults`, dispose effect | **100%** | One layer, one effect, idempotent disposal; re-enable re-applies |
| Managed (VS Code) appearance payload | payload `1.0`, `applyTheme` | **0% migrated by design** | C-line responsibility (see DEFER) |
| Bridge trust boundary (nonce/origin/envelope) | listener + `validateEnvelope` | **0% migrated by design** | C-line responsibility |
| Font synchronization / presenter attributes | `applyFonts`, `restoreFonts`, dataset writes | **0% migrated by design** | Standalone plugin must not touch them |
| VS Code context collection | shell-side `--vscode-*` reading | **0% migrated by design** | Belongs to the integrator, not this plugin |

## KEEP — inherited unchanged

| Legacy element | Location | New location | Why |
| --- | --- | --- | --- |
| Brand palette (`BRAND_PALETTE`) | `contract.cjs:79-167` | `src/contract.ts` | Verified product colours; no re-design |
| Fallback tones (`FALLBACK_COLORS`) | `contract.cjs:174-197` | `src/contract.ts` | Degradation path for missing probes |
| 88 token rules (`BRAND_RULES`, `NEUTRAL_RULES`, `CONTEXT_RULES`) | `contract.cjs:204-331` | `src/contract.ts` | Verified mapping; fixture-parity tested |
| DSH 0.2.2-rc.5 allow-list (`DSH_TOKEN_NAMES`) | `contract.cjs:345-501` | `src/contract.ts` | `overrideTokens` does not validate names, so this list is the safety net |
| High-contrast resolution + extra-token precedence | `contract.cjs:648-795` | `src/contract.ts` | Verified HC/extra semantics; kept for the managed bridge and tests |
| Standalone layer (`standaloneOverrides`) | `contract.cjs:807-815` | `src/contract.ts` | The B-line application payload |
| CSS colour validation (`isCssColor`) | `contract.cjs:522-537` | `src/contract.ts` | Injection-safe values; now lint-clean (explicit control-char check) |
| Dark-colour detection (`isDarkColor`) | `contract.cjs:817-831` | `src/contract.ts` | Fallback-scheme selection |
| Contract description (`describe`) | `contract.cjs:833-859` | `src/contract.ts` | JSON-safe diagnostics/evidence |

## REWRITE — program logic ported to TypeScript

| Legacy element | New location | Change |
| --- | --- | --- |
| CJS `module.exports` contract | `src/contract.ts` | Typed ES module: `TokenRule`, `BrandPalette`, `TokenMap`, `ResolvedOverrides`, etc. No runtime imports |
| Inline-inlined contract IIFE in the client template | `src/client.ts` imports `src/contract.ts` | Normal module import; the build step inlines both into the browser artifact |
| `plugin` object with `apply(ctx, config)` | `src/client.ts` | Typed Cordis object plugin; unused `config` removed |
| `applyStandaloneDefaults()` with mutable state bookkeeping | `src/client.ts` | One `ctx.effect` that calls `overrideTokens` and disposes the returned layer; no `lastState`/`revision` |
| `build-theme.mjs` template-marker inlining | `scripts/theme-plugin/build-theme-plugin.mjs` | `typescript.transpileModule` + a minimal CJS registry inside the DSH loader factory; `--check` freshness gate |
| Hand-written CJS test harness | `test/*.test.ts` (vitest) | Typed tests with a fake `ctx.theme` spy and frozen legacy fixtures |

## ADAPT — adjusted for independent installation/lifecycle

| Legacy element | Adaptation | Why |
| --- | --- | --- |
| Deployment via VS Code `--patch` overlay | Normal DSH bundle (`dsh.bundle.patch` + `dsh.client`) installed with `dsh plugin add` | B-line must install, enable and uninstall independently |
| Host half relays a per-instance nonce through `webserver/index-inject` | Host half is a minimal `export function apply()` | The nonce only exists for the C-line bridge; the row is still required so DSH's client-module registry scans the package |
| Layer source `skill-studio-theme-bridge` | `@skill-studio-next/dsh-theme` (package id) | New product identity; DSH recommends the package id for dynamic layers |
| `package.json` had no locale/icon/detail | Added `locale/en.json`, `locale/zh.json`, `icon.svg`, `DETAIL.md` | Installed bundles need display metadata and a detail document |
| Root build/CI toolchain | `pnpm run build:theme-plugin` / `check:theme-plugin`, vitest include, Biome include, tsconfig include, CI step | Reuse the existing pnpm/TypeScript/vitest/Biome toolchain; no second toolchain, no new dependency |
| Legacy contract copy parity (`theme/dsh-theme-contract.cjs`) | Legacy fixtures generated once and frozen under `test/fixtures/` | The VS Code-side copy is a C-line concern; parity is proven against frozen legacy data instead |

## REMOVE — VS Code Companion-only logic

| Removed | Legacy location | Reason |
| --- | --- | --- |
| `skill-studio/theme` / `skill-studio/theme-clear` message protocol | `client.template.js:44-46, 603-630` | No embedding shell in standalone DSH |
| Bridge state/ready replies (`postMessage`) | `client.template.js:48-50, 392-399` | No parent window |
| Envelope validation, nonce, `location.ancestorOrigins` origin anchor | `client.template.js:62, 135-215, 603-637` | Trust boundary only exists for cross-origin embedding (C-line) |
| Payload schema `1.0`, `PAYLOAD_KEYS`, `THEME_KINDS`, `validatePayload` | `client.template.js:64, 87-103, 218-240` | Managed-mode wire contract |
| Managed pair folding (`payload.dark → both slots`) | `client.template.js:508-516` | Standalone passes both palette slots |
| Font synchronization and ownership snapshot | `client.template.js:106-125, 259-343` | DSH owns typography; the plugin must not write durable font settings |
| Presenter attributes (`data-ds-dark-theme`, `data-ds-theme-source`, `color-scheme`) | `client.template.js:537-541, 583-588, 652-656` | DSH ThemePresenter ownership; asserted untouched on the real host |
| Acceptance marker `dataset.skillStudioThemeBridge` and `window.__dshTheme` diagnostics | `client.template.js:355, 671-694` | Test-only surface; not needed for the product |
| Managed token sanitization against the live inspector | `client.template.js:415-454` | No untrusted input path remains; the allow-list stays for validation of the contract |
| Theia shell icon overlay / VS Code integration | legacy extension | Not part of the DSH plugin |

## DEFER — left to the C-line managed integration

| Deferred capability | Reason |
| --- | --- |
| Managed context mapping (43 context rules resolved from `--vscode-*`) | Requires the VS Code integrator to collect host colours; the contract logic is preserved and tested but not applied |
| High-contrast application | Standalone DSH has no high-contrast scheme; the resolution logic stays in the contract for the managed bridge |
| VS Code ↔ DSH bridge protocol, nonce and origin trust boundary | Security boundary of the embedding shell, not of the standalone plugin |
| Font/typography synchronization | DSH ThemePresenter owns fonts; the managed bridge's ownership snapshot stays in C |
| Presenter attribute management for embedded frames | Only the embedder may set the frame scheme |
| Cross-host (VS Code / Theia) theme and font sync | Explicitly out of scope for B |
| A second token source for the VS Code extension | Legacy single-source parity (`theme/dsh-theme-contract.cjs`) is a C concern |

## Test migration

Ported from the legacy 101-assertion appearance suite:

- Contract identity and counts (contract `2.0`, DSH `0.2.2-rc.5`, 19/26/43/88, 155 allow-list, 45 standalone).
- Frozen legacy parity for every rule, palette value, fallback tone, allow-list name and the standalone layer.
- `resolveOverrides` parity across 11 managed/high-contrast/extra-token cases generated from the legacy contract.
- CSS colour safety, extra-token validation, HC-managed suppression.
- Standalone activation/disposal: one layer, both slots, one effect, idempotent cleanup, no DOM/font/presenter access.
- Bundle manifest and generated-artifact shape (loader id = package name, Host `apply`, no durable font setters).

Not ported (deliberately): bridge transport/nonce/origin suites, managed font lifecycle, payload schema tests, VS Code extension packaging/icon tests. Those test logic that B does not ship.

## What is still missing in B

- No real-host evidence for the managed (VS Code embedded) path — by design.
- No high-contrast real-host run — standalone DSH has no HC scheme.
- `resolveOverrides` is currently exercised only by unit/parity tests, not by a running integration.
