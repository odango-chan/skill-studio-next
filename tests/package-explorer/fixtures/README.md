# Package Explorer acceptance fixtures

These workspace fixtures are consumed by the A1 unit suite
(`tests/package-explorer/unit/**`) and by the real Extension Host suite
(`tests/package-explorer/host/**`). They are generated deterministically by
`generate-workspaces.mjs` so they can be reviewed and reproduced:

```bash
node tests/package-explorer/fixtures/generate-workspaces.mjs           # (re)write
node tests/package-explorer/fixtures/generate-workspaces.mjs --check   # verify
```

Each fixture directory is an independent workspace folder, i.e. one Package.

| Fixture | Purpose |
|---|---|
| `root-a-skills-root` | Standard `skills/` root with two valid Skills, nested `references` / `scripts` / `schemas` directories, a `.proto` outside `schemas/`, `tests/**`, and the excluded `.git` / `node_modules` / `.venv` / `dist` / `build` / `.skill-studio` directories. |
| `root-b-missing-root` | Configured `skills` root is absent and the folder has no `SKILL.md` → `EMPTY`. |
| `root-c-standalone` | The folder itself holds a real `SKILL.md` → `standalone-root`; `lib` and `output` belong to the Skill and must not be enumerated twice. |
| `root-d-invalid-config` | Explicit `skillsRoot: ../outside-root` → `ERROR` / `PROJECT_CONFIG_INVALID`; the valid `skills/valid` Skill must stay undiscovered (no silent fallback). |
| `root-e-incomplete` | Every `INCOMPLETE` shape: missing `name`, missing `description`, frontmatter/directory name mismatch, unterminated frontmatter, and a directory with no `SKILL.md`. |
| `root-f-agents-skills` | `skillsRoot: .agents/skills` is honoured when explicitly configured; the sibling `skills/ignored-skill` must not be discovered. |
| `root-g-multi-root-a`, `root-g-multi-root-b` | Two workspace folders used together by `multi-root.code-workspace`. |
| `root-h-dependencies` | One Project with exactly the three valid dependency states (`ready-demo`, `blocked-demo`, `corrupt-demo`) and the published Golden Vector snapshot; no orphan Lock entry. |
| `root-i-invalid-project` | Duplicate dependency ids → `INVALID_PROJECT`. |
| `root-j-bad-lock` | `dependencyLock.version` is not `skillc.lock/v0.1` → `INVALID_PROJECT`. |
| `root-k-frontmatter-types` | Typed frontmatter: quoted, folded and block-literal strings are valid; unquoted booleans, numbers, arrays and objects are not strings → `INCOMPLETE` Skills. |
| `root-l-dependencies-b` | Second independent Dependency configuration (`second-demo` `READY`) used to prove per-Folder isolation next to `root-h-dependencies`. |
| `root-m-orphan-lock` | Lock entry `orphan-demo` has no declaration (`dependencies: []`) → Project-level `INVALID_PROJECT` / `PROJECT_CONFIG_INVALID`; no fictional `orphan-demo` alias is returned. |

## Dependency fixture `root-h-dependencies`

| Alias | Expected state | Why |
|---|---|---|
| `ready-demo` | `READY` | Declaration, lock entry, store manifest, file bytes and digest all agree. The snapshot digest is the published Golden Vector `sha256:2fe116aa838cfa3c6b5cd52fd4a535d7b4a15af28e2222bc0681b88c01f05e2f` for `schemas/a.json` (`{"type":"object"}`) and `schemas/z.json` (`{"type":"string"}`). |
| `blocked-demo` | `BLOCKED` (`LOCKED_SNAPSHOT_MISSING`) | The lock entry exists but `.skill-studio/dependencies/<digest>/` does not. |
| `corrupt-demo` | `CORRUPT` (`LOCKED_SNAPSHOT_CORRUPT`) | Manifest and lock agree, but the stored `schemas/a.json` bytes were replaced by a same-length different payload, so the file SHA-256 check fails. |

`root-h-dependencies` has no orphan Lock entry. A single `BLOCKED` or `CORRUPT`
dependency stays a per-dependency state (`configInvalid: false`) and the other
entries remain visible; the aggregate report status is `CORRUPT`, not
`INVALID_PROJECT`.

The Golden Vector values were reproduced independently with the contract
framing before the fixtures were written; the unit suite (`dependencies.test.ts`)
recomputes the digest and additionally reproduces the second published vector
`sha256:e767fe5bf3914658691d2502a44fc6ae0027f3499f92f854d6694bea8fd456b7`
from the single-file `mcp-ping` Tool Contract.

## Dependency fixture `root-m-orphan-lock`

This fixture has a valid `skills/orphan-demo/SKILL.md` and a complete,
otherwise valid `orphan-demo` snapshot under
`.skill-studio/dependencies/<digest>/`, but `dependencies` is `[]` while the
Lock still lists `orphan-demo`. An orphan Lock entry is a Project-level
configuration failure:

- `readDependencies` returns `configInvalid: true` and
  `status: "INVALID_PROJECT"`, an empty `dependencies` list and an
  `ORPHAN_LOCK` diagnostic; no fictional `orphan-demo` alias is returned;
- `getDependencies` rejects with `PROJECT_CONFIG_INVALID`, the Dependencies
  view shows `INVALID_PROJECT` at the Project root, and the other Projects stay
  readable;
- the snapshot store is otherwise well-formed, so the orphan Lock alone is what
  makes the Project invalid.

Junction fixtures are created at test time because a junction is a machine-local
link and must not be committed: both suites build them in a temporary copy with
`fs.symlink(target, path, "junction")`.

## Exclusion note

The baseline exclusion list is exactly `.git`, `node_modules`, `.venv`, `dist`,
`build` and `.skill-studio`. Editor metadata such as `.vscode/settings.json` is
therefore *not* excluded and appears as an `Other` resource of a
`standalone-root` Skill. This is intentional: A1 does not silently invent extra
exclusions beyond the approved baseline.
