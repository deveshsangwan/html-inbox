import { createHash } from "node:crypto";
import { once } from "node:events";
import path from "node:path";
import { Worker } from "node:worker_threads";

export const minimumPreviewImageLength = 80_000;
const maxCachedImages = 48;
const maxPendingImages = 8;

export function isPreviewImageCandidate(value: string): boolean {
  return value.length >= minimumPreviewImageLength && value.length <= 4_000_000 && /^data:image\/png;base64,/i.test(value);
}

// Cache reduced images and negative results by content, without retaining the original document.
const thumbnails = new Map<string, string | undefined>();
const pending = new Map<string, Promise<string | undefined>>();
let queue = Promise.resolve();

export async function optimizePreviewImage(dataUrl: string, remainingMs?: number): Promise<string> {
  if (!isPreviewImageCandidate(dataUrl)) {
    return dataUrl;
  }

  const key = createHash("sha256").update(dataUrl).digest("hex");

  if (thumbnails.has(key)) {
    return thumbnails.get(key) ?? dataUrl;
  }

  let thumbnail = pending.get(key);

  if (!thumbnail) {
    if (pending.size >= maxPendingImages) {
      return dataUrl;
    }

    thumbnail = queue.then(() => resizeImage(dataUrl)).then(result => {
      const oldest = thumbnails.keys().next();

      if (thumbnails.size >= maxCachedImages && !oldest.done) {
        thumbnails.delete(oldest.value);
      }

      thumbnails.set(key, result);

      return result;
    }).catch(() => undefined);

    pending.set(key, thumbnail);
    queue = thumbnail.then(() => {
      pending.delete(key);
    });
  }

  // Let a slow resize warm the cache without holding up this preview.
  if (remainingMs === 0) {
    return dataUrl;
  }

  if (remainingMs === undefined) {
    return await thumbnail ?? dataUrl;
  }

  let timer: NodeJS.Timeout | undefined;
  const deadline = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => resolve(undefined), remainingMs);
  });

  try {
    return await Promise.race([thumbnail, deadline]) ?? dataUrl;
  } finally {
    clearTimeout(timer);
  }
}

// A single worker keeps PNG decoding and filtering off the HTTP thread and bounds peak memory.
let worker: Worker | undefined;
let idleTimer: NodeJS.Timeout | undefined;

async function resizeImage(dataUrl: string): Promise<string | undefined> {
  clearTimeout(idleTimer);

  worker ??= new Worker(path.join(__dirname, "index.js"), {
    argv: ["__preview-image"],
    execArgv: [],
  });
  const active = worker;
  active.ref();

  try {
    active.postMessage(dataUrl);
    const [result]: unknown[] = await once(active, "message", { signal: AbortSignal.timeout(3000) });

    return typeof result === "string" ? result : undefined;
  } catch (error) {
    worker = undefined;
    void active.terminate();

    throw error;
  } finally {
    active.unref();
    idleTimer = setTimeout(() => {
      worker = undefined;
      void active.terminate();
    }, 10_000).unref();
  }
}
