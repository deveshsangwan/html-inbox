import { createHash, randomBytes, randomUUID } from "node:crypto";
import { constants, type BigIntStats } from "node:fs";
import { lstat, mkdir, open, readFile, rename, rm } from "node:fs/promises";
import path from "node:path";
import { parseDocumentMetadata, type DocumentSource, type DocumentMetadata } from "./documents";
import { extractDocumentCopyContent } from "./document-copy";
import {
  ensurePrivateDirectory,
  PRIVATE_DIRECTORY_MODE,
  writePrivateFile,
} from "./private-storage";
import { hasCode, optionalStat } from "./sync-files";
import { assertInboxCapability, assertUuidV4, isRecord } from "./validation";
import {
  DOCUMENT_CSP,
  STATIC_SHELL_CSP,
  VIEWER_FONTS,
  VIEWER_SCRIPT,
  VIEWER_STYLES,
} from "./viewer-assets";
import { BARLOW_LICENSE } from "./viewer-fonts";
import { renderDocumentShell, renderIndex } from "./viewer-render";
import type { Appearance } from "./preferences";

const SNAPSHOT_SCHEMA_VERSION = 1;
const OWNERSHIP_MARKER_PATH = "__html-inbox/ownership.json";

export type SnapshotDocumentSource = Pick<DocumentSource, "listDocuments" | "getDocument">;

// An object always uses its own list/get methods, including subclass filters.
// Scoped callers opt in by passing the operation runner itself.
export type SnapshotInput = SnapshotDocumentSource | (<T>(write: (reader: SnapshotDocumentSource) => Promise<T>) => Promise<T>);

export interface StaticSnapshotOptions {
  outputDir: string;
  capability?: string;
  ownerId?: string;
  generatedAt?: string;
  appearance?: Appearance;
}

export interface SnapshotFile {
  path: string;
  sha256: string;
  size: number;
}

export interface SnapshotManifest {
  schemaVersion: typeof SNAPSHOT_SCHEMA_VERSION;
  generatedAt: string;
  documentCount: number;
  snapshotHash: string;
  files: SnapshotFile[];
}

export interface StaticSnapshotResult {
  outputDir: string;
  capability: string;
  inboxPath: string;
  ownerId: string;
  manifest: SnapshotManifest;
}

export interface StaticSecurityHeaders {
  schemaVersion: 1;
  common: Record<string, string>;
  root: Record<string, string>;
  shell: Record<string, string>;
  document: Record<string, string>;
}

export async function exportStaticSnapshot(
  source: SnapshotInput,
  options: StaticSnapshotOptions,
): Promise<StaticSnapshotResult> {
  const outputDir = path.resolve(options.outputDir);
  if (outputDir === path.parse(outputDir).root) {
    throw new Error("Static export output must not be a filesystem root");
  }

  const existing = await readExistingOutput(outputDir);
  const capability = options.capability ?? generateInboxCapability();
  assertInboxCapability(capability);
  const ownerId = options.ownerId ?? existing?.ownerId ?? randomUUID();
  assertUuidV4(ownerId, "Static export ownerId");
  if (existing && ownerId !== existing.ownerId) {
    throw new Error("Static export ownerId does not match the existing output");
  }
  const generatedAt = options.generatedAt ?? new Date().toISOString();
  if (Number.isNaN(Date.parse(generatedAt))) {
    throw new Error("Static export generatedAt must be a valid date");
  }

  const writeSnapshot = async (reader: SnapshotDocumentSource) => {
    const documents = (await reader.listDocuments()).map(parseDocumentMetadata).filter((metadata) => !metadata.origin);
    documents.sort(compareDocuments);
    const inboxPath = `/i/${capability}`;
    const manifest = await replaceOutputDirectory(outputDir, existing, async (stagingDir) => {
      const manifestFiles: SnapshotFile[] = [];
      const writeFile = async (filePath: string, contents: string | Buffer) => {
        const bytes = typeof contents === "string" ? Buffer.from(contents, "utf8") : contents;
        const destination = path.join(stagingDir, filePath);
        await ensurePrivateDirectory(path.dirname(destination));
        await writePrivateFile(destination, bytes);
        manifestFiles.push(describeFile(filePath, bytes));
      };
      await writeFile("index.html", renderPrivateRoot());
      await writeFile(
        OWNERSHIP_MARKER_PATH,
        JSON.stringify({ schemaVersion: 1, ownerId }, null, 2),
      );
      const marker = await lstat(path.join(stagingDir, OWNERSHIP_MARKER_PATH), { bigint: true });

      await writeFile(`${inboxPath.slice(1)}/index.html`, renderIndex(documents, "", {
        basePath: inboxPath,
        clientSearch: true,
        timeZone: "UTC",
        appearance: options.appearance,
      }));
      await writeFile(`${inboxPath.slice(1)}/assets/viewer.css`, VIEWER_STYLES);
      await writeFile(`${inboxPath.slice(1)}/assets/viewer.js`, VIEWER_SCRIPT);

      for (const font of VIEWER_FONTS) {
        await writeFile(`${inboxPath.slice(1)}/assets/${font.fileName}`, font.bytes);
      }

      await writeFile(`${inboxPath.slice(1)}/assets/BARLOW-LICENSE.txt`, BARLOW_LICENSE);

      for (const metadata of documents) {
        await addDocumentFiles(writeFile, reader, metadata, inboxPath, options.appearance);
      }

      await writeFile(
        `${inboxPath.slice(1)}/security-headers.json`,
        JSON.stringify(buildSecurityHeaders(), null, 2),
      );

      manifestFiles.sort((a, b) => compareText(a.path, b.path));
      const snapshotHash = hashManifestFiles(manifestFiles);
      const manifest: SnapshotManifest = {
        schemaVersion: SNAPSHOT_SCHEMA_VERSION,
        generatedAt,
        documentCount: documents.length,
        snapshotHash,
        files: [...manifestFiles],
      };
      await writeFile(
        `${inboxPath.slice(1)}/snapshot-manifest.json`,
        JSON.stringify(manifest, null, 2),
      );

      return { manifest, marker, ownerId };
    });

    return { outputDir, capability, inboxPath, ownerId, manifest };
  };

  return typeof source === "function" ? source(writeSnapshot) : writeSnapshot(source);
}

export function generateInboxCapability(): string {
  return randomBytes(16).toString("base64url");
}

async function addDocumentFiles(
  writeFile: (filePath: string, contents: string | Buffer) => Promise<void>,
  source: SnapshotDocumentSource,
  metadata: DocumentMetadata,
  inboxPath: string,
  appearance?: Appearance,
): Promise<void> {
  const document = await source.getDocument(metadata.id);
  if (!document) {
    throw new Error(`Document changed while exporting: ${metadata.id}`);
  }
  const currentMetadata = parseDocumentMetadata(document.metadata);
  if (currentMetadata.origin || !sameMetadata(currentMetadata, metadata) || !Buffer.isBuffer(document.originalBytes)) {
    throw new Error(`Document changed while exporting: ${metadata.id}`);
  }
  const documentPath = `${inboxPath.slice(1)}/documents/${metadata.id}`;
  await writeFile(
    `${documentPath}/index.html`,
    renderDocumentShell(metadata, { basePath: inboxPath, timeZone: "UTC", appearance }),
  );
  await writeFile(`${documentPath}/content/index.html`, document.originalBytes);
  await writeFile(`${documentPath}/copy.json`, JSON.stringify(extractDocumentCopyContent(document.originalBytes)));
}

function describeFile(filePath: string, contents: Buffer): SnapshotFile {
  return {
    path: filePath,
    sha256: createHash("sha256").update(contents).digest("hex"),
    size: contents.byteLength,
  };
}

export function hashManifestFiles(files: SnapshotFile[]): string {
  const hash = createHash("sha256");
  for (const file of files) {
    hash.update(file.path);
    hash.update("\0");
    hash.update(file.sha256);
    hash.update("\0");
    hash.update(String(file.size));
    hash.update("\0");
  }
  return hash.digest("hex");
}

function compareDocuments(a: DocumentMetadata, b: DocumentMetadata): number {
  return compareText(b.createdAt, a.createdAt) || compareText(a.id, b.id);
}

function sameMetadata(a: DocumentMetadata, b: DocumentMetadata): boolean {
  return (
    a.schemaVersion === b.schemaVersion &&
    a.id === b.id &&
    a.title === b.title &&
    a.type === b.type &&
    a.createdAt === b.createdAt &&
    a.sourceFileName === b.sourceFileName
  );
}

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function buildSecurityHeaders(): StaticSecurityHeaders {
  const common = {
    "Cache-Control": "private, no-store",
    "Permissions-Policy":
      "accelerometer=(), camera=(), geolocation=(), gyroscope=(), microphone=(), payment=(), usb=()",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
    "X-Robots-Tag": "noindex, nofollow, noarchive",
  };
  return {
    schemaVersion: 1,
    common,
    root: { "Content-Security-Policy": "default-src 'none'" },
    shell: { "Content-Security-Policy": STATIC_SHELL_CSP },
    document: { "Content-Security-Policy": DOCUMENT_CSP },
  };
}

function renderPrivateRoot(): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>HTML Inbox</title>
</head>
<body><main><h1>HTML Inbox</h1><p>This site has no public inbox listing.</p></main></body>
</html>`;
}

interface ExistingOutput {
  directory: BigIntStats;
  marker: BigIntStats;
  ownerId: string;
}

async function replaceOutputDirectory(
  outputDir: string,
  existing: ExistingOutput | null,
  writeSnapshot: (stagingDir: string) => Promise<{ manifest: SnapshotManifest; marker: BigIntStats; ownerId: string }>,
): Promise<SnapshotManifest> {
  const parentDir = path.dirname(outputDir);
  await mkdir(parentDir, { recursive: true });
  const parentStat = await lstat(parentDir);
  if (!parentStat.isDirectory() || parentStat.isSymbolicLink()) {
    throw new Error(`Static export parent is not a regular directory: ${parentDir}`);
  }

  const suffix = randomUUID();
  const stagingDir = `${outputDir}.staging-${suffix}`;
  const backupDir = `${outputDir}.backup-${suffix}`;
  await mkdir(stagingDir, { mode: PRIVATE_DIRECTORY_MODE });
  const staging = await lstat(stagingDir, { bigint: true });
  let movedExisting = false;
  let staged: ExistingOutput & { manifest: SnapshotManifest };

  try {
    staged = { directory: staging, ...await writeSnapshot(stagingDir) };
    await assertUnchangedOutput(stagingDir, staged);

    if (existing) {
      await assertUnchangedOutput(outputDir, existing);
      await renameToVacantPath(outputDir, backupDir);
      movedExisting = true;

      // The rename may have moved a different directory than the one we checked.
      await assertUnchangedOutput(backupDir, existing);
    }

    await renameToVacantPath(stagingDir, outputDir);
  } catch (error) {
    const failures = [error];
    const messages = [String(error)];

    if (movedExisting) {
      try {
        await renameToVacantPath(backupDir, outputDir);
        messages.push(`Moved output restored to ${outputDir}`);
      } catch (restoreError) {
        failures.push(restoreError);
        messages.push(`Could not restore ${outputDir} from ${backupDir}: ${restoreError}`);
      }
    }

    try {
      await assertDirectoryIdentity(stagingDir, staging);
      await rm(stagingDir, { recursive: true, force: true });
    } catch (cleanupError) {
      failures.push(cleanupError);
      messages.push(`Could not clean up staging directory ${stagingDir}: ${cleanupError}`);
    }

    if (failures.length > 1) {
      throw new AggregateError(failures, messages.join(". "));
    }

    if (movedExisting) {
      throw new Error(messages.join(". "), { cause: error });
    }

    throw error;
  }

  // Once installation succeeds the destination may already belong to another writer.
  // Never roll it back or discard the backup if either directory has changed.
  try {
    await assertUnchangedOutput(outputDir, staged);

    if (existing) {
      const backup = await assertUnchangedOutput(backupDir, existing);

      if (process.platform !== "win32" && !(backup.directory.mode & 0o200n)) {
        await makeBackupWritable(backupDir, backup.directory);
        await assertUnchangedOutput(outputDir, staged);
        await assertUnchangedOutput(backupDir, existing);
      }

      await rm(backupDir, { recursive: true, force: true });
    }
  } catch (cause) {
    if (!existing) {
      throw cause;
    }

    throw new Error(`Static export verification or cleanup failed at ${outputDir}. Check backup at ${backupDir}: ${cause}`, { cause });
  }

  return staged.manifest;
}

async function makeBackupWritable(directory: string, expected: BigIntStats) {
  // A path-based chmod could change a replacement after the ownership check.
  const handle = await open(directory, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);

  try {
    if (!isSameEntry(await handle.stat({ bigint: true }), expected)) {
      throw new Error(`Static export directory changed: ${directory}`);
    }

    await handle.chmod(PRIVATE_DIRECTORY_MODE);
  } finally {
    await handle.close();
  }
}

async function renameToVacantPath(source: string, destination: string) {
  // POSIX rename can silently replace an empty directory, including during rollback.
  if (await optionalStat(destination)) {
    throw new Error(`Refusing to replace unexpected static export path: ${destination}`);
  }

  await rename(source, destination);
}

function isSameEntry(first: BigIntStats, second: BigIntStats) {
  return first.dev === second.dev && first.ino === second.ino;
}

function isSameMarker(first: BigIntStats, second: BigIntStats) {
  return isSameEntry(first, second) && first.ctimeNs === second.ctimeNs;
}

async function assertDirectoryIdentity(directory: string, expected: BigIntStats) {
  const current = await lstat(directory, { bigint: true });

  if (!current.isDirectory() || !isSameEntry(current, expected)) {
    throw new Error(`Static export directory changed: ${directory}`);
  }
}

async function assertUnchangedOutput(directory: string, expected: ExistingOutput) {
  const current = await readExistingOutput(directory);

  if (
    !current ||
    !isSameEntry(current.directory, expected.directory) ||
    !isSameMarker(current.marker, expected.marker) ||
    current.ownerId !== expected.ownerId
  ) {
    throw new Error(`Static export output changed: ${directory}`);
  }

  return current;
}

async function readExistingOutput(outputDir: string): Promise<ExistingOutput | null> {
  const directory = await lstat(outputDir, { bigint: true }).catch((error: unknown) => {
    if (hasCode(error, "ENOENT")) {
      return null;
    }

    throw error;
  });

  if (!directory) {
    return null;
  }

  if (!directory.isDirectory()) {
    throw new Error(`Static export output is not a regular directory: ${outputDir}`);
  }

  // Backup cleanup must list the directory even when the marker is readable by path.
  if (process.platform !== "win32" && (directory.mode & 0o500n) !== 0o500n) {
    throw new Error(`Static export output requires owner read and execute permissions: ${outputDir}`);
  }

  const markerPath = path.join(outputDir, OWNERSHIP_MARKER_PATH);
  const { marker, ownerId } = await readOwnershipMarker(markerPath).catch((cause: unknown) => {
    throw new Error(`Refusing to replace a directory without a valid ${OWNERSHIP_MARKER_PATH}: ${outputDir}`, { cause });
  });
  await assertDirectoryIdentity(outputDir, directory);

  return { directory, marker, ownerId };
}

async function readOwnershipMarker(markerPath: string) {
  const parent = await lstat(path.dirname(markerPath));

  if (!parent.isDirectory()) {
    throw new Error("Invalid ownership marker directory");
  }

  const marker = await lstat(markerPath, { bigint: true });

  if (!marker.isFile()) {
    throw new Error("Invalid ownership marker file");
  }

  const contents: unknown = JSON.parse(await readFile(markerPath, "utf8"));

  if (!isRecord(contents) || contents.schemaVersion !== 1 || typeof contents.ownerId !== "string") {
    throw new Error("Invalid ownership marker");
  }

  assertUuidV4(contents.ownerId, "Static export ownerId");

  if (!isSameMarker(marker, await lstat(markerPath, { bigint: true }))) {
    throw new Error("Ownership marker changed while reading");
  }

  return { marker, ownerId: contents.ownerId };
}
