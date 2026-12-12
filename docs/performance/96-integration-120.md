# Integrating managed reads with viewer ownership

The immediate parent is #120 at `e2aa5033c3f1ca8c5274017989888cd033bde030`, including #114 at `ddf7b79`. Scoped reads leave quarantine, restore, fork, maintenance locking, reader UUID checks and viewer shutdown with their existing owners. Rendering and asset bytes follow the integrated parent.

## Integration order

**Merge prerequisite: #116 must land before #122** so its shared listing pool regressions accompany the common worker and hardening code. The scoped adapter enters managed storage before legacy enumeration. Both legacy paths use the same module-level permits. There is no sibling merge on this branch.

For private composition with #119 and #124, retain a single benchmark parser. Keep #122's delayed defaults, add `*SIGNATURE_WORKLOADS` to the choices, and keep the additional counts 1 and 129 on sync alongside managed-read’s own 1 and 100. Keep the shared `report_version=REPORT_VERSION` field and both `fixture_size` for baseline checks and `extra_env` for separate managed probes. Preserve the parent runner's operation-count validation, fingerprints, signature implementation and both viewer first-request labels.

When combining with #117, keep its startup entry point and move the two explicit export reader callbacks from `index.ts` to the corresponding local and remote command paths in `cli-commands.ts`.

The parent includes the Windows deletion lock-before-inspection change. The earlier Python run at `42921bf` stopped when the live-owner test could not confirm the fixture command line in the permission-error case. The parent now launches the interpreter directly, waits for its readiness byte and checks the PID passed to the mocked operation. This leaves the owner identity checks intact.

## Focused checks

Use the [disposable build and test commands](../../scripts/bench/evidence/issue-96/focused-af5739b.md) with Node 20.20.2 and 24.19.0. The normal POSIX unit wrapper runs the actual callback controls. A separate POSIX CI step runs the retention probe with explicit GC. Enrollment and the process-group check require POSIX. The frozen [baseline probe](../../scripts/bench/managed-read-contract.cjs) is historical characterization.

The [actual-view probe](../../scripts/bench/managed-view-contract.cjs) requires scoped entry, verifies fresh identity and changed-byte validation, and holds native handles open until explicitly released. Initial-stat and unsafe-file cases cover the barrier and body, including the distinction between a missing body and a failed cleanup. A simulated close rejection follows a successful native close. These tests make no promise of recovery from permanent OS close failure or process interruption.

Keep the drain and cancellation patches separate. The drain mutant should fail all ten selected handle cases. The cancellation mutant should fail the two handle cancellation cases, both adapter checks and the repeated NaN reason. New tests also force overlapping backing storage without depending on Node's allocation order, and compare filtering through both snapshot dispatch routes.

[Execution history through the first December review](https://github.com/deveshsangwan/html-inbox/blob/6d8805552f729cba5868d582bd0445f6f5a3288a/docs/performance/96-integration-120.md) and the [evidence index](../../scripts/bench/evidence/issue-96/README.md) separate historical measurements from later controls and integrations.
