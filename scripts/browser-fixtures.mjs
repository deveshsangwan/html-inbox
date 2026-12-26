import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright";
import { LocalDocumentBackend } from "../packages/cli/dist/backend.js";
import { exportStaticSnapshot } from "../packages/cli/dist/static-export.js";
import { startViewerLifecycle } from "../packages/cli/dist/viewer-server.js";
import { validateHtml } from "../packages/cli/dist/html-validation.js";
import { readPreferences, setAppearancePreference } from "../packages/cli/dist/preferences.js";

export const isolationHtml = `<!doctype html><html><body>
  <h1>Quarterly results</h1><p id="isolation">loading</p><p id="network">loading</p>
  <script>
    let isolated = false;
    try { parent.document.documentElement.dataset.compromised = 'yes'; } catch { isolated = true; }
    document.querySelector('#isolation').textContent = isolated ? 'isolated' : 'parent allowed';
    fetch('/health').then(() => document.querySelector('#network').textContent = 'network allowed')
      .catch(() => document.querySelector('#network').textContent = 'network blocked');
  </script>
</body></html>`;

export const libraryEntryPoints = [
  { title: "Tailwind classic", url: "https://cdn.tailwindcss.com" },
  { title: "Tailwind plugins", url: "https://cdn.tailwindcss.com?plugins=typography,forms" },
  { title: "Tailwind browser", url: "https://cdn.jsdelivr.net/npm/@tailwindcss/browser@4" },
];

export async function publishBrowserDocument(backend, title, sourceFileName, html, type = "report") {
  const validation = validateHtml(html);
  assert.deepEqual(validation, { ok: true, errors: [], warnings: [] });

  const document = await backend.publish({
    title,
    type,
    sourceFileName,
    originalBytes: Buffer.from(html),
  });

  // Documents published in the same millisecond are listed by their random IDs.
  while (Date.now() <= Date.parse(document.createdAt)) {
    await delay(1);
  }

  return document;
}

export async function publishLibraryFixtures(backend) {
  const template = await readFile(new URL("./fixtures/library-entry-points.html", import.meta.url), "utf8");
  const documents = [];

  for (const entryPoint of libraryEntryPoints) {
    const document = await publishBrowserDocument(
      backend,
      entryPoint.title,
      "library-entry-points.html",
      template.replace("{{TAILWIND_ENTRY_POINT}}", entryPoint.url),
    );

    documents.push({ ...document, entryPoint: entryPoint.url });
  }

  return documents;
}

export async function createBrowserFixture(t, mode, publishDocuments, options = {}) {
  const { browser, checkOpen, ...fixture } = await prepareBrowserFixture(t, "html-inbox-browser-", async (root, owner) => {
    const home = path.join(root, "home");
    if (options.appearance !== undefined) {
      await setAppearancePreference(home, options.appearance);
    }

    owner.checkOpen();
    const backend = new LocalDocumentBackend(home);
    const documents = await publishDocuments(backend);
    const requests = [];
    let inboxPath = "";
    let server;

    owner.checkOpen();
    if (mode === "static") {
      const appearance = (await readPreferences(home)).appearance;
      owner.checkOpen();
      const snapshot = await exportStaticSnapshot(backend, { outputDir: path.join(root, "snapshot"), appearance });
      assert.equal(snapshot.manifest.documentCount, documents.length);
      inboxPath = snapshot.inboxPath;
      server = await owner.listen(await createStaticServer(snapshot, requests));
    } else {
      assert.equal(mode, "local");
      server = await owner.startViewer(backend, home);
    }

    const address = server.address();
    assert(address && typeof address !== "string");
    const origin = `http://127.0.0.1:${address.port}`;
    const browser = await owner.launch(options.browserType ?? chromium);

    return { browser, checkOpen: owner.checkOpen, documents, requests, origin, home, inboxUrl: `${origin}${inboxPath}/` };
  });

  // Closing the acquired browser can unblock pending Playwright page operations.
  checkOpen();
  const context = await browser.newContext({ colorScheme: "dark" });
  checkOpen();
  const page = await context.newPage();
  checkOpen();
  page.setDefaultTimeout(10_000);

  return { page, context, ...fixture };
}

export function prepareBrowserFixture(t, prefix, prepare) {
  const resources = { servers: [] };
  let root;
  let closing;

  function checkOpen() {
    t.signal?.throwIfAborted();
    if (closing) {
      throw new Error("Browser fixture teardown has started");
    }
  }

  async function acquire(start) {
    checkOpen();

    try {
      return await start();
    } catch (error) {
      // A rejected acquisition may never return a close handle. Preserve its evidence.
      resources.failedStartup = { error };
      throw error;
    }
  }

  const owner = {
    checkOpen,
    async startViewer(backend, home) {
      resources.viewer = await acquire(() => startViewerLifecycle(backend, home, 0));
      checkOpen();

      return resources.viewer.server;
    },
    async listen(server) {
      try {
        await acquire(() => new Promise((resolve, reject) => {
          server.once("error", reject);
          server.listen(0, "127.0.0.1", () => {
            server.off("error", reject);
            resolve();
          });
        }));
      } finally {
        if (server.listening) resources.servers.push(server);
      }

      checkOpen();

      return server;
    },
    async launch(browserType) {
      resources.browser = await acquire(() => browserType.launch(
        process.env.HTML_INBOX_BROWSER_EXECUTABLE
          ? { executablePath: process.env.HTML_INBOX_BROWSER_EXECUTABLE }
          : {},
      ));
      checkOpen();

      return resources.browser;
    },
  };

  // Register the entire sequential acquisition before the first operation starts.
  // Teardown joins it before inspecting handles, including ones returned after abort.
  const setup = Promise.resolve().then(async () => {
    checkOpen();
    root = await mkdtemp(path.join(tmpdir(), prefix));
    checkOpen();

    const fixture = await prepare(root, owner);
    checkOpen();

    return fixture;
  });

  t.after(() => {
    closing ??= setup.catch(() => {}).then(() => root && closeFixtureResources(root, resources));
    return closing;
  });

  return setup;
}

/**
 * Releases fixture resources in dependency order: browser, plain servers, then the owned viewer.
 * The root is removed only after the viewer proves its record cleanup, so failures keep evidence.
 */
export async function closeFixtureResources(root, { browser, servers = [], viewer, failedStartup }) {
  const failures = [];
  try {
    await browser?.close();
  } catch (error) {
    failures.push(error);
  }

  const browserFailureCount = failures.length;
  for (const server of servers) {
    try {
      await closeServer(server);
    } catch (error) {
      failures.push(error);
    }
  }

  try {
    await viewer?.close();
  } catch (error) {
    failures.push(error);
  }

  if (failures.length > browserFailureCount) {
    if (failedStartup) {
      failures.push(failedStartup.error);
    }

    throw new AggregateError(failures, `Browser fixture shutdown failed; evidence retained at ${root}`);
  }

  if (failedStartup) {
    failures.push(failedStartup.error);
    throw new AggregateError(failures, `Browser fixture startup failed; evidence retained at ${root}`);
  }

  try {
    await rm(root, { recursive: true, force: true });
  } catch (error) {
    failures.push(error);
  }

  if (failures.length > 1) {
    throw new AggregateError(failures, `Browser fixture cleanup failed at ${root}`);
  }

  if (failures.length) {
    throw failures[0];
  }
}

async function createStaticServer(snapshot, requests) {
  const headers = JSON.parse(await readFile(
    path.join(snapshot.outputDir, snapshot.inboxPath.slice(1), "security-headers.json"),
    "utf8",
  ));
  assert.equal(headers.schemaVersion, 1);
  for (const group of [headers.common, headers.root, headers.shell, headers.document]) {
    assert(group && typeof group === "object" && !Array.isArray(group));
    assert(Object.values(group).every((value) => typeof value === "string"));
  }

  const files = new Map();
  for (const file of snapshot.manifest.files) {
    files.set(`/${file.path}`, file.path);
    if (file.path.endsWith("index.html")) {
      const directoryPath = `/${file.path.slice(0, -"index.html".length)}`;
      files.set(directoryPath, file.path);

      if (directoryPath !== "/") {
        files.set(directoryPath.slice(0, -1), file.path);
      }
    }
  }

  const contentTypes = new Map([
    [".html", "text/html; charset=utf-8"],
    [".css", "text/css; charset=utf-8"],
    [".js", "text/javascript; charset=utf-8"],
    [".json", "application/json; charset=utf-8"],
    [".png", "image/png"],
    [".woff2", "font/woff2"],
  ]);
  const server = http.createServer((request, response) => {
    void (async () => {
      const pathname = new URL(request.url ?? "/", "http://127.0.0.1").pathname;
      requests.push(pathname);
      const filePath = files.get(pathname);

      if (!filePath || !["GET", "HEAD"].includes(request.method)) {
        response.writeHead(404);
        response.end("Not Found");
        return;
      }

      const bytes = await readFile(path.join(snapshot.outputDir, filePath));
      // A static host must install the generated policy on shells and original content.
      const policy = filePath.endsWith(".json") ? {} : filePath === "index.html"
        ? headers.root
        : filePath.includes("/content/") ? headers.document : filePath.endsWith(".html") ? headers.shell : {};
      response.writeHead(200, {
        ...headers.common,
        ...policy,
        "Content-Type": contentTypes.get(path.extname(filePath)) ?? "application/octet-stream",
        "Content-Length": String(bytes.byteLength),
      });
      response.end(request.method === "HEAD" ? undefined : bytes);
    })().catch((error) => {
      response.writeHead(500);
      response.end(String(error));
    });
  });

  return server;
}

async function closeServer(server) {
  await new Promise((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
    server.closeAllConnections();
  });
}

export async function installCdnFixtures(context) {
  const requestedUrls = [];
  const unexpectedUrls = [];
  const fixtureDirectory = new URL("./fixtures/", import.meta.url);
  const sources = new Map([
    ...libraryEntryPoints.map(({ url }) => [new URL(url).href, "tailwind-entry-point.js"]),
    ["https://cdn.jsdelivr.net/npm/mermaid@11/dist/mermaid.esm.min.mjs", "mermaid-entry-point.mjs"],
    ["https://cdn.jsdelivr.net/npm/mermaid@11/dist/chunks/fixture-render.mjs", "mermaid-render.mjs"],
  ]);

  // These stand-ins verify source/CSP/module contracts. Only the opt-in live check uses upstream libraries.
  await context.route(/^https:\/\//, async (route) => {
    const url = route.request().url();
    requestedUrls.push(url);
    const source = sources.get(url);

    if (!source) {
      unexpectedUrls.push(url);
      await route.abort("blockedbyclient");
      return;
    }

    await route.fulfill({
      contentType: "text/javascript; charset=utf-8",
      headers: { "Access-Control-Allow-Origin": "*" },
      body: await readFile(new URL(source, fixtureDirectory), "utf8"),
    });
  });

  return { requestedUrls, unexpectedUrls };
}
