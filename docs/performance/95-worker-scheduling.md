# Worker scheduling and timer ownership

The 250 ms timer and explicit work share one drain. A timer snapshot that has
already started can finish during shutdown. Close joins it before retiring the
worker record and releasing lifetime ownership. A wake during admission retains
one follow-up pass. A foreground ticket wins an initial tie with a background
wake. Foreground tickets keep their wall-clock deadlines and the 32-entry
bound. Status and admission mark overdue queued tickets complete with
`deadline-expired`. The same error distinguishes a deadline reached during
the route read or credential lookup from a successful empty result.
Cancellation takes precedence. Terminal results remain available for 60
seconds past the ticket deadline. An expired request is still invalid, even
for a known ID. A valid duplicate can query a retained ticket at capacity.

An idle tick reads a validated snapshot. Persistent retry scheduling uses the
durable wall-clock deadline and the same route eligibility check as admission.
Periodic reconciliation uses monotonic time since the last background pass.
Foreground tickets cannot move that clock. Empty outboxes still receive
periodic checks. A gap over two seconds on either clock, or a difference over
one second between the two elapsed times, requests a coalesced pass. The
durable backoff still applies. Admission rereads lifecycle and route state
before starting work.

An explicit wake can start a drain immediately. Without a wake the next idle
tick checks external changes and due retries. A tick during an active read or
pass joins it. A tick during foreground work also retains one observation,
even when the running ticket is the only ticket. The drain alternates
foreground and background work when both are ready. These are scheduling
opportunities, not hard completion guarantees. A slow read, an active pass
(default budget 60 seconds), or a delayed timer can postpone observation.
The default periodic interval is 30 seconds after background bookkeeping,
including a recoverable background failure. A previously unseen active or
reconnecting revision without retry state gets one immediate opportunity.
If the attempt aborts before recording a result, the unchanged absence of a
retry record does not trigger work every tick. A due outbox entry or durable
retry, a new revision, an observed reset, a wake or the periodic clock can
still trigger work. This scheduling hint never authorizes a request.

When a background route attempt fails without recording a route result,
unchanged work on that route waits one second before another retry-triggered
attempt. This local delay uses the monotonic clock. It neither increments
durable attempts nor invents a peer failure. A change to the revision, retry
state, due deadline or pending work invalidates the delay. Another route
can become due independently. Explicit wakes, clock gaps and periodic checks
bypass the local delay and still honor the durable admission checks.

If the lifecycle check fails, the delay covers the due work observed before
admission. If a route read fails or exhausts the pass budget, it covers that
route's pre-read state. These observations cannot authorize communication.
A retry can trigger a scan of all eligible routes, including healthy peers.
After an interrupted background scan, the worker starts with the next route
if it is still present. The successor of the final route wraps to the start
of the rotated scan. This gives peers a turn even when one slow route keeps
using the entire budget. Foreground selection keeps its own order.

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
Its CLI sources match `55b492f`, `069a024`, `460c6a2`, `7e07aae` and
`cba620ede911ed5592a4de13a2be0ed5c84935e1`.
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

### Focused validation

Node 24.19.0 compiled a clean archive of
`61e8e920505cc06206885ecbafa2ed18ce2d0ead`. The 14-file command below
plus `sync-protocol-faults.test.js` passed 232/232 with no skips on
Node 20.20.2 and 24.19.0. Both test processes and the serial wrapper
exited 0. The four new regressions failed against the prior `1be4b45`
scheduler in a disposable Node 24 copy. Rejected lifecycle admission,
a rejected route read and an over-budget route read each caused another
admission at the next tick. A slow first route also denied its peer a turn.

On [the earlier hosted run](https://github.com/deveshsangwan/html-inbox/actions/runs/48969806154)
the Ubuntu Node 20 identity-response test observed zero receiver requests
where one was required. It stopped before checking proxy fault delivery or
attempting recovery. The fixture calls reconciliation directly. The new
failure diagnostic reuses the single receiver status result and the buffered
fault count. It cannot establish whether an upstream response was delivered.
The separate Windows Node 24 static browser navigation failed with
`ERR_NO_BUFFER_SPACE` before the clipboard action. Neither cause is established.

The next archive, `af0ff367bd47ad56298486c8392512ce64cc6eb4`, incorporated
`cba620e` and kept the successor of a slow route at the end of a rotated
scan. The test restores both routes' eligibility and checks a third period.
It failed against the pre-wrap `61e8e92` build. A separate disposable
mutation that let tickets reset the periodic clock failed the unrelated
route ordering assertion. Both negative checks used Node 24.19.0.

Node 20.20.2 and 24.19.0 each passed 76/76 without skips on the unmodified
build in this serial selection.

```bash
node --test --test-concurrency=1 packages/cli/dist/{sync-worker-schedule,sync-worker-startup-schedule,sync-worker-runtime,sync-worker-ticket-capacity,sync-worker-fatal,sync-review-regressions}.test.js
```

Each runtime also passed one zero-record outbound TLS control on that build.
Both rejected stale work, joined the held read, reaped two children and
rebound both endpoints. The retry column measures client invocation.
These are unpaired behavior checks.

| Node | Idle | Bookkeeping completions | Retry after deadline | External commit to custody | No-wake body repair |
| --- | ---: | ---: | ---: | ---: | ---: |
| 20.20.2 | 65.005 s | 2 | 212 ms | 325 ms | 30.494 s |
| 24.19.0 | 65.002 s | 2 | 190 ms | 350 ms | 30.373 s |

Two earlier queue attempts ended before admission (gate 75, waiter 143).
During the admitted run the outer waiter exited 143. The same supervised
session continued under the lock. Its saved exit and the gate's final
status both read 0. No second execution occurred.

### Previous 14-file selection

Node 24.19.0 compiled an isolated archive of
`1be4b45562f08f4dfc7a2fc50bdb63bcd174dd53`. Node 20.20.2 and 24.19.0 each
reported 197 passes, zero failures and zero skips in the 14 files below.
These include the sole running ticket, expiry during either awaited read,
cancellation, distinct due routes, two deletions during a history wait,
physical custody repair, lifetime ownership and the nine-session case.

```bash
node --test --test-concurrency=1 packages/cli/dist/{sync-finalization-lifecycle,sync-review-regressions,sync-worker-ticket-capacity,sync-worker-schedule,sync-worker-startup-schedule,sync-worker-runtime,sync-worker-fatal,sync-worker-credentials,sync-ledger-read-race,sync-pause-admission,sync-revocation-order,sync-shutdown-ownership,sync-shutdown-ingestion,sync-attempt-lifetime}.test.js
```

The outer wrapper exited 143 during the Node 24 batch. The shared hold
remained in place through exit of the bounded child and inspection of the
session. The second test log has complete totals, but the native Node 24
exit code was unavailable. The original invocation stopped before its
mutation and outbound checks.

The missing steps ran separately against the same 201 verified JavaScript
outputs. A disposable Node 24 copy that let foreground work reset the
periodic clock failed the unrelated-route ordering assertion. The unchanged
build passed one zero-record outbound run per runtime with a real TLS peer.

| Node | Idle | Bookkeeping completions | Retry invocation after deadline | External commit to custody | No-wake body repair |
| --- | ---: | ---: | ---: | ---: | ---: |
| 20.20.2 | 65.004 s | 2 | 33 ms | 398 ms | 30.474 s |
| 24.19.0 | 65.003 s | 2 | 221 ms | 412 ms | 30.388 s |

Both rejected stale work, joined the held read on shutdown, reaped two
children and rebound both endpoints. The retry sample records client
invocation. Each row is a single behavior check, with no paired CPU result.

### Earlier revisions

These results predate the changes to running-ticket observations and
unchanged retry pacing. They apply to the named pins only.

A separate zero-record **outbound** check at `f09244e` used a real TLS peer.
It completed two bookkeeping calls in 65.008 seconds, observed the first
retry client invocation 68 ms after its durable deadline, and verified
external commit custody in 425 ms. After removing the acknowledged receiver
body it verified restoration without a wake in 30.386 seconds. Revocation,
shutdown join and both endpoint rebinds passed. This is one behavior check
at that pin, with a different route configuration from the empty parent.

The same selection below plus `sync-finalization-lifecycle`
passed 190/190 per runtime with no skips at `8c206e99f6d662ade2d7193ebb0a0d5ac868b0f4`.
This includes the three held-ACK modes, a throwing admission followed by
two actual pass expirations and successful periodic recovery, foreground
priority, a wake during failure persistence and the slow-read timer check.
The nine-session test and the held-ACK test now capture bounded failure
details. Local passes cannot identify the cause of prior hosted timeouts.
The Node 24.19.0 zero-record outbound control on the same build completed
65.003 seconds of idle observation. External custody took 460 ms and repair
without a wake took 30.394 seconds. Shutdown joined the pending read and
both endpoint checks passed.

At `202857df53f7650b08f3e57d2778f36bcdca0f32`, the only changes since
that batch were a physical empty-outbox repair test and reuse of the exact
held-ACK margin in the failure diagnostic. Both runtimes passed 54/54 in
`sync-worker-schedule`, `sync-worker-startup-schedule` and
`sync-finalization-lifecycle`. The new test starts from real receipt and
body custody. With the sender stopped it removes the confirmed outbox entry
and the receiver body. An ordinary periodic pass restores the bytes with
receiver pull disabled and no explicit wake. In a disposable Node 24 build
from the same pin, letting foreground work reset the periodic clock failed
the intended unrelated-route ordering assertion.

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
