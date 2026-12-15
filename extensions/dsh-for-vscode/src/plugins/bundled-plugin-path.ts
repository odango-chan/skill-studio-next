/**
 * Resolve the local bundle directory of one B plugin shipped with, or beside, the
 * C extension.
 *
 * Order matters and is part of the product contract:
 *  1. the installed extension's own `resources/b-plugins/<name>` (the C VSIX ships
 *     the distributeable B plugin files there, so an installed extension needs no
 *     development checkout);
 *  2. the development checkout layout `<repo>/dsh/plugins/<name>`, reachable from
 *     `extensions/dsh-for-vscode` when the extension is loaded with
 *     `extensionDevelopmentPath`.
 *
 * The first candidate whose `package.json` exists wins. A missing bundle is
 * reported as `null`; callers then surface an honest PENDING_POC/not-installed
 * state instead of pretending a plugin exists.
 */

import fs from "node:fs";
import path from "node:path";

/** Candidate bundle directories for `name`, in preference order. */
export function bundledPluginCandidates(extensionPath: string, name: string): string[] {
  return [
    path.join(extensionPath, "resources", "b-plugins", name),
    path.resolve(extensionPath, "..", "..", "dsh", "plugins", name),
  ];
}

/**
 * Absolute directory of one bundled B plugin, or `null` when neither the shipped
 * resources nor the development checkout contain it.
 *
 * `extensionPath` is the extension's own root (`ExtensionContext.extensionPath`),
 * so an installed extension resolves inside its installed directory and never
 * silently falls back to a repository on the same machine.
 */
export function resolveBundledPluginPath(extensionPath: string, name: string): string | null {
  for (const candidate of bundledPluginCandidates(extensionPath, name)) {
    if (fs.existsSync(path.join(candidate, "package.json"))) return candidate;
  }
  return null;
}
