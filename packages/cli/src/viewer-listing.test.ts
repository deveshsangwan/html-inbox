import assert from "node:assert/strict";
import { get } from "node:http";
import { createConnection } from "node:net";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";
import type { DocumentMetadata, DocumentSource } from "./documents";
import { startHubHttpServer, startViewerHttpServer } from "./viewer-http-server";
import { renderIndex } from "./viewer-render";
import { resolveViewerNetworkConfig } from "./viewer-network";

function latch() {
  let release = () => {};
  const promise = new Promise<void>(resolve => { release = resolve; });
  return { promise, release };
}

function source(listDocuments: DocumentSource["listDocuments"]): DocumentSource {
  return { listDocuments, async getDocumentMetadata() { return null; }, async getDocument() { return null; } };
}

function startViewer(documents: DocumentSource) {
  return startViewerHttpServer(documents, resolveViewerNetworkConfig(0), {
    instanceId: "test", processId: "test", protocolVersion: 1, pid: process.pid,
  });
}

for (const kind of ["viewer", "hub"]) {
  test(`${kind} limits library work through disconnect and retains health access`, { timeout: 15_000 }, async t => {
    const entered = latch();
    const stalled = latch();
    const disconnected = latch();
    let starts = 0;
    const documents = source(async () => {
      starts++;
      if (starts === 4) entered.release();
      if (starts <= 4) await stalled.promise;

      return [];
    });
    const viewer = kind === "viewer"
      ? await startViewer(documents)
      : await startHubHttpServer([{ name: "first", source: documents }, { name: "second", source: source(async () => []) }], resolveViewerNetworkConfig(0));
    const url = viewer.urls[0];
    viewer.server.on("request", (request, response) => {
      if (request.url === "/?slot=0") response.once("close", disconnected.release);
    });

    const controller = new AbortController();
    const clients = Array.from({ length: 4 }, (_, index) =>
      fetch(`${url}/?slot=${index}`, { signal: index === 0 ? controller.signal : undefined }).then(async response => {
        await response.text();
        return response.status;
      }));
    const settled = Promise.allSettled(clients);
    t.after(async () => {
      stalled.release();
      await settled;
      await viewer.close();
    });

    await entered.promise;
    const refused = await fetch(`${url}/?q=fifth`);
    assert.equal(refused.status, 503);
    assert.equal(refused.headers.get("retry-after"), "1");
    await refused.text();
    const health = await fetch(`${url}/health`);
    assert.equal(health.status, 200);
    await health.json();

    controller.abort();
    await disconnected.promise;
    const retry = await fetch(url, { method: "HEAD" });
    assert.equal(retry.status, 503);
    assert.equal(starts, 4);

    stalled.release();
    assert.equal((await settled)[0].status, "rejected");
    assert.deepEqual(await Promise.all(clients.slice(1)), [200, 200, 200]);
    const recovered = await fetch(url);
    assert.equal(recovered.status, 200);
    await recovered.text();
    assert.equal(starts, 5);
  });
}

test("finished reads keep their slots until the library responses drain", { timeout: 15_000 }, async t => {
  const viewer = await startViewer(source(async () => []));
  const url = viewer.urls[0];
  const buffered = latch();
  const drains: (() => void)[] = [];
  viewer.server.prependListener("request", (request, response) => {
    if (request.url !== "/?slow") return;

    const end = response.end.bind(response);
    response.end = () => {
      drains.push(() => end());
      if (drains.length === 4) buffered.release();

      return response;
    };
  });

  const clients = Array.from({ length: 4 }, () => fetch(`${url}/?slow`).then(response => response.text()));
  const settled = Promise.allSettled(clients);
  t.after(async () => {
    for (const drain of drains.splice(0)) drain();
    await settled;
    await viewer.close();
  });

  await buffered.promise;
  const overflow = await fetch(url);
  await overflow.text();
  assert.equal(overflow.status, 503);

  for (const drain of drains.splice(0)) drain();
  await Promise.all(clients);
  const recovered = await fetch(url);
  assert.equal(recovered.status, 200);
  await recovered.text();
});

test("failed lists release admission slots", async t => {
  let failures = 4;
  const viewer = await startViewer(source(async () => {
    if (failures-- > 0) throw new Error("synthetic listing failure");

    return [];
  }));
  t.after(() => viewer.close());

  for (let index = 0; index < 5; index++) {
    const response = await fetch(viewer.urls[0]);
    await response.text();
    assert.equal(response.status, index < 4 ? 500 : 200);
  }
});

for (const trigger of ["peer closes", "drain expires"]) {
  test(`pipelined listings release all slots when the ${trigger}`, { timeout: 15_000 }, async t => {
    const viewer = await startViewer(source(async () => []));
    const url = new URL(viewer.urls[0]);
    const peer = createConnection(Number(url.port), url.hostname);
    const buffered = latch();
    const disconnected = latch();
    let queued = 0;

    viewer.server.prependListener("request", (request, response) => {
      if (request.url === "/health") {
        // Keep the first response open so the following responses have no socket yet.
        request.socket.once("close", disconnected.release);
        response.end = () => response;
        return;
      }

      if (request.url !== "/?queued") return;

      const end = response.end.bind(response);
      response.end = () => {
        end();
        if (++queued === 4) buffered.release();

        return response;
      };
    });

    t.after(async () => {
      peer.destroy();
      await viewer.close();
    });

    if (trigger === "drain expires") t.mock.timers.enable({ apis: ["setTimeout"] });

    const get = (path: string) => `GET ${path} HTTP/1.1\r\nHost: ${url.host}\r\n\r\n`;
    peer.write(get("/health") + get("/?queued").repeat(4));
    await buffered.promise;

    if (trigger === "peer closes") {
      peer.destroy();
    } else {
      t.mock.timers.tick(30_000);
      t.mock.timers.reset();
    }

    await disconnected.promise;
    const recovered = await fetch(url);
    await recovered.text();
    assert.equal(recovered.status, 200);
  });
}

function readPage(url: string) {
  return new Promise<{ status?: number; body: string }>((resolve, reject) => {
    get(url, { agent: false }, response => {
      let body = "";
      response.setEncoding("utf8");
      response.on("data", chunk => { body += chunk; });
      response.on("error", reject);
      response.on("end", () => resolve({ status: response.statusCode, body }));
    }).on("error", reject);
  });
}

function largeListing(): DocumentMetadata[] {
  return Array.from({ length: 60 }, (_, index) => ({
    schemaVersion: 1, id: `report-${index}`, title: "नमस्ते 🌍", type: "report",
    sourceFileName: "report.html", createdAt: "2026-01-01T00:00:00Z",
  }));
}

test("incoming requests do not extend a stalled library write", { timeout: 15_000 }, async t => {
  const viewer = await startViewer(source(async () => largeListing()));
  const url = new URL(viewer.urls[0]);
  const peer = createConnection(Number(url.port), url.hostname);
  const writing = latch();
  const pipelined = latch();
  const disconnected = latch();
  t.after(async () => {
    peer.destroy();
    await viewer.close();
  });

  viewer.server.prependListener("request", (request, response) => {
    if (request.url === "/health") {
      pipelined.release();
      return;
    }

    request.socket.once("close", disconnected.release);
    // Stall before submitting any bytes. A real first write may count as
    // progress only after the initial sample on some Node versions.
    t.mock.method(response, "write", () => {
      writing.release();

      return false;
    });
  });

  t.mock.timers.enable({ apis: ["setTimeout"] });
  peer.write(`GET / HTTP/1.1\r\nHost: ${url.host}\r\n\r\n`);
  await writing.promise;
  t.mock.timers.tick(20_000);
  peer.write(`GET /health HTTP/1.1\r\nHost: ${url.host}\r\n\r\n`);
  await pipelined.promise;
  t.mock.timers.tick(10_000);
  t.mock.timers.reset();
  await disconnected.promise;
});

test("a progressing library response can take several idle intervals to complete", { timeout: 15_000 }, async t => {
  const documents = largeListing();
  const viewer = await startViewer(source(async () => documents));
  t.after(() => viewer.close());

  let writes = 0;
  t.mock.timers.enable({ apis: ["setTimeout"] });
  viewer.server.prependListener("request", (_request, response) => {
    const write = response.write.bind(response);
    t.mock.method(response, "write", (chunk: Buffer, complete: (error?: Error | null) => void) =>
      write(chunk, error => {
        // Delay each completed write while still transferring real response bytes.
        writes++;
        t.mock.timers.tick(20_000);
        complete(error);
      }));
  });

  const page = await readPage(viewer.urls[0]);
  t.mock.timers.reset();
  assert.ok(writes >= 4);
  assert.equal(page.status, 200);
  assert.equal(page.body, renderIndex(documents, ""));
});

for (const kind of ["viewer", "hub"]) {
  test(`${kind} times out stalled reads and caps unfinished source work until settlement`, { timeout: 15_000 }, async t => {
    const entered = latch();
    const stalled = latch();
    const signals: AbortSignal[] = [];
    let healthyReads = 0;
    const documents = source(async signal => {
      assert.ok(signal);
      signals.push(signal);

      if (signals.length === 4) entered.release();
      if (signals.length <= 4) {
        // Simulate a native operation that cannot stop immediately on abort.
        await stalled.promise;
        throw new Error("late read failure");
      }

      return [];
    });
    const healthy = source(async () => {
      healthyReads++;
      return [];
    });
    const viewer = kind === "viewer"
      ? await startViewer(documents)
      : await startHubHttpServer([{ name: "slow", source: documents }, { name: "healthy", source: healthy }], resolveViewerNetworkConfig(0));
    const url = viewer.urls[0];
    t.after(async () => {
      stalled.release();
      await viewer.close();
    });

    t.mock.timers.enable({ apis: ["setTimeout"] });
    const clients = Promise.all(Array.from({ length: 4 }, () => readPage(url)));
    await entered.promise;
    await setImmediate();
    t.mock.timers.tick(60_000);
    t.mock.timers.reset();

    const pages = await clients;
    assert.ok(signals.every(signal => signal.aborted));
    const retry = await fetch(url);
    const retryPage = await retry.text();
    assert.equal(signals.length, 4);

    if (kind === "viewer") {
      assert.equal(retry.status, 503);
      assert.equal(retry.headers.get("retry-after"), "1");
      assert.equal(retry.headers.get("cache-control"), "no-store");
      for (const page of pages) {
        assert.equal(page.status, 503);
        assert.equal(page.body, retryPage);
      }
    } else {
      assert.equal(retry.status, 200);
      assert.equal(healthyReads, 5);
      assert.ok(pages.every(page => page.status === 200));
      for (const page of [...pages.map(page => page.body), retryPage]) {
        assert.match(page, /Unavailable: slow\./);
        assert.match(page, /data-library-listing="partial"/);
      }
    }

    stalled.release();
    const recovered = await fetch(url);
    assert.equal(recovered.status, 200);
    assert.match(await recovered.text(), /data-library-listing="complete"/);
    assert.equal(signals.length, 5);
  });
}
