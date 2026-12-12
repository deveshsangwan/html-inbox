# Worker idle and CLI qualification

Measured clean commit [7c031fa](https://github.com/deveshsangwan/html-inbox/commit/7c031fa98f982e87b3440074409c6ae181c77c8b) on the compatibility line, based on [c4bdc98](https://github.com/deveshsangwan/html-inbox/commit/c4bdc98b91acc15fa67ecf5fdc2ed754e2f090fd). The runner used Linux tmpfs, synthetic libraries, uncontrolled filesystem caches and one exclusive execution window. The four directories contain the original metadata, cleanup receipts, summary and complete raw JSONL compressed with gzip.

## What changed

The zero-route worker reports idle while it is still writing its first run record. The harness now reads the committed run timestamp under the mutation lock before sampling. Each window records the last completed run and the count of new passes. All eight windows had a completed startup record and zero new passes. Routine timer reads contribute to the CPU measurements.

| Runtime | Records | CPU ms in first one-second window | CPU ms in second window |
| --- | ---: | ---: | ---: |
| [Node 20.20.2](worker20) | 0 | 17.590 | 24.445 |
| Node 20.20.2 | 100 | 204.234 | 197.309 |
| [Node 24.19.0](worker24) | 0 | 18.762 | 11.018 |
| Node 24.19.0 | 100 | 114.622 | 81.931 |

[Node 20 CLI](cli20) and [Node 24 CLI](cli24) both checked list IDs, export structure and per-document bytes at both counts with 10 KiB bodies. The release bundle contained one JavaScript file of 1,284,610 bytes. Its complete manifest SHA-256 was `010f17aeccc1a9b088a8abecda4d438b4f77978beaa350069e11e172e1715c7c`. Synthetic tests cover adding, changing, renaming and removing lazy chunks, plus stale inputs and outputs.

All 26 Python tests and three worker sensitivity tests per runtime passed. The [supervisor results and test logs](verification.json) record nine clean exits with empty stray, survivor and unverified sets. All four fixture directories were absent after cleanup. Recomputing every summary group from the archived raw data matched the recorded counts, minima, medians and maxima.

The one-minute load average ranged from 2.94 to 3.62 on a four-CPU host. The exclusive window serialized this program’s validation commands. Other host activity could affect these short samples.

The bundle at 2e1dbc6 was 1,284,581 bytes (SHA-256 `6e348274…`). This build was 1,284,610 bytes (`357029d1…`). The dist digest, lockfile and build runtime match, but the saved bundles contain different webpack module IDs, including 1501 versus 1576 for the first module. The cause of the ID change is unconfirmed. Do not pool CLI timings from those two builds.

## Reproduce

Use a fresh output directory and set NODE20 and NODE24 to absolute Node executable paths. Build with Node 24.19.0. Qualification used the installed tsc-rs 0.7.0 and a private copy of ncc 0.44.1 with the package scripts' arguments. The original generated trees were moved aside for this build and restored afterward.

```sh
pnpm build && pnpm --filter html-inbox bundle
python3 -m unittest discover -s scripts/bench -p 'test_*.py'
for node in "$NODE20" "$NODE24"; do
  major=$("$node" -p 'process.versions.node.split(".")[0]')
  "$node" --test scripts/bench/worker-window.test.cjs
  for mode in cli worker; do
    python3 scripts/bench/run.py "$mode" --node "$node" --counts 0,100 --samples 2 --timeout 150 --out "artifacts/bench-reproduction/$mode$major"
  done
done
```

These short windows qualify the revised worker and CLI measurements. The [earlier full suite](../2e1dbc6) covers the other workloads at its own revision. Its worker windows and the [original worker windows](../README.md) predate the startup barrier. Use fresh matched runs for any performance comparison.
