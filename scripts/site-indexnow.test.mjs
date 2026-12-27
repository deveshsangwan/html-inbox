import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { changedPages, pendingFiles, submitChanges } from "./site-indexnow.mjs";

const root = "https://deveshsangwan.github.io/html-inbox/";
const key = "test-only-key";

test("only public pages have canonical submission URLs", () => {
  assert.deepEqual(changedPages([
    "site/index.html", "site/docs/index.html", "site/docs/test-guide.html", "site/index.html",
    "site/assets/pageview.html", "site/sitemap.xml", "site/docs/../private.html", "site/docs/a.html?bad",
    "site/docs/https://example.org", "skills/html-inbox/SKILL.md", "site/robots.txt",
  ]), [root, root + "docs/index.html", root + "docs/test-guide.html"]);
});

test("disabled by default and invalid keys cannot create files", async t => {
  const cwd = await mkdtemp(join(tmpdir(), "indexnow-"));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  const site = join(cwd, "dist/site");
  const script = fileURLToPath(new URL("./site-indexnow.mjs", import.meta.url));
  const prepare = value => promisify(execFile)(process.execPath, [script, "prepare"], {
    cwd, env: { INDEXNOW_KEY: value },
  });

  await mkdir(site, { recursive: true });
  await prepare("");
  await assert.rejects(prepare("../outside"), /Invalid INDEXNOW_KEY/);
  assert.deepEqual(await readdir(site), []);

  await prepare(key);
  assert.equal(await readFile(join(site, key + ".txt"), "utf8"), key);
});

test("IndexNow uses the project key location and never follows redirects", async () => {
  await submitChanges(key, [], () => assert.fail("Empty submission"));
  const files = ["site/index.html"];

  for (const status of [200, 202]) {
    await submitChanges(key, files, async (endpoint, request) => {
      assert.equal(endpoint, "https://api.indexnow.org/indexnow");
      assert.equal(request.method, "POST");
      assert.equal(request.redirect, "error");
      assert.deepEqual(JSON.parse(request.body), {
        host: "deveshsangwan.github.io", key, keyLocation: root + key + ".txt", urlList: [root],
      });

      return { status };
    });
  }

  await assert.rejects(submitChanges(key, files, async () => ({ status: 429 })), /HTTP 429/);
});

test("the last notified push covers missed deployments and a failed notification", async t => {
  const cwd = await mkdtemp(join(tmpdir(), "indexnow-history-"));
  t.after(() => rm(cwd, { recursive: true, force: true }));

  const git = async (...args) => {
    const { stdout } = await promisify(execFile)("git", ["-c", "user.name=Test", "-c", "user.email=test@example.org", ...args], { cwd });

    return stdout.trim();
  };

  await git("init");
  await mkdir(join(cwd, "site/docs"), { recursive: true });
  await writeFile(join(cwd, "site/docs/old.html"), "guide");
  await writeFile(join(cwd, "site/docs/stable.html"), "unchanged");
  await writeFile(join(cwd, "site/index.html"), "old");
  await git("add", "site");
  await git("commit", "-m", "Last notified deployment");
  const notified = await git("rev-parse", "HEAD");

  await rename(join(cwd, "site/docs/old.html"), join(cwd, "site/docs/new.html"));
  await git("add", "site");
  await git("commit", "-m", "Canceled deployment");
  await writeFile(join(cwd, "site/docs/added.html"), "added");
  await git("add", "site");
  await git("commit", "-m", "Notification failed after deployment");
  const failed = await git("rev-parse", "HEAD");

  await writeFile(join(cwd, "site/index.html"), "updated");
  await git("commit", "-am", "Current push");

  const runs = [{ id: 2, head_sha: failed }, { id: 1, head_sha: notified }];
  const load = path => {
    if (path === "workflows/pages.yml/runs?branch=main&event=push&status=success&per_page=10") {
      return { workflow_runs: runs };
    }

    assert.ok(["runs/2/jobs", "runs/1/jobs"].includes(path));
    const conclusion = path === "runs/1/jobs" ? "success" : "skipped";

    return { jobs: [{ steps: [{ name: "Record IndexNow checkpoint", conclusion }] }] };
  };

  const pending = [root, root + "docs/old.html", root + "docs/new.html", root + "docs/added.html"];
  assert.deepEqual(changedPages(pendingFiles(cwd, load)).sort(), pending.sort());

  const noCheckpoint = () => ({ workflow_runs: [] });
  assert.deepEqual(changedPages(pendingFiles(cwd, noCheckpoint)).sort(), [...pending, root + "docs/stable.html"].sort());
});
