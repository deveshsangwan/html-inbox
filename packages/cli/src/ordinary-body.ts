import { type BigIntStats, constants } from "node:fs";
import { lstat, open } from "node:fs/promises";
import { readBoundedFile } from "./bounded-file";
import { DocumentTooLargeError } from "./documents";

function isSameBody(checked: BigIntStats, current: BigIntStats) {
  // Metadata reads harden permissions concurrently, so ctime alone can change.
  return current.isFile() && current.dev === checked.dev && current.ino === checked.ino &&
    current.size === checked.size && current.mtimeNs === checked.mtimeNs;
}

export async function readOrdinaryBody(filePath: string, maximumBytes: number, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const checked = await lstat(filePath, { bigint: true });
  if (!checked.isFile()) {
    throw new Error("Document body changed before read");
  }

  const limitMessage = `Document body exceeds the limit of ${maximumBytes} bytes`;
  if (checked.size > maximumBytes) {
    throw new DocumentTooLargeError(limitMessage);
  }

  const file = await open(filePath, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    const opened = await file.stat({ bigint: true });
    if (!isSameBody(checked, opened)) {
      throw new Error("Document body changed before read");
    }

    signal?.throwIfAborted();
    // A concurrent append must not turn a small file into a read of the entire allowance.
    const bytes = await readBoundedFile(file, Number(opened.size), "Document body changed during read", {
      onBytesRead: () => signal?.throwIfAborted(),
    });

    const current = await lstat(filePath, { bigint: true });
    signal?.throwIfAborted();

    if (!isSameBody(opened, current) || bytes.length !== Number(opened.size)) {
      throw new Error("Document body changed during read");
    }

    return bytes;
  } finally {
    await file.close();
  }
}
