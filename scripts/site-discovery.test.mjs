import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";
import { buildSite } from "./build-site.mjs";

const run = promisify(execFile);

function verify(output) {
  return run(process.execPath, ["scripts/verify-site.mjs", output]);
}

async function buildFixture(t) {
  const output = await mkdtemp(join(tmpdir(), "site-discovery-"));
  t.after(() => rm(output, { recursive: true, force: true }));

  await buildSite(output, "G-0000000000", "test-verification");

  return output;
}

test("the production build retains a complete sitemap of public pages", async t => {
  const output = await buildFixture(t);
  const sitemap = join(output, "sitemap.xml");

  await verify(output);
  assert.equal(await readFile(sitemap, "utf8"), await readFile("site/sitemap.xml", "utf8"));
  assert.match(await readFile(join(output, "index.html"), "utf8"), /<a\s+href="sitemap\.xml"/);

  await writeFile(sitemap, "<urlset/>");
  await assert.rejects(verify(output), { stderr: /sitemap.xml: expected/ });
});

test("the verifier rejects duplicate URL forms and indexing conflicts in the built HTML", async t => {
  const output = await buildFixture(t);
  const homepage = join(output, "index.html");
  const html = await readFile(homepage, "utf8");

  const broken = html
    .replace("</head>", '<meta name="Googlebot" content="follow, NOINDEX"></head>')
    .replace('name="description"', 'name="other"')
    .replace("</body>", `<link rel="Canonical" href="./">
      <a href="docs/">Guide</a><a href="index.html#main">Home</a></body>`);

  await writeFile(homepage, broken);

  await assert.rejects(verify(output), error => {
    assert.match(error.stderr, /expected one canonical URL in the head/);
    assert.match(error.stderr, /restrictive googlebot metadata/);
    assert.match(error.stderr, /expected one nonempty description/);
    assert.match(error.stderr, /link docs\/ should use .*\/docs\/index.html/);
    assert.match(error.stderr, /link index.html#main should use .*\/html-inbox\/#main/);

    return true;
  });
});

test("sitemap entries, templates and nofollow links cannot hide a disconnected group of guides", async t => {
  const output = await buildFixture(t);
  const homepage = join(output, "index.html");
  const html = await readFile(homepage, "utf8");

  await writeFile(homepage, html.replace(/<body\b[\s\S]*<\/body>/, `<body>
    <main><h1>Home</h1>
      <template><a href="docs/index.html">Guide</a></template>
      <a rel="external nofollow" href="docs/index.html">Guide</a>
    </main>
  </body>`));

  await assert.rejects(verify(output), { stderr: /docs\/index.html: unreachable from the homepage/ });
});
