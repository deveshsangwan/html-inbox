# Selecting a pending outbound descriptor

The ordinary push loop still takes two complete inventories, for the manifest and the holdings exchange. For each eligible outbox item it now selects one record by canonical key in the current locked ledger. Each selection validates the complete route history, even when the key is missing. The chosen descriptor must match the expected fingerprint. A change to any entry can remove the authority to forward a different one.

No pass-long cache of authorized descriptors is needed. Reusing an earlier cut alone could miss a publication, deletion, route revocation or history gap between offers. The current code still opens and parses the ledger for each decision. It avoids building, sorting and searching a full array of descriptors each time. The separate terminal-state preflight, body pin, transport authorization, incarnation checks and receipt transaction are unchanged.

## Reproduce

Run `pnpm build` then `node scripts/bench/next/transfer.cjs` alone on Linux. To repeat the control, copy the probe to the same path in a checkout of `337f7563` and build that checkout first. Require six rows and a successful exit. The original control measured inventory calls and projected descriptors before the point-read counter was added. The control has no point-read method.

The probe runs two real HTTPS peers in one process. Each fresh library uses 10 KiB documents and one route. Each explicit pass has a 300 s ceiling. No periodic worker runs. Production's default 30 s repair interval is outside these measurements. The existing peer harness checks exact bodies, receipts and delivery obligations after transfer, unchanged reconciliation and loss of one receiver body. Its no-op check prohibits body work.

## Observations

[Before](results/transfer-base.jsonl) and [after](results/transfer-new.jsonl) on Linux, Node 24.19.0, CPUs 0 and 1 at niceness +10. Each cell is one observation in execution order. Counts cover both peers.

| 12 documents | Full inventories | Descriptors projected | Ledger reads | CPU ms | Requests | Request + response body bytes |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Initial, before | 14 | 168 | 247 | 1624 | 28 | 155274 |
| Initial, after | 2 | 36 | 246 | 1592 | 28 | 155274 |
| Unchanged, before | 2 | 24 | 33 | 212 | 4 | 30462 |
| Unchanged, after | 2 | 24 | 33 | 211 | 4 | 30462 |
| Repair, before | 3 | 36 | 52 | 336 | 6 | 42463 |
| Repair, after | 2 | 25 | 52 | 345 | 6 | 42463 |

The single-document run projects the same total on both builds. The initial 12-document pass now projects 24 descriptors for the two full cuts and 12 for the point lookups. It still reads about 5.1 MB of ledger data. Watchers can add reads. The signature counter counts calls to verify origin states, including cache hits. Body byte counters exclude HTTP framing and TLS. These samples demonstrate reduced projection work. They cannot establish a CPU or latency improvement.

For #110 retain full reconciliation. Even with no recent publication, the second pass compares holdings and the repair pass restores a lost body. A cursor tied only to sender changes would miss this. Test larger libraries, offline intervals, mixed versions, suppression and cycles before deciding whether wire cost warrants protocol work.
