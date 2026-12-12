# Worker scheduling and timer ownership

The 250 ms timer, wakes and foreground tickets share a single drain. Close
waits for its pending reads and passes before retiring the worker record
and releasing lifetime ownership. A wake received during a pass requests
one follow-up. The first tie goes to a ticket, then the drain alternates.
Ticks coalesce. A tick during foreground work retains a schedule check even
if the only ticket has been cancelled or is persisting a failure.

## Scheduling rules

- **Tickets.** A worker keeps at most 32 tickets. Status and admission
  mark overdue queued tickets complete. Results expire 60 seconds after
  the ticket deadline. A valid duplicate can query a retained ticket at
  capacity. An expired request is invalid even for an existing ticket ID.
  Expiry during admission, route reads or credential resolution reports
  `deadline-expired`. Cancellation takes precedence.
- **Discovery.** An idle tick reads the validated ledger. An eligible new
  revision with no retry record stays discoverable until a background
  attempt reaches it. A scan that stops earlier leaves the opportunity
  intact. Once attempted, a missing result alone cannot trigger another
  pass every tick. An observed reset, a new revision, pending work, a
  durable retry, a wake or a periodic check can still trigger a pass.
- **Backoff.** Durable deadlines use wall time. When admission fails the
  worker delays retry-triggered reads of unchanged work for one monotonic
  second. The delay covers the observed work on lifecycle failure or the
  affected route on a failed attempt. It creates no durable retry result.
  A changed revision, retry state or due outbox item can bypass the delay.
  Other routes remain independently eligible. A retry can still scan
  healthy peers. Each attempt requires fresh validation before communication.
- **Periodic repair.** Only background passes move the periodic clock,
  including recoverable failures. The default interval is 30 seconds.
  Empty outboxes remain eligible. A pass interrupted by a slow route leaves
  its successor first, wrapping within the rotated order. When a successful
  route uses up the budget before another route, the partial pass reports
  `deadline-expired`. An unsuccessful background attempt that fails to
  record a result reports `worker-pass-failed`.
- **Clock gaps.** A gap over two seconds on either clock or a difference
  over one second between elapsed times requests one catch-up pass on a
  persistent worker. Gaps, explicit wakes and periodic checks bypass local
  pacing. Durable admission, history and deletion rules still apply.

These are scheduling opportunities. Timer delays, slow reads and active
passes (default budget 60 seconds) can postpone observation.

## Focused validation

Node 24.19.0 compiled a clean Linux archive of
`11ce8760fcdd74dff3bd2876c67813d18bbc8972`. Node 20.20.2 and 24.19.0
each passed 245/245 with zero skips in a private PID and loopback namespace.

```bash
node --test --test-concurrency=1 packages/cli/dist/{sync-acquisition-deadline,sync-finalization-lifecycle,sync-review-regressions,sync-protocol-faults,sync-worker-ticket-capacity,sync-worker-schedule,sync-worker-startup-schedule,sync-worker-runtime,sync-worker-fatal,sync-worker-credentials,sync-ledger-read-race,sync-pause-admission,sync-revocation-order,sync-shutdown-ownership,sync-shutdown-ingestion,sync-attempt-lifetime}.test.js
```

The suite covers identity checks at both timer observation and explicit
admission, maintenance joining a held read, capacity, retry pacing,
cancellation and the original nine-session recovery. A physical repair test
removes the confirmed outbox entry and the receiver body after delivery.
Periodic reconciliation restores the bytes without receiver pull or a wake.

Seven checks failed against the `af0ff36` scheduler in a disposable Node 24
copy. They exposed repeated reads after two kinds of failure, lost discovery
after an overrun or failed admission, a misreported partial pass and missed
ticks during cancellation or failure persistence. In another copy, resetting
the periodic clock on foreground work broke the queued-ticket ordering check.

On the same build, each runtime completed one zero-record outbound TLS
control. Both rejected stale work, joined the held read at shutdown,
reaped two children and rebound both recorded ports. The retry column
measures client invocation. These unpaired checks exercise behavior only.

| Node | Idle | Worker bookkeeping completions | Retry after deadline | External commit to custody | No-wake body repair |
| --- | ---: | ---: | ---: | ---: | ---: |
| 20.20.2 | 65.003 s | 2 | 92 ms | 331 ms | 30.502 s |
| 24.19.0 | 65.002 s | 2 | 63 ms | 510 ms | 30.194 s |

The subsequent integration of `ddf7b79` changed only benchmark files.
The tested package sources are byte-identical.

## Measurement scope

The current change addresses serialized scheduling and lifetime ownership.
Material idle CPU improvement requires comparable process measurements on a
parent and candidate that both complete the workload, including actual custody
on configured routes. Zero-route startup and passing ownership tests alone do
not establish that improvement. The earlier metadata and cached-deadline
optimization is excluded from this revision. Idle CPU at 1,000 and 10,000
records remains an open problem.

### December parent feasibility

The Linux checks used an isolated archive of `606df5ca2f54e49497f98d1286bf3868d640d10b`.
Its CLI sources match `55b492f`, `069a024`, `460c6a2`, `7e07aae`,
`cba620e`, `4fdaedd` and `ddf7b79ae71f08f530d8be35c736e0296485662a`.
Node 24.19.0 compiled the archive. Node 20.20.2 ran each case once in a
private PID and loopback namespace with the [pinned workload](https://github.com/deveshsangwan/html-inbox/blob/3e36882113869771183053420430f970cfb7e27b/scripts/bench/scheduler-workload.cjs)
and [worker observer](https://github.com/deveshsangwan/html-inbox/blob/da21f4ee0f3a37a52f1692ef32b9fb83840f0fa8/scripts/bench/scheduler-process.cjs).
The setup and case caps were 90 and 240 seconds. No historical stack
classifier or parent failure exception was used.

| Records | Route | Parent observation |
| ---: | --- | --- |
| 0 | None | Passed. Two bookkeeping completions in 65.004 seconds, with clock, explicit wake and held-read shutdown controls. |
| 1,000 | None | Failed. One of two required bookkeeping completions fell within 65.103 seconds of idle. The next came during shutdown. Worker CPU was 66.102 seconds, about one core in this nonqualifying sample. |
| 1,000 | Outbound | Failed before idle. The receiver held zero records and zero committed receipts. The source had 1,000 blocked outbox entries and reported `local-validation-or-storage-failed`. |
| 10,000 | None | Failed the 10-second startup bound. The child exited during cleanup. Its late control URL missed registration for the port rebind check. |

Bookkeeping counts fulfilled `recordWorkerRun` calls. It cannot establish
successful reconciliation. The source error does not identify a native cause.
These failed controls prevent a comparable high-count evaluation. Issue
[#95](https://github.com/deveshsangwan/html-inbox/issues/95) remains open.

## Evidence from earlier revisions

On [2c74242](https://github.com/deveshsangwan/html-inbox/actions/runs/48975792328/job/150636827765)
the queue child returned an empty route list on the first idle-clock advance
after restart. The shared admission counters cannot identify the owner of
a request. The fixture now joins each explicit suppression wake and its
ticket before moving time. It checks that real backoff still remains after
the post-restart join. The original deadlines and assertions stand.

[Earlier test and workload results](https://github.com/deveshsangwan/html-inbox/blob/2c742425ec11f6572a039c5a1d23b56ebe94748e/docs/performance/95-worker-scheduling.md#focused-validation)
preserve pin-specific passes, interrupted runs, missing native status and
the separate Ubuntu receiver-count and Windows navigation failures.
[November history and diagnostic receipts](https://github.com/deveshsangwan/html-inbox/blob/2c742425ec11f6572a039c5a1d23b56ebe94748e/docs/performance/95-worker-scheduling.md#historical-evidence)
retain the failed parent shutdown, unrun cells, failed credential cleanup,
failed joins and endpoint checks. Historical compiled callsites and
diagnostic exceptions do not apply to this revision.
