// Real VS Code Extension Host acceptance for the A2 consumer when A1 is not
// available: either `odango-chan.skill-package-explorer` is not installed
// (scenario `no-a1`) or it is installed but the host was launched with
// --disable-extension (scenario `a1-disabled`).
//
// The consumer declares `extensionDependencies` on A1, so the real host blocks
// activation before the consumer's own `A1_MISSING` branch can run. This test
// asserts that truthfully: it records what the host reported and requires that
// the consumer cannot activate and that the probe cannot produce a report.
// If a host version does invoke the consumer, the `A1_MISSING` branch is
// accepted instead.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vscode = require("vscode");

const A1_EXTENSION_ID = "odango-chan.skill-package-explorer";
const CONSUMER_EXTENSION_ID = "odango-chan.skill-studio-next-a2-consumer";
const COMMAND_ID = "skillStudioNext.a2Probe";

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
  const scenario = process.env.A2_SCENARIO ?? "no-a1";
  const evidence = {
    scenario,
    test: "tests/package-explorer/a2-host/no-a1.cjs",
    completed: false,
    assertions: [],
    observed: {},
    error: null,
  };
  const step = createStep(evidence);

  try {
    const consumer = await step("consumer extension is deployed and discoverable", () => {
      const extension = vscode.extensions.getExtension(CONSUMER_EXTENSION_ID);
      assert.ok(extension, `${CONSUMER_EXTENSION_ID} must be discoverable in the real host`);
      assert.deepEqual(
        extension.packageJSON.extensionDependencies,
        [A1_EXTENSION_ID],
        "the consumer must keep its A1 extensionDependencies declaration",
      );
      assert.equal(
        extension.packageJSON.activationEvents.includes("onStartupFinished"),
        false,
        "the consumer fixture must not be pre-activated on startup",
      );
      assert.equal(
        extension.isActive,
        false,
        "the consumer must be inactive before the explicit activation attempt",
      );
      return extension;
    });

    const a1 = vscode.extensions.getExtension(A1_EXTENSION_ID);
    evidence.observed.a1Descriptor =
      a1 === undefined ? "not-visible-in-extension-host" : "visible-in-extension-host";
    evidence.observed.a1InstallState =
      scenario === "a1-disabled" ? "installed-but-disabled" : "not-installed";

    if (scenario === "no-a1") {
      await step("A1 is not installed in the clean profile", () => {
        assert.equal(
          a1,
          undefined,
          `getExtension(${A1_EXTENSION_ID}) must be undefined when nothing is installed`,
        );
      });
    } else {
      await step("A1 is installed but not usable while disabled", () => {
        if (a1 !== undefined) {
          assert.notEqual(a1.isActive, true, "a disabled A1 must not be active");
          assert.equal(a1.packageJSON.version, "0.1.0", "the installed A1 must be the real 0.1.0");
        }
      });
    }

    let activationError;
    try {
      await consumer.activate();
    } catch (error) {
      activationError = error;
    }
    const activationMessage = activationError === undefined ? null : errorMessage(activationError);
    const activationCode = activationError === undefined ? null : errorCode(activationError);
    const blockedByHostDependencyCheck =
      activationMessage?.includes(A1_EXTENSION_ID) && /depends on/i.test(activationMessage);
    const consumerA1MissingBranch =
      activationCode === "A1_MISSING" || activationMessage?.includes("A1 missing");
    evidence.observed.consumerIsActiveAfterAttempt = consumer.isActive;
    evidence.observed.consumerActivation = {
      rejected: activationError !== undefined,
      code: activationCode,
      message: activationMessage,
      blockedByHostDependencyCheck,
      consumerA1MissingBranch,
    };

    await step("consumer activation is rejected because A1 is unavailable", () => {
      assert.ok(activationError !== undefined, "consumer.activate() must reject without A1");
      assert.ok(
        blockedByHostDependencyCheck || consumerA1MissingBranch,
        `expected the host dependency block or the consumer's A1_MISSING branch, saw: ${activationMessage}`,
      );
    });

    let probeError;
    let probeReturned = false;
    try {
      await vscode.commands.executeCommand(COMMAND_ID);
      probeReturned = true;
    } catch (error) {
      probeError = error;
    }
    evidence.observed.probe = {
      rejected: probeError !== undefined,
      returned: probeReturned,
      code: probeError === undefined ? null : errorCode(probeError),
      message: probeError === undefined ? null : errorMessage(probeError),
    };

    await step("the A2 probe command cannot produce a report without A1", () => {
      assert.equal(probeReturned, false, "executeCommand(a2Probe) must not return a report");
      assert.ok(probeError !== undefined, "executeCommand(a2Probe) must reject");
    });

    await step("no probe report is written without A1", () => {
      const probeOut = process.env.A2_PROBE_OUT;
      assert.ok(probeOut, "the runner must set A2_PROBE_OUT");
      assert.equal(fs.existsSync(probeOut), false, "no probe report may exist without A1");
    });

    evidence.observed.dependencyBlockedBeforeConsumerCode = blockedByHostDependencyCheck;
    evidence.observed.consumerOwnA1MissingBranchRan = consumerA1MissingBranch;
    evidence.observed.note = blockedByHostDependencyCheck
      ? "VS Code rejected activation because the consumer's declared extensionDependencies could not be resolved; the consumer's own A1_MISSING branch never ran."
      : "VS Code invoked the consumer's activate(); it rejected with the consumer's A1_MISSING error.";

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
