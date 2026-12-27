# Worker scheduling and timer ownership

The 250 ms timer, wakes and foreground tickets share a single drain. Close
waits for its pending reads and passes before retiring the worker record
and releasing lifetime ownership. A wake received during a pass requests
one follow-up. The first tie goes to a ticket, then the drain alternates.
Ticks coalesce. A tick during foreground work retains a schedule check even
if the only ticket has been cancelled or is persisting a failure.

## Scheduling rules

- **Tickets.** A worker keeps at most 32 tickets. Status, admission,
  cancellation and shutdown mark overdue queued tickets complete.
  Results expire 60 seconds after the ticket deadline.
  A valid duplicate can query a retained ticket at
  capacity. An expired request is invalid even for an existing ticket ID.
  Expiry during admission, route reads or credential resolution reports
  `deadline-expired` unless the ticket already has an earlier error.
  A rejected admission still records a worker failure. Polling cannot
  change the ticket outcome. Cancellation accepted before expiry stands.
  A queued ticket at its deadline has expired, but a running attempt can
  still be cancelled. Cancellation preserves any earlier route error.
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
  Empty outboxes remain eligible. If a route runs out of time after a
  peer's read, it gets priority for a full turn unless it spent an entire
  pass budget itself. Retry scans start with the oldest interrupted route
  outside its delay. Full scans ignore the local delay. Skipping a
  deferred read preserves that priority. A blocked
  peer's read counts. Without a pending priority, a route consuming a
  whole pass leaves its successor first, wrapping in scan order. Exhaustion reports
  `deadline-expired` unless an earlier error took precedence.
- **Clock gaps.** A gap over two seconds on either clock or a difference
  over one second between elapsed times requests one catch-up pass on a
  persistent worker. Gaps, explicit wakes and periodic checks bypass local
  pacing. Durable admission, history and deletion rules still apply.

These are scheduling opportunities. Timer delays, slow reads and active
passes (default budget 60 seconds) can postpone observation.

## Focused validation

### Wake suppression

At `6357c7ac7bbb3c25137740e1055d6145d1f0af8c` the only package change
from [93ef3a3](https://github.com/deveshsangwan/html-inbox/tree/93ef3a383be08735366804caf850c50f08723415)
was a test. A fresh Node 24 build matched the earlier 200 other JavaScript
files byte for byte. All six acquisition tests passed on Node 20.20.2
and 24.19.0. Each temporary worker reported two pass starts per suppression
check, with no new admissions or queue hits. The post-restart joins had
891 ms and 904 ms of backoff left respectively.

In a disposable Node 24 copy that dropped the explicit wake, the ticket
still completed with unchanged admissions and queue hits. The new check
failed on one pass instead of two, with 958 ms of backoff left. The
negative control stopped before fixture removal and the parent rebind
check. Its private namespace exited.

The first validation wrapper exited 1 after Node 20 passed because it
counted log lines. All four child diagnostics shared a line. The next
window checked the four individual records and ran only the outstanding
Node 24 tests and negative control on the same build. It exited 0.

### Scheduler and ownership

Node 24.19.0 compiled a clean Linux archive of
`7a23b9a3ec39bb7d899fb2611e0062e4710a9614`. Node 20.20.2 and 24.19.0
each passed 258/258 with zero skips in a private PID and loopback namespace.

```bash
node --test --test-concurrency=1 packages/cli/dist/{sync-acquisition-deadline,sync-finalization-lifecycle,sync-review-regressions,sync-protocol-faults,sync-worker-ticket-capacity,sync-worker-schedule,sync-worker-startup-schedule,sync-worker-runtime,sync-worker-fatal,sync-worker-credentials,sync-ledger-read-race,sync-pause-admission,sync-revocation-order,sync-shutdown-ownership,sync-shutdown-ingestion,sync-attempt-lifetime}.test.js
```

The suite covers identity checks at both timer observation and explicit
admission, maintenance joining a held read, capacity, retry pacing,
cancellation and the original nine-session recovery. A physical repair test
removes the confirmed outbox entry and the receiver body after delivery.
Periodic reconciliation restores the bytes without receiver pull or a wake.

### Regression sensitivity

The prior builds below ran in disposable Node 24 copies with the relevant
new assertions.

| Prior build | What failed |
| --- | --- |
| [bd52ce0](https://github.com/deveshsangwan/html-inbox/tree/bd52ce04e173d9ceb06cdb2b909c6ae2713da2e2) | A late admission rejection without a poll, a partial route read and a later deadline overwriting an earlier credential error. |
| `e63cf95` | A blocked peer spent 55 ms of a 100 ms budget on a read. Another 55 ms read left the healthy peer without a turn in either period. |
| `2b15a89` | Both 40 ms reads fit. A 25 ms credential lookup ran out of time in both periods. |
| `d086d1a` (package-identical to [c736301](https://github.com/deveshsangwan/html-inbox/tree/c73630197b7beb57b021c9b30b835d0b80e7e9ed)) | Unpolled cancellation and shutdown at the queued deadline, preserving the first error on cancellation, and resuming an interrupted turn after a peer retry. |

On the current scheduler, the second period gives the healthy peer enough
time to persist the fixture's expected credential-unavailable result. The
control with a 100 ms first read still rotates past that route.

After restart the first retry still had 839 ms and 916 ms of real backoff
left at the join on Node 20 and 24 respectively. Both wake checks at the
retry limit stayed at 20 queue hits and 40 admissions. A disposable Node 24
mutation bypassed that first retry deadline. The check failed at two hits
instead of one, with 971 ms and 959 ms left at the two admissions and
790 ms left at the join. Resetting the periodic clock on foreground work
in another copy broke the queued-ticket ordering check.

On the unmodified build, each runtime completed one zero-record outbound TLS
control. Both rejected stale work, joined the held read at shutdown,
reaped two children and rebound both recorded ports. The retry column
measures client invocation. The publication interval includes resource
sampling, receiver custody, sender confirmation and pass bookkeeping.
These unpaired checks exercise behavior only.

| Node | Idle | Worker bookkeeping completions | Retry after deadline | Publication through custody and bookkeeping | No-wake body repair |
| --- | ---: | ---: | ---: | ---: | ---: |
| 20.20.2 | 65.003 s | 2 | 228 ms | 332 ms | 30.525 s |
| 24.19.0 | 65.003 s | 2 | 147 ms | 263 ms | 30.367 s |

The outer waiter exited 143 while queued. The same supervised session
acquired the shared lock and recorded exit 0, matching its gate. Integrating
`62cece1` after `7a23b9a` changed only benchmark files. The package tree
at `93ef3a3` matches that tested archive. [Previous checks](https://github.com/deveshsangwan/html-inbox/blob/c73630197b7beb57b021c9b30b835d0b80e7e9ed/docs/performance/95-worker-scheduling.md#focused-validation)
retain the separate 250, 252 and 253 test results and earlier controls.

## 27 December 2026 · reusing verified worker observations

Only the scheduler's discovery tick can reuse the last verified parse.
Each tick still opens and reads the private ledger. The bytes must match in
full, and the directory, anchor, managed barrier, reader identity, body and
staging checks still run. The worker freezes the entire parsed graph before
sharing it. A failed check discards the observation and stops the worker.
Closing clears it after the drain joins. The limit of 2 MiB per store applies
to retained serialized bytes. The object graph and transient reads consume
additional memory. Larger ledgers bypass reuse. Explicit reads, writes,
ticket admission and periodic reconciliation retain their validation paths.

The following [selected observations](95-idle-linux.jsonl) are single runs
on Linux, Node 24.19.0, pinned to two logical CPUs at nice +10. No other
build or benchmark shared the local test slot. The entries are in execution
order. Source builds used v0.7.3 (dae9cb54), the #161 candidate (337f7563)
and the frozen worker (75d753b7). A discarded local prototype copied the
parsed graph with structuredClone on each hit. Its observation is exploratory
only. The compiled worker and store modules in the final safety run matched the
measured worker build byte for byte.

| Source | Records | Route | Worker CPU s over ~65 s | CPU s/min | Explicit wake ms | Lifetime peak MiB |
| --- | ---: | --- | ---: | ---: | ---: | ---: |
| 337f7563 | 1000 | none | 11.953 | 11.031 | 103.9 | 193.4 |
| dae9cb54 | 1000 | none | 12.029 | 11.101 | 102.4 | 214.5 |
| discarded-copy | 1000 | none | 6.414 | 5.920 | 101.6 | 160.2 |
| 75d753b7 | 1000 | none | 3.346 | 3.087 | 104.2 | 131.1 |
| 75d753b7 | 100 | none | 1.484 | 1.370 | 26.8 | 78.3 |
| 337f7563 | 100 | none | 2.980 | 2.751 | 26.3 | 87.5 |
| dae9cb54 | 100 | none | 3.021 | 2.788 | 26.4 | 85.3 |
| 337f7563 | 100 | outbound | 6.137 | 5.665 | 634.6 | 168.3 |
| 75d753b7 | 100 | outbound | 2.353 | 2.172 | 631.8 | 156.4 |

The wake interval includes sampling through pass bookkeeping. All idle
windows recorded two completed passes. No-route runs made no requests.
A completed pass alone does not prove custody. The outbound checks required
all 100 fingerprints, bodies, committed receipts and no pending outbox
before idle. Peer CPU is separate. Both runs exercised expiry of durable
retry backoff, periodic repair of a removed receiver body without a wake,
delivery of an external deletion and rejection of stale route work.
Each made eight requests in the idle window. Retry requests arrived 99 ms
and 194 ms after their deadlines respectively. Repair took 30.756 s and
30.960 s. The interval from the external deletion through checked custody,
sender confirmation, worker bookkeeping and sampling took 1.074 s and
1.134 s. These are end-to-end observations. They cannot isolate network
or scheduler latency.
Every case joined shutdown with a pending read, reaped its children and
rebound its listener ports.

These observations measure a narrower cost than the original #95 objective.
The scheduler still reads the full file every tick. This series does not
qualify 1,000 routed records, a 10,000-record startup, concurrent writes,
other platforms or an operating envelope. A single observation has no
estimate of run-to-run variability. The earlier failures below remain part
of the evidence.

### Reproduction

From a clean checkout of each measured source with dependencies installed,
build once and use the two historical observers below. The only observer
change admits the additional 100-record fixture. Use a separate disposable
directory per invocation. Substitute 1000 and none for the larger case.
Run the outbound case at 100 only, with loopback available.

```bash
set -euo pipefail
pnpm build
(
  scratch=$(mktemp -d)
  trap 'rm -rf -- "$scratch"' EXIT
  mkdir "$scratch/home"
  printf 'disposable scheduler fixture\n' > "$scratch/home/.issue95-fixture"
  git show 3e36882113869771183053420430f970cfb7e27b:scripts/bench/scheduler-workload.cjs |
    sed 's/\[0, 1000, 10000\]/[0, 100, 1000, 10000]/' > "$scratch/scheduler-workload.cjs"
  git show da21f4ee0f3a37a52f1692ef32b9fb83840f0fa8:scripts/bench/scheduler-process.cjs > "$scratch/scheduler-process.cjs"
  nice -n 10 taskset -c 0,1 node "$scratch/scheduler-workload.cjs" "$PWD/packages/cli/dist" "$scratch/home" 100 none 65000
)
```

The seven focused suites (schedule, ledger read race, startup schedule,
ticket capacity, fatal handling, credentials and integration) passed 130
tests per runtime on Node 20.20.2 and 24.19.0. Running the reuse test on
the #161 build failed its unchanged-tick parse assertion as intended.
Same-length schema and signature changes, external commits, an invalid
barrier, immutable nested state and the retention cutoff are covered.

## Historical #121 measurement scope

The original change addressed serialized scheduling and lifetime ownership.
Material idle CPU improvement requires comparable process measurements on a
parent and candidate that both complete the workload, including actual custody
on configured routes. Zero-route startup and passing ownership tests alone do
not establish that improvement. The earlier metadata and cached-deadline
optimization is excluded from this revision. Idle CPU at 1,000 and 10,000
records remains an open problem.

### December parent feasibility

The Linux checks used an isolated archive of `606df5ca2f54e49497f98d1286bf3868d640d10b`.
Its CLI sources match `55b492f`, `069a024`, `460c6a2`, `7e07aae`,
`cba620e`, `4fdaedd`, `ddf7b79`, `3a0fa96`, `75b8913`, `32bbbf2` and
`62cece10e2c1dd6b2d1a50571732d0e20f959399`.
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

On [bd52ce0](https://github.com/deveshsangwan/html-inbox/actions/runs/48981180731/job/150654169562)
the post-restart check saw two queue hits instead of one before any idle
advance. The guard passed, but the remaining backoff at admission was
unobserved. The fixture now selects the upper end of the ordinary first
jitter range only for the first local acquisition deadline. The store
samples its own clock under lock. Subsequent draws, all deadlines and the
20-attempt limit are unchanged. All four suppression checks join the wake
and ticket before checking hits, closing or resetting the retry.
[Earlier focused checks and controls](https://github.com/deveshsangwan/html-inbox/blob/bd52ce04e173d9ceb06cdb2b909c6ae2713da2e2/docs/performance/95-worker-scheduling.md#focused-validation)
remain specific to their pins.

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
