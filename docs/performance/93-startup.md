# CLI startup qualification plan

[Issue #93](https://github.com/deveshsangwan/html-inbox/issues/93) targets the Node 20 compatibility line. The lightweight entry handles complete no-argument, help and version invocations. Other arguments retain the parser. Command handlers load after parsing. Internal owner inspection runs before parsing, and IPC deletion retains its original argument and connection checks.

## December installed result

The [December evidence and scripts-enabled pack recipe](../../scripts/bench/evidence/startup/47b38db/README.md) compare `47b38db` with its merged #114 parent `460c6a2`. The earlier December comparison used `d6e6cd4` against `55b492f`. Both pairs produced the same baseline and candidate archives. The [PR description](https://github.com/deveshsangwan/html-inbox/pull/117) tracks later integration, CI and council reviews.

The [archived qualification history through 9e83e10](../../scripts/bench/evidence/startup/history-through-9e83e10.md.gz) preserves the prior comparisons, receipts and CI failures. Its status and review instructions are historical.

Retain the change for canonical startup. Direct help and version elapsed medians fell 54.3–57.3% in the archived run. The trade-off is higher CPU for the ordinary command we measured. Direct empty-library `list --json` used 4.8% more median CPU on Node 20 and 3.9% more on Node 24. Both December runs showed this cost. The evidence does not establish the effect on other commands or attribute the cost to a specific chunk.

## Preselected measurements

Primary success metric is elapsed time for installed `--help` and `--version`. Record CPU and peak RSS for each sample too. Compare base/candidate artifacts built with the same build runtime and dependencies, then npm-packed and installed into separate synthetic consumers. Run the actual installed ncc executable directly under Node 20 and Node 24 separately. Also record no-argument startup, `list --json` on an empty synthetic home, and invalid-command startup to detect regressions.

Measure `npm exec --offline -- html-inbox <args>` and `npx --offline html-inbox <args>` from each consumer separately from direct execution. Use fresh consumers with no custom npm configuration. The current runner invokes the npm and npx entrypoints with the selected Node executable. Before sampling it checks that each local `.bin/html-inbox` links to the installed entry and that `node` resolves to the selected runtime even after npm prepends local and ancestor bin directories. Record actual runtime/npm versions, artifact hashes, exact commands, and base/candidate refs. No registry fetch is part of a timed sample.

The current `scripts/bench/startup.py` supports Python 3.9 and later on Linux. It probes only the selected launchers. Use `--launchers direct` to compare already-installed consumers with a standalone Node binary. The archived three-launcher comparison used the [runner at 47b38db](https://github.com/deveshsangwan/html-inbox/blob/47b38dbf933d3a7eef85e43ab823f1956dd531c3/scripts/bench/startup.py), which requires Python 3.11 or later.

Use a focused companion to the #89 Linux wait4 runner for paired installed artifacts, 20 alternating samples per variant/command/runtime/launcher, after two untimed warmups. Keep stdout, stderr and exit code, require exact equivalence for help/version/errors, and record per-sample elapsed/CPU/peak RSS plus min/median/max. Filesystem caches are uncontrolled and warm; no cold-cache claim. CPU includes waited descendants, while peak RSS is the largest process high-water mark, not aggregate tree RSS. Launcher overhead must remain separately labeled. Save raw results with a durable report reference before reviews.

## Historical November qualification

The [original gates and review process](https://github.com/deveshsangwan/html-inbox/blob/9e83e1086ab5edc2a6dd458ccc5d2d10af87b088/docs/performance/93-startup.md#november-qualification-gates) applied to the November experiment. The December recipe and results above supersede those instructions.

The original baseline was `610c931b7b22920cce59cf03e49c0de15ebaf2a2` on `perf/89-bench`. The November integration used `08d5b2b056515ad876ac8aec2a164eea82050fa0`. The [November council record](https://github.com/deveshsangwan/html-inbox/blob/2fb20928ed15b9d334c625d8759e6b88a95afd07/scripts/bench/evidence/startup/council.md) records the evidence available at the time. The [historical archive notes](../../scripts/bench/evidence/startup/README.md) explain the 15 November packaging correction and distinguish the earlier exploration reference `1ae641a`.

The installed-artifact experiment supports retaining this change. Full raw samples, environment/compiler/artifact fingerprints, reproducible commands, spreads, tradeoffs and the decision are committed under `scripts/bench/evidence/startup/`. The measured production source is `8ae19fd9c746d335b0fbf0c8ca6e21ada1dd9f80`, and the timing figures belong to that artifact. Later qualification commits change tests, qualification scripts, evidence and the package build scripts (`bundle` now clears `bundle/` before ncc, and `prepack` builds through it), which changes how the published tarball is assembled but not its source. The later merge of the reviewed parent stack (`d812d25`) adds that stack's own production changes. The installed integration at `fad6cd5` confirmed that the lazy entry and its deferred chunks survive, as a correctness check, not a new timing claim. No runtime, package or storage policy changed.

Canonical help/version/noargs are deliberately the only parser bypass. Other argument forms retain the existing parser, including all validation/errors. Ordinary command handlers and helper bodies, and the full help text, match the pinned parent exactly. Installed subsystem guards and lifecycle qualification test the final emitted ncc chunks. Runtime and review receipts are recorded with the evidence.
