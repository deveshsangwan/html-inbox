import { strict as assert } from "node:assert";
import { createHash, randomUUID } from "node:crypto";
import { test } from "node:test";
import { LocalDocumentBackend } from "./backend";
import { createDocumentPreview, PREVIEW_CSP } from "./document-preview";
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

  const addedScript = /^<!doctype html><script>([\s\S]*?)<\/script>/.exec(body.toString("utf8"))?.[1];
  assert(addedScript);
  assert.equal(body.toString("utf8").replace(`<script>${addedScript}</script>`, ""), originalBytes.toString("utf8"));
  const hash = createHash("sha256").update(addedScript).digest("base64");
  assert(PREVIEW_CSP.includes(`script-src 'sha256-${hash}';`));
  assert.equal(PREVIEW_CSP.includes("https:"), false);
  assert.match(PREVIEW_CSP, /^sandbox allow-scripts;/);
  assert.equal(PREVIEW_CSP.includes("allow-same-origin"), false);

  assert.equal((await fetch(`${viewer.urls[0]}/documents/missing/preview`)).status, 404);
});

test("the preview script follows the doctype and never lands inside a comment", async () => {
  for (const [before, after] of [
    ["<!DOCTYPE html>", "<html><body>Report</body></html><!--"],
    ["\ufeff\n<!-- saved -- page --><!--> <!doctype html>", "<html></html>"],
    ["<!report><!doctype html>", "<html></html>"],
    ["", "<!report"],
    ["<!-- no doctype -->", "<html></html>"],
    ["", "<html><!-- é --></html>"],
    ["", "<!-- never closed <!doctype html><html></html>"],
  ]) {
    const preview = (await createDocumentPreview(Buffer.from(before + after))).toString("utf8");
    assert(preview.startsWith(`${before}<script>`), before);
    assert(preview.endsWith(`</script>${after}`), after);
  }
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

test("live previews omit blocked media bytes while the opened document retains them", async (t) => {
  const video = "data:video/mp4;base64," + "A".repeat(1_000_000);
  const poster = "data:image/webp;base64,V0VCUA==";
  const originalBytes = Buffer.from(`<!doctype html><html><body>Résumé 🎞️\r\n<video controls poster="${poster}" src="${video}"></video></body></html>`);
  const backend = new LocalDocumentBackend(await temporaryHome(t));
  const published = await backend.publish({ title: "Screen recording", type: "report", sourceFileName: "video.html", originalBytes });
  const viewer = await startViewerHttpServer(backend, resolveViewerNetworkConfig(0), {
    instanceId: randomUUID(), processId: randomUUID(), protocolVersion: 1, pid: process.pid,
  });
  t.after(() => viewer.close());

  const url = `${viewer.urls[0]}/documents/${published.id}`;
  const preview = await fetch(`${url}/preview`);
  const body = await preview.text();
  assert.equal(preview.headers.get("content-security-policy"), PREVIEW_CSP);
  assert(body.length < 10_000);
  assert.equal(body.replace(/<script>[\s\S]*?<\/script>/, ""), originalBytes.toString().replace(video, "data:,"));

  const content = await fetch(`${url}/content`);
  assert.deepEqual(Buffer.from(await content.arrayBuffer()), originalBytes);
});

test("preview edits follow parsed media attributes, leaving code samples and unrelated data intact", async () => {
  const audio = "data:audio/wav;base64,UklGRg==";
  const video = "DATA:VIDEO/WEBM;BASE64,GkXfow==";
  const cues = "data:text/vtt;base64,V0VCVlRU";
  const unchanged = [
    `<!-- <video src="${video}"></video> -->`,
    `<script>const text = '<audio src="${audio}"></audio>';</script>`,
    `<textarea><video src="${video}"></video></textarea>`,
    `<span data-src="${audio}">${audio}</span>`,
    `<video src="relative.mp4" data-original="${video}"></video>`,
    `<img src="data:image/png;base64,aW1hZ2U=">`,
  ].join("\n");
  const markup = `<audio SRC = '${audio}'></audio>\r\n<VIDEO><source src=${video} ><track src="${cues}"></VIDEO>`;
  const html = `<!doctype html>${unchanged}${markup}`;
  const preview = (await createDocumentPreview(Buffer.from(html))).toString();

  assert(preview.endsWith(unchanged + markup.replace(audio, "data:,").replace(video, "data:,").replace(cues, "data:,")));
});

test("preview media optimization falls back to the original markup when parsing would exceed its budget", async () => {
  const video = '<video src="data:video/mp4;base64,YWJj"></video>';

  for (const body of [" ".repeat(600_000) + video, video.repeat(600)]) {
    const preview = await createDocumentPreview(Buffer.from("<!doctype html>" + body));

    assert(preview.toString().endsWith("</script>" + body));
  }
});
