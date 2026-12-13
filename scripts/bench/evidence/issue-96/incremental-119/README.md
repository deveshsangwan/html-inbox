# Incremental managed-read benchmark over #119

Seven alternating AB/BA pairs per runtime and count. Times are milliseconds. Paired percent is the median of the seven within-pair percentages.

| Node | Records | Complete operation | #119 median | Combined median | Paired difference | Paired change | Paired difference range | Combined faster |
| --- | ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 20.20.2 | 1 | CLI export | 153.97 | 153.81 | -0.17 | -0.11% | -21.49 to +100.93 | 4/7 |
| 20.20.2 | 1 | Batch process | 102.58 | 123.65 | +10.53 | +10.27% | -13.36 to +34.53 | 2/7 |
| 20.20.2 | 1 | Batch operation | 14.40 | 15.37 | +0.53 | +3.70% | -0.67 to +6.96 | 1/7 |
| 20.20.2 | 100 | CLI export | 1086.22 | 665.11 | -393.66 | -39.08% | -698.57 to -38.08 | 7/7 |
| 20.20.2 | 100 | Batch process | 753.89 | 317.82 | -441.87 | -58.27% | -828.32 to -417.11 | 7/7 |
| 20.20.2 | 100 | Batch operation | 657.04 | 231.19 | -428.80 | -65.46% | -792.45 to -383.10 | 7/7 |
| 24.19.0 | 1 | CLI export | 148.73 | 143.28 | -9.77 | -6.57% | -28.91 to +122.59 | 5/7 |
| 24.19.0 | 1 | Batch process | 100.96 | 103.05 | +10.75 | +11.65% | -12.60 to +41.53 | 2/7 |
| 24.19.0 | 1 | Batch operation | 13.59 | 14.46 | +1.08 | +8.11% | -0.80 to +4.33 | 2/7 |
| 24.19.0 | 100 | CLI export | 872.96 | 583.78 | -308.86 | -34.60% | -346.64 to -130.50 | 7/7 |
| 24.19.0 | 100 | Batch process | 576.07 | 325.65 | -248.31 | -43.27% | -409.89 to -38.78 | 7/7 |
| 24.19.0 | 100 | Batch operation | 491.93 | 220.90 | -257.03 | -52.53% | -431.97 to -47.54 | 7/7 |

## Complete export at 100 records

All seven 100-record CLI pairs finished sooner with #122 on each runtime. At one record the paired ranges cross zero on both runtimes, and the seven-pair controls do not establish a consistent benefit.

Node 24 batch end RSS increased in every 100-record pair, by a paired median +3,141,632 bytes (+3.71%). Its process peak RSS paired median increased by +656 KiB (+0.77%). These are end and peak process measurements. CPU and memory values for both workloads and both record counts appear in the statistics and raw pairs.

## Build and evidence identity

- Baseline #119 commit `ef979cf7833183b7ff0e3a048708cd44cb2c61ea`, tree `b4c398ffb5371cbf1b4dee07a7f3dcdb2f13dd5b`.
- Candidate CLI patch, restricted to `packages/cli/src`, `075cf84fa1959afbb27565f4048b025031415466..9b3eef64798f24ce11da24d6c49d0bd69f9379b7` on the same #119 baseline, tree `f9761868b746be83b5a537c79b6827a0354f47d4`.
- The clean harness checkout at `9b3eef64798f24ce11da24d6c49d0bd69f9379b7` hosts the independently identified combined build. Both arms use the same runner and installed dependencies.
- Baseline release bundle has 1,289,690 bytes, SHA-256 `0f480731cd186dcdd1fc5f5a755c64dc908aa3565c5314a3d42a19b167263887`.
- Combined release bundle has 1,299,384 bytes, SHA-256 `7ebe03415cb2f7f63674806d54447648ec5a103130132f0f9d8d35a3b8de154e`.
- The signature cache and its caller match byte-for-byte in source and emitted JavaScript across both arms. See [build identities and all raw I/O snapshots](builds-and-io.json).

## Validation and scope

- Node 20.20.2 validated 79 process rows, 38 export trees, 5,726 generated files, 19 output comparisons, 14 measured pairs and 8 separate I/O profiles. At 100 records the combined CLI still opened the ledger 102 times and checked 8,623,590 ledger bytes while reading 1,024,000 body bytes.
- Node 24.19.0 validated 79 process rows, 38 export trees, 5,726 generated files, 19 output comparisons, 14 measured pairs and 8 separate I/O profiles. At 100 records the combined CLI still opened the ledger 102 times and checked 8,623,590 ledger bytes while reading 1,024,000 body bytes.
- Mixed-origin, tombstone and suppression controls passed. Every fixed-option API pair matched byte-for-byte. Only the generated owner ID, generation timestamp, output path and dependent manifest fields can differ in CLI results.
- Fresh processes, distinct 10 KiB bodies, concurrency one, uncontrolled filesystem cache, 5 ms runner polling and one host. No cache-hit or primitive-signature count was instrumented during primary timing. The exact verifier and its call site were preserved in both builds. Full suites, packaging and cross-host behavior are outside these measurements.
- The supervisor reported 82.02 seconds, 2 additional joined child statuses, zero remaining descendants and zero signals. The runner removed both fixture roots.

These results isolate the extra work saved after #119 caches signatures. In **each arm**, the 100-record CLI operation opened the ledger 102 times and checked 8,623,590 ledger bytes. #122 still pays for a complete private read per body. Equality avoids repeated JSON parsing, global validation and index construction within the callback. The probes count logical reads and cannot establish physical disk traffic.

The follow-up #119 pin `af955974d7bab564e6ac988b0f8eadfcfca9a50a` changed only a test and evidence relative to `ef979cf`. The figures apply to the listed builds only. The combined tree was private and brought no #119 ancestry into #122.

## Reproduction

Use Linux and three clean disposable source copies with matching private dependencies. Check out #119 at `ef979cf` as both baseline and combined. Use #122 at `9b3eef6` as the harness. From a repository containing all three revisions generate the overlay with `git diff --binary 075cf84 9b3eef6 -- packages/cli/src`. Check that all modified paths match the #120 preimage on #119, including absent files. Apply the overlay to the combined copy with `git apply --index` and check `git write-tree` against the candidate tree above.

For each build, run from its own `packages/cli` with Node 24.19.0. The first private build stopped when NCC changed four dependency cache files. In fresh copies protect the private NCC cache files as read-only and check every dependency hash before and after building.

```sh
node ../../node_modules/tsc-rs/bin/tsc-rs -p tsconfig.json
node ../../node_modules/@vercel/ncc/dist/ncc/cli.js build dist/index.js -o bundle --no-cache
```

Verify the JavaScript modules and bundles. Copy the combined dist and bundle byte-for-byte into the clean harness checkout, then use its historical runner once per absolute Node path and fresh output directory.

```sh
/usr/bin/python3 -B scripts/bench/run.py managed-read \
  --baseline-repo "$BASELINE" \
  --expected-baseline-commit ef979cf7833183b7ff0e3a048708cd44cb2c61ea \
  --node "$NODE" --counts 1,100 --sizes 10240 --samples 7 --timeout 30 --out "$OUT"
```

[Every paired value](all-pairs.csv) and [statistics](all-statistics.csv) include process elapsed, CPU, peak RSS, kernel blocks, and batch operation elapsed, CPU and end RSS. AB means baseline first. The CSVs use candidate minus baseline and relative change against each pair's baseline. A zero baseline has no percentage. The build record includes SHA-256 digests of the private raw logs and independent audits. The complete generated trees and host-specific logs stay outside Git.
