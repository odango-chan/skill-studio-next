/**
 * Deterministic test child for the Issue #11 real cross-process lifecycle path.
 *
 * It is not DSH and its PASS is never a real DSH GUI acceptance result. It is a
 * real OS process with a real loopback listener, a real command line carrying the
 * managed instance directory, and a real wrapper (`slc-launcher.cmd`) on Windows.
 */

import fs from "node:fs";
import http from "node:http";
import path from "node:path";

const args = process.argv.slice(2);
const dshHome = process.env.DSH_HOME;

// The Manager's profile bootstrap invokes `<launcher> --dump-config` before the
// real boot. Create the minimal manifest it checks instead of serving.
if (args.includes("--dump-config")) {
  if (dshHome) {
    const profileDirectory = path.join(dshHome, "profiles", "skillstudio");
    fs.mkdirSync(profileDirectory, { recursive: true });
    fs.writeFileSync(
      path.join(profileDirectory, "package.json"),
      '{"name":"skillstudio-profile","private":true}\n',
      "utf8",
    );
  }
  process.exit(0);
}

const logFile = process.env.SSN_SLC_CHILD_LOG;
if (logFile) {
  fs.appendFileSync(logFile, `${process.pid}\n`, "utf8");
}

const server = http.createServer((_request, response) => {
  response.writeHead(200, { "content-type": "text/plain" });
  response.end("ok\n");
});

server.listen(0, "127.0.0.1", () => {
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  process.stdout.write(`dsh web: http://127.0.0.1:${port}/?token=slc-fixture-${process.pid}\n`);
});

const shutdown = () => {
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 500).unref();
};
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
