import { test } from "node:test";
import { strict as assert } from "node:assert";
import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { LocalDocumentBackend } from "./backend";
import { formatStaticExportResult } from "./cli-commands";
import { exportStaticSnapshot, hashManifestFiles } from "./static-export";
import { DOCUMENT_CSP } from "./viewer-assets";
import { preserveEnvironmentVariable, temporaryHome } from "./test-fixtures";
import type { SnapshotDocumentSource, SnapshotInput } from "./static-export";

test("export preserves a decorator's filtering through both scoped and list/get readers", async (t) => {
  const home = await temporaryHome(t);
  const backend = new LocalDocumentBackend(home);
  const input = {
    originalBytes: Buffer.from("<p>Visible</p>"),
    title: "Visible",
    type: "report",
    sourceFileName: "visible.html",
  };
  const visible = await backend.publish(input);
  const hidden = await backend.publish({ ...input, title: "Hidden", originalBytes: Buffer.from("<p>Hidden</p>") });

  for (const route of ["view", "fallback"]) {
    let entries = 0;
    const reads: string[] = [];
    const filter = (reader: SnapshotDocumentSource) => ({
      async listDocuments() {
        return (await reader.listDocuments()).filter((row) => row.id === visible.id);
      },
      async getDocument(id: string) {
        reads.push(id);

        return id === visible.id ? reader.getDocument(id) : null;
      },
    });

    const source: SnapshotInput = route === "view"
      ? (write) => backend.withReadView((reader) => {
          entries += 1;
          return write(filter(reader));
        })
      : Object.assign(new LocalDocumentBackend(home), filter(backend));
    const snapshot = await exportStaticSnapshot(source, { outputDir: path.join(home, route) });

    assert.equal(entries, route === "view" ? 1 : 0);
    assert.deepEqual(reads, [visible.id]);
    assert.equal(snapshot.manifest.documentCount, 1);
    assert(!snapshot.manifest.files.some((file) => file.path.includes(hidden.id)));
  }
});

test("static copy JSON uses the same document read as content and joins the hashed inventory", async (t) => {
  const home = await temporaryHome(t);
  const backend = new LocalDocumentBackend(home);
  const originalBytes = Buffer.from("\ufeff<!doctype html>\r\n<body><h1>Snapshot</h1><pre><code>  saved\t \r\n</code></pre></body>\r\n");
  const metadata = await backend.publish({ originalBytes, title: "Snapshot", type: "report", sourceFileName: "snapshot.html" });
  let documentReads = 0;
  const snapshot = await exportStaticSnapshot({
    listDocuments: () => backend.listDocuments(),
    async getDocument(id) {
      documentReads += 1;
      assert.equal(documentReads, 1);

      return backend.getDocument(id);
    },
  }, { outputDir: path.join(home, "snapshot") });
  const documentPath = `${snapshot.inboxPath.slice(1)}/documents/${metadata.id}`;
  const copyPath = `${documentPath}/copy.json`;
  const copyBytes = await readFile(path.join(snapshot.outputDir, copyPath));

  assert.equal(documentReads, 1);
  assert.deepEqual(JSON.parse(copyBytes.toString("utf8")), {
    schemaVersion: 1, status: "ready", text: "Snapshot\n  saved\t \n", codeBlocks: ["  saved\t \n"],
  });
  assert.deepEqual(await readFile(path.join(snapshot.outputDir, documentPath, "content", "index.html")), originalBytes);
  assert.deepEqual(snapshot.manifest.files.find((file) => file.path === copyPath), {
    path: copyPath, size: copyBytes.byteLength, sha256: createHash("sha256").update(copyBytes).digest("hex"),
  });
  assert.equal(snapshot.manifest.files.length, 12);
  assert.equal((await readdir(snapshot.outputDir, { recursive: true, withFileTypes: true })).filter((entry) => entry.isFile()).length, 13);
  assert.equal(snapshot.manifest.snapshotHash, hashManifestFiles(snapshot.manifest.files));
  assert.notEqual(snapshot.manifest.snapshotHash, hashManifestFiles(snapshot.manifest.files.filter((file) => file.path !== copyPath)));
});

test("static export keeps unavailable copy payloads beside unchanged original bytes", async (t) => {
  const home = await temporaryHome(t);
  const backend = new LocalDocumentBackend(home);
  preserveEnvironmentVariable(t, "HTML_INBOX_MAX_BYTES");
  process.env.HTML_INBOX_MAX_BYTES = "128";
  const fixtures = [
    { bytes: Buffer.from([0xff]), reason: "invalid-encoding" },
    { bytes: Buffer.alloc(129, "x"), reason: "too-large" },
  ];

  for (const fixture of fixtures) {
    const metadata = await backend.publish({ originalBytes: fixture.bytes, title: fixture.reason, type: "report", sourceFileName: "unavailable.html" });
    const snapshot = await exportStaticSnapshot(backend, { outputDir: path.join(home, `snapshot-${fixture.reason}`) });
    const documentPath = path.join(snapshot.outputDir, snapshot.inboxPath, "documents", metadata.id);

    assert.deepEqual(JSON.parse(await readFile(path.join(documentPath, "copy.json"), "utf8")), {
      schemaVersion: 1, status: "unavailable", reason: fixture.reason,
    });
    assert.deepEqual(await readFile(path.join(documentPath, "content", "index.html")), fixture.bytes);
    assert.equal(snapshot.manifest.files.some((file) => file.path.endsWith(`/documents/${metadata.id}/copy.json`)), true);
  }
});

test("static snapshots carry an appearance default in shells and preserve document bytes", async (t) => {
  const home = await temporaryHome(t);
  const backend = new LocalDocumentBackend(home);
  const originalBytes = Buffer.from("<!doctype html><html><body>Original document</body></html>");
  const document = await backend.publish({
    originalBytes,
    title: "Theme report",
    type: "report",
    sourceFileName: "theme.html",
  });
  const snapshot = await exportStaticSnapshot(backend, {
    outputDir: path.join(home, "snapshot"),
    appearance: "dark",
  });
  const inboxDirectory = path.join(snapshot.outputDir, snapshot.inboxPath.slice(1));

  for (const shellPath of ["index.html", `documents/${document.id}/index.html`]) {
    const shell = await readFile(path.join(inboxDirectory, shellPath), "utf8");
    assert.match(shell, /name="html-inbox-appearance" content="dark"/);
  }

  assert.deepEqual(
    await readFile(path.join(inboxDirectory, "documents", document.id, "content", "index.html")),
    originalBytes,
  );
});

test("static index and document shells format dates in UTC regardless of the host timezone", async (t) => {
  preserveEnvironmentVariable(t, "TZ");
  process.env.TZ = "Asia/Kolkata";

  const home = await temporaryHome(t);
  const backend = new LocalDocumentBackend(home);
  const document = await backend.publish({
    originalBytes: Buffer.from("<!doctype html><html><body>Dated document</body></html>"),
    title: "Dated report",
    type: "report",
    sourceFileName: "dated.html",
  });
  const snapshot = await exportStaticSnapshot(backend, { outputDir: path.join(home, "snapshot") });
  const inboxDirectory = path.join(snapshot.outputDir, snapshot.inboxPath.slice(1));

  const createdAt = new Date(document.createdAt);
  const utcDate = new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" }).format(createdAt);
  const hostDate = new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short" }).format(createdAt);
  assert.notEqual(utcDate, hostDate);

  for (const shellPath of ["index.html", `documents/${document.id}/index.html`]) {
    const shell = await readFile(path.join(inboxDirectory, shellPath), "utf8");
    assert.ok(shell.includes(`data-local-date>${utcDate}</time>`), `${shellPath} should render ${utcDate}`);
  }
});

test("static export preserves bytes, metadata and atomic replacement", async (t) => {
  const home = await temporaryHome(t);
  const backend = new LocalDocumentBackend(home);
  const html = "<!doctype html><html><body><h1>Report</h1></body></html>";
  const published = await backend.publish({
    originalBytes: Buffer.from(html),
    title: "Report",
    type: "report",
    sourceFileName: "report.html",
  });
  const hostileTitle = 'Title </h1><script>alert("title")</script>';
  const hostileType = "report\"><svg/onload=alert('type')>";
  const hostileSource = "source.html\" autofocus onfocus=\"alert('source')";
  await backend.publish({
    originalBytes: Buffer.from(html),
    title: hostileTitle,
    type: hostileType,
    sourceFileName: hostileSource,
  });

  const snapshotDirectory = path.join(home, "snapshot");
  const capability = "AAAAAAAAAAAAAAAAAAAAAA";
  const ownerId = "11111111-1111-4111-8111-111111111111";
  await assert.rejects(
    exportStaticSnapshot(
      {
        async listDocuments() {
          return [{ ...published, id: "../../../../escaped" }];
        },
        async getDocument() {
          return null;
        },
      },
      {
        outputDir: path.join(home, "escaping-snapshot"),
        capability,
        ownerId,
      },
    ),
    /metadata\.id/,
  );
  const publishedDocument = await backend.getDocument(published.id);
  assert(publishedDocument);
  await assert.rejects(
    exportStaticSnapshot(
      {
        async listDocuments() {
          return [published];
        },
        async getDocument() {
          return {
            ...publishedDocument,
            metadata: {
              ...publishedDocument.metadata,
              title: "Changed during export",
            },
          };
        },
      },
      {
        outputDir: path.join(home, "changed-snapshot"),
        capability,
        ownerId,
      },
    ),
    /Document changed while exporting/,
  );
  const firstSnapshot = await exportStaticSnapshot(backend, {
    outputDir: snapshotDirectory,
    capability,
    ownerId,
    generatedAt: "2026-07-16T00:00:00.000Z",
  });
  assert.equal(firstSnapshot.inboxPath, `/i/${capability}`);
  assert.equal(firstSnapshot.manifest.documentCount, 2);
  assert.equal(firstSnapshot.manifest.files.length, 15);
  assert.match(
    formatStaticExportResult(firstSnapshot, false),
    /Exported 2 documents/,
  );
  assert.equal(
    JSON.parse(formatStaticExportResult(firstSnapshot, true)).capability,
    capability,
  );

  const snapshotRoot = await readFile(
    path.join(snapshotDirectory, "index.html"),
    "utf8",
  );
  assert.equal(snapshotRoot.includes(capability), false);
  assert.equal(snapshotRoot.includes("no public inbox listing"), true);
  const snapshotIndex = await readFile(
    path.join(snapshotDirectory, "i", capability, "index.html"),
    "utf8",
  );
  assert.equal(
    snapshotIndex.includes(`src="/i/${capability}/assets/viewer.js"`),
    true,
  );
  const svg = await readFile(path.resolve(__dirname, "../../../site/assets/favicon.svg"), "utf8");
  const icon = `href="data:image/svg+xml,${encodeURIComponent(svg.trim().replaceAll("\r\n", "\n"))}"`;
  assert(snapshotIndex.includes(icon));
  assert.equal(snapshotIndex.includes("data-client-search"), true);
  assert.equal(
    snapshotIndex.includes(
      `/i/${capability}/documents/${published.id}/`,
    ),
    true,
  );
  const snapshotShell = await readFile(
    path.join(
      snapshotDirectory,
      "i",
      capability,
      "documents",
      published.id,
      "index.html",
    ),
    "utf8",
  );
  assert(snapshotShell.includes(icon));
  assert.equal(
    snapshotShell.includes(
      `/i/${capability}/documents/${published.id}/content/`,
    ),
    true,
  );
  assert.deepEqual(
    await readFile(
      path.join(
        snapshotDirectory,
        "i",
        capability,
        "documents",
        published.id,
        "content",
        "index.html",
      ),
    ),
    Buffer.from(html),
  );

  const ownerMarker = JSON.parse(
    await readFile(
      path.join(snapshotDirectory, "__html-inbox", "ownership.json"),
      "utf8",
    ),
  ) as Record<string, unknown>;
  assert.deepEqual(ownerMarker, { schemaVersion: 1, ownerId });
  const securityHeaders = JSON.parse(
    await readFile(
      path.join(snapshotDirectory, "i", capability, "security-headers.json"),
      "utf8",
    ),
  ) as {
    common: Record<string, string>;
    document: Record<string, string>;
  };
  assert.equal(
    securityHeaders.document["Content-Security-Policy"],
    DOCUMENT_CSP,
  );
  assert.match(
    securityHeaders.document["Content-Security-Policy"],
    /(?:^|;\s*)sandbox allow-scripts(?:;|$)/,
  );
  assert.equal(
    securityHeaders.document["Content-Security-Policy"].includes("allow-same-origin"),
    false,
  );
  assert.equal(
    securityHeaders.common["X-Robots-Tag"],
    "noindex, nofollow, noarchive",
  );
  assert.deepEqual(
    firstSnapshot.manifest.files.map((file) => file.path),
    firstSnapshot.manifest.files.map((file) => file.path).sort(),
  );
  const manifestText = await readFile(
    path.join(snapshotDirectory, "i", capability, "snapshot-manifest.json"),
    "utf8",
  );
  assert.equal(manifestText.includes(home), false);

  const secondSnapshot = await exportStaticSnapshot(backend, {
    outputDir: snapshotDirectory,
    capability,
    generatedAt: "2026-07-16T01:00:00.000Z",
  });
  assert.equal(
    secondSnapshot.manifest.snapshotHash,
    firstSnapshot.manifest.snapshotHash,
  );
  const reversedSnapshot = await exportStaticSnapshot(
    {
      async listDocuments() {
        return (await backend.listDocuments()).reverse();
      },
      getDocument: (id) => backend.getDocument(id),
    },
    {
      outputDir: path.join(home, "reversed-snapshot"),
      capability,
      ownerId,
      generatedAt: "2026-07-16T02:00:00.000Z",
    },
  );
  assert.equal(
    reversedSnapshot.manifest.snapshotHash,
    firstSnapshot.manifest.snapshotHash,
  );
  const unrelatedDirectory = path.join(home, "unrelated-output");
  await mkdir(unrelatedDirectory);
  await writeFile(path.join(unrelatedDirectory, "keep.txt"), "keep");
  await assert.rejects(
    exportStaticSnapshot(backend, {
      outputDir: unrelatedDirectory,
      capability,
    }),
    /Refusing to replace/,
  );
  assert.equal(
    await readFile(path.join(unrelatedDirectory, "keep.txt"), "utf8"),
    "keep",
  );

  await assert.rejects(
    exportStaticSnapshot(backend, {
      outputDir: path.join(home, "invalid-snapshot"),
      capability: "too-short",
    }),
    /exactly 128 bits/,
  );
  await assert.rejects(
    exportStaticSnapshot(backend, {
      outputDir: path.join(home, "noncanonical-snapshot"),
      capability: "BBBBBBBBBBBBBBBBBBBBBB",
    }),
    /exactly 128 bits/,
  );

  if (process.platform !== "win32") {
    assert.equal((await stat(snapshotDirectory)).mode & 0o777, 0o700);
    assert.equal(
      (await stat(path.join(snapshotDirectory, "index.html"))).mode & 0o777,
      0o600,
    );
  }
});

test("an oversized ordinary body leaves the last exported snapshot intact", async (t) => {
  preserveEnvironmentVariable(t, "HTML_INBOX_MAX_BYTES");
  const home = await temporaryHome(t);
  const outputDir = path.join(home, "snapshot");
  const originalBytes = Buffer.from("<!doctype html><p>Original</p>");
  process.env.HTML_INBOX_MAX_BYTES = String(originalBytes.length);
  const backend = new LocalDocumentBackend(home);
  const metadata = await backend.publish({ originalBytes, title: "Original", type: "report", sourceFileName: "original.html" });
  const first = await exportStaticSnapshot(backend, { outputDir });
  const directory = path.join(outputDir, first.inboxPath);
  const manifestPath = path.join(directory, "snapshot-manifest.json");
  const manifest = await readFile(manifestPath);

  process.env.HTML_INBOX_MAX_BYTES = String(originalBytes.length - 1);
  const narrower = new LocalDocumentBackend(home);
  await assert.rejects(narrower.withReadView((reader) => exportStaticSnapshot(reader, {
    outputDir, ownerId: first.ownerId, capability: first.capability,
  })), /exceeds/);

  assert.deepEqual(await readFile(manifestPath), manifest);
  assert.deepEqual(await readFile(path.join(directory, "documents", metadata.id, "content", "index.html")), originalBytes);
});
