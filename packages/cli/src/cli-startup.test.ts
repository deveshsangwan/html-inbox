import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import path from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";
import { parseCommand } from "./cli-args";
import { assertSupportedRuntime, getCliVersion, USAGE } from "./index";

const executeFile = promisify(execFile);

test("entry dispatch preserves parser output and errors around help/version", async () => {
  const invocations = [
    [], ["--help"], ["-h"], ["--version"], ["-v"],
    ["--help", "--"], ["--version", "--"], ["--version", "extra"],
    ["--inbox=x", "--help"], ["unknown"], ["__delete-document"],
  ];

  for (const args of invocations) {
    let expectedOutput = "";
    let expectedError = "";
    let expectedCode = 0;
    let command: string | undefined;

    try {
      command = parseCommand(args).command;
    } catch (error) {
      expectedError = `html-inbox: ${error instanceof Error ? error.message : String(error)}\n`;
      expectedCode = 1;
    }

    if (command !== undefined) {
      assert.ok(command === "help" || command === "version", JSON.stringify(args));
      expectedOutput = `${command === "help" ? USAGE : getCliVersion()}\n`;
    }

    const result = await executeFile(process.execPath, [path.join(__dirname, "index.js"), ...args])
      .then((output) => ({ ...output, code: 0 }), (error: unknown) => {
        if (!(error instanceof Error) || !("stdout" in error) || !("stderr" in error) || !("code" in error)) {
          throw error;
        }

        return { stdout: error.stdout, stderr: error.stderr, code: error.code };
      });

    assert.equal(result.code, expectedCode, JSON.stringify(args));
    assert.equal(result.stdout, expectedOutput, JSON.stringify(args));
    assert.equal(result.stderr, expectedError, JSON.stringify(args));
  }
});

test("all CLI dispatch paths require a stable Node runtime at or above the package floor", () => {
  for (const version of ["20.20.2", "23.99.99", "24.18.99", "24.19", "24.19.0-rc.1", "26.0.0-nightly"]) {
    assert.throws(() => assertSupportedRuntime(version), /Node.js 24\.19\.0 or newer .*html-inbox@0\.7/, version);
  }

  for (const version of ["24.19.0", "24.19.1", "24.20.0", "25.0.0", "26.0.0"]) {
    assert.doesNotThrow(() => assertSupportedRuntime(version), version);
  }
});
