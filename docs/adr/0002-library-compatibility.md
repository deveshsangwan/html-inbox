# Proposed 1.0 contract for existing libraries

Status: proposed for [#131](https://github.com/deveshsangwan/html-inbox/issues/131), [#103](https://github.com/deveshsangwan/html-inbox/issues/103) and [#105](https://github.com/deveshsangwan/html-inbox/issues/105). This decision needs review before activation.

## Recommendation

Keep ordinary document directories and the current managed schema for the first 1.0 candidate. Keep installation free of data conversion. A user should be able to stop the old executable, back up the same home, install the newer CLI and reopen that home with the same inbox binding, exposure, report IDs and sync identity. Require explicit offline recovery for an incomplete migration or an unproved owner. Never use another library as a fallback. The [current release policy](../release-policy.md) remains in force.

Use Node 24.19.0 as the proposed minimum. Verify the final executable at that floor and on Node 26. Maintain the 0.7.x path for Node 20. Do not use an older build to write a library opened by 1.0. Any rollback plan must preserve later writes and verify offline recovery from a pre-upgrade backup. A version change alone cannot protect a library from a previously installed executable.

## What callers can rely on

- Keep the documented commands and selection precedence. Keep JSON machine-readable on stdout and diagnostics on stderr. Preserve the distinction between a local save, pending delivery and a confirmed receipt. A durable local save with an unconfirmed required target must not be reported as a confirmed success. Keep the CLI's documented exit codes and cover them with the packaged clients.
- For a managed read, check the current private file, owner anchor, barrier and reader identity. A point read or page must not suppress unrelated ledger corruption under the current contract. Reuse parsed data only when validated ledger bytes match. Validate the selected body before returning it. A read-only mount must not repair or change its source.
- For a complete inventory or export, preserve validation over the complete selection. Do not treat a partial page, missing body, or cursor from another generation as a complete inventory. Keep the existing behavior if the source changes during export. Search the whole selection before paging, preserving the current hub and detached-source fields.
- For a mutation, persist body bytes before referencing them. Commit metadata and delivery obligations together under one writable authority. Recheck route authority before network activity and before accepting receipts. On uncertain outcomes, reconcile by original identity and fingerprint. Never infer custody from a transport success or retry by creating a fresh logical report.
- Preserve `documents` as the managed v2 barrier, the authoritative sync ledger, the ownership anchor and the current wire protocol. Reject unknown storage or unverified library selection. Never infer an ordinary library from the absence of just one of those files.

## Evidence and limits

The [old-client check](../../scripts/compat/legacy-refusal.md) demonstrates why a new version marker by itself cannot fence old writers. Two pre-sync clients can still change preferences behind a barrier. When it disappears, they can initialize an apparently empty library. With ordinary documents beside an unknown ledger, they can delete a report. Keep any future incompatible store isolated from legacy writable paths until old-client refusal and recovery are proved.

The [driver experiment](../../scripts/bench/driver-qualification/README.md) shows a built-in SQLite driver can be bundled without a native npm install on these Linux runtimes. A synchronous lock wait delayed unrelated work under both DELETE and WAL. If the existing format fails the measured targets, compare an improved JSON implementation, a rebuildable index and transactional storage with identical integrity and durability obligations. Keep lock waits off the request loop. Require evidence of read-only operation, consistent backup including journal state, interrupted migration, offline restore and old-process exclusion before adopting a different format.

## Decision still required

Set the supported size and latency targets before judging a design. Test ordinary and managed workloads separately. Include idle and caught-up workers, startup, fresh and pending transfers, concurrent listings, body and preview reads, export, search and paging. The 10,000-record format ceiling is not a supported operating size. A single no-route CPU observation cannot establish a safe size. Record sample spread, failed setups and repair behavior. If the supported envelope proves inadequate, reopen the format decision and require #104 and #105 before shipping the change.

The activation PR must implement pre-storage rejection for every executable entry point, exercise both skill resolvers against actual selected libraries, check the exact packed CLI on both supported runtimes and verify branch, environment and npm tag safeguards. Node parses the entire entry file before executing a runtime guard. Keep the whole file parseable by Node 20, or put the guard in a Node 20-compatible launcher that loads the bundle only after the check succeeds. The probes here leave the production version, engines, publishers and skill selection unchanged.

## What a rebuildable index can change

Keep the checked JSON ledger authoritative in the first candidate. Test any index as a disposable projection of a verified ledger. Discard that projection on changed bytes or failed ownership and barrier checks. A lookup cannot establish those preconditions. No conversion, new marker, journaling sidecar or dependency on SQLite is needed to run the CLI.

Run `pnpm build` and then `node scripts/bench/next/lookup.cjs` from the repository root on each supported runtime. The probe enrolls a temporary home, publishes 100 reports, takes one checked snapshot and compares 100 reverse-order point lookups against that snapshot. It checks the returned records and a missing ID for every method, with one warm-up and three measured passes. The memory database maps IDs to positions in the same verified array. The Map holds references to those rows. Both indexes are rebuilt from scratch once.

The Map models the **existing** batch read view. `withReadView` already builds it on a fresh ledger and rebuilds it when ledger bytes change. Linear scans represent one-off reads, which need only one lookup. Building an index for each one would add work. SQLite lookups were slower than the current batch Map on these samples.

| Linux runtime | Linear ms | Map build ms | Map lookup ms | SQLite build ms | SQLite lookup ms |
| --- | ---: | ---: | ---: | ---: | ---: |
| 24.19.0 | 0.112 | 0.097 | 0.014 | 0.385 | 0.160 |
| 26.15.1 | 0.095 | 0.096 | 0.013 | 0.369 | 0.136 |

The three recorded passes had these wall-time ranges. Historical timings include CPU-counter sampling. The current probe keeps both CPU samples outside the wall-time window.

- [v24.19.0](../../scripts/bench/next/results/lookup-v24.19.0.json) recorded linear 0.104–0.136 ms, map 0.014–0.017 ms, sqlite 0.152–0.169 ms.
- [v26.15.1](../../scripts/bench/next/results/lookup-v26.15.1.json) recorded linear 0.093–0.105 ms, map 0.012–0.015 ms, sqlite 0.134–0.146 ms.

These are single build times and median wall times for all 100 lookups with two CPUs available. Both ledgers were 85,198 bytes. The times exclude loading, validation, durability, body I/O and output. They say little about an authoritative on-disk database at larger sizes. A durable transactional comparison under equivalent validation, with crash recovery and all four workloads, remains open in #103. Keep #104 conditional on that evidence.

### Export consistency decision for #96

The same probe prefetches eight reports in a checked view. A same-size edit to an unrelated record's signature stops a fresh read of the first report. Restoring the ledger makes that read succeed. After a second store deletes the eighth report, the buffered copy is still readable while a fresh lookup returns no document. Cancellation rejects the admitted read, the next read and the enclosing view. All checks ran on both runtimes.

Retain fresh per-body checks. See the [export measurements and rollback controls](https://github.com/deveshsangwan/html-inbox/blob/12748830/scripts/bench/next/export.md) for both a managed backend and a read-only mount. Serving a prefetched batch without revalidation would require an explicit point-in-time export contract. It would need to define whether a committed deletion or loss of access invalidates pending output, protect the generation and every referenced body through finalization, and support cancellation and rollback without writing to a mounted source. A timestamp or a cache of ledger positions cannot provide those guarantees. Reconsider only with a generation-aware design and tests for those interleavings.
