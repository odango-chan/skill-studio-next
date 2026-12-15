# SKILL Package Explorer

A standalone, read-only VS Code extension that projects a SKILL Studio Package:
it discovers Skills from a bounded workspace-relative root, classifies their
resources, and reports the immutable state of declared dependencies.

A1 is independent. It does not require A2 (`skill-python`), the DSH plugin, a
theme, or any other SKILL Studio extension, and its manifest declares no
`extensionDependencies`.

## What it contributes

- one native Activity Bar container, `skillPackageExplorer`;
- two native views, `skillPackageExplorer.skills` and
  `skillPackageExplorer.dependencies`;
- six commands: `Open`, `Reveal in Files`, `Copy Relative Path`, `Refresh`,
  `Inspect Skill`, `Inspect Dependency`;
- the public read-only API v1 described below.

There is no webview, no background service, no IPC bus, no importer, no
dependency mutation, and no automatic network access.

## Discovery

`connectionAgent.skillStudio.skillsRoot` (default `skills`) selects the
workspace-folder-relative root for **one** Project. Every Workspace Folder reads
only its own Folder-scoped value:

- a multi-root Workspace (or any `.code-workspace`) reads each Folder's
  `.vscode/settings.json` (`workspaceFolderValue`); a shared `.code-workspace`
  `settings` value (`workspaceValue`) is never applied to every Project;
- a single folder opened directly may use its own `.vscode/settings.json`
  (VS Code reports it as both the folder and workspace value);
- User-global values are never inherited as a Project's `skillsRoot`.

An invalid explicit value (empty string, absolute path, `..`, escaping the
Folder, or a link component) is reported as `ERROR` / `PROJECT_CONFIG_INVALID`
and is never silently replaced by the default. A folder that itself contains a
real `SKILL.md` is projected as `standalone-root` when the configured root is
not usable. A legal root that does not exist is `EMPTY` and keeps its expected
`skillsRootUri`; a readable root with no Skills is also `EMPTY`; an unreadable
root or a root that is not a directory is `ERROR` (distinct diagnostic message,
never silently `EMPTY`).

Only recognized Skills plus the project level `lib` and `output` directories are
enumerated recursively. `.git`, `node_modules`, `.venv`, `dist`, `build` and
`.skill-studio` are excluded. Home directories, DSH profiles and the rest of the
workspace are never scanned.

Symbolic links and NTFS junctions are never followed, read through or recursed
into. They surface only as diagnostic nodes, and `Open` / `Reveal` /
`Copy Relative Path` are unavailable for them.

### Package and resource projection

Package status follows FD-A-01 §3.5/§3.6:

| Status    | Meaning                                                                          |
| --------- | -------------------------------------------------------------------------------- |
| `READY`   | readable Package; all Skills complete and dependencies READY                     |
| `EMPTY`   | readable Skills root with no Skill (or a legal missing root)                     |
| `PARTIAL` | a Skill is `INCOMPLETE`, a resource is unreadable, or dependencies are not READY |
| `ERROR`   | the Project cannot be read or its configuration is invalid                       |

`INCOMPLETE` is a **Skill** state, never a Package state. `discovery` is
`configured-root` or `standalone-root`.

`ResourceInfo` projects real files **and real directories**. Every directory has
`kind: "Other"` and `isDirectory: true`; files have `isDirectory: false`. The
projection includes each configured-root Skill directory, nested non-excluded
directories, the project `lib` / `output` roots and their descendants. The
`skills` root itself is not a `ResourceInfo`; `lib` / `output` appear once (a
`standalone-root` Package does not duplicate them as project-level nodes). A
directory node can be expanded, revealed and copied, but `Open` refuses it and
never calls `showTextDocument`; only files may be opened.

A path that is unreadable while the scan continues is recorded as a diagnostic
and makes the Package `PARTIAL`; the readable projection is kept. A missing
target is not a directory and a non-directory root is an `ERROR`, not `EMPTY`.

### Path-race guarantee boundary

Every controlled path below the physical workspace root is walked one component
at a time with `lstat` before it is used. Snapshot reads and `SKILL.md` reads
open the file and then re-validate the opened path (`fstat`, `lstat`,
`realpath`) instead of trusting only the earlier `lstat`; directory listings are
re-verified for real, non-link identity. On POSIX the final-component open uses
`O_NOFOLLOW`. **Windows Node exposes no `O_NOFOLLOW`**, so a reparse point that
is swapped in and back out strictly between `open()` and the post-open checks
remains a residual TOCTOU risk. Native editor navigation (`openTextDocument`)
cannot be made atomic either: the path is re-validated immediately before the
call, and the residual window is documented in the evidence log. No claim of
complete TOCTOU elimination is made.

### Skill frontmatter subset

`SKILL.md` is read with a deliberately small, contract-focused YAML subset, not
a general YAML parser:

- top-level `key: value` lines;
- plain and single/double quoted string scalars;
- `|` and `>` block scalars with indented continuation lines;
- indented continuation lines for plain scalars (folded with spaces).

`name` and `description` must be non-empty strings. Values that YAML would type
as boolean, number, null, sequence or mapping are rejected; quote such values
(for example `description: "true"` or `name: "42"`). Unknown keys are tolerated
and ignored structurally. A missing, malformed or type-invalid value marks the
Skill `INCOMPLETE` rather than accepting a coerced string.

## Dependencies

Dependencies are read from the Studio's own contract and are never written:

- `connectionAgent.skillStudio.dependencies` — `skillc.project/v0.1`
  declarations;
- `connectionAgent.skillStudio.dependencyLock` — `skillc.lock/v0.1`;
- `.skill-studio/dependencies/<digest>/` — `skillc.snapshot-store/v0.1`
  immutable snapshots.

Every dependency resolves to exactly one state:

| State             | Meaning                                                                   |
| ----------------- | ------------------------------------------------------------------------- |
| `READY`           | declaration, lock, manifest, files and digest all agree                   |
| `BLOCKED`         | not locked, not pinned, or a locked file is missing                       |
| `CORRUPT`         | file bytes, manifest or digest disagree                                   |
| `INVALID_PROJECT` | a single declaration/lock entry is inconsistent (for example source kind) |

No state triggers a repair, a download, or a lock/snapshot write.

Declarations and the lock are read per Project with the same Folder-scope rules
as `skillsRoot`; User-global and shared multi-root values are never inherited.
Missing settings resolve to the documented empty defaults.

Project-level configuration failures are rejected as a whole: duplicate
declaration/lock ids, an invalid lock version/shape, and **orphan Lock entries**
(an entry with no declaration) make `getDependencies()` fail with
`PROJECT_CONFIG_INVALID`, leave the dependency list empty and create **no
fictional alias**. The Dependencies view shows `INVALID_PROJECT` at the Project
root. A single dependency with a source/kind mismatch or malformed entry can
still be `INVALID_PROJECT` without invalidating the other entries; legal single
`BLOCKED` and `CORRUPT` entries keep their states. An orphan Lock never appears
as a normal `DependencyInfo`.

`DependencyInfo.kind` is a string and `DependencyInfo.source` is a source
type/identity summary string: `"<type>:sha256:<hex>"` over the canonical JSON of
the declared source. The raw declaration source object is never exposed.
`snapshotDigest`, `snapshotUri`, `diagnosticCode` and `diagnosticMessage` are
optional and omitted when unavailable; `snapshotUri` is present only for
`READY`.

> **OWNER_DECISION_REQUIRED:** FD-A-01 §3.6 types `DependencyInfo.diagnosticCode`
> as `ExplorerErrorCode`, while §3.9 keeps the resolver diagnostic vocabulary
> (`skillc.resolver/v0.1`, e.g. `DEPENDENCY_UNLOCKED`, `LOCK_SOURCE_MISMATCH`).
> The implementation keeps the existing resolver type
> (`DependencyDiagnosticCode`) instead of inventing a third type; the FDs were
> not modified. The conflict is reported for Owner decision.
> The factual R3 inventory (including the `GIT_COMMIT_NOT_PINNED` /
> `GIT_REVISION_NOT_PINNED` drift and the `LOCK_SOURCE_MISMATCH` reachability
> difference) is in
> [`evidence/r3-dependency-diagnostics-inventory.md`](./evidence/r3-dependency-diagnostics-inventory.md).

Snapshot files are checked against their actual on-disk size, the per-file limit
and the running actual cumulative budget before their bytes are read, and only a
`READY` snapshot is exposed through the API.

## Public API v1

```ts
const extension = vscode.extensions.getExtension("odango-chan.skill-package-explorer");
const api = await extension.activate();
if (api.apiVersion !== 1) throw new Error("unsupported SKILL Package Explorer API");
const packages = await api.listPackages();
const resources = await api.listResources(packages[0].packageUri);
const dependencies = await api.getDependencies(packages[0].packageUri);
const change = api.onDidChange((event) => {
  // event.projectUri, event.reason: "updated" | "removed"
});
await api.refresh();
```

The public object shapes follow FD-A-01 §3.6. Optional fields are **omitted**
when unavailable, never emitted as `null`:

- `PackageInfo`: `packageUri`, `workspaceUri`, `skillsRootUri?`, `displayName`,
  `discovery`, `status`, `diagnosticCode?`, `diagnosticMessage?`.
  `skillsRootUri` is omitted for an illegal configuration or a deleted/unreadable
  Folder; a legal root that is missing keeps the expected root URI (and is
  `EMPTY`), while a legal root that is unreadable or not a directory keeps its
  URI and is `ERROR`; for `standalone-root` it is the Folder URI.
- `ResourceInfo`: `uri`, `packageUri`, `workspaceUri`, `relativePath`, `kind`,
  `isDirectory`.
- `DependencyInfo`: `projectUri`, `alias`, `kind`, `source`, `snapshotDigest?`,
  `snapshotUri?`, `status`, `diagnosticCode?`, `diagnosticMessage?`.
- `ExplorerChange`: `projectUri` plus `reason` (`updated` / `removed`).

Error semantics:

| Code                     | When                                                                                                        |
| ------------------------ | ----------------------------------------------------------------------------------------------------------- |
| `NO_WORKSPACE`           | an explicit-URI call needs a Project but no Workspace Folder is open                                        |
| `UNSUPPORTED_SCHEME`     | an explicit URI is not `file:`                                                                              |
| `OUTSIDE_WORKSPACE`      | URI outside every current Folder, a removed Folder, a physical alias of a Folder URI, or a link escaping it |
| `INVALID_PACKAGE`        | the URI belongs to a Folder but is not that Project root                                                    |
| `NOT_FOUND`              | a Project that is still open but physically deleted, or a stale file target                                 |
| `NOT_READABLE`           | an internal/unverifiable link, unreadable path, or unreadable root                                          |
| `PROJECT_CONFIG_INVALID` | illegal `skillsRoot`, invalid dependency configuration, or orphan Lock                                      |

`listPackages()` without arguments enumerates only current local `file:`
Workspace Folders (in Folder order) and returns `[]` when there is no local
Folder; remote/virtual Folders are never watched, scanned or enumerated. Project
level APIs require the exact URI of a current `workspaceFolders` entry; a
different URI that resolves to the same physical directory is
`OUTSIDE_WORKSPACE`. Resource URIs retain physical-path ownership validation.
`listPackages()` returns `[]` with no Workspace;
`listResources()` returns `[]` for a legal Project with no resources;
`resolveResource()` returns `undefined` for a valid but nonexistent or
non-displayable resource, and returns a `ResourceInfo` for a listed directory.
An internal link throws `NOT_READABLE`; a link escaping the workspace throws
`OUTSIDE_WORKSPACE`; an unverifiable/dangling link throws `NOT_READABLE`.
Errors are structured objects with a stable `code`, `message` and optional
`uri`; consumers must branch on `code`, not on `instanceof`. `getDependencies`
always requires an explicit Project URI and never relies on the current view
selection.

## Read-only scope

The extension never creates, modifies or deletes a workspace file, never writes
a lock or snapshot, and never changes a configuration value. Files opened through
`Open` are edited by the user in the native editor, which is outside the A1
read-only contract.
