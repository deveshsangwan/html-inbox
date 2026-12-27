import { spawn } from "node:child_process";
import { readdir } from "node:fs/promises";
import { pipeline } from "node:stream/promises";
import { run } from "node:test";
import { tap } from "node:test/reporters";
import { fileURLToPath } from "node:url";

// Keep real request, lock and cancellation deadlines off runners busy with other
// files. Adding a test elsewhere must not reshuffle these suites between jobs.
const delivery = new Set([
  "sync-acquisition-deadline.test.js",
  "sync-attempt-lifetime.test.js",
  "sync-finalization-lifecycle.test.js",
  "sync-review-regressions.test.js",
  "sync-transport-lifecycle.test.js",
  "sync-worker-integration.test.js",
]);
const durability = new Set([
  "sync-clock-skew.test.js",
  "sync-maintenance.test.js",
  "sync-ownership-publication.test.js",
  "sync-protocol-faults.test.js",
  "sync-shutdown-ingestion.test.js",
  "sync-storage-faults.test.js",
  "sync-worker-credentials.test.js",
]);

const args = process.argv.slice(2);
const directory = new URL("../packages/cli/dist/", import.meta.url);
let files = (await readdir(directory, { recursive: true }))
  .filter((name) => name.endsWith(".test.js"))
  .sort();

if (files.length === 0) {
  throw new Error("No compiled tests found. Run the build first.");
}

const shard = args[0]?.startsWith("--ci-shard=") ? args.shift().slice("--ci-shard=".length) : undefined;

if (shard !== undefined) {
  if (args.length || !["1/1", "1/2", "2/2", "general"].includes(shard)) {
    throw new Error("Expected a single valid CI shard");
  }

  const selection = JSON.parse(process.env.CI_FOCUSED_TESTS ?? "[]");
  if (!Array.isArray(selection)) throw new Error("Invalid CI test selection");

  if (selection.length > 0) {
    if (shard !== "1/1" || !selection.every((name) => files.includes(name))) {
      throw new Error("CI test selection does not match the compiled inventory");
    }

    files = files.filter((name) => selection.includes(name));
    args.push("--test-concurrency=1");
  }

  if (shard === "1/2" || shard === "2/2") {
    const suites = shard === "1/2" ? delivery : durability;
    for (const name of suites) {
      if (!files.includes(name)) throw new Error(`Missing serial suite: ${name}`);
      if (delivery.has(name) && durability.has(name)) throw new Error(`Duplicate serial suite: ${name}`);
    }

    files = files.filter((name) => suites.has(name));
  }

  if (shard === "general") {
    files = files.filter((name) => !delivery.has(name) && !durability.has(name));

    // Front-load the two longest files to keep the worker pool busy until the end.
    const priority = (name) => {
      if (name === "sync-worker-faults.test.js") return 0;
      if (name === "sync-protocol.test.js") return 1;

      return 2;
    };

    files.sort((a, b) => priority(a) - priority(b));
  }

  if (files.length === 0) {
    throw new Error(`Empty CI shard: ${shard}`);
  }

  console.log(`CI shard ${shard}: ${files.length} files\n${files.join("\n")}`);
}

const paths = files.map((name) => fileURLToPath(new URL(name, directory)));

if (shard === "general") {
  // The CLI sorts its input paths again. The file API respects the supplied order.
  const tests = run({ files: paths, concurrency: 3 });
  let hasResults = false;

  tests.on("test:pass", () => { hasResults = true; });
  tests.on("test:fail", (event) => {
    hasResults = true;
    if (event.todo === undefined || event.todo === false) process.exitCode = 1;
  });

  await pipeline(tests, tap, process.stdout);
  if (!hasResults) throw new Error("No general test results received");
} else {
  if (shard === "1/2" || shard === "2/2") args.push("--test-concurrency=1");

  const reporter = process.env.GITHUB_ACTIONS === "true" ? ["--test-reporter=tap"] : [];
  const child = spawn(process.execPath, ["--test", ...reporter, ...args, ...paths], { stdio: "inherit" });
  child.once("error", (error) => {
    console.error(error);
    process.exitCode = 1;
  });
  child.once("exit", (code) => {
    process.exitCode = code ?? 1;
  });
}
