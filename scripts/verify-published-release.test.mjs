import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { createServer } from "node:http";
import { test } from "node:test";
import { gzipSync } from "node:zlib";
import { verifyPublishedRelease } from "./verify-published-release.mjs";

const release = { version: "0.6.3", tag: "latest", expectedIntegrity: "sha512-fixture" };
const manifest = { name: "html-inbox", version: release.version, dist: { integrity: release.expectedIntegrity } };
const manifestPath = "/html-inbox/0.6.3";
const tagsPath = "/-/package/html-inbox/dist-tags";

async function serveRegistry(t, handler) {
  const registry = createServer(handler);
  await new Promise(resolve => registry.listen(0, "127.0.0.1", resolve));
  t.after(() => {
    const closed = new Promise(resolve => registry.close(resolve));
    registry.closeAllConnections();
    return closed;
  });

  const signals = new Set();
  const fetch = globalThis.fetch;
  t.mock.method(globalThis, "fetch", (url, init) => {
    assert.equal(new URL(url).origin, "https://registry.npmjs.org");
    assert.equal(init.cache, "no-store");
    signals.add(init.signal);
    return fetch(`http://127.0.0.1:${registry.address().port}${new URL(url).pathname}`, init);
  });
  return { signals, origin: `http://127.0.0.1:${registry.address().port}` };
}

test("confirmation requires archive integrity before consulting registry metadata", async t => {
  const lookup = t.mock.method(globalThis, "fetch", async () => Response.json({ ...manifest, dist: {} }));

  for (const expectedIntegrity of [undefined, null, "", " "]) {
    await assert.rejects(verifyPublishedRelease({ ...release, expectedIntegrity, budgetMs: 500 }), /Expected archive integrity/);
  }

  assert.equal(lookup.mock.callCount(), 0);
});

test("confirmation waits for the public version and selected tag, then accepts an exact match", async t => {
  const paths = [];
  const cacheHeaders = new Set();
  const maintenance = { ...manifest, version: "0.7.1" };
  const maintenancePath = "/html-inbox/0.7.1";
  const unrelatedTags = {
    "x-ray": "1.1.0-rc.1+ci",
    boundary: "1.0.0-" + "x".repeat(250),
    large: "0.5.9007199254740991",
  };
  const replies = [
    [404, {}], [408, {}], [429, {}], [503, {}],
    [200, maintenance], [200, {}],
    [200, maintenance], [200, { node20: "0.7.0" }],
    [200, maintenance], [200, { node20: maintenance.version, latest: "1.0.0", ...unrelatedTags }],
  ];

  const { signals } = await serveRegistry(t, (request, response) => {
    paths.push(request.url);
    cacheHeaders.add(request.headers["cache-control"]);
    const [status, value] = replies.shift() ?? [500, {}];
    response.writeHead(status).end(JSON.stringify(value));
  });

  await verifyPublishedRelease({ ...release, version: maintenance.version, tag: "node20", budgetMs: 10_000, retryMs: 5 });
  assert.equal(signals.size, 1);
  assert.deepEqual([...cacheHeaders], ["no-cache"]);
  assert.deepEqual(paths, [
    maintenancePath, maintenancePath, maintenancePath, maintenancePath,
    maintenancePath, tagsPath, maintenancePath, tagsPath, maintenancePath, tagsPath,
  ]);
});

test("an already errored body cannot replace a transient or permanent HTTP status", async t => {
  const erroredResponse = status => new Response(new ReadableStream({
    start(controller) { controller.error(new Error("connection reset after headers")); },
  }), { status });

  const responses = [erroredResponse(503), Response.json(manifest), Response.json({ latest: release.version }), erroredResponse(403)];
  t.mock.method(globalThis, "fetch", async () => responses.shift());

  const confirm = () => verifyPublishedRelease({ ...release, budgetMs: 3_000, retryMs: 5 });
  await confirm();
  await assert.rejects(confirm, /HTTP 403/);
  assert.equal(responses.length, 0);
});

test("confirmation retries an interrupted body under the original deadline", async t => {
  const paths = [];
  const { signals } = await serveRegistry(t, (request, response) => {
    paths.push(request.url);
    if (paths.length <= 2) {
      response.writeHead(paths.length === 1 ? 503 : 200, { "content-length": 100 });
      response.write("{", () => response.destroy());
      return;
    }

    response.end(JSON.stringify(request.url === manifestPath ? manifest : { latest: release.version }));
  });

  await verifyPublishedRelease({ ...release, budgetMs: 5_000, retryMs: 5 });
  assert.deepEqual(paths, [manifestPath, manifestPath, manifestPath, tagsPath]);
  assert.equal(signals.size, 1);
});

test("confirmation rejects a mismatched archive and malformed tag values without retrying", async t => {
  let packageMetadata = { ...manifest, dist: { integrity: "sha512-other" } };
  let tagBody;
  const paths = [];
  await serveRegistry(t, (request, response) => {
    paths.push(request.url);
    response.end(request.url === manifestPath ? JSON.stringify(packageMetadata) : tagBody);
  });

  const confirm = () => verifyPublishedRelease({ ...release, budgetMs: 3_000 });
  await assert.rejects(confirm, /identity or integrity differs/);
  assert.deepEqual(paths.splice(0), [manifestPath]);

  packageMetadata = manifest;
  for (const [body, error] of [
    [JSON.stringify({ latest: "0.6.3", "1.2.3": "0.6.3" }), /malformed tag map/],
    [JSON.stringify({ latest: "0.6.3", "*": "0.6.3" }), /malformed tag map/],
    [JSON.stringify({ latest: "0.6.3", "1.2.3*": "0.6.3" }), /malformed tag map/],
    [JSON.stringify({ latest: "0.6.3", "v1.x": "0.6.3" }), /malformed tag map/],
    [JSON.stringify({ latest: "0.6.3", "1.2.x-beta.1": "0.6.3" }), /malformed tag map/],
    [JSON.stringify({ latest: "0.6.3", "~1.2.3-beta.1": "0.6.3" }), /malformed tag map/],
    [JSON.stringify({ "latest ": "0.6.3" }), /malformed tag map/],
    [JSON.stringify({ "bad/name": "0.6.3" }), /malformed tag map/],
    [JSON.stringify({ error: "registry unavailable" }), /malformed tag map/],
    [JSON.stringify({ latest: "0.6.3", next: "1.0.0-01" }), /malformed tag map/],
    [JSON.stringify({ latest: "0.5.9007199254740992" }), /malformed tag map/],
    [JSON.stringify({ latest: "0.6.3", next: "1.9007199254740992.0-rc.1" }), /malformed tag map/],
    [JSON.stringify({ latest: "0.6.3", next: "1.0.0-" + "x".repeat(251) }), /malformed tag map/],
    [JSON.stringify({ latest: "0.6.3\n" }), /malformed tag map/],
    [JSON.stringify({ latest: "0.6.3-rc.1" }), /invalid stable version/],
    [JSON.stringify({ latest: ["0.6.3"] }), /malformed tag map/],
    [JSON.stringify({ latest: "0.6.10" }), /already points past/],
    ["null", /not a tag object/],
    ["{", /Malformed npm JSON at \/-\/package\/html-inbox\/dist-tags/],
    [Buffer.from([0x22, 0xff, 0x22]), /Malformed npm JSON at \/-\/package\/html-inbox\/dist-tags/],
  ]) {
    tagBody = body;
    await assert.rejects(confirm, error);
    assert.deepEqual(paths.splice(0), [manifestPath, tagsPath]);
  }
});

test("denied requests and redirects fail immediately", async t => {
  let status;
  const paths = [];
  await serveRegistry(t, (request, response) => {
    paths.push(request.url);
    response.writeHead(status, { location: "/unexpected" }).end();
  });

  for (status of [302, 401, 403]) {
    await assert.rejects(verifyPublishedRelease({ ...release, budgetMs: 3_000 }), new RegExp(`HTTP ${status}`));
    assert.deepEqual(paths.splice(0), [manifestPath]);
  }
});

test("the workflow verifier hashes the named archive and rejects changed bytes", async t => {
  const directory = await mkdtemp(path.join(tmpdir(), "html-inbox-publish-confirm-"));
  t.after(() => rm(directory, { recursive: true, force: true }));

  const archive = path.join(directory, `html-inbox-${release.version}.tgz`);
  const bytes = Buffer.from("fixture archive bytes");
  await writeFile(archive, bytes);
  const integrity = `sha512-${createHash("sha512").update(bytes).digest("base64")}`;
  const { origin } = await serveRegistry(t, (request, response) => {
    const body = request.url === manifestPath
      ? { ...manifest, dist: { integrity } }
      : { latest: release.version };
    response.end(JSON.stringify(body));
  });

  const preload = `data:text/javascript,${encodeURIComponent(`
    const fetch = globalThis.fetch;
    globalThis.fetch = (url, init) => fetch(${JSON.stringify(origin)} + new URL(url).pathname, init);
  `)}`;
  const verifier = fileURLToPath(new URL("./verify-published-release.mjs", import.meta.url));
  const run = overrides => promisify(execFile)(process.execPath, ["--import", preload, verifier], {
    cwd: directory,
    env: { ...process.env, RELEASE_VERSION: release.version, RELEASE_TAG: "latest", ...overrides },
    timeout: 10_000,
  });

  for (const invalid of [{ RELEASE_VERSION: "../not-a-version" }, { RELEASE_TAG: "" }]) {
    await assert.rejects(() => run(invalid), error => {
      assert.equal(error.code, 1);
      assert.match(error.stderr, /Set RELEASE_VERSION .* RELEASE_TAG/);
      assert.doesNotMatch(error.stderr, /ENOENT|Upload may have completed/);
      return true;
    });
  }

  assert.match((await run()).stdout, /Verified html-inbox@0\.6\.3 as latest/);
  await writeFile(archive, "different bytes");
  await assert.rejects(run, error => {
    assert.equal(error.code, 1);
    assert.match(error.stderr, /integrity differs/);
    assert.match(error.stderr, /Upload may have completed.*html-inbox@0\.6\.3/);
    return true;
  });
});

test("a stalled tag body leaves time to verify again under the total deadline", async t => {
  const paths = [];
  const { signals } = await serveRegistry(t, (request, response) => {
    paths.push(request.url);
    if (paths.length === 2) {
      // Collect weakly held timeout sources while the first attempt is still reading.
      response.write("{", () => globalThis.gc?.());
      return;
    }

    response.end(JSON.stringify(request.url === manifestPath ? manifest : { latest: release.version }));
  });

  await verifyPublishedRelease({ ...release, budgetMs: 8_000, attemptMs: 1_000, retryMs: 5 });
  assert.deepEqual(paths, [manifestPath, tagsPath, manifestPath, tagsPath]);
  assert.equal(signals.size, 2);
  assert.equal([...signals][0].aborted, true);
});

test("timeout retains the last transient registry response across the retry wait", async t => {
  await serveRegistry(t, (request, response) => response.writeHead(503).end());

  await assert.rejects(verifyPublishedRelease({ ...release, budgetMs: 1_000 }), /still unconfirmed.*HTTP 503.*inspect npm/);
});

for (const endpoint of [manifestPath, tagsPath]) {
  test(`reject oversized decoded metadata at ${endpoint} without retrying`, async t => {
    const paths = [];
    let mode;
    const limit = 1024 * 1024;
    const replies = new Map([
      [manifestPath, JSON.stringify(manifest)],
      [tagsPath, JSON.stringify({ latest: release.version })],
    ]);
    const padded = replies.get(endpoint).padEnd(limit);
    await serveRegistry(t, (request, response) => {
      paths.push(request.url);
      if (request.url !== endpoint) {
        response.end(replies.get(request.url));
        return;
      }

      if (mode === "boundary") {
        response.end(padded);
        return;
      }

      if (mode === "compressed") {
        const bytes = gzipSync(padded + " ");
        response.writeHead(200, { "content-encoding": "gzip", "content-length": bytes.byteLength }).end(bytes);
        return;
      }

      // Leave the chunked response open so only the byte limit can finish the read early.
      response.write(padded);
      response.write(" ");
    });

    for (mode of ["chunked", "compressed"]) {
      await assert.rejects(verifyPublishedRelease({ ...release, budgetMs: 5_000, retryMs: 5 }), error => {
        assert.match(error.message, /exceeds 1048576 decoded bytes/);
        assert.ok(error.message.includes(endpoint));
        return true;
      });
      assert.deepEqual(paths.splice(0), endpoint === manifestPath ? [manifestPath] : [manifestPath, tagsPath]);
    }

    mode = "boundary";
    await verifyPublishedRelease({ ...release, budgetMs: 5_000 });
    assert.deepEqual(paths, [manifestPath, tagsPath]);
  });
}

for (const slowPath of [manifestPath, tagsPath]) {
  test(`one verification deadline cancels a partial HTTP body at ${slowPath}`, { timeout: 8_000 }, async t => {
    let startedBody = false;
    await serveRegistry(t, (request, response) => {
      if (request.url !== slowPath) {
        response.end(JSON.stringify(manifest));
        return;
      }

      response.writeHead(200, { "content-type": "application/json" });
      response.write("{");
      startedBody = true;
    });

    await assert.rejects(verifyPublishedRelease({ ...release, budgetMs: 1_000 }), /still unconfirmed.*inspect npm/);
    assert.equal(startedBody, true);
  });
}
