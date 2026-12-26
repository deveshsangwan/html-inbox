import { spawn } from "node:child_process";
import { readdir } from "node:fs/promises";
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
  "sync-maintenance.test.js",
  "sync-ownership-publication.test.js",
  "sync-protocol-faults.test.js",
  "sync-shutdown-ingestion.test.js",
  "sync-storage-faults.test.js",
  "sync-worker-credentials.test.js",
]);

// These two process-heavy files account for more than a third of general test time on macOS.
const integration = new Set(["sync-worker-faults.test.js", "sync-protocol.test.js"]);
const groups = new Map([["1/2", delivery], ["2/2", durability], ["integration", integration]]);

const assigned = new Set([...delivery, ...durability, ...integration]);
if (assigned.size !== delivery.size + durability.size + integration.size) {
  throw new Error("Duplicate CI suite assignment");
}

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
  if (args.length || (!groups.has(shard) && shard !== "general" && shard !== "1/1")) {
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

  const suites = groups.get(shard);
  if (suites) {
    for (const name of suites) {
      if (!files.includes(name)) throw new Error(`Missing suite: ${name}`);
    }

    files = files.filter((name) => suites.has(name));
    args.push(shard === "integration" ? "--test-concurrency=2" : "--test-concurrency=1");
  }

  if (shard === "general") {
    files = files.filter((name) => !assigned.has(name));
    args.push("--test-concurrency=3");
  }

  if (files.length === 0) {
    throw new Error(`Empty CI shard: ${shard}`);
  }

  console.log(`CI shard ${shard}: ${files.length} files\n${files.join("\n")}`);
}

const paths = files.map((name) => fileURLToPath(new URL(name, directory)));

const reporter = process.env.GITHUB_ACTIONS === "true" ? ["--test-reporter=tap"] : [];
const child = spawn(process.execPath, ["--test", ...reporter, ...args, ...paths], { stdio: "inherit" });
child.once("error", (error) => {
  console.error(error);
  process.exitCode = 1;
});
child.once("exit", (code) => {
  process.exitCode = code ?? 1;
});
