import assert from "node:assert/strict";
import fs, { type FileHandle } from "node:fs/promises";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { LocalDocumentBackend } from "./backend";
import { preserveEnvironmentVariable, temporaryHome } from "./test-fixtures";

async function publishDocument(t: TestContext) {
  preserveEnvironmentVariable(t, "HTML_INBOX_MAX_BYTES");

  const home = await temporaryHome(t);
  const originalBytes = Buffer.from(`<!doctype html><p>${"é".repeat(64 * 1024)}</p>`);
  process.env.HTML_INBOX_MAX_BYTES = String(originalBytes.length);

  const backend = new LocalDocumentBackend(home);
  const metadata = await backend.publish({
    originalBytes,
    title: "Report",
    type: "report",
    sourceFileName: "report.html",
  });
  const bodyPath = path.join(home, "documents", metadata.id, "index.html");

  return { home, backend, metadata, originalBytes, bodyPath };
}

function observeBodyReads(t: TestContext, bodyPath: string, afterFirstRead?: () => Promise<void>) {
  const open = fs.open;
  const handles: FileHandle[] = [];
  let bytesRead = 0;

  t.mock.method(fs, "open", async (...args: Parameters<typeof fs.open>) => {
    const file = await open(...args);

    if (args[0] !== bodyPath) {
      return file;
    }

    handles.push(file);
    const read = file.read.bind(file);
    t.mock.method(file, "read", async (...readArgs: Parameters<typeof file.read>) => {
      const result = await read(...readArgs);
      const isFirstRead = bytesRead === 0 && result.bytesRead > 0;
      bytesRead += result.bytesRead;

      if (isFirstRead) {
        await afterFirstRead?.();
      }

      return result;
    });

    return file;
  });

  return {
    bytesRead: () => bytesRead,
    async assertClosed() {
      for (const file of handles) {
        await assert.rejects(file.stat(), { code: "EBADF" });
      }
    },
  };
}

test("ordinary reads accept the byte limit and reopen older documents when the limit is raised", async (t) => {
  const { home, backend, metadata, originalBytes, bodyPath } = await publishDocument(t);
  const expected = { metadata, originalBytes };
  assert.deepEqual(await backend.getDocument(metadata.id), expected);

  process.env.HTML_INBOX_MAX_BYTES = String(originalBytes.length - 1);
  const reads = observeBodyReads(t, bodyPath);

  await assert.rejects(new LocalDocumentBackend(home).getDocument(metadata.id), /exceeds/);
  await reads.assertClosed();
  assert.deepEqual(await backend.getDocumentMetadata(metadata.id), metadata);

  process.env.HTML_INBOX_MAX_BYTES = String(originalBytes.length);
  assert.deepEqual(await new LocalDocumentBackend(home).getDocument(metadata.id), expected);
  await reads.assertClosed();
});

for (const change of ["growth within the limit", "growth beyond the limit", "truncation", "same-size replacement"]) {
  test(`ordinary reads reject ${change} during a read and close the body handle`, async (t) => {
    const { home, metadata, originalBytes, bodyPath } = await publishDocument(t);
    const limit = originalBytes.length + 16;
    process.env.HTML_INBOX_MAX_BYTES = String(limit);

    const backend = new LocalDocumentBackend(home);
    const reads = observeBodyReads(t, bodyPath, async () => {
      if (change === "truncation") {
        await fs.truncate(bodyPath, 0);
      } else if (change === "same-size replacement") {
        // Keep the old inode linked so checking only its link count cannot detect the swap.
        await fs.rename(bodyPath, `${bodyPath}.old`);
        await fs.writeFile(bodyPath, Buffer.alloc(originalBytes.length, "x"), { mode: 0o600 });
      } else {
        await fs.appendFile(bodyPath, change === "growth within the limit" ? "!" : "!".repeat(1024));
      }
    });

    await assert.rejects(backend.getDocument(metadata.id), /changed|exceeds/);
    assert.ok(reads.bytesRead() > 0, "the mutation ran after a real read");
    assert.ok(reads.bytesRead() <= limit + 1, "read at most one byte beyond the configured limit");
    await reads.assertClosed();
  });
}

test("aborting an ordinary body read stops after the admitted chunk and closes the descriptor", async (t) => {
  const { backend, metadata, bodyPath } = await publishDocument(t);
  const controller = new AbortController();
  const reason = new Error("reader disconnected");
  const reads = observeBodyReads(t, bodyPath, async () => controller.abort(reason));

  await assert.rejects(backend.withReadView((view) => view.getDocument(metadata.id), controller.signal), reason);
  assert.ok(reads.bytesRead() > 0 && reads.bytesRead() <= 64 * 1024);
  await reads.assertClosed();
});

test("ordinary reads skip a non-regular body before opening it", async (t) => {
  const { backend, metadata, bodyPath } = await publishDocument(t);
  await fs.rm(bodyPath);
  await fs.mkdir(bodyPath);
  const reads = observeBodyReads(t, bodyPath);

  assert.equal(await backend.getDocument(metadata.id), null);
  assert.equal(reads.bytesRead(), 0);
  await reads.assertClosed();
});
