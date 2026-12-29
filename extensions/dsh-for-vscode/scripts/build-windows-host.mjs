// Only Windows builds need the .NET Framework compiler. The VSIX ships the
// executable. Never compile code or start a shell on an end user's machine.
import { execFileSync } from "node:child_process";
import { existsSync, renameSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

if (process.platform === "win32") {
  const root = fileURLToPath(new URL("../", import.meta.url));
  const source = path.join(root, "scripts", "windows-host.cs");
  const output = path.join(root, "resources", "windows-host.exe");
  const temp = `${output}.${process.pid}.tmp.exe`;
  const compiler = ["Framework64", "Framework"]
    .map((dir) => path.join(process.env.SystemRoot, "Microsoft.NET", dir, "v4.0.30319", "csc.exe"))
    .find((file) => existsSync(file));
  if (!compiler) throw new Error("Windows build requires the .NET Framework 4 compiler");
  try {
    execFileSync(
      compiler,
      [
        "/nologo",
        "/optimize+",
        "/platform:anycpu",
        "/r:System.Management.dll",
        `/out:${temp}`,
        source,
      ],
      { stdio: "inherit" },
    );
    renameSync(temp, output);
  } finally {
    rmSync(temp, { force: true });
  }
}
