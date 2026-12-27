# Managed export costs and reuse

Keep the current checked reads for #96 and full replacement for #109. The two optimizations would need different guarantees. A read taken early can return a deleted document. Matching bytes in a previous export tell us how much output stayed the same, but the exporter only learns that after rebuilding it.

## Observed costs

One serial run against `337f7563` used Linux, Node 24.19.0, nice +10 and affinity to CPUs 0 and 1. Each row represents one instrumented export in sequence. Matches count identical files at identical paths.

| Change | Docs | Ledger opens | Ledger bytes read | Body bytes read | Files written | Bytes written | Matches | CPU ms | Wall ms | Process peak KiB |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| First | 1 | 2 | 3,602 | 1,024 | 13 | 176,181 | 0 | 38.5 | 37.2 | 80,200 |
| Grow | 8 | 9 | 68,949 | 8,192 | 34 | 248,276 | 11 | 45.7 | 40.9 | 86,504 |
| Grow | 23 | 24 | 487,728 | 23,552 | 79 | 403,024 | 32 | 107.4 | 151.5 | 88,556 |
| Unchanged | 23 | 24 | 487,728 | 23,552 | 79 | 403,024 | 79 | 99.2 | 98.1 | 89,452 |
| Add one | 24 | 25 | 529,175 | 24,576 | 82 | 413,343 | 77 | 101.6 | 96.6 | 90,476 |
| Delete one | 23 | 24 | 508,104 | 23,552 | 79 | 403,044 | 77 | 80.7 | 70.7 | 91,572 |
| Mounted | 23 | 24 | 508,104 | 23,552 | 79 | 403,044 | 79 | 100.3 | 87.7 | 92,212 |
| Appearance | 23 | 24 | 508,104 | 23,552 | 79 | 402,996 | 54 | 82.8 | 72.9 | 93,108 |
| Capability | 23 | 24 | 508,104 | 23,552 | 79 | 402,996 | 2 | 75.9 | 65.8 | 93,536 |

The exporter opened the ledger once for the list and once per document. With 24 documents it read the entire 21,167-byte ledger 25 times. The unchanged run spent 5.5 ms listing, 34.9 ms fetching documents including ledger checks, 4.4 ms rendering, 3.6 ms extracting copy data and 12.9 ms writing files. Those 79 files occupied 806,912 allocated bytes. Estimated combined space peaked at 1,638,400 bytes across the addition and deletion.

All 23 surviving shells, originals and copy files matched after either membership change. Appearance preserved the originals and copy files but changed every shell. Rotation left only the private root and owner marker at matching paths, totaling 390 bytes. The rollback and both stale read checks passed.

## Reproduction

Use an idle POSIX host and a built checkout with dependencies installed. Run the commands serially from the repository root. The last two commands exercise the wider read and replacement contracts.

```sh
pnpm build
node scripts/bench/next/export.cjs
node --test scripts/bench/managed-view-contract.cjs
node --test packages/cli/dist/static-export-ownership.test.js
```

The probe owns one temporary directory and prints one JSON object after removal. It enrolls a real managed library, publishes up to 24 originals of 1 KiB each and exports through the backend's scoped reader. A separate mounted sample uses the read-only source and its selected instance UUID on the same library. It does not require a read-only filesystem. The exporter is called directly, so CLI startup and command preflight are outside the counts.

Each sample is a full rebuild compared with the immediately preceding output. The sequence grows through 1, 8 and 23 documents, repeats 23, adds one, deletes one, switches readers, changes appearance and rotates the capability. Document IDs and bodies are fixed. Publication timestamps, signatures and store identity are generated during setup. The probe pins the owner UUID, manifest timestamp and initial capability for repeatability. In ordinary use a fresh capability changes the path prefix, the owner ID can be inherited or generated, and a new timestamp changes the manifest bytes even if the `snapshotHash` of its listed files stays constant.

## Reading a sample

- `ledgerBytes` is the size of one ledger. `reads` counts successful opens and bytes returned by file handles for the ledger and original bodies separately. These are logical reads. Listing checks availability, and each serial fetch checks current metadata again.
- `writes` counts staging file writes and logical bytes, including the manifest itself. `equal` counts files and bytes with the same path and SHA-256 as before, breaking out document shells, copy payloads and originals. This estimates the opportunity for reuse without granting trust to old files. A clean staging tree still needs every file.
- `allocatedBytes` sums allocated blocks below the output root, including subdirectories. `coexistBytes` adds the previous tree to estimate space while both trees exist. This excludes the roots themselves, filesystem overhead, ledgers and bodies. The estimate uses completed trees without sampling disk usage during replacement.
- `elapsedMs` times listing, complete document fetches, index and shell rendering, copy extraction and file writes. Total time also covers directory setup, permission checks, hashing, serialization, installation and cleanup. `cpuMs` covers the export. `processPeakKiB` is the process high-water mark through that sample, including setup and earlier samples. Validation follows each measurement. These instrumented single observations cannot establish a speedup.

## Contract checks and decisions

The probe checks the manifest, every listed digest and size, the exact original bytes by digest, and all client search rows. It checks removal of the deleted document and old capability paths. It injects a failed installation rename after backup, then compares all prior paths and file digests and checks for abandoned staging or backup trees. This covers a recoverable error. A competing destination can prevent restoration, leaving a backup for recovery as covered by the ownership suite.

**#96** Both adapters first read one selected body ahead of use. A committed deletion leaves those prefetched bytes available, while a fresh fetch must fail export and preserve the previous snapshot. Even a one-document buffer can therefore change visibility. Retain complete checked ledger reads and reuse verified parsing only on exact byte equality. A cheaper protocol under #103 would need authoritative change detection covering the whole ledger, including invalid unrelated records, plus current ownership, permission, identity, cancellation and replacement checks. A frozen snapshot would need an explicit change to the [read contract](../../../docs/performance/96-managed-read-plan.md).

**#109** Keep generation independent of prior output. Appearance changes invalidate shells and library HTML. Rotation changes paths even for unchanged content. A future cache would need trusted input identities for metadata, eligible membership, rendering code, embedded icon, fonts, styles, capability and preferences. Copy data could be shared with #100 only for identical original bytes, extractor and limits. Always rebuild current search membership, ownership and manifest data and verify staged content before publication. A valid owner marker alone cannot authenticate all prior files. Avoid hardlinks to mutable output.

This probe does not implement incremental generation or vary renderer, extractor, font or icon versions. Suppression applies to imports, which export excludes before fetching bodies. The read suite exercises import and suppression behavior separately. Concurrent ownership and blocked restoration remain covered by the replacement suite. Any reuse proposal still needs those scenarios, controlled version changes and a paired full-versus-incremental comparison under #149's replacement guarantees.
