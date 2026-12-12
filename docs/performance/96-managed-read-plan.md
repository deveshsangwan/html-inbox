# Managed reads within one operation

[Issue #96](https://github.com/deveshsangwan/html-inbox/issues/96) remains open. This change avoids reconstructing a verified ledger for unchanged bytes during a single managed batch or static export. It preserves current visibility. It still reads the complete bounded ledger for each body.

## What may be reused

Every read checks the selected source, home and directories, then reads the complete current private ledger with its existing owner, permissions, link, inode, size and replacement checks. Only exact byte equality permits reuse of the parsed ledger, verified origins and unique local-ID index. Changed bytes drop the previous state before full validation. Generation, timestamps and hashes cannot authorize reuse.

Every read also checks the ownership anchor, format barrier, reader identity and body and staging directories. The read-only adapter checks its selected source identity before and after reads and enforces its byte limit. Bodies retain the existing availability, file and length checks. Returned metadata is projected into fresh objects. Direct reads and mutations validate independently.

## What a caller sees

Export lists once, excludes imported rows, and fetches owned bodies serially. Each fetched document must still have no origin, matching metadata and a Buffer body. A failure before publication leaves the prior output intact. The table describes changes completed after listing. There is no final rescan of previously emitted bodies.

| Before the next body fetch | Required result |
| --- | --- |
| Valid new publication | Not in the exported list. Old selected documents still export |
| Delete a selected original | Fresh body fetch returns null. Export fails with `Document changed while exporting: <id>` |
| Suppress an imported batch member | Later ordinary body fetch returns null. Unsuppression makes it available again |
| Import present at listing | Included in ordinary reads, excluded before export body fetch |
| Explicit quarantine on the same root | Rotates custody incarnation, but reader UUID and original read visibility remain valid |
| Restore/fork completed on that root | Backend sees inherited origin metadata and export rejects it. Selected read-only source rejects its changed reader UUID |
| Copy/move or root replacement | Anchor or selected-root identity checks fail closed |
| Body absent before listing | List omits it. Descriptor stays live |
| Body disappears after listing, before fetch | Fetch returns null and export fails. Previous output remains |
| Identity replacement or unsafe current ledger | The next fresh read fails |
| Invalid later descriptor, even outside exported IDs | The next read validates the entire current ledger and fails |

A frozen view could export a deleted record whose body is still present. Holding a mutation lock across rendering would change read-only behavior and block writers. Pinning bodies would change disappearance semantics and scale with the whole library.

## Scope, errors and resources

Local export and remote publication explicitly open the read scope by passing a function to the exporter. For an object, export always calls its list/get methods. A filtering decorator can therefore inherit a backend without silently bypassing its filters. A decorator that opts in to scoped export must apply its filters inside the callback. Export passes no abort signal. Other callers must account for cancellation after a successful callback, which can reject the operation without reversing earlier side effects.

The read-only `LocalDocumentSource.withReadView` supports batches over a selected inbox with its own reader UUID and body limit. The contract tests exercise this adapter. The hub continues to use independent reads per request. Local export and remote publication use the backend adapter, which can prepare legacy storage. Both adapters keep identity checks inside the admitted operation.

One read may be in flight per view. A competing or escaped read rejects. The adapter owns cancellation across identity and storage checks. An admitted read completes before disposal even if cancellation arrives. Callers should await each read before committing side effects. A pending read can still fail after the callback returns. Disposal releases the reader and its abort signal, including the signal’s reference to any cancellation reason. The scope joins reads still pending at callback completion and reports distinct callback and pending read failures in that order. A rejection that already settled belongs to the caller, who can handle it and continue. A failed initial file validation closes the handle before rejecting. A second failure during close preserves both errors. A successful open transfers close responsibility to its caller.

The cache retains one ledger buffer, one parsed ledger and its index. Ledger chunks use private storage. If concatenation returns a pooled slice, the reader isolates it before the final asynchronous file checks, so a body’s backing buffer cannot alter the comparison. During a read the previous buffer can coexist with chunks and a new contiguous buffer, roughly three ledger lengths near the 64 MiB limit, plus parsed objects, allocation overhead and separate body reads. Observed RSS is no upper bound. Neither ledger nor body buffers are pinned across callbacks by the view.

Direct and scoped legacy listings share #116's eight FIFO permits. Failure stops new useful work, joins admitted reads and hardening siblings and reports the earliest observed failure. Cancellation can wait for queued workers. Result arrays still scale with the listing.

See the [integration and test notes](96-integration-120.md), [measurements](../../scripts/bench/evidence/issue-96/README.md) and [full historical decisions](https://github.com/deveshsangwan/html-inbox/blob/6d8805552f729cba5868d582bd0445f6f5a3288a/docs/performance/96-managed-read-plan.md).
