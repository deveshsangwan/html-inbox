import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const full = { source: true, skills: true, browser: true, tests: [] };

export function planChecks(changes) {
  if (changes.length === 0) {
    console.log("Empty merge diff. Running every group.");
    return full;
  }

  let source = false;
  let skills = false;
  let browser = false;
  const tests = [];

  for (const { path, status } of changes) {
    if (/^(README|CHANGELOG|SECURITY)\.md$/.test(path) || path.startsWith("docs/") ||
        (path.startsWith("artifacts/") && path.endsWith(".md")) ||
        path.startsWith("site/")) {
      continue;
    }

    if (path.startsWith("skills/") || /^scripts\/skill-cli-[\w.-]+\.mjs$/.test(path)) {
      skills = true;
      continue;
    }

    if (/^scripts\/[\w-]+-browser\.test\.mjs$/.test(path) ||
        path === "scripts/browser-fixtures.mjs" || path === "scripts/run-browser-tests.mjs") {
      browser = true;
      continue;
    }

    // Benchmark helpers and archived fixtures feed the Linux Source smoke.
    if (path.startsWith("scripts/bench/")) {
      source = true;
      continue;
    }

    const test = /^packages\/cli\/src\/([\w-]+\.test)\.ts$/.exec(path);
    if (test && (status === "M" || status === "A")) {
      tests.push(test[1] + ".js");
      continue;
    }

    if (path.startsWith("packages/cli/src/") && path.endsWith(".ts")) {
      source = true;
      browser = true;
      continue;
    }

    console.log("Shared input or unclassified path. Running every group.");
    return full;
  }

  // Keep large batches on the parallel shards instead of one serial runner per platform.
  if (source || tests.length > 6) return { source: true, skills, browser, tests: [] };

  return { source: tests.length > 0, skills, browser, tests };
}

export function planForEvent(event, head, cwd = process.cwd()) {
  if (event !== "pull_request") {
    console.log("Branch push. Running every group.");
    return full;
  }

  if (!/^[a-f0-9]{40}$/.test(head)) {
    console.warn("Missing PR head. Running every group.");
    return full;
  }

  const git = (...args) => execFileSync("git", args, { cwd, maxBuffer: 8 * 1024 * 1024 });

  try {
    // GitHub can rebuild the merge ref as the base moves. Use the parents
    // actually checked out and require the event's exact PR head.
    const [, base, topic, ...extraParents] = git("rev-list", "--parents", "-1", "HEAD").toString().trim().split(" ");

    if (extraParents.length || topic !== head) {
      console.warn("Expected a two-parent merge of the PR head. Running every group.");
      return full;
    }

    const diff = git("diff", "--no-ext-diff", "--no-renames", "--name-status", "-z", base, "HEAD", "--");
    const fields = new TextDecoder("utf-8", { fatal: true }).decode(diff).split("\0");
    if (fields.pop() !== "" || fields.length % 2) throw new Error("Incomplete diff");

    const changes = [];
    for (let i = 0; i < fields.length; i += 2) {
      if (!["A", "D", "M"].includes(fields[i]) || !fields[i + 1]) throw new Error("Unexpected diff entry");

      changes.push({ status: fields[i], path: fields[i + 1] });
    }

    return planChecks(changes);
  } catch (error) {
    console.warn("Could not verify the full PR diff. Running every group.", error.message);
    return full;
  }
}

export function workflowOutputs(plan, isDraft) {
  // Draft feedback keeps the Linux smoke and native Windows checks. Any
  // uncertain diff selects all groups, so it cannot take this shortcut.
  const preview = isDraft && plan.source && !plan.skills && plan.tests.length === 0;

  const focused = plan.tests.length > 0;
  const matrix = [{ os: "windows-latest", node: "24.19.0", shard: "1/1" }];

  // Node 24 bundles the macOS fetch crash described in nodejs/undici#5544.
  const platforms = preview
    ? [["ubuntu-latest", "24.19.0"]]
    : [["ubuntu-latest", 26], ["ubuntu-latest", "24.19.0"], ["macos-latest", 26]];

  for (const [os, node] of platforms) {
    for (const shard of focused ? ["1/1"] : ["1/2", "2/2", "general"]) {
      matrix.push({ os, node, shard });
    }
  }

  // Keep Node 20 coverage for users of the published 0.7.x skill fallback.
  const skillsMatrix = [
    { os: "ubuntu-latest", node: 20 },
    { os: "ubuntu-latest", node: "24.19.0" },
    { os: "ubuntu-latest", node: 26 },
    { os: "windows-latest", node: "24.19.0" },
  ];

  // Share the native browser runner when both checks need macOS.
  if (!plan.browser) {
    skillsMatrix.push({ os: "macos-latest", node: 26 });
  }

  return { ...plan, preview, matrix, skillsMatrix };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const plan = planForEvent(process.env.GITHUB_EVENT_NAME, process.env.PR_HEAD_SHA);
  const outputs = workflowOutputs(plan, process.env.PR_DRAFT === "true");

  console.log("Verify selection", outputs);
  for (const [key, value] of Object.entries(outputs)) {
    appendFileSync(process.env.GITHUB_OUTPUT, key + "=" + JSON.stringify(value) + "\n");
  }
}
