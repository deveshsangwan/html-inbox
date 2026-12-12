# Installed startup comparison, 12 December 2026

The measured pair is [460c6a2](https://github.com/deveshsangwan/html-inbox/commit/460c6a2bdd6807a87c3c8303c533733decb6e898) and [47b38db](https://github.com/deveshsangwan/html-inbox/commit/47b38dbf933d3a7eef85e43ab823f1956dd531c3). Both built html-inbox 0.6.3. The [November measurements](../README.md) used different commits and remain separate.

[installed.tar.gz](installed.tar.gz) has SHA256 `f9e546e68e0b8144b2f6e3578596a86893bf37375b396951ec89d91962adda70`. Each timing directory contains 600 timed observations, environment and installed file fingerprints, summaries and cleanup. `comparison.json` reports all 30 comparisons with absolute and relative median changes. `packages.json` identifies both tarballs and the identical baseline repeat. Paths in these records refer to private Linux mounts during the run.

| Direct operation | Node 20.20.2 median ms | Node 24.19.0 median ms |
| --- | ---: | ---: |
| Help | 89.04 → 38.04 (−57.3%) | 79.93 → 35.15 (−56.0%) |
| Version | 92.87 → 39.89 (−57.0%) | 80.43 → 36.73 (−54.3%) |
| Empty list | 98.14 → 99.98 (+1.9%) | 87.45 → 89.67 (+2.5%) |

The full ranges for direct help and version did not overlap between variants. Direct list had overlapping ranges and higher median CPU on both runtimes. The candidate archive grew from 260,070 to 264,207 bytes. Offline npm and npx help/version elapsed medians fell by 10.4–13.8%. Their peak RSS changed little or increased. Linux wait4 includes CPU of waited descendants and reports the largest individual peak RSS. These results apply to warm filesystem caches on one host.

## Reproduce the comparison

Build each pin in a clean checkout with its frozen dependencies, Node 24.19.0, tsc-rs 0.7.0 and ncc 0.44.1. Run `npm pack --foreground-scripts --ignore-scripts=false` in each checkout's `packages/cli`. Install each resulting tarball with `npm install --offline --ignore-scripts --no-audit --no-fund --package-lock=false /absolute/path/to/archive.tgz` in a separate empty consumer with a private package.json. Use those consumer directories and a fresh output path per runtime. Run the candidate's driver with Python 3.11 or later on Linux, once per absolute Node executable path.

```sh
python3 -I scripts/bench/startup.py --base "$BASE_CONSUMER" --candidate "$CANDIDATE_CONSUMER" \
  --base-ref 460c6a2bdd6807a87c3c8303c533733decb6e898 --candidate-ref 47b38dbf933d3a7eef85e43ab823f1956dd531c3 \
  --node "$NODE" --launchers direct,npm,npx --samples 20 --out "$OUT"
```

The runner alternated variant order, validated two warmups per variant and cell, then kept 20 observations each. Stdout, stderr and exit status matched. The selected success metric was median direct elapsed time for help and version. The other operations were no arguments, invalid `--version --json` and `list --json` against an empty library.

## Installed controls

The receipt under `candidate/artifacts/93/47b38db-qualification-v1/` records 14 steps and 23 passing checks. It includes installed smokes on both runtimes, three source and three installed hub UI cases on Node 24, stale chunk checks and two expected hub failures. The private dist restoration compared paths, kinds, bytes, link targets, modes and modification times. It excludes inode and ctime. The outer supervisor recorded its process join and unchanged host outputs in `quiescence.json`.

Two additional negative controls used a separate copy of the candidate archive. Only the foreground viewer received an exit handler that wrote a diagnostic and set exit code 23 after shutdown. Both package smokes rejected the abnormal exit, preserved native exit and close results and retained the fixture. See `viewer-fault-*.log`. The timed installations used the original archives, with fingerprints verified again after timing.
