// Real VS Code Extension Host acceptance for the A2 consumer's fail-closed
// handling of an API version mismatch. The installed `odango-chan.skill-package-explorer`
// is the 9.9.9 test stub that only exports `{ apiVersion: 2 }`.
//
// The consumer activates (the declared dependency is satisfied) but refuses to
// use the API: its probe command must reject with the structured
// `A2_UNSUPPORTED_API_VERSION` code. Command errors thrown by a locally
// registered handler propagate unchanged through `executeCommand`, so the
// `code` property is observable here.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vscode = require("vscode");

const A1_EXTENSION_ID = "odango-chan.skill-package-explorer";
const CONSUMER_EXTENSION_ID = "odango-chan.skill-studio-next-a2-consumer";
const COMMAND_ID = "skillStudioNext.a2Probe";
const STUB_VERSION = "9.9.9";

function errorMessage(error) {
  if (typeof error === "object" && error !== null && typeof error.message === "string") {
    return error.message;
  }
  return String(error);
}

function errorCode(error) {
  if (typeof error === "object" && error !== null && typeof error.code === "string") {
    return error.code;
  }
  return null;
}

async function writeEvidence(evidence) {
  const out = process.env.A2_REPORT_OUT;
  if (!out) return;
  await fs.promises.mkdir(path.dirname(out), { recursive: true });
  await fs.promises.writeFile(out, `${JSON.stringify(evidence, null, 2)}\n`, "utf8");
}

function createStep(evidence) {
  return async function step(name, run) {
    try {
      const value = await run();
      evidence.assertions.push({ name, pass: true });
      return value;
    } catch (error) {
      evidence.assertions.push({ name, pass: false, error: errorMessage(error) });
      throw error;
    }
  };
}

exports.run = async function run() {
  const evidence = {
    scenario: "api-version-mismatch",
    test: "tests/package-explorer/a2-host/api-version-mismatch.cjs",
    completed: false,
    assertions: [],
    observed: {},
    error: null,
  };
  const step = createStep(evidence);

  try {
    const a1 = await step("the installed A1 replacement is the API v2 test stub", () => {
      const extension = vscode.extensions.getExtension(A1_EXTENSION_ID);
      assert.ok(extension, `${A1_EXTENSION_ID} must be discoverable in the real host`);
      assert.equal(extension.packageJSON.version, STUB_VERSION, "the replacement must be 9.9.9");
      assert.equal(
        extension.packageJSON.contributes,
        undefined,
        "the API v2 stub must not declare views or commands",
      );
      assert.equal(
        extension.packageJSON.extensionDependencies,
        undefined,
        "the API v2 stub must not declare extensionDependencies",
      );
      return extension;
    });

    const stubExports = await step("the A1 replacement really exports apiVersion 2", async () => {
      const exportsValue = await a1.activate();
      assert.ok(
        exportsValue !== null && typeof exportsValue === "object",
        "the stub activate() must return an object",
      );
      assert.equal(exportsValue.apiVersion, 2, "the stub must export apiVersion 2");
      assert.equal(
        typeof exportsValue.listPackages,
        "undefined",
        "the stub must expose no API v1 methods",
      );
      assert.equal(typeof exportsValue.onDidChange, "undefined");
      return exportsValue;
    });
    evidence.observed.a1Replacement = {
      id: A1_EXTENSION_ID,
      version: a1.packageJSON.version,
      apiVersion: stubExports.apiVersion,
      declaresContributes: a1.packageJSON.contributes !== undefined,
      exposesApiMethods: typeof stubExports.listPackages === "function",
    };

    const consumer = await step("consumer extension is deployed and discoverable", () => {
      const extension = vscode.extensions.getExtension(CONSUMER_EXTENSION_ID);
      assert.ok(extension, `${CONSUMER_EXTENSION_ID} must be discoverable in the real host`);
      assert.equal(
        extension.packageJSON.activationEvents.includes("onStartupFinished"),
        false,
        "the consumer fixture must not be pre-activated on startup",
      );
      assert.equal(
        extension.isActive,
        false,
        "the consumer must be inactive before the command / explicit activation",
      );
      return extension;
    });

    const consumerExports = await step(
      "consumer activates and records the API mismatch without calling the API",
      async () => {
        const exportsValue = await consumer.activate();
        assert.ok(
          exportsValue !== null && typeof exportsValue === "object",
          "consumer activate() must return its exports",
        );
        assert.equal(exportsValue.commandId, COMMAND_ID);
        assert.equal(exportsValue.a1ExtensionId, A1_EXTENSION_ID);
        assert.equal(
          exportsValue.a1ApiVersion,
          2,
          "the consumer must have observed apiVersion 2 from activate()'s return value",
        );
        assert.equal(exportsValue.apiCompatible, false, "the consumer must reject API v2");
        return exportsValue;
      },
    );
    evidence.observed.consumerExports = {
      commandId: consumerExports.commandId,
      a1ApiVersion: consumerExports.a1ApiVersion,
      apiCompatible: consumerExports.apiCompatible,
    };

    let probeError;
    let probeReturned = false;
    try {
      await vscode.commands.executeCommand(COMMAND_ID);
      probeReturned = true;
    } catch (error) {
      probeError = error;
    }
    const probeCode = probeError === undefined ? null : errorCode(probeError);
    const probeMessage = probeError === undefined ? null : errorMessage(probeError);
    evidence.observed.probe = {
      rejected: probeError !== undefined,
      returned: probeReturned,
      code: probeCode,
      message: probeMessage,
    };

    await step("the A2 probe rejects with A2_UNSUPPORTED_API_VERSION", () => {
      assert.equal(probeReturned, false, "the probe must not return a report for API v2");
      assert.ok(probeError !== undefined, "the probe must reject for API v2");
      assert.equal(
        probeCode,
        "A2_UNSUPPORTED_API_VERSION",
        "the probe must reject with the structured mismatch code",
      );
      assert.ok(
        typeof probeMessage === "string" && probeMessage.includes("expected 1"),
        `the mismatch error must explain the expected API version: ${probeMessage}`,
      );
      assert.ok(
        typeof probeMessage === "string" && probeMessage.includes("observed 2"),
        `the mismatch error must explain the observed API version: ${probeMessage}`,
      );
    });

    await step("no probe report is written for API v2", () => {
      const probeOut = process.env.A2_PROBE_OUT;
      assert.ok(probeOut, "the runner must set A2_PROBE_OUT");
      assert.equal(fs.existsSync(probeOut), false, "a rejected probe must not write a report");
    });

    evidence.completed = true;
    await writeEvidence(evidence);
    return evidence;
  } catch (error) {
    evidence.error = errorMessage(error);
    try {
      await writeEvidence(evidence);
    } catch (writeError) {
      console.error(errorMessage(writeError));
    }
    throw error;
  }
};
