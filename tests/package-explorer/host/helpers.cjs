// Shared helpers for the SKILL Package Explorer Extension Host acceptance
// suite. These modules run inside the real VS Code Extension Host started by
// scripts/package-explorer/run-host-acceptance.mjs.
const nodeAssert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const vscode = require("vscode");

// Count every assertion executed inside a scenario so the evidence report can
// state an exact per-scenario assertion count. Both callable `assert(...)` and
// method forms (`assert.equal(...)`, ...) are counted.
let assertionTotal = 0;
const assert = new Proxy(nodeAssert, {
  apply(target, thisArg, args) {
    assertionTotal += 1;
    return Reflect.apply(target, thisArg, args);
  },
  get(target, property, receiver) {
    const value = Reflect.get(target, property, receiver);
    if (typeof value !== "function") return value;
    return (...args) => {
      assertionTotal += 1;
      return value.apply(target, args);
    };
  },
});

function getAssertionCount() {
  return assertionTotal;
}

const EXTENSION_ID = "odango-chan.skill-package-explorer";
const SKILLS_VIEW_ID = "skillPackageExplorer.skills";
const DEPENDENCIES_VIEW_ID = "skillPackageExplorer.dependencies";

const COMMANDS = [
  "skillPackageExplorer.open",
  "skillPackageExplorer.reveal",
  "skillPackageExplorer.copyRelativePath",
  "skillPackageExplorer.refresh",
  "skillPackageExplorer.inspectSkill",
  "skillPackageExplorer.inspectDependency",
];

function waitFor(predicate, timeoutMs, description) {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve, reject) => {
    const tick = () => {
      let value;
      try {
        value = predicate();
      } catch (error) {
        reject(error);
        return;
      }
      if (value) {
        resolve(value);
        return;
      }
      if (Date.now() > deadline) {
        reject(new Error(`timed out after ${timeoutMs}ms waiting for ${description}`));
        return;
      }
      setTimeout(tick, 50);
    };
    tick();
  });
}

/** Activate the installed A1 extension and return its real API object. */
async function activateExplorer() {
  const extension = vscode.extensions.getExtension(EXTENSION_ID);
  assert.ok(extension, `${EXTENSION_ID} must be discoverable in the real host`);
  const exportsValue = await extension.activate();
  assert.ok(exportsValue, "activate() must return the API object");
  assert.equal(exportsValue.apiVersion, 1, "activate() must return API v1");
  const api = exportsValue;
  for (const method of [
    "listPackages",
    "listResources",
    "getDependencies",
    "resolveResource",
    "refresh",
  ]) {
    assert.equal(typeof api[method], "function", `API v1 must expose ${method}()`);
  }
  assert.equal(typeof api.onDidChange, "function", "API v1 must expose onDidChange");
  assert.ok(
    exportsValue.__integration?.service,
    "activation must expose the integration service used by the views",
  );
  return { extension, api, integration: exportsValue.__integration };
}

/** SHA-256 of every file under a directory, keyed by relative POSIX path. */
function hashTree(root) {
  const result = new Map();
  const walk = (directory) => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const absolute = path.join(directory, entry.name);
      if (entry.isSymbolicLink()) {
        result.set(path.relative(root, absolute).split(path.sep).join("/"), "link");
        continue;
      }
      if (entry.isDirectory()) {
        walk(absolute);
        continue;
      }
      if (!entry.isFile()) continue;
      const key = path.relative(root, absolute).split(path.sep).join("/");
      result.set(key, crypto.createHash("sha256").update(fs.readFileSync(absolute)).digest("hex"));
    }
  };
  walk(root);
  return result;
}

/** Assert an object thrown across the extension boundary by `code` only. */
function expectErrorCode(value, expectedCode, description) {
  assert.ok(
    value !== null && typeof value === "object",
    `${description}: expected a thrown object`,
  );
  assert.equal(value.code, expectedCode, `${description}: expected code ${expectedCode}`);
}

/** Assert the promise rejects with the structured `code` and a string message. */
async function expectRejects(promise, expectedCode, description) {
  let caught;
  try {
    await promise;
  } catch (error) {
    caught = error;
  }
  assert.notEqual(caught, undefined, `${description}: expected a rejection`);
  expectErrorCode(caught, expectedCode, description);
  assert.equal(
    typeof caught.message,
    "string",
    `${description}: the thrown value must expose a string message`,
  );
  return caught;
}

/** Assert an optional public field is absent (not `null`, not `undefined` set explicitly). */
function assertOmitted(value, key, description) {
  assert.equal(
    Object.hasOwn(value, key),
    false,
    `${description}: optional field ${key} must be omitted`,
  );
  assert.equal(value[key], undefined, `${description}: ${key} must be undefined`);
}

/**
 * Wait until the published projection of a folder stops changing.
 *
 * VS Code can still be resolving folder-scoped settings right after activation,
 * which legitimately triggers another scan. Command tests must observe the
 * settled generation and then re-read the tree items, which is exactly what a
 * user does with the live view.
 */
async function waitForStableGeneration(service, folderKey, stableMs = 800, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs;
  let last = service.getSnapshot(folderKey)?.generation;
  let stableSince = Date.now();
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    const current = service.getSnapshot(folderKey)?.generation;
    if (current !== last) {
      last = current;
      stableSince = Date.now();
      continue;
    }
    if (typeof current === "number" && Date.now() - stableSince >= stableMs) return current;
  }
  throw new Error(`timed out after ${timeoutMs}ms waiting for a stable generation`);
}

function workspaceRoots() {
  return (vscode.workspace.workspaceFolders ?? []).map((folder) => ({
    name: folder.name,
    fsPath: folder.uri.fsPath,
  }));
}

module.exports = {
  COMMANDS,
  DEPENDENCIES_VIEW_ID,
  EXTENSION_ID,
  SKILLS_VIEW_ID,
  activateExplorer,
  assertOmitted,
  assert,
  expectErrorCode,
  expectRejects,
  fs,
  getAssertionCount,
  hashTree,
  path,
  vscode,
  waitFor,
  waitForStableGeneration,
  workspaceRoots,
};
