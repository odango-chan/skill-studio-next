#!/usr/bin/env node
/**
 * Build the shipped DSH theme artifacts from the single TypeScript source.
 *
 * Two committed artifacts are derived from `src/`:
 *
 *  - `lib/index.js`  — the Host half (plain ESM `apply`);
 *  - `lib/client.js` — the browser artifact in the format DSH's client-module
 *    loader expects: `window.__ModuleLoader__.load({ id, factory })` where the
 *    lazy factory returns the Cordis plugin object and registers the module id
 *    that equals the package name.
 *
 * `--check` regenerates in memory and fails when a committed artifact is stale,
 * so CI catches a source edit that was not rebuilt. This uses the repository's
 * existing `typescript` devDependency (no second toolchain, no new dependency).
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const packageDir = resolve(repoRoot, "dsh/plugins/dsh-theme");
const check = process.argv.includes("--check");

/** The client-module id DSH registers; it must equal the package name. */
const MODULE_ID = "@skill-studio-next/dsh-theme";

/** Transpile one TypeScript source file deterministically to LF-only JavaScript. */
function transpile(relative, moduleKind) {
  const source = readFileSync(resolve(packageDir, relative), "utf8");
  const output = ts.transpileModule(source, {
    fileName: relative,
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: moduleKind,
      esModuleInterop: true,
      removeComments: false,
      newLine: ts.NewLineKind.LineFeed,
    },
  });
  return output.outputText.replaceAll("\r\n", "\n");
}

/** Indent every non-empty line by `spaces` (keeps the generated file readable). */
function indent(text, spaces) {
  const pad = " ".repeat(spaces);
  return text
    .split("\n")
    .map((line) => (line === "" ? line : pad + line))
    .join("\n");
}

/** Compose the two generated artifacts. */
function generate() {
  const host = transpile("src/index.ts", ts.ModuleKind.ESNext);
  const contract = transpile("src/contract.ts", ts.ModuleKind.CommonJS);
  const managed = transpile("src/managed.ts", ts.ModuleKind.CommonJS);
  const managedRuntime = transpile("src/managed-runtime.ts", ts.ModuleKind.CommonJS);
  const client = transpile("src/client.ts", ts.ModuleKind.CommonJS);
  const browserBundle = [
    "// GENERATED FILE - do not edit.",
    "// Source: dsh/plugins/dsh-theme/src/{contract,managed,managed-runtime,client}.ts",
    "// Regenerate with: pnpm run build:theme-plugin",
    "window.__ModuleLoader__.load({",
    `  id: ${JSON.stringify(MODULE_ID)},`,
    "  factory() {",
    '    "use strict";',
    "    var __modules = Object.create(null);",
    "    var __cache = Object.create(null);",
    '    __modules["./contract.js"] = function (module, exports) {',
    indent(contract, 6),
    "    };",
    '    __modules["./managed.js"] = function (module, exports, require) {',
    indent(managed, 6),
    "    };",
    '    __modules["./managed-runtime.js"] = function (module, exports, require) {',
    indent(managedRuntime, 6),
    "    };",
    '    __modules["./client.js"] = function (module, exports, require) {',
    indent(client, 6),
    "    };",
    "    function __require(id) {",
    "      var cached = __cache[id];",
    "      if (cached !== undefined) return cached.exports;",
    "      var module = { exports: {} };",
    "      __cache[id] = module;",
    "      __modules[id](module, module.exports, __require);",
    "      return module.exports;",
    "    }",
    '    var entry = __require("./client.js");',
    "    return entry.default !== undefined ? entry.default : entry;",
    "  },",
    "});",
    "",
  ].join("\n");
  return [
    ["lib/index.js", host],
    ["lib/client.js", browserBundle],
  ];
}

function main() {
  let stale = 0;
  for (const [relative, content] of generate()) {
    const target = resolve(packageDir, relative);
    if (check) {
      let current = "";
      try {
        current = readFileSync(target, "utf8");
      } catch {
        current = "";
      }
      if (current !== content) {
        stale += 1;
        process.stderr.write(
          `stale generated artifact: ${relative} (run pnpm run build:theme-plugin)\n`,
        );
      }
      continue;
    }
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content, "utf8");
    process.stdout.write(`wrote ${relative} (${Buffer.byteLength(content)} bytes)\n`);
  }
  if (check && stale > 0) process.exit(1);
  if (check) process.stdout.write("theme plugin artifacts are up to date\n");
}

main();
