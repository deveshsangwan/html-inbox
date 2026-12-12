# Worker scheduling and timer ownership

The 250 ms timer and explicit work share one drain. A timer snapshot that has
already started can finish during shutdown. Close joins it before retiring the
worker record and releasing lifetime ownership. A wake during admission retains
one follow-up pass. Foreground tickets keep their wall-clock deadlines and
the existing 32-entry bound. Completed and cancelled results retain the same
grace period and can be pruned when the next ticket arrives.

An idle tick reads a validated snapshot. Persistent retry scheduling uses the
durable wall-clock deadline and the same route eligibility check as admission.
Periodic reconciliation uses monotonic time since the last background pass.
Route-specific tickets cannot move that clock. Empty outboxes still receive
periodic checks. A gap over two seconds on either clock, or a difference over
one second between the two elapsed times, requests a coalesced pass. The
durable backoff still applies. Admission rereads lifecycle and route state
before starting work.

An explicit wake can start a drain immediately. Without a wake the next idle
tick checks external changes and due retries. A tick during an active read or
pass joins it. If tickets are queued the drain also checks for due background
work between tickets and alternates when both are ready. These are scheduling
opportunities, not hard completion guarantees. A slow read, an active pass
(default budget 60 seconds), or a delayed timer can postpone observation.
The default periodic interval is 30 seconds after background bookkeeping.

## Measurement scope

The current change addresses serialized scheduling and lifetime ownership.
Material idle CPU improvement requires comparable process measurements on a
parent and candidate that both complete the workload, including actual custody
on configured routes. Zero-route startup and passing ownership tests alone do
not establish that improvement. The earlier metadata and cached-deadline
optimization is excluded from this revision.

### December parent feasibility

The Linux checks used an isolated archive of `606df5ca2f54e49497f98d1286bf3868d640d10b`.
Its CLI sources match the integrated parent `55b492f476e4674049218ca4b563ef2ec53faf02`.
Node 24.19.0 compiled the archive. Node 20.20.2 ran each case once in a
private PID and loopback namespace with the [signed workload](https://github.com/deveshsangwan/html-inbox/blob/3e36882113869771183053420430f970cfb7e27b/scripts/bench/scheduler-workload.cjs)
and [worker observer](https://github.com/deveshsangwan/html-inbox/blob/da21f4ee0f3a37a52f1692ef32b9fb83840f0fa8/scripts/bench/scheduler-process.cjs).
The setup and case caps were 90 and 240 seconds. No historical stack
classifier or parent failure exception was used.

| Records | Route | Parent observation |
| ---: | --- | --- |
| 0 | None | A separate one-second #114 worker startup smoke succeeded. It did not establish a stationary idle window. |
| 1,000 | None | Failed. One of two required bookkeeping completions fell within 65.103 seconds of idle. The next came during shutdown. |
| 1,000 | Outbound | Failed before idle. The receiver held zero records and zero committed receipts. The source had 1,000 blocked outbox entries and reported `local-validation-or-storage-failed`. |
| 10,000 | None | Failed the 10-second startup bound. The child exited during cleanup. Its late control URL missed registration for the port rebind check. |

Bookkeeping counts fulfilled `recordWorkerRun` calls. It cannot establish
successful reconciliation. The source error does not identify a native cause.
These failed controls prevent a comparable high-count evaluation. Issue
[#95](https://github.com/deveshsangwan/html-inbox/issues/95) remains open.

### Focused validation

At `f09244e0ddb4a11b2dfba0e8d0c875389669c619`, Node 24.19.0 compiled
a clean archive. Both Node 20.20.2 and 24.19.0 passed all 161 tests with
no skips in the following serial selection, including credential teardown,
identity maintenance and the nine-session recovery case.

```bash
node --test --test-concurrency=1 packages/cli/dist/{sync-review-regressions,sync-worker-ticket-capacity,sync-worker-schedule,sync-worker-startup-schedule,sync-worker-runtime,sync-worker-fatal,sync-worker-credentials,sync-ledger-read-race,sync-pause-admission,sync-revocation-order,sync-shutdown-ownership,sync-shutdown-ingestion,sync-attempt-lifetime}.test.js
```

An earlier run at `4ef21b1` forced umask 077, which made the deliberately
unsafe lock fixture private. Node 20 passed 149 of 150 tests and Node 24
did not run. The clean run inherited the normal umask. At `4619a24` the
queued-ticket regression passed on both runtimes and failed its ordering
assertion when a disposable build reset the periodic clock on foreground work.

## Historical evidence

The preceding draft and its diagnostic harness are preserved in the branch
history. Its compiled callsite recognizers, metadata polling, private source
archives and resource observations were specific to their respective pins.

- [Previous implementation and complete tracked results](https://github.com/deveshsangwan/html-inbox/tree/710e58b4565ea0500f9370923bf8805645c8a8ed/docs/performance)
- [Parent timer read escaped shutdown on both runtimes](https://github.com/deveshsangwan/html-inbox/blob/fd41786a5016238c55a80bd60470d10054ddf607/docs/performance/95-shutdown-read-results.md)
- [First stopped feasibility run and 25 unrun cases](https://github.com/deveshsangwan/html-inbox/blob/a00eb428b921899d8fe01aef1f6d4e00bcde5576/docs/performance/95-feasibility-1.md)
- [Historical 13 qualified cells, failed parent shutdown control, receiver count failure and 21 unrun cases](https://github.com/deveshsangwan/html-inbox/blob/c4b5218090831594d8a9ceb0929f53ed6c04a12e/docs/performance/95-feasibility5-results.md)
- [Admission diagnostic with its timing and attribution limits](https://github.com/deveshsangwan/html-inbox/blob/710e58b4565ea0500f9370923bf8805645c8a8ed/docs/performance/95-admission-phases-results.md)
- [Ownership integration and original source at the November validation pin](https://github.com/deveshsangwan/html-inbox/tree/3e36882113869771183053420430f970cfb7e27b)

The retained November R4 Node 20 batch had five failed credential teardown
cases, fourteen PID-exit timeout diagnostics and a failed join. Node 24 was
unrun. The later isolated five-case Node 20 run passed its native tests and
after-hooks, then failed fourteen strict endpoint rebinds. Those observations
remain separate from current validation.
