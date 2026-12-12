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
periodic checks. Discontinuities in wall or monotonic time request a coalesced
pass. Admission rereads lifecycle and route state before starting work.

## Measurement scope

The current change addresses serialized scheduling and lifetime ownership.
Material idle CPU improvement requires comparable process measurements on a
parent and candidate that both complete the workload, including actual custody
on configured routes. Zero-route startup and passing ownership tests alone do
not establish that improvement.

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
