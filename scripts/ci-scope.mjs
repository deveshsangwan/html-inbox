import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const full = { source: true, skills: true, browser: true, tests: [] };

export function planChecks(changes) {
  if (changes.length === 0) return full;

  let source = false;
  let skills = false;
  let browser = false;
  const tests = [];

  for (const { path, status } of changes) {
    if (/^(README|CHANGELOG|SECURITY)\.md$/.test(path) || path.startsWith("docs/") ||
        (path.startsWith("artifacts/") && path.endsWith(".md")) ||
        path.startsWith("site/") || path === "scripts/verify-site.mjs" || path === "scripts/site-theme.test.mjs") {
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

    // Includes tooling, manifests, shared fixtures, CI itself and new areas.
    return full;
  }

  // Keep large batches on the parallel shards instead of one serial runner per platform.
  if (source || tests.length > 6) return { source: true, skills, browser, tests: [] };

  return { source: tests.length > 0, skills, browser, tests };
}

export function planForEvent(event, base, cwd = process.cwd()) {
  if (event !== "pull_request" || !/^[a-f0-9]{40}$/.test(base)) return full;

  const git = (...args) => execFileSync("git", args, { cwd, maxBuffer: 8 * 1024 * 1024 });

  try {
    // Compare the actual merge tree with its base. Looking only at the last
    // commit can miss earlier edits, and the hosted path filter truncates lists.
    if (git("rev-parse", "HEAD^1").toString().trim() !== base) return full;

    const diff = git("diff", "--no-ext-diff", "--no-renames", "--name-status", "-z", base, "HEAD", "--");
    const fields = new TextDecoder("utf-8", { fatal: true }).decode(diff).split("\0");
    if (fields.pop() !== "" || fields.length % 2) return full;

    const changes = [];
    for (let i = 0; i < fields.length; i += 2) {
      if (!["A", "D", "M"].includes(fields[i]) || !fields[i + 1]) return full;

      changes.push({ status: fields[i], path: fields[i + 1] });
    }

    return planChecks(changes);
  } catch {
    console.warn("Could not verify the full PR diff. Running every group.");
    return full;
  }
}

export function workflowOutputs(plan, isDraft) {
  // Draft feedback keeps the Linux smoke and native Windows checks. Any
  // uncertain diff selects all groups, so it cannot take this shortcut.
  const preview = isDraft && plan.source && !plan.skills && plan.tests.length === 0;

  return {
    ...plan,
    preview,
    nodes: preview ? [24] : [20, 24],
    shards: plan.tests.length ? ["1/1"] : ["1/2", "2/2", "general"],
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const plan = planForEvent(process.env.GITHUB_EVENT_NAME, process.env.BASE_SHA);
  const outputs = workflowOutputs(plan, process.env.PR_DRAFT === "true");

  console.log("Verify selection", outputs);
  for (const [key, value] of Object.entries(outputs)) {
    appendFileSync(process.env.GITHUB_OUTPUT, key + "=" + JSON.stringify(value) + "\n");
  }
}
