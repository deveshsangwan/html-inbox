# Evidence for managed reads in issue #96

The [explicit reader comparison](incremental-119/explicit-reader.md) adds #122's CLI delta through `6c61e81` to #119 at `864a56c`. Paired median complete export time at 100 records fell by 42.96% on Node 20 and 32.69% on Node 24. At one record it rose by 4.37% and 1.82%. Both builds still read every ledger byte per body. This comparison predates the subsequent #120 deletion-worker integration.

The [pidfd comparison](incremental-119/pidfd.md) includes the safety fixes through `42921bf` over #119 at `3315817`. At 100 records all seven complete CLI export pairs improved on each runtime. Median paired elapsed time fell by 41.18% and 28.36% on Node 20 and 24 respectively. The report includes raw pairs, I/O counters, memory and bundle costs.

The earlier [incremental comparison](incremental-119/README.md) measures #119 alone and with the #122 CLI changes through `9b3eef6` on one Linux host. All seven 100-document pairs finished sooner on each runtime. Median paired complete CLI export elapsed time changed by −39.08% on Node 20.20.2 and −34.60% on Node 24.19.0. The one-record results were mixed. Node 24 batch end RSS increased by 3 MiB. The bundle grew by 9,694 bytes.

In that earlier run each arm still opened the ledger 102 times for 100 bodies and checked 8,623,590 ledger bytes. The number of opens grows linearly. Total serialized bytes can grow quadratically with the record count. Each comparison applies only to its own builds.

[Focused reproduction and negative controls](focused-af5739b.md) record the earlier 53-case run. See the [current contract](../../../../docs/performance/96-managed-read-plan.md) and [integration notes](../../../../docs/performance/96-integration-120.md).

## Earlier comparisons and limitations

- [Immediate parent b249 against c491](https://github.com/deveshsangwan/html-inbox/blob/6169df8db82d31c1955412a260f7d44db80c9381/scripts/bench/evidence/issue-96/paired-performance-c491419.md) and [original 610 against c77](https://github.com/deveshsangwan/html-inbox/blob/6169df8db82d31c1955412a260f7d44db80c9381/scripts/bench/evidence/issue-96/combined-610-c77.md) record different historical comparisons. Each report links its own pairs and statistics.
- [Coverage and installed package evidence](https://github.com/deveshsangwan/html-inbox/blob/6169df8db82d31c1955412a260f7d44db80c9381/scripts/bench/evidence/issue-96/qualification-A-B-c77.json) includes both exact-runtime behavior results. Four processes exited successfully, three controller commands completed, and Node 24 disposal stopped on retained compile-cache data. Five historical roots remain retained.
- The [local unit shard](https://github.com/deveshsangwan/html-inbox/blob/6169df8db82d31c1955412a260f7d44db80c9381/scripts/bench/evidence/issue-96/full-tests-3be43b8-stop.md) reached its 300-second limit with no TAP summary. Twenty subsequent commands remained unrun. Accepted hosted coverage used Node 20.20.2 and 24.22.2 plus local affected controls on 20.20.2 and 24.19.0. Broad 24.19.0 coverage and retrospective typecheck dependency hashes remain incomplete.
- Earlier lock-open, LENGTH admission, lifecycle and browser observations remain unresolved. Later passing runs cannot establish their cause.

The [November record](https://github.com/deveshsangwan/html-inbox/tree/6169df8db82d31c1955412a260f7d44db80c9381/scripts/bench/evidence/issue-96/) includes the original plans, reports, failures, corrected audits, CSVs, plots and receipts. [Archive downloads and checksums](archive-downloads.md) pin the 19 raw archives. The [December checkpoint](https://github.com/deveshsangwan/html-inbox/tree/6d8805552f729cba5868d582bd0445f6f5a3288a/scripts/bench/evidence/issue-96) preserves the full intervening chronology.
