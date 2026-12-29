import { assertManagedLifecycle } from "./sync-lifecycle";
import http, { IncomingMessage, ServerResponse } from "node:http";
import { randomBytes } from "node:crypto";
import { type DocumentSource, DocumentTooLargeError, isSafeDocumentId } from "./documents";
import { extractDocumentCopyContent } from "./document-copy";
import { createDocumentPreview, PREVIEW_CSP } from "./document-preview";
import {
  DOCUMENT_CSP,
  LIVE_SHELL_CSP,
  SHELL_CSP,
  VIEWER_FAVICON,
  VIEWER_FONTS,
  VIEWER_SCRIPT,
  VIEWER_STYLES,
} from "./viewer-assets";
import { renderDocumentShell, renderIndex, renderHubIndex, type ViewerRenderOptions } from "./viewer-render";
import { readPreferences, type Appearance } from "./preferences";
import {
  getViewerUrls,
  isAllowedViewerHost,
  resolveViewerNetworkConfig,
  ViewerNetworkConfig,
} from "./viewer-network";
import type { DocumentDeleter } from "./document-deletion";
import { createViewerDocumentDeletion, hasSingleHeader } from "./viewer-document-deletion";

export interface ViewerControlHealth {
  capabilities?: { managedLedgerSchemas: number[]; dynamicFormatSwitch: boolean };
  instanceId: string;
  processId: string;
  protocolVersion: number;
  pid: number;
}

export interface ViewerReaderServer {
  server: http.Server;
  config: ViewerNetworkConfig;
  urls: string[];
  close(): Promise<void>;
}

export interface ViewerHttpServer extends ViewerReaderServer {
  controlServer: http.Server;
  controlUrl: string;
}

export interface ViewerSourceMount {
  name: string;
  source: DocumentSource;
  deleteDocument?: DocumentDeleter;
}

type ReaderConfiguration = {
  source: DocumentSource;
  deleteDocument?: DocumentDeleter;
  preferencesHome?: string;
  renderOptions: ViewerRenderOptions;
} | {
  mounts: readonly ViewerSourceMount[];
  renderOptions: ViewerRenderOptions;
};

export async function startViewerHttpServer(
  source: DocumentSource,
  configuration: ViewerNetworkConfig,
  health: ViewerControlHealth,
  preferencesHome?: string,
  renderOptions: ViewerRenderOptions = {},
  deleteDocument?: DocumentDeleter,
): Promise<ViewerHttpServer> {
  if (preferencesHome) await assertManagedLifecycle(preferencesHome);

  const startingReader = startReaderServer({ source, preferencesHome, renderOptions, deleteDocument }, configuration);
  const controlPath = `/control/${randomBytes(32).toString("base64url")}`;
  let controlPort = 0;
  const controlServer = http.createServer((request, response) => {
    routeControlRequest(health, controlPort, controlPath, request, response);
  });
  let controlClosed: Promise<void> | undefined;
  let controlClose: Promise<void> | undefined;
  const closeControl = () => controlClose ??= closeServer(controlServer, controlClosed);
  const reader = await startingReader.catch(async (error: unknown) => {
    await closeControl();
    throw error;
  });

  reader.server.once("close", () => {
    void closeControl();
  });

  try {
    await listen(controlServer, 0, "127.0.0.1");
    controlClosed = new Promise((resolve) => controlServer.once("close", resolve));
    controlPort = getServerPort(controlServer);
  } catch (error) {
    await Promise.all([reader.close(), closeControl()]);
    throw error;
  }

  return {
    ...reader,
    controlServer,
    controlUrl: `http://127.0.0.1:${controlPort}${controlPath}`,
    async close() {
      await Promise.all([reader.close(), closeControl()]);
    },
  };
}

export function startHubHttpServer(
  mounts: readonly ViewerSourceMount[],
  configuration: ViewerNetworkConfig,
  renderOptions: ViewerRenderOptions = {},
): Promise<ViewerReaderServer> {
  return startReaderServer({ mounts, renderOptions }, configuration);
}

// Limit retained list results per listener independently of metadata read slots.
const MAX_ACTIVE_LISTINGS = 4;
const LISTING_READ_MS = 60_000;
const LISTING_IDLE_MS = 30_000;
const LISTING_CHUNK_BYTES = 8 * 1024;

interface ListingAdmission {
  active: number;
  reads: Map<DocumentSource, { active: number }>;
}

async function startReaderServer(
  reader: ReaderConfiguration,
  configuration: ViewerNetworkConfig,
): Promise<ViewerReaderServer> {
  let config = resolveViewerNetworkConfig(configuration);
  let urls = getViewerUrls(config);
  const deletion = createViewerDocumentDeletion(reader);
  reader = { ...reader, renderOptions: {
    ...reader.renderOptions,
    deletion: deletion ? { token: deletion.token } : undefined,
  } };
  const listings: ListingAdmission = { active: 0, reads: new Map() };
  const pendingMutations = new Set<Promise<void>>();
  let isClosing = false;
  let closing: Promise<void> | undefined;
  const server = http.createServer((request, response) => {
    if (isClosing) {
      response.setHeader("Connection", "close");
      sendText(response, 503, "Reader is closing");
      return;
    }

    if (
      hasSingleHeader(request, "host") &&
      (config.host === "0.0.0.0" || config.host === "::") &&
      !isAllowedViewerHost(request.headers.host, config, urls)
    ) {
      try {
        urls.splice(0, urls.length, ...getViewerUrls(config));
      } catch {
        // Removed interface addresses must not remain trusted when enumeration fails.
        urls.length = 0;
      }
    }

    const handling = routeReaderRequest(reader, config, urls, request, response, deletion, listings).catch((error: unknown) => {
      console.error(error);

      if (response.headersSent) {
        response.destroy();
        return;
      }

      sendText(response, 500, "Internal Server Error");
    });

    if (deletion && request.url?.startsWith("/api/")) {
      pendingMutations.add(handling);
      void handling.then(() => pendingMutations.delete(handling), () => pendingMutations.delete(handling));
    }
  });
  let closed: Promise<void> | undefined;

  function close(): Promise<void> {
    isClosing = true;
    return closing ??= (async () => {
      try {
        await closeServer(server, closed);
      } finally {
        // A disconnected request can still own a store mutation or helper child.
        await Promise.allSettled([...pendingMutations]);
      }
    })();
  }

  try {
    await listen(server, config.port, config.host);
    closed = new Promise((resolve) => server.once("close", resolve));
    config = { ...config, port: getServerPort(server) };
    urls = getViewerUrls(config);
  } catch (error) {
    await close();
    throw error;
  }

  return { server, config, urls, close };
}

async function routeReaderRequest(
  reader: ReaderConfiguration,
  config: ViewerNetworkConfig,
  urls: readonly string[],
  request: IncomingMessage,
  response: ServerResponse,
  deletion: ReturnType<typeof createViewerDocumentDeletion>,
  listings: ListingAdmission,
): Promise<void> {
  if (!hasSingleHeader(request, "host") || !isAllowedViewerHost(request.headers.host, config, urls)) {
    sendText(response, 421, "Misdirected Request");
    return;
  }

  if (deletion && request.url?.startsWith("/api/")) {
    await deletion.handle(request, response, config);
    return;
  }

  if (!isReadRequest(request, response)) {
    return;
  }

  const url = parseRequestUrl(request, response);
  if (!url) {
    return;
  }

  if (url.pathname === "/health") {
    sendJson(response, { ok: true });
    return;
  }

  if (url.pathname === "/assets/favicon.png") {
    sendAsset(response, VIEWER_FAVICON, "image/png");
    return;
  }

  if (url.pathname === "/assets/viewer.css") {
    sendAsset(response, VIEWER_STYLES, "text/css; charset=utf-8");
    return;
  }

  if (url.pathname === "/assets/viewer.js") {
    sendAsset(response, VIEWER_SCRIPT, "text/javascript; charset=utf-8");
    return;
  }

  const font = VIEWER_FONTS.find(({ fileName }) => url.pathname === `/assets/${fileName}`);
  if (font) {
    response.writeHead(200, { ...securityHeaders({ "Content-Type": "font/woff2" }), "Cache-Control": "public, max-age=31536000, immutable" });
    response.end(font.bytes);
    return;
  }

  if (url.pathname === "/") {
    if (listings.active >= MAX_ACTIVE_LISTINGS) {
      sendLibraryBusy(response);
      return;
    }

    listings.active++;
    try {
      await serveLibrary(reader, url, request, response, listings, deletion ? LIVE_SHELL_CSP : SHELL_CSP);
    } finally {
      listings.active--;
    }

    return;
  }

  const documentMatch = "mounts" in reader
    ? /^\/sources\/([^/]+)\/documents\/([^/]+)(\/content|\/preview|\/copy\.json)?$/.exec(url.pathname)
    : /^\/documents\/([^/]+)(\/content|\/preview|\/copy\.json)?$/.exec(url.pathname);
  const sourceName = "mounts" in reader ? documentMatch?.[1] : undefined;
  const id = "mounts" in reader ? documentMatch?.[2] : documentMatch?.[1];
  const resource = "mounts" in reader ? documentMatch?.[3] : documentMatch?.[2];
  const source = "mounts" in reader ? reader.mounts.find((mount) => mount.name === sourceName)?.source : reader.source;
  if (!id || !isSafeDocumentId(id) || !source) {
    sendText(response, 404, "Not Found");
    return;
  }

  try {
    if (resource) {
      const document = await readViewerDocument(source, id, response);
      if (response.destroyed) {
        return;
      }

      if (!document) {
        sendText(response, 404, "Not Found");
        return;
      }

      if (resource === "/copy.json") {
        sendJson(response, extractDocumentCopyContent(document.originalBytes));
      } else if (resource === "/preview") {
        sendHtml(response, createDocumentPreview(document.originalBytes), PREVIEW_CSP);
      } else {
        sendHtml(response, document.originalBytes, DOCUMENT_CSP);
      }

      return;
    }

    const metadata = await source.getDocumentMetadata(id);
    if (!metadata) {
      sendText(response, 404, "Not Found");
      return;
    }

    const preferences = "source" in reader ? await readViewerPreferences(reader.preferencesHome) : undefined;
    sendHtml(response, renderDocumentShell(metadata, {
      ...reader.renderOptions,
      ...preferences,
      ...(sourceName ? {
        inboxName: sourceName,
        homePath: `/?inbox=${encodeURIComponent(sourceName)}`,
        documentBasePath: `/sources/${sourceName}`,
      } : {}),
    }), deletion ? LIVE_SHELL_CSP : SHELL_CSP);
  } catch (error) {
    if (response.destroyed) {
      return;
    }

    if (error instanceof DocumentTooLargeError && "source" in reader) {
      if (resource === "/copy.json") {
        sendJson(response, { schemaVersion: 1, status: "unavailable", reason: "too-large" });
      } else {
        sendText(response, 503, "Document exceeds the viewer's configured byte limit.");
      }

      return;
    }

    if (!("mounts" in reader)) {
      throw error;
    }

    const message = error instanceof Error ? error.message : String(error);
    console.error(`html-inbox: Hub source ${sourceName} unavailable: ${message}`);

    sendText(response, 503, "Inbox unavailable. Results may be incomplete.");
  }
}

function sendLibraryBusy(response: ServerResponse) {
  response.setHeader("Retry-After", "1");
  sendText(response, 503, "Library busy. Try again shortly.");
}

async function readListing(
  reads: ListingAdmission["reads"],
  source: DocumentSource,
  signal: AbortSignal,
  preferencesHome?: string,
) {
  const pending = reads.get(source) ?? { active: 0 };
  if (pending.active >= MAX_ACTIVE_LISTINGS) {
    return;
  }

  // A timeout cannot interrupt a native read. Keep it charged to its source
  // until it settles, without retaining the HTTP request or other mounts.
  pending.active++;
  reads.set(source, pending);

  try {
    const preferences = preferencesHome ? await readViewerPreferences(preferencesHome) : undefined;
    if (signal.aborted) {
      return;
    }

    const documents = await source.listDocuments(signal);

    return { documents, preferences };
  } finally {
    pending.active--;
    if (pending.active === 0) {
      reads.delete(source);
    }
  }
}

async function renderListing(
  reader: ReaderConfiguration,
  url: URL,
  reads: ListingAdmission["reads"],
  socket: IncomingMessage["socket"],
) {
  const query = (url.searchParams.get("q") ?? "").trim().slice(0, 200);
  const controller = new AbortController();
  const cancel = () => controller.abort();
  socket.once("close", cancel);

  let timer: NodeJS.Timeout | undefined;
  const expired = new Promise<undefined>(resolve => {
    timer = setTimeout(() => {
      resolve(undefined);
      cancel();
    }, LISTING_READ_MS);
    timer.unref?.();
  });

  try {
    if ("mounts" in reader) {
      const sources = await Promise.all(reader.mounts.map(async ({ name, source }) => {
        try {
          const result = await Promise.race([readListing(reads, source, controller.signal), expired]);

          return { name, available: !!result, documents: result?.documents ?? [] };
        } catch (error) {
          if (!controller.signal.aborted) {
            const message = error instanceof Error ? error.message : String(error);
            console.error(`html-inbox: Hub source ${name} unavailable: ${message}`);
          }

          return { name, available: false, documents: [] };
        }
      }));

      if (socket.destroyed) {
        return;
      }

      return renderHubIndex(sources, query, url.searchParams.get("inbox") ?? "", reader.renderOptions);
    }

    const result = await Promise.race([readListing(reads, reader.source, controller.signal, reader.preferencesHome), expired]);
    if (!result || socket.destroyed) {
      return;
    }

    return renderIndex(result.documents, query, { ...reader.renderOptions, ...result.preferences });
  } catch (error) {
    if (!socket.destroyed) {
      throw error;
    }
  } finally {
    clearTimeout(timer);
    socket.off("close", cancel);
  }
}

async function serveLibrary(
  reader: ReaderConfiguration,
  url: URL,
  request: IncomingMessage,
  response: ServerResponse,
  listings: ListingAdmission,
  csp: string,
) {
  const socket = request.socket;
  const body = await renderListing(reader, url, listings.reads, socket);
  if (response.destroyed || socket.destroyed) {
    return;
  }

  if (body === undefined) {
    sendLibraryBusy(response);
    return;
  }

  // Node 20 may never close a response queued behind another pipelined request.
  let release = () => {};
  const closed = new Promise<void>(resolve => { release = resolve; });
  response.once("close", release);
  socket.once("close", release);

  let timer: NodeJS.Timeout | undefined;
  function watchProgress() {
    const written = socket.bytesWritten;
    timer = setTimeout(() => {
      if (socket.bytesWritten === written) {
        socket.destroy();
        return;
      }

      watchProgress();
    }, LISTING_IDLE_MS);
  }

  try {
    sendLibrary(response, body, csp);
    watchProgress();
    await closed;
  } finally {
    clearTimeout(timer);
    response.off("close", release);
    socket.off("close", release);
  }
}

async function readViewerDocument(source: DocumentSource, id: string, response: ServerResponse) {
  if (response.destroyed) {
    return null;
  }

  const controller = new AbortController();
  const disconnect = () => controller.abort();
  response.once("close", disconnect);

  try {
    return await source.getDocument(id, controller.signal);
  } finally {
    response.off("close", disconnect);
  }
}

async function readViewerPreferences(home?: string): Promise<{ appearance: Appearance } | undefined> {
  if (!home) {
    return undefined;
  }

  try {
    return await readPreferences(home);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`html-inbox: Ignoring unreadable preferences: ${message}`);

    return { appearance: "system" };
  }
}

function routeControlRequest(
  health: ViewerControlHealth,
  port: number,
  controlPath: string,
  request: IncomingMessage,
  response: ServerResponse,
): void {
  const config = { port, host: "127.0.0.1", exposure: "loopback" } satisfies ViewerNetworkConfig;
  if (!hasSingleHeader(request, "host") || !isAllowedViewerHost(request.headers.host, config, [])) {
    sendText(response, 421, "Misdirected Request");
    return;
  }

  if (!isReadRequest(request, response)) {
    return;
  }

  const url = parseRequestUrl(request, response);
  if (!url) {
    return;
  }

  if (url.pathname !== controlPath || url.search) {
    sendText(response, 404, "Not Found");
    return;
  }

  sendJson(response, { ok: true, ...health });
}

function isReadRequest(request: IncomingMessage, response: ServerResponse): boolean {
  if (request.method === "GET" || request.method === "HEAD") {
    return true;
  }

  response.setHeader("Allow", "GET, HEAD");
  sendText(response, 405, "Method Not Allowed");
  return false;
}

function parseRequestUrl(request: IncomingMessage, response: ServerResponse): URL | null {
  const target = request.url ?? "/";
  if (!target.startsWith("/") || target.startsWith("//")) {
    sendText(response, 400, "Bad Request");
    return null;
  }

  try {
    const url = new URL(target, "http://127.0.0.1");
    if (url.origin !== "http://127.0.0.1") {
      sendText(response, 400, "Bad Request");
      return null;
    }

    return url;
  } catch {
    sendText(response, 400, "Bad Request");
    return null;
  }
}

async function listen(server: http.Server, port: number, host: string): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const rejectListen = (error: Error) => reject(error);
    server.once("error", rejectListen);
    server.listen({ port, host }, () => {
      server.off("error", rejectListen);
      resolve();
    });
  });
}

async function closeServer(server: http.Server, closed?: Promise<void>): Promise<void> {
  if (!server.listening) {
    // Closing stops the listener before active requests finish.
    await closed;
    return;
  }

  await new Promise<void>((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  });
}

function getServerPort(server: http.Server): number {
  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("Viewer did not expose a TCP port");
  }

  return address.port;
}

function sendHtml(response: ServerResponse, body: string | Buffer, csp: string): void {
  response.writeHead(200, securityHeaders({
    "Content-Type": "text/html; charset=utf-8",
    "Content-Security-Policy": csp,
  }));
  response.end(body);
}

// Safari never keeps a no-store HTTPS page in memory, so going back to the library
// would load it again. Only the listing is relaxed, documents stay uncached.
function sendLibrary(response: ServerResponse, body: string, csp: string): void {
  response.writeHead(200, {
    ...securityHeaders({
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy": csp,
    }),
    "Cache-Control": "private, no-cache",
  });
  if (response.req.method === "HEAD" || Buffer.byteLength(body) <= LISTING_CHUNK_BYTES) {
    response.end(body);
    return;
  }

  // bytesWritten includes queued bytes. Submit only one chunk at a time so
  // a large page reports progress only as previous writes complete.
  const bytes = Buffer.from(body);
  let offset = 0;
  function writeNext(error?: Error | null) {
    if (error || response.destroyed) {
      response.destroy();
      return;
    }

    if (bytes.length - offset <= LISTING_CHUNK_BYTES) {
      response.end(bytes.subarray(offset));
      return;
    }

    const start = offset;
    offset += LISTING_CHUNK_BYTES;
    response.write(bytes.subarray(start, offset), writeNext);
  }

  writeNext();
}

function sendJson(response: ServerResponse, body: unknown): void {
  response.writeHead(200, securityHeaders({ "Content-Type": "application/json; charset=utf-8" }));
  response.end(JSON.stringify(body));
}

function sendText(response: ServerResponse, status: number, body: string): void {
  response.writeHead(status, securityHeaders({ "Content-Type": "text/plain; charset=utf-8" }));
  response.end(body);
}

function sendAsset(response: ServerResponse, body: string | Buffer, contentType: string): void {
  response.writeHead(200, securityHeaders({ "Content-Type": contentType }));
  response.end(body);
}

function securityHeaders(headers: Record<string, string>): Record<string, string> {
  return {
    ...headers,
    "Cache-Control": "no-store",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
  };
}
