import { execFileSync, spawnSync } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

const site = new URL("https://deveshsangwan.github.io/html-inbox/");

export function changedPages(files) {
  const urls = new Set();

  for (const file of files) {
    if (file === "site/index.html") {
      urls.add(site.href);
    } else if (/^site\/docs\/[a-z0-9-]+\.html$/.test(file)) {
      urls.add(new URL(file.slice("site/".length), site).href);
    }
  }

  return [...urls];
}

export async function submitChanges(key, files, send = fetch) {
  const urlList = changedPages(files);

  if (!urlList.length) {
    return;
  }

  const response = await send("https://api.indexnow.org/indexnow", {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(15_000),
    headers: { "Content-Type": "application/json; charset=utf-8" },
    body: JSON.stringify({
      host: site.hostname,
      key,
      keyLocation: new URL(`${key}.txt`, site).href,
      urlList,
    }),
  });

  if (response.status !== 200 && response.status !== 202) {
    throw new Error(`IndexNow returned HTTP ${response.status}.`);
  }

  console.log(`IndexNow returned HTTP ${response.status} for ${urlList.length} changed page(s).`);
}

function readActions(path) {
  const result = execFileSync("gh", ["api", `repos/{owner}/{repo}/actions/${path}`], {
    encoding: "utf8", timeout: 15_000,
  });

  return JSON.parse(result);
}

export function pendingFiles(cwd, load = readActions) {
  const { workflow_runs: runs } = load("workflows/pages.yml/runs?branch=main&event=push&status=success&per_page=10");

  for (const { id, head_sha: sha } of runs) {
    if (!Number.isSafeInteger(id) || !/^[0-9a-f]{40}$/.test(sha)) {
      throw new Error("Invalid Pages workflow run.");
    }

    const { jobs } = load(`runs/${id}/jobs`);
    const recorded = jobs.some(job => job.steps.some(step =>
      step.name === "Record IndexNow checkpoint" && step.conclusion === "success"
    ));

    if (!recorded || spawnSync("git", ["cat-file", "-e", `${sha}^{commit}`], { cwd }).status !== 0) {
      continue;
    }

    // Include both the old and new URLs when a guide moves.
    const changes = execFileSync("git", ["diff", "--name-only", "--no-renames", "-z", sha, "HEAD", "--", "site"], { cwd, encoding: "utf8" });

    return changes.split("\0");
  }

  // First use or expired history. Include removals even if the first deployment failed.
  console.log("No recent IndexNow checkpoint. Replaying public page history.");
  const history = execFileSync("git", ["log", "--first-parent", "--format=", "--name-only", "--no-renames", "-z", "--", "site"], { cwd, encoding: "utf8" });

  return history.split("\0");
}

async function run(action, key) {
  if (!key) {
    console.log("IndexNow is disabled.");
    return;
  }

  if (!/^[a-zA-Z0-9-]{8,128}$/.test(key)) {
    throw new Error("Invalid INDEXNOW_KEY. Use 8–128 letters, digits or hyphens.");
  }

  if (action === "prepare") {
    await writeFile(`dist/site/${key}.txt`, key, { flag: "wx" });
    return;
  }

  if (action !== "submit") {
    throw new Error("Expected prepare or submit.");
  }

  await submitChanges(key, pendingFiles(process.cwd()));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await run(process.argv[2], process.env.INDEXNOW_KEY);
}
