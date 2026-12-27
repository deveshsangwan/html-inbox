import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { changedPages, submitChanges } from "./site-indexnow.mjs";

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
