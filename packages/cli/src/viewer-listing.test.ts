import assert from "node:assert/strict";
import { createConnection } from "node:net";
import { test } from "node:test";
import type { DocumentSource } from "./documents";
import { startHubHttpServer, startViewerHttpServer } from "./viewer-http-server";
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
