# Resource suite qualification with version 2 reports

[Measured source bc5ffe0](https://github.com/deveshsangwan/html-inbox/commit/bc5ffe0df323d728a797b96ea3ce0da9b5bfdfb7) has tree `198a00f002740d8786c8d0af7006b895b56b5a4b` and base [c4bdc98](https://github.com/deveshsangwan/html-inbox/commit/c4bdc98b91acc15fa67ecf5fdc2ed754e2f090fd). The [archive](qualification.tar.gz) includes six reports, all 15 step receipts and logs, the session receipt and the empty final source status. All 60 files matched their original bytes after extraction. The archive has normalized ownership and timestamps. Its SHA-256 is `e33170dc452642ff87def285ed029ad5675b4a1f026e3c4f9b24c32080798504`.

| Profile per runtime | Raw rows | Nested operations | Summary groups |
| --- | ---: | ---: | ---: |
| Bundled CLI at 0 and 100 records | 11 | 0 | 8 |
| Peer smoke at one record | 3 | 6 | 8 |
| Full baseline at 0 and 100 records | 32 | 61 | 55 |

Node 24.19.0 and 20.20.2 used one clean Linux build. The CLI and full reports passed workspace verification on each runtime. All 142 summary groups matched independent recomputation. The 53 Python tests and eight Node tests per runtime passed. All commands joined with zero strays, survivors or unverified processes. The six temporary fixture roots were gone and the original generated trees were restored.

All four 100-record peer repetitions transferred 100, 0 and 1 bodies for initial reconciliation, no-op and repair. The corresponding request counts were 203, 4 and 6. The one-record smoke transferred 1, 0 and 1 bodies over 6, 4 and 6 requests on both runtimes. All passes reported history readiness and zero rejections. Prior reports did not record `historyReady`. All eight one-second worker windows started after committed bookkeeping and observed zero additional passes.

The host serialized program measurements. One-minute load at report boundaries ranged from 1.30 to 2.35. Filesystem caches were uncontrolled. Two samples, tmpfs, short idle windows and shared client/server CPU limit comparisons. These runs qualify the harness. They establish no speedup, sustained idle cost or physical disk budget.

## Reproduce

Use a clean checkout of the measured source with installed dependencies. Build with Node 24.19.0 and set NODE24 and NODE20 to absolute paths. The qualification moved aside both generated directories and used installed tsc-rs and a private copy of ncc 0.44.1 with the package scripts' arguments. See `build.receipt` and `bundle.receipt` for those exact commands. The normal commands below can produce different bundle hashes across build paths. Keep each set of CLI observations with its own build.

```sh
pnpm build && pnpm --filter html-inbox bundle
python3 -m unittest discover -s scripts/bench -p 'test_*.py'
for node in "$NODE24" "$NODE20"; do
  major=$("$node" -p 'process.versions.node.split(".")[0]')
  "$node" --test scripts/bench/*.test.cjs
  python3 scripts/bench/run.py cli --node "$node" --counts 0,100 --samples 1 --timeout 90 --out "artifacts/bench/cli$major"
  PATH="$(dirname "$node"):$PATH" python3 scripts/bench/verify_report.py "artifacts/bench/cli$major" "$(git rev-parse HEAD)" "$major" pull_request --workspace
  python3 scripts/bench/run.py sync --node "$node" --counts 1 --samples 1 --timeout 120 --out "artifacts/bench/peer$major"
  python3 scripts/bench/run.py baseline --node "$node" --counts 0,100 --samples 2 --timeout 650 --out "artifacts/bench/full$major"
  PATH="$(dirname "$node"):$PATH" python3 scripts/bench/verify_report.py "artifacts/bench/full$major" "$(git rev-parse HEAD)" "$major" workflow_dispatch --workspace
done
```

The local qualification driver and step supervisor were external to the measured checkout. Their SHA-256 digests were `d74682d7557484338bb8e4e0072546209ccbb5c3b3de4c5a243198e2a2019578` for `round10.sh` and `4971795c097768e355bdc781aa803d7fd1b0e9b4d3d3a73be8101dae041e942e` for `owned_step.py`. The archive records their outcomes. The reproduction commands above run the maintained suite directly.

The current verifier can check all six extracted reports offline. The standalone `peer-smoke` profile was added after the measured revision. From the repository root, set `reports` to the extracted directory and run the following commands.

```sh
commit=bc5ffe0df323d728a797b96ea3ce0da9b5bfdfb7
for major in 20 24; do
  python3 scripts/bench/verify_report.py "$reports/cli$major" "$commit" "$major" pull_request
  python3 scripts/bench/verify_report.py "$reports/full$major" "$commit" "$major" workflow_dispatch
  python3 scripts/bench/verify_report.py "$reports/peer$major" "$commit" "$major" peer-smoke
done
```
