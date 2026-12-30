import { strict as assert } from "node:assert";
import http from "node:http";
import { buffer } from "node:stream/consumers";
import { test } from "node:test";
import { gunzipSync } from "node:zlib";
import { LocalDocumentBackend } from "./backend";
import { PREVIEW_CSP } from "./document-preview";
import { assertSecurityHeaders, temporaryHome } from "./test-fixtures";
import { DOCUMENT_CSP, LIVE_SHELL_CSP } from "./viewer-assets";
import { startHubHttpServer, startViewerHttpServer } from "./viewer-http-server";
import { resolveViewerNetworkConfig } from "./viewer-network";

// fetch decodes gzip before exposing the body. Check the bytes on the wire instead.
async function request(url: string, acceptEncoding?: string, method = "GET") {
  const headers = acceptEncoding === undefined ? {} : { "Accept-Encoding": acceptEncoding };
  const response = await new Promise<http.IncomingMessage>((resolve, reject) => {
    http.get(url, { method, headers }, resolve).once("error", reject);
  });

  return { status: response.statusCode, headers: response.headers, body: await buffer(response) };
}

test("viewer and hub gzip listings and previews while preserving their distinct policies", async (t) => {
  const source = new LocalDocumentBackend(await temporaryHome(t));
  const originalBytes = Buffer.from("<!doctype html><body>" + "<p>Résumé</p>".repeat(2000) + "</body>");
  const document = await source.publish({ originalBytes, title: "Résumé", type: "report", sourceFileName: "report.html" });
  const config = resolveViewerNetworkConfig(0);
  const viewer = await startViewerHttpServer(source, config, {
    instanceId: "test-instance", processId: "test-process", protocolVersion: 1, pid: process.pid,
  }, undefined, {}, source.deleteDocument.bind(source));
  t.after(() => viewer.close());

  const hub = await startHubHttpServer([{ source, name: "work", deleteDocument: source.deleteDocument.bind(source) }], config);
  t.after(() => hub.close());

  for (const reader of [viewer, hub]) {
    const root = reader.urls[0];
    const path = root + (reader === hub ? "/sources/work" : "") + "/documents/" + document.id;
    const preview = path + "/preview";

    for (const url of [root, preview]) {
      const identity = await request(url);
      const compressed = await request(url, "br, GZip; q=0.8");
      const head = await request(url, "gzip", "HEAD");

      assert.equal(identity.status, 200);
      assert.equal(identity.headers["content-encoding"], undefined);
      assert.equal(identity.headers.vary, "Accept-Encoding");

      for (const result of [compressed, head]) {
        assert.equal(result.status, 200);
        assert.equal(result.headers["content-encoding"], "gzip");
        assert.equal(result.headers.vary, "Accept-Encoding");
        assert.equal(result.headers["content-security-policy"], url === root ? LIVE_SHELL_CSP : PREVIEW_CSP);
        assertSecurityHeaders(result.headers, url === root ? "private, no-cache" : "no-store");
      }

      assert.equal(head.body.length, 0);
      assert(compressed.body.length < identity.body.length);
      assert.deepEqual(gunzipSync(compressed.body), identity.body);
    }

    const content = await request(path + "/content", "gzip");
    assert.equal(content.headers["content-encoding"], undefined);
    assert.equal(content.headers["content-security-policy"], DOCUMENT_CSP);
    assert.deepEqual(content.body, originalBytes);

    const filtered = await request(root + "/?q=report", "gzip");
    assert.equal(filtered.headers["content-encoding"], undefined);
    assert.match(filtered.body.toString(), /value="report"/);
  }
});

test("preview negotiation honors explicit coding preferences, wildcard and small responses", async (t) => {
  const source = new LocalDocumentBackend(await temporaryHome(t));
  const hub = await startHubHttpServer([{ source, name: "work" }], resolveViewerNetworkConfig(0));
  t.after(() => hub.close());

  const publish = async (size: number) => {
    const originalBytes = Buffer.from("<body>" + "x".repeat(size) + "</body>");
    const document = await source.publish({ originalBytes, title: "Text", type: "report", sourceFileName: "text.html" });

    return hub.urls[0] + "/sources/work/documents/" + document.id + "/preview";
  };
  const preview = await publish(8192);

  for (const header of ["", "br", "gzip;q=0, *", "gzip;q=invalid", "gzip;q=0.5, identity;q=1"]) {
    const response = await request(preview, header);
    assert.equal(response.status, 200);
    assert.equal(response.headers["content-encoding"], undefined, header);
  }

  assert.equal((await request(preview, "*")).headers["content-encoding"], "gzip");
  assert.equal((await request(preview, "*;q=0")).status, 406);

  const small = await publish(1);
  assert.equal((await request(small, "gzip")).headers["content-encoding"], undefined);
  assert.equal((await request(small, "gzip, identity;q=0")).headers["content-encoding"], "gzip");
});
