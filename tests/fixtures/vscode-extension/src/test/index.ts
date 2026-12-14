import assert from "node:assert/strict";
import * as vscode from "vscode";

export async function run(): Promise<void> {
  const extension = vscode.extensions.getExtension(
    "odango-chan.skill-studio-next-foundation-smoke",
  );
  assert.ok(extension, "the smoke extension must be discoverable in the Extension Host");
  await extension.activate();

  const response = await vscode.commands.executeCommand<string>(
    "skillStudioNext.foundationPing",
  );
  assert.equal(response, "foundation-ok");
}
