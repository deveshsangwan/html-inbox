# Managed retention and recovery for #112 and #105

**Keep the current format and retain all final bodies and enrollment copies.** No collector or deduplication ships from this investigation. Logical deletion reclaims zero bytes. A hidden document, a successful delivery or an old file gives no permission to erase data.

## Reproduce the inventory

Run from the repository root on local POSIX storage.

```sh
pnpm build
node scripts/bench/next/retention.cjs
```

The probe creates a temporary ordinary inbox, interrupts enrollment just after evacuation and recovers with a fresh store. It queues a synthetic outbound route locally, deletes one original with a reader and transfer outstanding, reopens the store, audits it and tests an offline copy. It removes its temporary tree on exit. No worker, network, supplied home or production cleanup is involved.

One Linux and Node 24 run produced these counts. The metric is logical file length, independent of timing and cache warmth.

| Reason | Files | Logical bytes | Check |
| --- | ---: | ---: | --- |
| Live originals | 2 | 8,192 | Equal bytes under different IDs and body names |
| Signed tombstone | 1 | 2,048 | Invisible and unavailable for a new transfer |
| Evacuated original | 1 | 4,096 | Matches the enrolled body |
| Evacuated metadata | 1 | 159 | Preserved with the original |
| Total | 5 | 14,495 | Zero bytes reclaimed |

These counts cover document files only. Ledger, keys, barriers, directories and filesystem allocation are excluded. The following obligations overlap the rows above.

* Pending delivery covers both live files and all 8,192 bytes. The third pending state carries terminal history without a body. All three fingerprints match the reopened ledger.
* An open file and an already pinned outbound buffer each still read the same 2,048 deleted bytes. A different peer ID cannot pin the second live document.
* Audit checks both live bodies for repair and reports no missing or conflicting files. Recover missing bytes from a verified source and quarantine conflicts. Preserve signed descriptors, receipts and checkpoints even if availability changes.
* The offline copy contains all five files again, another 14,495 logical bytes. Its changed ownership anchor prevents ordinary use. Quarantine rotates custody, preserves signed records and blocks publication and forwarding.

## Preconditions for any future collector

1. Require explicit offline maintenance. Stop writers, workers, viewers, mounting hubs, exports and backup jobs. Verify shutdown, drain handles and owned transfers, exclude restarts and take the same mutation lock as installation. Readers can outlive that lock. Unknown ownership or missing evidence blocks cleanup.
2. Reopen and validate identity, anchor, barrier, migration completion, ledger and all files. Preserve live, suppressed, detached and terminal references, pending or blocked work, repair sources, migration copies and backup obligations. Keep tombstones indefinitely. An uncertain rename can leave a final body without a visible reference. Preserve it through recovery.
3. Before any future removal, persist and flush a plan bound to generation and file identities. Recheck under exclusion before each move to private quarantine. Flush both directories and record progress durably. Require a verified independent backup and explicit release of recovery obligations before unlink. Flush the directory before marking completion. Report confirmed removals separately from physical space freed. Never promise secure erasure.
4. Inject interruptions before and after each plan write, move, unlink, flush and completion marker. Restart twice. Revalidate the ledger and both locations, resume only an unambiguous recorded step and otherwise stop. Test concurrent installation, deletion, export, transfer, repair and backup. These are future release gates. This probe exercises no collector.

## Backup and compatibility boundary

Keep one writable authority. Before conversion preserve a consistent offline backup including any journal or WAL. Compare inbox bindings, permissions, exposure, epochs, signatures, tombstones, receipts and pending work across restart. Before activation only the intact original may resume. After activation a stale backup cannot silently replace newer history. Follow [offline quarantine and fork](../../../docs/phase2-sync/worker-operations.md) for a copy. Quarantine invalidates earlier custody and grants. Trusted owner recovery remains unavailable.

Carry the #105 matrix into #104 before changing formats. Repeat #164 with actual fallback and supported clients, viewers, hubs, workers and skill selection. Interrupt each conversion phase. Verify repair and delivery after restart. Isolate new storage if an older client can write or see an empty library. The probe covers store APIs only.

## Separate decision on deduplication

Sharing within one inbox could avoid at most 4,096 of 10,240 managed body bytes here (40%). This fixture deliberately repeats content. Unique data saves zero. A full verification scan reads 10,240 bytes and hashes three files. The two serialized digest and filename pairs alone cost 227 bytes in this model. Real maintenance also requires reference tracking, atomic updates, rebuilds and recovery from shared corruption.

Before reconsidering, measure net allocated space and rebuild cost on representative duplicate rates. Test independent origin grants, revocation, suppression, provenance, receipts and deletion for equal content. Authorize each identity before opening bytes. Reject cross-inbox sharing, hard links and observable digest lookups or transfer shortcuts that reveal private content.
