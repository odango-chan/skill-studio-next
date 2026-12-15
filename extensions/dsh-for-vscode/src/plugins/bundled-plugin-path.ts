/**
 * Resolve the local bundle directory of one B plugin shipped with, or beside, the
 * C extension.
 *
 * Order matters and is part of the product contract, and it now depends on the
 * VS Code Extension Mode:
 *
 *  - **Development** (`extensionDevelopmentPath`): the extension's own
 *    `resources/b-plugins/<name>` wins, then the development checkout layout
 *    `<repo>/dsh/plugins/<name>`;
 *  - **Production** (an installed extension): ONLY the installed extension's own
 *    `resources/b-plugins/<name>`. A missing resource is reported as `null`; an
 *    adjacent development checkout on the same machine must never be reached.
 *
 * The first candidate whose `package.json` exists wins. A missing bundle is
 * reported as `null`; callers then surface an honest PENDING_POC/not-installed
 * state instead of pretending a plugin exists.
 */

import fs from "node:fs";
import path from "node:path";

/** VS Code Extension Mode as it affects plugin resource resolution. */
export type PluginResourceMode = "development" | "production";

/** Candidate bundle directories for `name`, in preference order. */
export function bundledPluginCandidates(
  extensionPath: string,
  name: string,
  mode: PluginResourceMode = "production",
): string[] {
  const resources = path.join(extensionPath, "resources", "b-plugins", name);
  if (mode !== "development") return [resources];
  return [resources, path.resolve(extensionPath, "..", "..", "dsh", "plugins", name)];
}

/**
 * Absolute directory of one bundled B plugin, or `null` when it is unavailable.
 *
 * `extensionPath` is the extension's own root (`ExtensionContext.extensionPath`),
 * so a production extension resolves inside its installed directory and never
 * silently falls back to a repository on the same machine. Callers must pass the
 * real Extension Mode (`vscode.ExtensionMode.Development` -> `"development"`);
 * the default is the strict production rule.
 */
export function resolveBundledPluginPath(
  extensionPath: string,
  name: string,
  mode: PluginResourceMode = "production",
): string | null {
  for (const candidate of bundledPluginCandidates(extensionPath, name, mode)) {
    if (fs.existsSync(path.join(candidate, "package.json"))) return candidate;
  }
  return null;
}
