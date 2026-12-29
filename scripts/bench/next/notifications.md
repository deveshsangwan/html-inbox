# Delivery waits and worker ownership (#111)

**Keep the current 40 ms polling interval.** The original comparison changed
both notification delivery and the fallback interval. In the [48-case
follow-up](results.tar.gz) (`results/notifications-matched.json`), adding hints at the same
40 ms interval completed the normal wait at 131 rather than 160 ms, with
five inspections either way. A missed hint gave the same results as polling
at 160 and 280 ms. Only the longer 120 ms fallback missed the late ticket.
These are simulated times, with the same Linux Node 24 runtime for all
three strategies. They do not establish a production latency benefit.

**Keep direct storage clients.** No measurement here establishes a need
for a dedicated storage process. Revisit that decision independently of
notifications after [#103](https://github.com/deveshsangwan/html-inbox/issues/103)
compares the cost of equivalent reads under the same durability and
integrity rules.

## Reproduce

On a POSIX host with a current Node 24 CLI build, run from the repository root.

```sh
node scripts/bench/next/notifications.cjs
```

The script uses disposable managed homes and opens no sockets. It runs
each case once per strategy and wait path. Read counts and the virtual
schedule are the comparison. CPU and elapsed measurements are diagnostics.
The script reports raw JSON and exits unsuccessfully on an unexpected outcome.

| Change | Poll every 40 ms | One hint slot with 120 ms fallback |
| --- | --- | --- |
| Completion at 131 ms | 5 inspections through 160 ms | 3 through 131 ms |
| Same completion, hint lost | 5 through 160 ms | 3 through 240 ms |
| Completion at 273 ms, hint lost | Both see completion at 280 ms | Delivery confirms on the final inspection at 300 ms. The ticket expires unseen. |
| No completion | 9 delivery checks or 8 ticket requests | 4 delivery checks or 3 ticket requests |

These times model only the wait loop. The clock starts at its first
inspection and excludes the time spent doing work. The model gives
delivery a 300 ms inspection window plus the final check from a 400 ms
foreground budget. The independent ticket deadline is 300 ms. In the
[publication loop](../../../packages/cli/src/sync-publication.ts), final
inspection depends on remaining time after cancellation. The
[ticket client](../../../packages/cli/src/sync-worker-client.ts) cannot
ask for status at or beyond its deadline.

## Observations

All 32 original cases matched their expected results on Linux with Node 24.19.0,
CLI build `337f7563`, niceness +10 and CPU affinity 0,1. The same build
served both strategies. Each pair below lists polling first, then hints.

| Scenario | Ledger reads | Process CPU in µs | Elapsed inspection work in ms |
| --- | --- | --- | --- |
| Delivery, normal | 10 → 6 | 40,989 → 24,354 | 53.919 → 33.837 |
| Delivery, missed hint | 10 → 6 | 40,392 → 22,010 | 56.753 → 28.426 |
| Delivery, restart | 11 → 7 | 38,427 → 24,559 | 52.977 → 33.194 |
| Delivery, timeout | 18 → 8 | 63,118 → 26,867 | 80.952 → 38.876 |
| Ticket, normal | 0 → 0 | 223 → 66 | 0.137 → 0.073 |
| Ticket, slow subscriber | 0 → 0 | 44 → 130 | 0.054 → 0.039 |

Normal delivery used four fewer ledger reads (40%). Missing the hint
gave up 80 ms on the virtual clock relative to polling despite the same
read reduction. The shutdown probe took 10.103 ms for delivery and
0.003 ms for an already resolved ticket inspection. With one sample per
case and polling always first, warmup and timing noise can dominate the
CPU readings, particularly for ticket parsing.

## What the experiment exercises

- Each delivery inspection reads a real snapshot and calls
  [deliveryStatus](../../../packages/cli/src/sync-store.ts) for one active
  route and one document. Only committed custody succeeds. The receiver
  replays the same signed state after a lost reply and must retain one
  record and the same receipt. A new sender store instance can still
  confirm after restart. The cancellation case ends the foreground wait
  with the obligation pending.
- Each ticket inspection uses a simulated control response and the production
  status parser. A lost reply ends the request with a control error. Restart
  empties the worker's in-memory ticket list. The client waits to its deadline
  without submitting another run. Cancellation requires a cancelled ticket.
- An early hint triggers a pending read. A paused subscriber resumes at
  175 ms after one queued hint and 1,024 dropped duplicates. Closing the
  slot discards the queued wake, rejects later offers and joins one started
  inspection. A real implementation would also need a global subscription
  limit and authenticated binding to the worker, inbox, storage incarnation
  and request.
- `reads` counts inspection attempts. `ledgerReads` counts actual calls to
  the compiled store's internal ledger reader during inspections, including
  recovery. `cpuUs` and `workMs` sum process CPU and elapsed time for those
  inspections. `shutdownMs` times slot closure through the inspection join.
  Ticket timings cover local serialization and parsing. The experiment
  omits owner verification, HTTP, worker scheduling, OS signals, process
  shutdown and all transport costs. It cannot establish a runtime speedup.

## Idle work and lifecycle costs

The [#95 study](../../../docs/performance/95-worker-scheduling.md#december-parent-feasibility)
recorded 66.102 CPU seconds in 65.103 idle seconds at 1,000 records
without a route. That parent missed a required bookkeeping completion.
It is a failed control. The [worker](../../../packages/cli/src/sync-worker.ts)
still observes the ledger on idle ticks every 250 ms when neither foreground
loop is active. Changing these waits cannot remove that work.

An owner per inbox would add startup and readiness checks to the first
direct operation and resident memory and handles for each open inbox.
Sharing the worker would tie storage availability to optional sync.
A per-user process would join otherwise independent failure domains.
Upgrades would need compatible private IPC, draining and an exclusive
handoff before offline maintenance. Crash recovery would need verified
ownership, durable reconciliation of uncertain writes and protection
against starting a second writer on a timeout. These costs remain
unmeasured. Require end-to-end startup, resident memory across many
inboxes, recovery and shutdown measurements before adopting an owner.
