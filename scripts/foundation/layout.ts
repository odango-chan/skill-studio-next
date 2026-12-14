/**
 * Minimal engineering-boundary check for the initial workspace.
 * A and C are separate VS Code extensions; B runs in DSH.
 * This helper does not implement product behaviour or a shared runtime.
 */
export type ProductArea = "A" | "B" | "C" | "shared" | "unknown";

export function classifyProductArea(inputPath: string): ProductArea {
  const path = inputPath.replaceAll("\\", "/").replace(/^\.\/+/, "");

  if (path === "extensions/dsh-for-vscode" || path.startsWith("extensions/dsh-for-vscode/")) {
    return "C";
  }
  if (path === "extensions" || path.startsWith("extensions/")) {
    return "A";
  }
  if (path === "dsh/plugins" || path.startsWith("dsh/plugins/")) {
    return "B";
  }
  if (path === "packages" || path.startsWith("packages/")) {
    return "shared";
  }
  return "unknown";
}
