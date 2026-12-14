import * as vscode from "vscode";

export function activate(context: vscode.ExtensionContext): void {
  const command = vscode.commands.registerCommand(
    "skillStudioNext.foundationPing",
    () => "foundation-ok",
  );
  context.subscriptions.push(command);
}
