import assert from "node:assert/strict";
import { test } from "node:test";
import type { DocumentMetadata, DocumentSource } from "./documents";
import { startHubHttpServer, startViewerHttpServer } from "./viewer-http-server";
import { resolveViewerNetworkConfig } from "./viewer-network";
import { renderHubIndex, renderIndex } from "./viewer-render";

function fixtures(count: number) {
  return Array.from({ length: count }, (_, index): DocumentMetadata => ({
    schemaVersion: 1,
    id: `d${index}`,
    title: `Title ${index}`,
    createdAt: new Date(Date.UTC(2026, 1, 1) - index * 1000).toISOString(),
    sourceFileName: `source-${index}.html`,
    type: "report",
  }));
}

function keys(html: string) {
  return Array.from(html.matchAll(/data-document-key="([^"]+)"/g), match => match[1]);
}

test("paging folds before slicing and keeps older copies accessible without a client script", () => {
  const documents = fixtures(152);
  for (const document of documents.slice(51)) {
    document.title = documents[0].title;
  }

  const first = renderIndex(documents, "", { listingPage: { number: 1 } });
  assert.deepEqual(keys(first), documents.slice(0, 50).map(document => document.id));
  assert.match(first, /href="\/\?page=1&#38;versions=d0">101 earlier/);
  assert.match(first, /Page 1 of 2/);
  assert.match(first, /152 documents/);
  assert.match(first, /data-library-listing="partial"/);
  assert.match(first, /Mark page as seen/);
  assert.match(first, /data-neighbor="after" data-key="d50"/);

  const last = renderIndex(documents, "", { listingPage: { number: 99 }, deletion: { token: "test" } });
  assert.deepEqual(keys(last), ["d50"]);
  assert.match(last, /data-neighbor="before" data-key="d49"/);
  assert.match(last, /href="\/documents\/d50\?page=2"/);
  assert.match(last, /data-preview-src="\/documents\/d50\/preview"/);
  assert.match(last, /data-delete-url="\/api\/documents\/d50"/);
  assert.doesNotMatch(last, /rel="next"/);

  const group = { number: 3, versions: "d0" };
  const older = renderIndex(documents, "", { listingPage: group });
  assert.deepEqual(keys(older), ["d150", "d151"]);
  assert.match(older, /2 of 102 with this title/);
  assert.match(older, /rel="prev" href="\/\?page=2&#38;versions=d0"/);
  assert.doesNotMatch(older, /class="doc__earlier"/);

  const stale = renderIndex(documents.slice(1), "", { listingPage: group });
  assert.deepEqual(keys(stale), []);
  assert.match(stale, /Title group unavailable/);
  assert.match(stale, />All titles</);
});

test("paged hub groups by inbox, searches every match and keeps unavailable inboxes visible", () => {
  const documents = fixtures(104);
  const other = fixtures(2);
  documents[103].title = documents[0].title;
  documents[103].origin = {
    schemaVersion: 1, inboxId: "remote", documentId: "shared", detached: true,
    originalMetadata: other[0], version: 1, historyEpoch: "epoch", sha256: "digest",
    byteLength: 5, metadataSha256: "digest", signature: "signature",
  };
  const sources = [
    { name: "beta", available: true, documents },
    { name: "alpha", available: true, documents: other },
    { name: "gone", available: false, documents: [] },
  ];
  const render = (query: string, inbox: string, number: number, versions?: string) =>
    renderHubIndex(sources, query, inbox, { listingPage: { number, versions } });

  const all = render("", "", 1);
  assert.deepEqual(keys(all).slice(0, 4), ["alpha/d0", "beta/d0", "alpha/d1", "beta/d1"]);
  assert.match(all, /Results are incomplete/);
  assert.match(all, /href="\/\?page=1&#38;inbox=beta&#38;versions=d0">1 earlier/);
  assert.deepEqual(keys(render("", "beta", 1, "d0")), ["beta/d0", "beta/d103"]);
  assert.deepEqual(keys(render("ShArEd DeTaChEd", "", 1)), ["beta/d103"]);
  assert.deepEqual(keys(render("source-103.html beta remote", "", 1)), ["beta/d103"]);
  assert.deepEqual(keys(render("source-103.html", "alpha", 1)), []);
  assert.match(render("", "gone", 1), /No readable documents/);

  const last = render("REPORT", "beta", 3);
  assert.deepEqual(keys(last), ["beta/d100", "beta/d101", "beta/d102", "beta/d103"]);
  assert.match(last, /104 of 104 documents/);
  assert.match(last, /rel="prev" href="\/\?page=2&#38;inbox=beta&#38;q=REPORT"/);
  assert.match(last, /name="page" value="1"/);
  assert.match(last, /href="\/\?page=1&#38;inbox=beta#document-search"/);
  assert.match(last, /href="\/\?inbox=alpha&#38;q=REPORT&#38;page=1"/);
  // The hub availability warning describes all mounts even when the selected
  // inbox is healthy. The match count still belongs to that inbox alone.
  assert.match(last, /Results are incomplete. Unavailable: gone\./);
});

test("static output and ordinary listings keep every row even with duplicate titles", () => {
  const documents = fixtures(103);
  documents[99].title = documents[0].title;

  for (const options of [{}, { basePath: "/static", clientSearch: true, listingPage: { number: 2 } }]) {
    const html = renderIndex(documents, "", options);
    assert.equal(keys(html).length, documents.length);
    assert.match(html, /data-library-listing="complete"/);
    assert.doesNotMatch(html, /library-pages|\?page=/);
  }
});

for (const kind of ["viewer", "hub"]) {
  test(`${kind} serves bounded pages and reader return links without listing again`, async t => {
    const documents = fixtures(51);
    let listings = 0;
    const source: DocumentSource = {
      async listDocuments() {
        listings++;
        return documents;
      },
      async getDocumentMetadata(id) {
        return documents.find(document => document.id === id) ?? null;
      },
      async getDocument() {
        throw new Error("listing and shell must not load the body");
      },
    };
    const network = resolveViewerNetworkConfig(0);
    const viewer = kind === "hub"
      ? await startHubHttpServer([{ name: "work", source }], network)
      : await startViewerHttpServer(source, network, {
          instanceId: "test", processId: "test", protocolVersion: 1, pid: process.pid,
        });
    t.after(() => viewer.close());
    const get = async (path: string) => {
      const response = await fetch(`${viewer.urls[0]}${path}`);
      assert.equal(response.status, 200);
      return response.text();
    };

    assert.equal(keys(await get("/")).length, 51);
    assert.equal(keys(await get("/?page=-2")).length, 50);
    const page = await get("/?page=2&q=Title&inbox=work");
    const suffix = kind === "hub" ? "?page=2&#38;inbox=work&#38;q=Title" : "?page=2&#38;q=Title";
    const path = kind === "hub" ? "/sources/work/documents/d50" : "/documents/d50";
    assert.equal(keys(page).length, 1);
    assert.ok(page.includes(`href="${path}${suffix}"`));

    const reader = await get(path + suffix.replaceAll("&#38;", "&") + "&redirect=https://other.example");
    assert.ok(reader.includes(`href="/${suffix}" aria-label="Back to inbox"`));
    assert.ok(reader.includes(`src="${path}/content"`));
    assert.doesNotMatch(reader, /other\.example/);
    assert.equal(listings, 3);
  });
}
