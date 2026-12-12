# Acknowledgement evidence

The [repeated study](issue-97-untraced-v2/README.md) and [original baseline comparison](issue-97-combined610-v1/README.md) record the measured benefit and costs. Each links its raw samples and SHA-256 manifest at the original commit.

The [execution plan](https://github.com/deveshsangwan/html-inbox/blob/4e860912ca001f7ad499b56fc7c1506779ccd227/scripts/bench/evidence/issue-97-plan.md), [historical evidence directory](https://github.com/deveshsangwan/html-inbox/tree/4e860912ca001f7ad499b56fc7c1506779ccd227/scripts/bench/evidence) and [earlier PR description](https://github.com/deveshsangwan/html-inbox/blob/4e860912ca001f7ad499b56fc7c1506779ccd227/scripts/bench/evidence/issue-97-pr124-description-history.md) preserve the commands, partial runs, faults, diagnostic limits and review history. Current qualification is recorded on [PR124](https://github.com/deveshsangwan/html-inbox/pull/124).

## Archived phase diagnostic

To reproduce the retired trace, use a disposable checkout of `4e860912ca001f7ad499b56fc7c1506779ccd227` with its own matching build and bundle, the indicated Node installation and a fresh output path.

```sh
/usr/bin/python3 scripts/bench/run.py sync --sync-trace --counts 100 --sizes 10240 --samples 1 --timeout 360 --node /home/agent/.local/share/fnm/node-versions/v20.20.2/installation/bin/node --out artifacts/issue97-trace-replay
```

The [original diagnostic runs](https://github.com/deveshsangwan/html-inbox/blob/4e860912ca001f7ad499b56fc7c1506779ccd227/scripts/bench/evidence/issue-97-diagnostics-v1/README.md) used harness `b11f4ec`. Traces were excluded from every speed comparison. The 256-line and 64 KiB caps per child applied only to tagged phase records. A missing marker cannot locate a stall.

The archived untraced comparisons timed snapshot and receipt equivalence checks inside each reconciliation sample, with document body checks afterward. Each replacement also awaited a stat. The historical no-op candidate performed 200 fewer sender stats than its parent. The timing contribution of these checks was never isolated.

Current peer runs count the serialized buffer length after each successful rename. They check snapshots, receipts and no-op body counters after timing. Compare timings only when both arms use identical instrumentation. A build predating the byte counter needs the same earlier observer on both arms. The historical timing results do not transfer to this harness.
