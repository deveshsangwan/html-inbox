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
]);

function ciShard(name) {
  if (delivery.has(name)) return "delivery";
  if (durability.has(name)) return "durability";

  // Worker faults alone takes longer than many small suites combined.
  return name.startsWith("sync-worker-") || name === "sync-protocol.test.js" ? "2/2" : "1/2";
}

const args = process.argv.slice(2);
const directory = new URL("../packages/cli/dist/", import.meta.url);
let files = (await readdir(directory, { recursive: true }))
  .filter((name) => name.endsWith(".test.js"))
  .sort();

if (files.length === 0) {
  throw new Error("No compiled tests found. Run the build first.");
}

if (args[0]?.startsWith("--ci-shard=")) {
  const shard = args.shift().slice("--ci-shard=".length);

  if (args.length || !["1/1", "1/2", "2/2", "delivery", "durability"].includes(shard)) {
    throw new Error("Expected a single valid CI shard");
  }

  if (shard !== "1/1") {
    files = files.filter((name) => ciShard(name) === shard);
    args.push(shard === "delivery" || shard === "durability" ? "--test-concurrency=1" : "--test-concurrency=2");
  }

  if (files.length === 0) {
    throw new Error(`Empty CI shard: ${shard}`);
  }

  console.log(`CI shard ${shard}: ${files.length} files\n${files.join("\n")}`);
}

// TAP emits each failure immediately, even when another test later holds the process open.
const reporter = process.env.GITHUB_ACTIONS === "true" ? ["--test-reporter=tap"] : [];
const paths = files.map((name) => fileURLToPath(new URL(name, directory)));
const child = spawn(process.execPath, ["--test", ...reporter, ...args, ...paths], { stdio: "inherit" });
child.once("error", (error) => {
  console.error(error);
  process.exitCode = 1;
});
child.once("exit", (code) => {
  process.exitCode = code ?? 1;
});
