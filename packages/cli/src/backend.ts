import { randomUUID } from "node:crypto";
import { lstat, readFile, readdir, realpath, rename, rm } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { ManagedSyncStore } from "./sync-store";
import { parseDocumentMetadata, DOCUMENT_SCHEMA_VERSION, DeleteResult, DocumentBackend, DocumentMetadata, isSafeDocumentId, PublishInput, StoredDocument, type DocumentReadView } from "./documents";
import { getMaxDocumentBytes } from "./publish-input";
import { readOrdinaryBody } from "./ordinary-body";
import { withLocalDocumentReadView } from "./local-document-read-view";
import { deleteStoredDocument } from "./document-deletion";
import {
  ensurePrivateDirectory,
  ManagedStorageError,
  hardenPrivateDirectory,
  hardenPrivateFile,
  writePrivateFile,
} from "./private-storage";

export const DEFAULT_PORT = 3217;

const LISTING_READ_LIMIT = 8;
let activeListingReads = 0;
const waitingListingReads: Array<() => void> = [];

async function acquireListingRead(): Promise<void> {
  if (activeListingReads < LISTING_READ_LIMIT) {
    activeListingReads += 1;
    return;
  }

  await new Promise<void>((resolve) => waitingListingReads.push(resolve));
}

function releaseListingRead(): void {
  const next = waitingListingReads.shift();

  if (next) {
    next();
    return;
  }

  activeListingReads -= 1;
}

export function getInboxHome(env: NodeJS.ProcessEnv = process.env): string {
  return env.HTML_INBOX_HOME
    ? path.resolve(env.HTML_INBOX_HOME)
    : path.join(homedir(), ".html-inbox");
}

export function getViewerPort(env: NodeJS.ProcessEnv = process.env): number {
  if (!env.HTML_INBOX_PORT) {
    return DEFAULT_PORT;
  }

  const port = Number(env.HTML_INBOX_PORT);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("HTML_INBOX_PORT must be an integer from 1 to 65535");
  }

  return port;
}

export class LocalDocumentBackend implements DocumentBackend {
  // Capture the reader's configuration at startup. Validate only for ordinary body reads.
  private readonly bodyLimit = process.env.HTML_INBOX_MAX_BYTES;

  get ordinaryReadLimit() {
    try {
      return getMaxDocumentBytes({ HTML_INBOX_MAX_BYTES: this.bodyLimit });
    } catch {
      // No ordinary body can be served with an invalid limit. Managed reads remain available.
      return 0;
    }
  }

  constructor(
    private readonly home: string = getInboxHome(),
    private readonly onWarning: (message: string) => void = (message) =>
      console.warn(`html-inbox: ${message}`),
    private readonly createDocumentId: () => string = randomUUID,
  ) {}

  async publish(input: PublishInput): Promise<DocumentMetadata> {
    input = { ...input, originalBytes: Buffer.from(input.originalBytes) };
    if (await ManagedSyncStore.isEnrolled(this.home)) {
      return new ManagedSyncStore(this.home).publish(input, this.createDocumentId());
    }

    await this.prepareStorage();
    const metadata = parseDocumentMetadata({
      schemaVersion: DOCUMENT_SCHEMA_VERSION,
      id: this.createDocumentId(),
      title: input.title,
      type: input.type,
      createdAt: new Date().toISOString(),
      sourceFileName: input.sourceFileName,
    });
    const documentDir = this.documentDir(metadata.id);
    const stagingDir = path.join(this.stagingDir(), metadata.id);

    await ensurePrivateDirectory(stagingDir);
    try {
      await writePrivateFile(path.join(stagingDir, "index.html"), input.originalBytes);
      await writePrivateFile(
        path.join(stagingDir, "metadata.json"),
        JSON.stringify(metadata, null, 2),
      );
      await rename(stagingDir, documentDir);
    } catch (error) {
      await rm(stagingDir, { recursive: true, force: true });
      throw error;
    }

    return metadata;
  }

  async withReadView<T>(operation: (view: DocumentReadView) => Promise<T>, signal?: AbortSignal): Promise<T> {
    return withLocalDocumentReadView(this.home, (managed) => ({
      listDocuments: () => this.listCurrentDocuments(managed),
      getDocumentMetadata: (id) => this.readCurrentMetadata(id, managed),
      getDocument: (id) => this.readCurrentDocument(id, managed, signal),
    }), operation, signal);
  }

  async listDocuments(signal?: AbortSignal): Promise<DocumentMetadata[]> {
    signal?.throwIfAborted();

    return this.listCurrentDocuments(undefined, signal);
  }

  private async listCurrentDocuments(managed?: DocumentReadView, signal?: AbortSignal): Promise<DocumentMetadata[]> {
    if (await ManagedSyncStore.isEnrolled(this.home)) {
      return managed
        ? managed.listDocuments()
        : new ManagedSyncStore(this.home).listDocuments(signal);
    }

    signal?.throwIfAborted();
    await this.prepareStorage();
    const documentsDir = path.join(this.home, "documents");
    let entries: string[];

    try {
      entries = await readdir(documentsDir);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        return [];
      }
      throw error;
    }

    const documents: Array<DocumentMetadata | null> = new Array(entries.length).fill(null);
    let nextIndex = 0;
    let hasFailed = false;
    let firstError: unknown;
    const readNext = async () => {
      while (!hasFailed && nextIndex < entries.length) {
        const index = nextIndex++;
        await acquireListingRead();

        try {
          if (hasFailed) {
            return;
          }

          signal?.throwIfAborted();
          documents[index] = await this.readMetadata(entries[index]);
        } catch (error) {
          if (!hasFailed) {
            firstError = error;
          }

          hasFailed = true;
        } finally {
          releaseListingRead();
        }
      }
    };

    // Each request allocates only a fixed set of workers. The shared slots also
    // cap metadata reads across backend instances serving simultaneous requests.
    await Promise.all(Array.from(
      { length: Math.min(LISTING_READ_LIMIT, entries.length) }, readNext,
    ));

    if (hasFailed) {
      throw firstError;
    }

    signal?.throwIfAborted();

    return documents
      .filter((metadata): metadata is DocumentMetadata => metadata !== null)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async getDocument(id: string, signal?: AbortSignal): Promise<StoredDocument | null> {
    return this.readCurrentDocument(id, undefined, signal);
  }

  private async readCurrentDocument(id: string, managed?: DocumentReadView, signal?: AbortSignal): Promise<StoredDocument | null> {
    if (await ManagedSyncStore.isEnrolled(this.home)) {
      if (!isSafeDocumentId(id)) {
        return null;
      }

      return (managed ?? new ManagedSyncStore(this.home)).getDocument(id);
    }

    const metadata = await this.getDocumentMetadata(id);
    if (!metadata) {
      return null;
    }

    try {
      const maximumBytes = getMaxDocumentBytes({ HTML_INBOX_MAX_BYTES: this.bodyLimit });
      const originalBytes = await readOrdinaryBody(path.join(this.documentDir(id), "index.html"), maximumBytes, signal);
      return { metadata, originalBytes };
    } catch (error) {
      if (error instanceof Error && "code" in error && error.code === "ENOENT") {
        await this.warnIfIncomplete(id);
        return null;
      }
      throw error;
    }
  }

  async getDocumentMetadata(id: string): Promise<DocumentMetadata | null> {
    return this.readCurrentMetadata(id);
  }

  private async readCurrentMetadata(id: string, managed?: DocumentReadView): Promise<DocumentMetadata | null> {
    if (!isSafeDocumentId(id)) {
      return null;
    }

    if (await ManagedSyncStore.isEnrolled(this.home)) {
      return (managed ?? new ManagedSyncStore(this.home)).getDocumentMetadata(id);
    }

    await this.prepareStorage();
    return this.readMetadata(id);
  }

  async deleteDocument(id: string): Promise<DeleteResult | null> {
    if (!isSafeDocumentId(id)) {
      return null;
    }

    if (await ManagedSyncStore.isEnrolled(this.home)) {
      return new ManagedSyncStore(this.home).deleteDocument(id);
    }

    await this.prepareStorage();
    return deleteStoredDocument(await realpath(this.home), id);
  }

  private async readMetadata(id: string): Promise<DocumentMetadata | null> {
    if (!isSafeDocumentId(id)) {
      return null;
    }

    let metadataBytes: string;
    try {
      const state = await this.hardenDocument(id);
      if (state === "missing") {
        return null;
      }
      if (state === "incomplete") {
        this.warnCorrupt(id, new Error("document files are incomplete"));
        return null;
      }
      metadataBytes = await readFile(path.join(this.documentDir(id), "metadata.json"), "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        this.warnCorrupt(id, new Error("document files are incomplete"));
        return null;
      }
      if (error instanceof ManagedStorageError) {
        this.warnCorrupt(id, error);
        return null;
      }
      throw error;
    }

    return this.parseMetadata(id, metadataBytes);
  }

  private parseMetadata(id: string, metadataBytes: string): DocumentMetadata | null {
    try {
      const metadata = parseDocumentMetadata(JSON.parse(metadataBytes));
      if (metadata.id !== id) {
        throw new Error(`metadata ID ${metadata.id} does not match its directory`);
      }
      return metadata;
    } catch (error) {
      this.warnCorrupt(id, error);
      return null;
    }
  }

  private documentDir(id: string): string {
    return path.join(this.home, "documents", id);
  }

  private async prepareStorage(): Promise<void> {
    const documentsDir = path.join(this.home, "documents");
    await ensurePrivateDirectory(this.home);
    await ensurePrivateDirectory(documentsDir);
    await ensurePrivateDirectory(this.stagingDir());
    await ensurePrivateDirectory(this.trashDir());
  }

  private async hardenDocument(id: string): Promise<"complete" | "incomplete" | "missing"> {
    if (!isSafeDocumentId(id)) {
      return "missing";
    }

    const documentDir = this.documentDir(id);
    try {
      await hardenPrivateDirectory(documentDir);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        return "missing";
      }
      throw error;
    }

    try {
      const hardening = [
        hardenPrivateFile(path.join(documentDir, "index.html")),
        hardenPrivateFile(path.join(documentDir, "metadata.json")),
      ];
      await Promise.all(hardening).catch(async (error: unknown) => {
        // A failed sibling must finish before its listing read slot is reused.
        await Promise.allSettled(hardening);
        throw error;
      });
      return "complete";
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        return "incomplete";
      }
      throw error;
    }
  }

  private stagingDir(): string {
    return path.join(this.home, "documents", ".staging");
  }

  private trashDir(): string {
    return path.join(this.home, "documents", ".trash");
  }

  private warnCorrupt(id: string, error: unknown): void {
    const detail = error instanceof Error ? error.message : String(error);
    this.onWarning(`skipping corrupt document ${id}: ${detail}`);
  }

  private async warnIfIncomplete(id: string): Promise<void> {
    try {
      await lstat(this.documentDir(id));
      this.warnCorrupt(id, new Error("document files are incomplete"));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
        throw error;
      }
    }
  }
}
