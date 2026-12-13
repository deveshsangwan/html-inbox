import type { DocumentReadView } from "./documents";
import { withDocumentReadView } from "./document-read-view";
import { ManagedSyncStore } from "./sync-store";

/**
 * The adapter owns admission and cancellation across identity checks and storage I/O.
 * Cancellation can reject after the callback succeeds. It cannot roll back side effects.
 */
export async function withLocalDocumentReadView<T>(
  home: string,
  adapter: (managed?: DocumentReadView) => DocumentReadView,
  operation: (view: DocumentReadView) => Promise<T>,
  signal?: AbortSignal,
  maximumDocumentBytes?: number,
): Promise<T> {
  signal?.throwIfAborted();
  const run = (managed?: DocumentReadView) => withDocumentReadView(adapter(managed), operation, signal);

  if (await ManagedSyncStore.isEnrolled(home)) {
    // An already admitted adapter read must finish even if cancellation arrives before its store read.
    return new ManagedSyncStore(home).withReadView(run, undefined, maximumDocumentBytes);
  }

  return run();
}
