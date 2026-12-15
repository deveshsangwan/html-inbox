import type { FileHandle } from "node:fs/promises";

export async function readBoundedFile(
  file: FileHandle,
  maximumBytes: number,
  limitMessage: string,
  options: { onBytesRead?: (bytesRead: number) => void; isolated?: boolean } = {},
): Promise<Buffer> {
  const chunks: Buffer[] = [];
  const allocate = options.isolated ? Buffer.allocUnsafeSlow : Buffer.allocUnsafe;
  let byteLength = 0;

  while (true) {
    const chunk = allocate(Math.min(64 * 1024, maximumBytes - byteLength + 1));
    const { bytesRead } = await file.read(chunk, 0, chunk.length, null);
    if (bytesRead === 0) {
      const bytes = Buffer.concat(chunks, byteLength);
      // A pooled slice could be modified through a previously returned body's
      // backing store during the caller's final file checks.
      if (options.isolated && bytes.buffer.byteLength !== bytes.byteLength) {
        return Buffer.from(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
      }

      return bytes;
    }

    options.onBytesRead?.(bytesRead);

    byteLength += bytesRead;
    if (byteLength > maximumBytes) {
      throw new Error(limitMessage);
    }
    chunks.push(chunk.subarray(0, bytesRead));
  }
}
