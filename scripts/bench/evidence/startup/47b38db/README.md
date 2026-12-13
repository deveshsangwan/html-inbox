# Installed startup comparison, 12 December 2026

The measured pair is [460c6a2](https://github.com/deveshsangwan/html-inbox/commit/460c6a2bdd6807a87c3c8303c533733decb6e898) and [47b38db](https://github.com/deveshsangwan/html-inbox/commit/47b38dbf933d3a7eef85e43ab823f1956dd531c3). Both built html-inbox 0.6.3. The [November measurements](../README.md) used different commits and remain separate.

[installed.tar.gz](installed.tar.gz) has SHA256 `f9e546e68e0b8144b2f6e3578596a86893bf37375b396951ec89d91962adda70`. Each timing directory contains 600 timed observations, environment and installed file fingerprints, summaries and cleanup. `comparison.json` reports all 30 comparisons with absolute and relative median changes. `packages.json` identifies both tarballs and the identical baseline repeat. Paths in these records refer to private Linux mounts during the run.

| Direct operation | Node 20.20.2 median ms | Node 24.19.0 median ms |
| --- | ---: | ---: |
| Help | 89.04 → 38.04 (−57.3%) | 79.93 → 35.15 (−56.0%) |
| Version | 92.87 → 39.89 (−57.0%) | 80.43 → 36.73 (−54.3%) |
| Empty list | 98.14 → 99.98 (+1.9%) | 87.45 → 89.67 (+2.5%) |

The full ranges for direct help and version did not overlap between variants. The candidate archive grew from 260,070 to 264,207 bytes. Linux wait4 includes CPU of waited descendants and reports the largest individual peak RSS. These results apply to warm filesystem caches on one host.

Both variants ran as UID 1001 in a private Linux user namespace with setup capabilities retained. A later control showed that this configuration allowed removing a file from a mode-0500 directory. The subsequent functional qualification dropped those capabilities before running the suites and confirmed that removal was denied. The archived timings cover the original environment only.

**Ordinary command cost.** Direct `list --json` elapsed ranges overlapped, but median CPU rose from 99.43 to 104.17 ms on Node 20 (+4.8%) and from 96.67 to 100.47 ms on Node 24 (+3.9%). The earlier [d6e6cd4](https://github.com/deveshsangwan/html-inbox/commit/d6e6cd4327d24d471d80bdfecec048558e566dbe) comparison against [55b492f](https://github.com/deveshsangwan/html-inbox/commit/55b492f476e4674049218ca4b563ef2ec53faf02) showed +4.5% and +4.1% respectively. Treat this as a repeatable cost for this workload. The earlier private raw JSONL hashes were `1534fa0060b043d5c1d88d845aa2a6ebdb4a536af30cd15cba7d392c1a796319` and `5ad82c334ef8862197590ba45f980244c9b2cbf56d66a9f58c644f0da5226636`. The linked archive contains the later run only.

**Launcher limits.** Offline npm and npx help/version elapsed medians fell by 10.4–13.8%. The baseline used a dedicated consumer. The candidate reused the installed hub consumer, with a different directory depth, package name and manifest formatting. Both installs ran offline, with the candidate inheriting `npm_config_offline=true`. Small differences in launcher peak RSS cannot be attributed to the CLI alone. Use the version strings in each `environment.json` to distinguish npm 10.8.2 on Node 20 from 11.17.0 on Node 24. The npm and npx digests in that file and `runtime-inputs.json` cover their entry scripts only. Both npm distributions shipped identical entry scripts.

## Reproduce the comparison

Build each pin in a clean checkout with its frozen dependencies, Node 24.19.0, tsc-rs 0.7.0 and ncc 0.44.1. Run `npm pack --foreground-scripts --ignore-scripts=false` in each checkout's `packages/cli`.

The recorded run used two different consumer layouts. To reproduce them, use a fresh private temporary directory and the candidate checkout. Set `BASE_TGZ` and `CANDIDATE_TGZ` to the absolute paths of the freshly packed tarballs. With Node 24.19.0 and its npm on PATH, run from the candidate checkout.

```sh
BASE_ROOT=$(mktemp -d) || exit 1
BASE_CONSUMER="$BASE_ROOT/baseline-a-consumer"
QUALIFICATION="$PWD/artifacts/93/47b38db-qualification-v1"
CANDIDATE_CONSUMER="$QUALIFICATION/installed-hub-consumer"
(
  set -eu
  mkdir "$BASE_CONSUMER" "$BASE_ROOT/baseline-a-pack"
  mkdir -p "$PWD/artifacts/93"
  mkdir "$QUALIFICATION"
  mkdir "$QUALIFICATION/pack" "$CANDIDATE_CONSUMER"
  cp "$BASE_TGZ" "$BASE_ROOT/baseline-a-pack/html-inbox-0.6.3.tgz"
  cp "$CANDIDATE_TGZ" "$QUALIFICATION/pack/html-inbox-0.6.3.tgz"
  export npm_config_offline=true
  cd "$BASE_CONSUMER"
  printf '%s\n' '{"name":"baseline-consumer","private":true}' > package.json
  npm install --offline --ignore-scripts --no-audit --no-fund --package-lock=false "$BASE_ROOT/baseline-a-pack/html-inbox-0.6.3.tgz"
  cd "$CANDIDATE_CONSUMER"
  printf '{\n  "name": "html-inbox-installed-hub-consumer",\n  "private": true\n}\n' > package.json
  npm install --ignore-scripts --no-audit --no-fund --package-lock=false "$QUALIFICATION/pack/html-inbox-0.6.3.tgz"
)
```

The original baseline lived directly under the private `/tmp` mount. The candidate reused the installation from the installed hub UI tests. The commands above add a temporary parent for isolation and recreate the candidate layout without running those tests. The raw rows preserve the original working directories. After both installs succeed, run the [measured driver](https://github.com/deveshsangwan/html-inbox/blob/47b38dbf933d3a7eef85e43ab823f1956dd531c3/scripts/bench/startup.py) with Python 3.11 or later on Linux. Set `NODE` to the absolute executable path for each runtime and `OUT` to a fresh directory name each time.

```sh
python3 -I scripts/bench/startup.py --base "$BASE_CONSUMER" --candidate "$CANDIDATE_CONSUMER" \
  --base-ref 460c6a2bdd6807a87c3c8303c533733decb6e898 --candidate-ref 47b38dbf933d3a7eef85e43ab823f1956dd531c3 \
  --node "$NODE" --launchers direct,npm,npx --samples 20 --out "$OUT"
```

The runner alternated variant order, validated two warmups per variant and cell, then kept 20 observations each. Stdout, stderr and exit status matched.

The archived `children_reaped` field was a constant written after `wait4` returned for every direct child. It did not count surviving descendants or establish their CPU cost. The current startup runner reports only the observed fixture removal in `cleanup.json`. It still signals each process group before reaping its leader. The archived supervisor recorded the separate outer join in `quiescence.json`.

The selected success metric was median direct elapsed time for help and version. The other operations were no arguments, invalid `--version --json` and `list --json` against an empty library.

## Installed controls

The receipt under `candidate/artifacts/93/47b38db-qualification-v1/` records 14 steps and 23 passing checks. It includes installed smokes on both runtimes, three source and three installed hub UI cases on Node 24, stale chunk checks and two expected hub failures. The private dist restoration compared paths, kinds, bytes, link targets, modes and modification times. It excludes inode and ctime. The outer supervisor recorded its process join and unchanged host outputs in `quiescence.json`.

At the measured revision the [cancellation test](https://github.com/deveshsangwan/html-inbox/blob/47b38dbf933d3a7eef85e43ab823f1956dd531c3/scripts/hub-fixture-cancellation-browser.test.mjs) exercised pending source preparation. The [current test](../../../../hub-fixture-cancellation-browser.test.mjs) also covers hub and browser acquisition and late rejection. Three supplemental Node 24 probes on `d6e6cd4` simulated a pending hub, a late browser launch and a late rejection. Those probes were private and are outside the archive. The hub fixture is unchanged between the two December measurements.

Two additional negative controls used a separate copy of the candidate archive. Only the foreground viewer received an exit handler that wrote a diagnostic and set exit code 23 after shutdown. Both package smokes rejected the abnormal exit, preserved native exit and close results and retained the fixture. See `viewer-fault-*.log`. The timed installations used the original archives, with fingerprints verified again after timing.
