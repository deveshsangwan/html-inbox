import { spawn } from "node:child_process";
import { readdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const browserTestDirectory = new URL("./", import.meta.url);
const browserTestFiles = (await readdir(browserTestDirectory))
  .filter((name) => name.endsWith("-browser.test.mjs"))
  .sort()
  .map((name) => fileURLToPath(new URL(name, browserTestDirectory)));

if (browserTestFiles.length === 0) {
  throw new Error("No browser test suites found.");
}

// Even two simultaneous Chromium suites exhausted loopback socket buffers on Windows runners.
const concurrency = process.platform === "win32" && process.env.GITHUB_ACTIONS === "true" ? ["--test-concurrency=1"] : [];

// Pass concrete paths because Windows cmd does not expand shell globs.
const testProcess = spawn(process.execPath, ["--test", ...concurrency, ...browserTestFiles], { stdio: "inherit" });
testProcess.once("error", (error) => {
  console.error(error);
  process.exitCode = 1;
});
testProcess.once("exit", (code) => {
  process.exitCode = code ?? 1;
});
