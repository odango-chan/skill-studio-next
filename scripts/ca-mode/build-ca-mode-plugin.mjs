#!/usr/bin/env node
/**
 * Build the shipped CA Mode workspace bridge artifacts from `src/`.
 *
 *  - `lib/index.js` + `lib/contract.js` — Host half (ESM);
 *  - `lib/client.js` — browser artifact in DSH's module-loader format.
 *
 * `--check` regenerates in memory and fails when a committed artifact is stale.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const packageDir = resolve(repoRoot, "dsh/plugins/ca-mode");
const check = process.argv.includes("--check");
const MODULE_ID = "@skill-studio-next/ca-mode";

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

function indent(text, spaces) {
  const pad = " ".repeat(spaces);
  return text
    .split("\n")
    .map((line) => (line === "" ? line : pad + line))
    .join("\n");
}

function generate() {
  const hostIndex = transpile("src/index.ts", ts.ModuleKind.ESNext);
  const hostContract = transpile("src/contract.ts", ts.ModuleKind.ESNext);
  const contract = transpile("src/contract.ts", ts.ModuleKind.CommonJS);
  const runtime = transpile("src/runtime.ts", ts.ModuleKind.CommonJS);
  const i18n = transpile("src/i18n.ts", ts.ModuleKind.CommonJS);
  const localeSync = transpile("src/locale-sync.ts", ts.ModuleKind.CommonJS);
  const workspaceNavigation = transpile("src/workspace-session-navigation.ts", ts.ModuleKind.CommonJS);
  const client = transpile("src/client.ts", ts.ModuleKind.CommonJS);
  const browserBundle = [
    "// GENERATED FILE - do not edit.",
    "// Source: dsh/plugins/ca-mode/src/{contract,runtime,i18n,locale-sync,workspace-session-navigation,client}.ts",
    "// Regenerate with: pnpm run build:ca-mode-plugin",
    "window.__ModuleLoader__.load({",
    `  id: ${JSON.stringify(MODULE_ID)},`,
    "  factory(outerRequire) {",
    '    "use strict";',
    "    var __modules = Object.create(null);",
    "    var __cache = Object.create(null);",
    '    __modules["./contract.js"] = function (module, exports) {',
    indent(contract, 6),
    "    };",
    '    __modules["./runtime.js"] = function (module, exports, require) {',
    indent(runtime, 6),
    "    };",
    '    __modules["./i18n.js"] = function (module, exports, require) {',
    indent(i18n, 6),
    "    };",
    '    __modules["./locale-sync.js"] = function (module, exports, require) {',
    indent(localeSync, 6),
    "    };",
    '    __modules["./workspace-session-navigation.js"] = function (module, exports, require) {',
    indent(workspaceNavigation, 6),
    "    };",
    '    __modules["./client.js"] = function (module, exports, require) {',
    indent(client, 6),
    "    };",
    "    function __require(id) {",
    "      if (__modules[id] === undefined) return outerRequire(id);",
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
    ["lib/index.js", hostIndex],
    ["lib/contract.js", hostContract],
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
          `stale generated artifact: ${relative} (run pnpm run build:ca-mode-plugin)\n`,
        );
      }
      continue;
    }
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content, "utf8");
    process.stdout.write(`wrote ${relative} (${Buffer.byteLength(content)} bytes)\n`);
  }
  if (check && stale > 0) process.exit(1);
  if (check) process.stdout.write("ca-mode plugin artifacts are up to date\n");
}

main();
