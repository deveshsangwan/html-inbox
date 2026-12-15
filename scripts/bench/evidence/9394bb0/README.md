# Complete compatibility-line qualification

[Measured commit 9394bb0](https://github.com/deveshsangwan/html-inbox/commit/9394bb0a898cbf4088c558e3ab9da2c5dc733120) has tree `3f05bdbc78ea008e0883edbdd2c6cbf7ac9c36e6` and base [c4bdc98](https://github.com/deveshsangwan/html-inbox/commit/c4bdc98b91acc15fa67ecf5fdc2ed754e2f090fd). Both runtimes used one fresh build on Linux tmpfs, with uncontrolled filesystem caches. The program serialized local validation on a four-CPU host. The one-minute load readings at report boundaries ranged from 1.76 to 2.11.

[Download all four reports, logs and supervisor receipts](qualification.tar.gz). The archive SHA-256 is `1f551c77eeab8794129d1946cfb4d5773ac651c67fd37b0ba3b8416c7caa732c`. Each report contains environment and build fingerprints, raw samples including helper stdout, summary and cleanup. Archive ownership and timestamps are normalized. All 43 files match their original bytes.

| Profile | Node 24.19.0 | Node 20.20.2 |
| --- | --- | --- |
| CLI, one sample per count | 11 rows, 8 groups | 11 rows, 8 groups |
| Full baseline, two samples per count | 32 rows, 61 operations, 55 groups | 32 rows, 61 operations, 55 groups |
| Full baseline elapsed | 208.00 s | 369.72 s |
| 100-record first index request | 92.40 ms | 106.94 ms |
| 100-record subsequent index requests | 24.96, 29.44 ms | 26.50, 26.35 ms |

Both full runs used 0 and 100 records, 10 KiB documents and all six parser fixtures. The first index request includes the client’s first use of fetch, connection setup, the server and response decoding. It cannot isolate server latency. Each of eight worker windows started after committed bookkeeping and observed zero additional passes. At 100 records both peer repeats on both runtimes transferred 100 bodies initially, zero on reconciliation and one on repair. All four reports passed the verifier for their respective workflow profile.

At 100 records the two one-second idle windows used 166.663 and 139.693 ms of CPU on Node 24 and 210.060 and 239.808 ms on Node 20. The production timer still reads the ledger every 250 ms with zero routes. The serial lock excluded other program measurements, while unrelated host activity remained possible. The short windows and tmpfs results cannot establish long-term idle behavior or physical disk traffic.

The 32 Python tests and six Node tests per runtime passed. All 13 supervised steps exited successfully with no strays, survivors or unproved processes. All four temporary fixture roots were absent after cleanup. The original generated directories were restored and the worktree was clean.

## Reproduce

Use a clean checkout of the measured commit with dependencies installed. Build on Node 24.19.0 and set NODE24 and NODE20 to the absolute runtime paths. Qualification moved both generated trees aside, then ran installed tsc-rs 0.7.0 and a private copy of ncc 0.44.1 with the package scripts' arguments from packages/cli. The commands below use the normal package scripts. The archive contains the exact local commands in build.receipt and bundle.receipt. The single bundle file was 1,284,624 bytes with SHA-256 `050c7075bd0d95c5d98c7ebd4b37650dbcd5d81d48ab19ebcb0c661e4262919f`.

```sh
pnpm build && pnpm --filter html-inbox bundle
python3 -m unittest discover -s scripts/bench -p 'test_*.py'
for node in "$NODE24" "$NODE20"; do
  major=$("$node" -p 'process.versions.node.split(".")[0]')
  "$node" --test scripts/bench/worker-window.test.cjs scripts/bench/peer-checks.test.cjs
  python3 scripts/bench/run.py cli --node "$node" --counts 0,100 --samples 1 --timeout 90 --out "artifacts/bench/cli$major"
  python3 scripts/bench/verify_report.py "artifacts/bench/cli$major" "$(git rev-parse HEAD)" "$major" pull_request
  python3 scripts/bench/run.py baseline --node "$node" --counts 0,100 --samples 2 --timeout 650 --out "artifacts/bench/full$major"
  python3 scripts/bench/verify_report.py "artifacts/bench/full$major" "$(git rev-parse HEAD)" "$major" workflow_dispatch
done
```

The last argument selects the local verification profile. Hosted PR checks cover the CLI. Full hosted dispatch remains a follow-up on the default branch. Larger libraries, modern-line builds and sustained idle behavior remain unqualified. Two samples cannot establish a speedup. Compare only matched builds and keep the [earlier worker qualification](../7c031fa) and [older baseline](../2e1dbc6) separate.
