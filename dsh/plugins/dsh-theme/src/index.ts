/**
 * Host half of the standalone SKILL Studio DSH theme bundle.
 *
 * DSH's client-module registry scans the Host Loader's live entries for packages
 * that declare `dsh.client`; a row without a resolvable Host face never mounts,
 * so this minimal Cordis plugin is what keeps the package visible to the scan.
 * It owns no palette and no browser state — the client half applies the theme.
 */

/** Mount the bundle row. */
export function apply(): void {
  // No Host-side work: `lib/client.js` owns the theme override layer. This
  // function exists so the Loader row mounts and DSH serves the client bundle.
  return;
}
