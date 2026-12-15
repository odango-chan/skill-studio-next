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
workspace-folder-relative root. The value is resolved inside the opened folder
and must be relative; an invalid value is reported as `PROJECT_CONFIG_INVALID`
and is never silently replaced by the default. A folder that itself contains a
real `SKILL.md` is projected as a `standalone-root` Package.

Only recognized Skills plus the project level `lib` and `output` directories are
enumerated recursively. `.git`, `node_modules`, `.venv`, `dist`, `build` and
`.skill-studio` are excluded. Home directories, DSH profiles and the rest of the
workspace are never scanned.

Symbolic links and NTFS junctions are never followed, read through or recursed
into. They surface only as diagnostic nodes, and `Open` / `Reveal` /
`Copy Relative Path` are unavailable for them.

Every controlled path below the physical workspace root is walked one
component at a time with `lstat` before it is used. A link at any position —
the configured `skillsRoot`, an intermediate directory, `.skill-studio`, the
snapshot store, or a snapshot file's parent — fails closed. A link inside the
workspace is not allowed to alias a legitimate resource, and a link pointing
outside the workspace is never read.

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

| State             | Meaning                                                            |
| ----------------- | ------------------------------------------------------------------ |
| `READY`           | declaration, lock, manifest, files and digest all agree            |
| `BLOCKED`         | not locked, not pinned, or a locked file is missing                |
| `CORRUPT`         | file bytes, manifest or digest disagree                            |
| `INVALID_PROJECT` | duplicate ids, orphan lock entries, version or structure conflicts |

No state triggers a repair, a download, or a lock/snapshot write.

Dependency declarations and the dependency lock are read per Project. A folder
uses its own workspace-folder setting; a single-folder workspace may use that
workspace's setting. User-global values are never inherited, and a shared
multi-root workspace value is never used as another Project's declaration.
Missing settings resolve to the documented empty defaults. A structurally
invalid declaration/lock configuration makes `getDependencies()` fail with
`PROJECT_CONFIG_INVALID`; one abnormal dependency is reported as a
`DependencyInfo` entry and does not fail the whole list. Snapshot files are
checked against their actual on-disk size, the per-file limit and the running
actual cumulative budget before their bytes are read, and only a `READY`
snapshot is exposed through the API.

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

The public object shapes follow FD-A-01 §3.6: `PackageInfo` exposes
`packageUri`, `workspaceUri`, `skillsRootUri`, `displayName`, `discovery`,
`status`, `diagnosticCode`, `diagnosticMessage`; `ResourceInfo` exposes `uri`,
`packageUri`, `workspaceUri`, `relativePath`, `kind`, `isDirectory`;
`DependencyInfo` exposes `projectUri`, `alias`, `kind`, `source`,
`snapshotDigest`, `snapshotUri`, `status`, `diagnosticCode`,
`diagnosticMessage`; `ExplorerChange` is `projectUri` plus `reason`
(`updated` / `removed`).

Errors are structured objects with a stable `code`; consumers must branch on
`code`, not on `instanceof`. `getDependencies` always requires an explicit
Project URI and never relies on the current view selection.

## Read-only scope

The extension never creates, modifies or deletes a workspace file, never writes
a lock or snapshot, and never changes a configuration value. Files opened through
`Open` are edited by the user in the native editor, which is outside the A1
read-only contract.
