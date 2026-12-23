import { strict as assert } from "node:assert";
import { createHash, randomUUID } from "node:crypto";
import { test } from "node:test";
import { LocalDocumentBackend } from "./backend";
import { PREVIEW_CSP } from "./document-preview";
import { temporaryHome } from "./test-fixtures";
import { startViewerHttpServer } from "./viewer-http-server";
import { resolveViewerNetworkConfig } from "./viewer-network";

test("library previews keep the document bytes and admit only the viewer's own script", async (t) => {
  const originalBytes = Buffer.from("<!doctype html><html><body><h1>Report</h1><script>document.title = 'ran'</script></body></html>");
  const backend = new LocalDocumentBackend(await temporaryHome(t));
  const published = await backend.publish({ title: "Report", type: "report", sourceFileName: "report.html", originalBytes });
  const viewer = await startViewerHttpServer(backend, resolveViewerNetworkConfig(0), {
    instanceId: randomUUID(), processId: randomUUID(), protocolVersion: 1, pid: process.pid,
  });
  t.after(() => viewer.close());

  const response = await fetch(`${viewer.urls[0]}/documents/${published.id}/preview`);
  const body = Buffer.from(await response.arrayBuffer());
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-security-policy"), PREVIEW_CSP);
  assert.deepEqual(body.subarray(0, originalBytes.length), originalBytes);

  const appendedScript = /^<script>([\s\S]*)<\/script>$/.exec(body.subarray(originalBytes.length).toString("utf8"))?.[1];
  assert(appendedScript);
  const hash = createHash("sha256").update(appendedScript).digest("base64");
  assert(PREVIEW_CSP.includes(`script-src 'sha256-${hash}';`));
  assert.equal(PREVIEW_CSP.includes("https:"), false);
  assert.match(PREVIEW_CSP, /^sandbox allow-scripts;/);
  assert.equal(PREVIEW_CSP.includes("allow-same-origin"), false);

  assert.equal((await fetch(`${viewer.urls[0]}/documents/missing/preview`)).status, 404);
});

test("fonts come from the viewer and can be cached", async (t) => {
  const backend = new LocalDocumentBackend(await temporaryHome(t));
  const viewer = await startViewerHttpServer(backend, resolveViewerNetworkConfig(0), {
    instanceId: randomUUID(), processId: randomUUID(), protocolVersion: 1, pid: process.pid,
  });
  t.after(() => viewer.close());

  const stylesheet = await (await fetch(`${viewer.urls[0]}/assets/viewer.css`)).text();
  const fontNames = Array.from(stylesheet.matchAll(/url\("([^"]+)"\)/g), (match) => match[1]);
  assert.equal(fontNames.length, 2);

  for (const name of fontNames) {
    const response = await fetch(`${viewer.urls[0]}/assets/${name}`);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-type"), "font/woff2");
    assert.match(response.headers.get("cache-control") ?? "", /immutable/);
    assert.equal(Buffer.from(await response.arrayBuffer()).subarray(0, 4).toString("latin1"), "wOF2");
  }
});
