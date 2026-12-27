# One validation of a managed publication

## Reproduction

Build with `pnpm build`, then run `node scripts/bench/next/publication.cjs` in a fresh process. For the control, copy the same probe into the same relative location on #161 at `337f7563` and build it separately. Run serially with a local temporary directory. Check that `prepared` is false on the control and true here.

The probe enrolls a new inbox for each shape and size. It measures from opening the CLI input through the local commit, including parsing, signing, body installation and ledger persistence. It excludes command startup, enrollment, viewer startup and waiting for peers. Each case drops one warmup, then publishes three more documents in the same store. It asserts exact saved bytes outside the timed operation. The validator counter includes the validator's full synchronous work.

## Observations

Linux, Node 24.19.0, two CPUs, niceness +10. Each value is a median in milliseconds from the [control](results/publication-base.jsonl) or [prepared path](results/publication-new.jsonl). The control ran first. These are small local samples with warm caches and unpaired runs.

| Input | Wall before | Wall after | CPU before | CPU after |
| --- | ---: | ---: | ---: | ---: |
| 10 KiB text | 21.81 | 19.99 | 12.99 | 15.79 |
| 10 KiB dense | 19.17 | 22.81 | 16.90 | 18.08 |
| 1 MiB text | 133.80 | 94.76 | 123.52 | 86.70 |
| 1 MiB dense | 420.77 | 193.47 | 570.21 | 241.18 |

All inputs went from two validator calls to one. Large files showed a material benefit. Small files cost more CPU in this sample. The dense 10 KiB case also took longer.

## Policy and parser choice

Keep parse5 for #108. Its source locations distinguish an explicit HTML root from an implied root when a doctype is absent. The parser harness now checks those cases, malformed markup, entity decoding, nulls and advisory warnings before timing a candidate. Run `node --test scripts/bench/parser.test.cjs` on Linux to check that changes to marker acceptance or advisory behavior stop the measurement. The existing HTML validation suite remains the wider policy check.

This experiment removed a second invocation. It did not compare an alternate engine or qualify a different installed bundle. Reopen engine selection if a representative remaining bottleneck warrants the compatibility and packaging work. Future comparisons should use the same expanded warmup corpus on both sides.

The prepared operation privately retains the validated file bytes and captures metadata and the target before reading. It can be consumed once. A failed save needs a new preparation. Direct byte input and incoming peer data still undergo their own validation. The managed size limit also applies when the configured file limit is higher.
