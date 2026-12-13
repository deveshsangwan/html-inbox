import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { copyFile, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";

const execute = promisify(execFile);

async function runnerFixture(t) {
  const root = await mkdtemp(path.join(tmpdir(), "html-inbox-test-runner-"));
  t.after(() => rm(root, { recursive: true, force: true }));

  const scripts = path.join(root, "scripts");
  const compiled = path.join(root, "packages", "cli", "dist");
  await mkdir(scripts);
  await mkdir(path.join(compiled, "nested"), { recursive: true });
  const runner = path.join(scripts, "run-unit-tests.mjs");
  await copyFile(new URL("./run-unit-tests.mjs", import.meta.url), runner);

  for (const name of ["alpha.test.js", "beta.test.js", "nested/gamma.test.js"]) {
    await writeFile(path.join(compiled, name), `require("node:test")(${JSON.stringify(name)}, () => {});\n`);
  }

  const env = { ...process.env, GITHUB_ACTIONS: "true" };
  // The fixture must emit its own TAP rather than inherit the parent's test IPC protocol.
  delete env.NODE_TEST_CONTEXT;
  delete env.CI_FOCUSED_TESTS;

  const run = (...args) => execute(process.execPath, [runner, ...args], {
    env,
    timeout: 15_000,
  });
  const names = (output) => [...output.matchAll(/^# Subtest: (.+)$/gm)].map((match) => match[1]);
  return { compiled, run, names, env };
}

test("unit runner shards partition all discovered files and preserve failure status", async (t) => {
  const { compiled, run, names } = await runnerFixture(t);
  const all = names((await run()).stdout);
  const first = names((await run("--test-shard=1/2")).stdout);
  const second = names((await run("--test-shard=2/2")).stdout);

  assert.equal(all.length, 3);
  assert(first.length > 0);
  assert(second.length > 0);
  assert.deepEqual([...first, ...second].sort(), all.sort());
  assert.equal(new Set([...first, ...second]).size, all.length);

  await assert.rejects(run("--test-shard=0/2"), { code: 1 });

  await writeFile(path.join(compiled, "failure.test.js"), 'require("node:test")("failure", () => { throw new Error("expected failure"); });\n');
  await assert.rejects(run(), (error) => {
    assert.equal(error.code, 1);
    assert.match(error.stdout, /not ok \d+ - failure/);

    return true;
  });
});

test("CI assigns every suite once, including nested and newly added tests", async (t) => {
  const { compiled, run, names } = await runnerFixture(t);
  const delivery = [
    "sync-acquisition-deadline.test.js", "sync-attempt-lifetime.test.js", "sync-finalization-lifecycle.test.js",
    "sync-review-regressions.test.js", "sync-transport-lifecycle.test.js", "sync-worker-integration.test.js",
  ];
  const durability = [
    "sync-maintenance.test.js", "sync-ownership-publication.test.js", "sync-protocol-faults.test.js",
    "sync-shutdown-ingestion.test.js", "sync-storage-faults.test.js", "sync-worker-credentials.test.js",
  ];
  const workers = ["sync-worker-faults.test.js", "sync-protocol.test.js"];
  const general = ["alpha.test.js", "beta.test.js", "nested/gamma.test.js", "sync-new.test.js"];

  await assert.rejects(run("--ci-shard=1/2"), /Missing serial suite/);
  await assert.rejects(run("--ci-shard=unknown"), /Expected a single valid CI shard/);
  await assert.rejects(run("--ci-shard=1/2", "--test-shard=2/2"), /Expected a single valid CI shard/);

  for (const name of [...delivery, ...durability, ...workers, "sync-new.test.js"]) {
    await writeFile(path.join(compiled, name), `require("node:test")(${JSON.stringify(name)}, () => {});\n`);
  }

  const selected = async (shard) => names((await run(`--ci-shard=${shard}`)).stdout).sort();
  const partitions = { "1/2": delivery, "2/2": durability, general: [...general, ...workers] };
  const combined = [];

  for (const [shard, expected] of Object.entries(partitions)) {
    const actual = await selected(shard);
    assert.deepEqual(actual, expected.sort());
    combined.push(...actual);
  }

  assert.deepEqual(combined.sort(), names((await run()).stdout).sort());
  assert.deepEqual(await selected("1/1"), combined);

  await rm(path.join(compiled, "sync-protocol-faults.test.js"));
  await assert.rejects(selected("2/2"), /Missing serial suite: sync-protocol-faults.test.js/);

  await writeFile(path.join(compiled, delivery[0]), 'throw new Error("deliberate CI failure");\n');
  await assert.rejects(selected("1/2"), { code: 1 });
});

test("CI starts worker faults first and propagates general suite failures", async (t) => {
  const { compiled, run, names } = await runnerFixture(t);
  const worker = path.join(compiled, "sync-worker-faults.test.js");
  await writeFile(worker, 'require("node:test")("worker faults", () => {});\n');

  const result = await run("--ci-shard=general");
  assert.equal(names(result.stdout)[0], "worker faults");

  await writeFile(worker, 'throw new Error("deliberate worker failure");\n');
  await assert.rejects(run("--ci-shard=general"), (error) => {
    assert.equal(error.code, 1);
    assert.match(error.stdout, /deliberate worker failure/);

    return true;
  });
});

test("focused CI runs only requested compiled tests and rejects missing suites", async (t) => {
  const { run, names, env } = await runnerFixture(t);
  env.CI_FOCUSED_TESTS = JSON.stringify(["beta.test.js"]);

  assert.deepEqual(names((await run("--ci-shard=1/1")).stdout), ["beta.test.js"]);
  await assert.rejects(run("--ci-shard=1/2"), /compiled inventory/);

  env.CI_FOCUSED_TESTS = JSON.stringify(["beta.test.js", "missing.test.js"]);
  await assert.rejects(run("--ci-shard=1/1"), /compiled inventory/);
});
