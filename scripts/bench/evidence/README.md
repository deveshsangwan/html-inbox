# Issue 89 qualification

The [version 2 qualification at bc5ffe0](bc5ffe0/README.md) contains both complete profiles and the single-document peer smoke on Node 20 and 24. It covers the size-framed compiled digest, helper command verification, ownership markers, history readiness and resource checks.

The [targeted qualification at 6e5fab1](6e5fab1/README.md) covers sender custody, the earlier viewer link checks, and matching and rejecting parser candidates. From `26e8c9c` onward the viewer parses the index HTML and compares content bytes outside the timed interval. Re-measure both sides before comparing viewer timings across that change.

The [complete 0/100 baseline and CLI profiles at 9394bb0](9394bb0/README.md) include the raw reports used as verifier test fixtures. Both Node 20 and 24 runs separate first and subsequent viewer requests. They predate the additional checks for the sender’s persisted receipts and outbox, viewer index links and report provenance.

The [worker and CLI qualification at 7c031fa](7c031fa/README.md) includes the startup barrier, complete JavaScript bundle inventory and runtime-specific raw samples.

The [Node 24 and Node 20 qualification at 2e1dbc6](2e1dbc6/README.md) includes verified cleanup and raw samples. Its worker idle windows also predate the initial bookkeeping barrier.

## Historical measurements at 485273a

> **Historical evidence only.** These two runs were produced by the harness at `485273a2f7f20f604a2ae1e5e6a915396eba290e` against that revision's CLI build. They qualified the original measurement infrastructure and are not a baseline for new runs. The current runner ends process wall time at pidfd exit instead of a 5 ms poll, gives every fixture document a distinct body, labels sync source setup separately from the managed workload, checks peer identities and verifies process groups during cleanup. The runs used tmpfs, where kernel read/write byte counters stay near zero, and their `cleanup.json` predates the `process_groups_empty` check. The closing remark that measured workload code is unchanged applied only until those later changes. Their numbers are therefore not comparable with runs from the current harness, and they do not measure the integrated `release/0.7` source. Any comparison must re-measure both sides with one harness revision, build, runtime and machine.

The adjacent node20 and node24 directories contain the original 485273a runs. Their worker idle windows predate the startup barrier, and their provenance does not inventory lazy bundle chunks.

A separate, later local qualification at `dc690e48e895d4ed4cb04bc7b37c3c8f2fafc28d` completed on both runtimes. Whole-file fingerprinting in the runner contaminated process peak RSS. Those readings are invalid for workload memory comparisons. Its original raw data is retained separately in the November local qualification directory. The committed 485273a archives came from a different run. The successor attempt at `69d185ade9054c43499240f6dbe7250fe1ae5d18` stopped during synthetic teardown after six `pidfd_open` EINVAL tracebacks. Neither runtime baseline ran. The logs did not capture the affected PID or its identity.

Implementation base: `099dcbd6378e3b6f73216966cfe9ea7f91ed5d8e`.
Measured source and suite: `485273a2f7f20f604a2ae1e5e6a915396eba290e`, clean working tree for both runs.

Build on Node 24.19.0:

```sh
pnpm build
pnpm --filter html-inbox bundle
```

Measured sequentially on the same host in the exclusive benchmark slot:

```sh
python3 scripts/bench/run.py baseline --samples 2 --out artifacts/bench-89/node24
python3 scripts/bench/run.py baseline --samples 2 --node /home/agent/.local/share/fnm/node-versions/v20.20.2/installation/bin/node --out artifacts/bench-89/node20
```

Both commands exited 0. Both used 0/100 records and all three HTML sizes in text and dense-element shapes. All behavior assertions passed, including export bytes, original viewer bytes, actual TLS transfer counts, exact received bodies, receipts, no-op and one-body repair. Both cleanup receipts confirm fixture removal and child reaping. Every summary has 45 labels with its actual sample count and min/median/max. Viewer idle has one one-second window per record count; worker idle has two. These short idle observations do not qualify long-running service behavior.

The adjacent runtime directories contain complete environment metadata, summaries, cleanup receipts and gzip-compressed raw JSONL. Decompress with `gzip -dc scripts/bench/evidence/node24/samples.jsonl.gz`. These are the runner's original outputs, not selected samples. The compressed raw files are about 19 KB each. Full local artifacts remain under the commands' output paths; public reproducibility does not depend on those ignored paths.

This qualifies measurement infrastructure. There is no production candidate, before/after delta or claimed speedup. The two runtime runs are separate qualifications, not evidence of a source optimization. OS caches were uncontrolled/warm and I/O counters are subject to the limits in the suite README. Larger record counts are supported targeted workloads, not a claim that 1,000/5,000/10,000 records were measured here. Future modern-line forward ports and Node 26 qualification belong to their implementation and release gates.

Additional checks are recorded in the PR and review receipt. The socket-cleanup test was extended after these measurements; measured workload code is unchanged.
