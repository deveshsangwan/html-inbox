# Resource measurements

This prerequisite for #89 changes no production behavior and claims no speedup. Use Linux 5.3 or newer, Python 3.9 or newer (for `pidfd_open`) and OpenSSL. Build tools use Node 24; select the measured runtime separately with `--node`. Engine requirements stay unchanged.

The [qualification index](evidence/README.md) links the [complete Node 20 and 24 reports](evidence/9394bb0/README.md) and their reproduction commands.

One command builds the release bundle and runs the ordinary baseline:

```sh
pnpm build && pnpm --filter html-inbox bundle && pnpm bench baseline --out artifacts/bench/baseline
```

Defaults are three samples, 0/100 records and 10 KiB/1 MiB/9 MiB parser inputs. The output directory must be new. The runner checks each TypeScript source against its emitted JavaScript, reports missing or orphaned outputs, compares shared build inputs with the oldest compiled output, and checks each bundle JavaScript file against the newest compiled output. These checks use modification times, so they catch edits, checkouts and a bundle rebuilt over old output, but not every possible mismatch; the recorded fingerprints identify the measured bytes. `--allow-stale-build` overrides the check and is recorded with the stale paths; such runs are not comparison evidence.

Libraries, catalog, HOME/XDG paths and TLS credentials are synthetic and temporary. No real library or credential is accepted. Workloads and metadata probes get only `PATH` plus synthetic HOME/XDG/TMPDIR values, so inherited configuration, tokens, proxies and `NODE_OPTIONS` do not reach them. Probes run under the same process-group supervision as workloads but record no samples. Runs are sequential. Durable managed publication can take minutes on slow filesystems.

After building, use the following commands for targeted runs. The sync helper requests the maximum reconciliation deadline the API accepts, 300 seconds per pass. The foreground default is 30 seconds and worker passes are capped at 60 seconds. A successful benchmark pass can exceed both. Raising the runner's separate `--timeout` cannot extend a pass. Record counts above 100 are available for exploration and may exceed that limit.

```sh
pnpm bench cli --counts 0,100 --out artifacts/bench/cli
pnpm bench viewer --counts 100 --out artifacts/bench/viewer
pnpm bench worker --counts 0,100 --out artifacts/bench/worker
pnpm bench managed --counts 0,100 --out artifacts/bench/managed
pnpm bench sync --counts 1 --samples 1 --out artifacts/bench/peer-smoke
pnpm bench sync --counts 0,100 --out artifacts/bench/peer
pnpm bench parser --out artifacts/bench/parser
pnpm bench parser --candidate /absolute/path/validator.cjs --out artifacts/bench/parser-candidate
pnpm bench baseline --node /absolute/path/to/node20 --out artifacts/bench/node20
pnpm test:bench
```

`--sizes` accepts comma-separated 10240,1048576,9437184. CLI/viewer/managed/sync use the first size; the signature workloads require exactly one size; parser uses all sizes and both dense-element/text shapes. `--counts` accepts 0,100,1000,5000,10000. Sync also accepts 1 for a quick transfer, no-op and repair check. The runner refuses record workloads whose largest count times the first size exceeds 1 GiB of fixture bodies, because peer and managed runs build every input in memory first. For the baseline workloads, combinations above 100 records or 10 KiB have not been qualified. Large managed/sync runs preserve current durability and can be expensive, and each peer pass has a fixed 300-second reconciliation deadline. `--timeout` sets the per-child deadline, up to 3600 seconds, and also bounds metadata probes. There are no timing assertions.

The parser candidate must export synchronous `validateHtml`; it is trusted code that runs inside the helper process. Exact validation results must match the production validator on the measured input and a small adversarial corpus before timing. This does not replace the full validation unit tests. The measured validator gets one warm-up call per fixture with or without a candidate, so nested parser samples are comparable between the two modes. Candidate process totals also include running the production validator as the oracle, and that oracle call also warms parser code the candidate may share, so compare candidates only through the nested parser samples. Parser operation timings exclude module startup and input construction; process timings include them and behavior checks. Never compare parser microbenchmarks directly to end-to-end publication or full sync.

## Workloads

Only CLI commands run the release bundle. The viewer, worker, parser, managed storage and sync helpers load compiled JavaScript from `packages/cli/dist`. Every seeded, worker and peer document in the baseline has an equal-size body carrying its own label, so byte checks also verify which document was returned.

* CLI measures the release bundle. Version checks the exact package version and list checks every fixture ID and all its seeded metadata. Export checks the root index, ownership marker and inbox index that every export writes, the capability subtree, manifest, snapshot hash, file sizes and hashes, shell and copy files, assets, and each body against its source, then reports logical/allocated output file size. The ownership marker must be a regular file in a real directory, declare schema 1 and match the returned UUIDv4. Each sample exports to a fresh destination.
* Viewer runs the production HTTP server on ephemeral loopback. Index requests check HTTP status. After timing, the helper parses the HTML and verifies the complete set of document links or the empty heading. Content requests rotate through the documents. The helper constructs the expected bytes before timing and compares them after reading the response and stopping the counters. For each count, `viewer/first-index` records the first request and `viewer/index` covers the requested number of subsequent requests. Nonempty fixtures also record `viewer/first-content` and `viewer/content` separately. Index timing includes the client, server and response decoding. First index timing also includes any lazy initialization of Node’s fetch client. The first content request follows the first index request on the same server. Client and server share a process, so CPU/RSS include both. Idle uses a one-second window, not a long-term idle guarantee.
* Worker runs the production owned runtime with synthetic documents and zero routes. Setup starts with an empty run history. Timing begins after the first successful run is visible under the store mutation lock. Its persisted timestamp appears in every window. The worker's pass observer counts passes during one-second windows. A window containing a later pass gets the `worker/maintenance` label, and its commit must finish before the next window. Normal timer reads remain part of idle CPU. A pass starting between observations is attributed to the next window. Its maintenance label protects the idle samples, but the window may capture only part of that pass. A later wake can begin its lifecycle read before the pass event, so that read may fall in the preceding idle window. The whole-process row includes setup and teardown.
* Managed storage measures enrollment, serial durable publications and snapshot/status reads, then checks every document's title and bytes. It creates no receiver and no TLS credentials.
* Peer sync runs production reconciliation and ingestion over authenticated loopback TLS. Every sample has fresh sender/receiver stores; source setup is labelled `peer/source-*`, separate from the managed workload. Initial transfer, no-op reconciliation and missing-body repair have separate samples. Each records the API deadline in `deadlineMs` and must make at least one wire request with no rejections and positive request and response bytes. Each outbound pass must report `historyReady: true` after manifest activation, even when no bodies transfer. Receiver body counts must match the requested transfers. After each pass, outside the timed interval, the receiver must hold exactly the sender's canonical identities with matching body and metadata hashes, one committed receipt per identity on the configured route revision with the receiver identity, storage incarnation and state fingerprint, and each document's own bytes. The sender must persist identical receipts and confirmed outbox entries with matching fingerprints, receiver storage incarnation and receipt disposition. The repair target is chosen from the state verified after the no-op pass. Each sample's sender and receiver stores are deleted after verification, outside timing, so disk use does not grow with the sample count; managed runs delete their store the same way. Commit counters count `ledger-renamed`; wire counters count server request/response payload bytes, excluding TLS/IP framing. CPU includes both in-process peers. These measure actual sync rather than prototype estimates.

Process rows for managed and sync cover the whole helper process: TLS setup, store creation and the per-document verification above, which reparses the ledger for each document and grows faster than linearly with record count. Compare production work with the nested operation samples, not these process totals.

## Reading a report

- `environment.json` identifies the commit, working tree, invocation, timeouts, runtime, parser, host, filesystem, load, fixtures and cache policy. SQLite versions describe Node when exposed. The current store has no SQLite dependency.
- `dist_js_sha256` hashes compiled JavaScript in sorted path order. The `dist_js_format` value `path-nul-size-nul-content-v2` identifies entries consisting of a repository-relative UTF-8 path, NUL, decimal byte count, NUL and the file bytes. The runner checks the number of bytes read against the size of the open file. Older reports without a format field omitted the size. Use their pinned runner for reproduction and compare digests only within the same format and path root.
- The runner hashes the Node binary, compiled JavaScript, harness, lockfile and optional candidate. Under `fingerprints`, `bundle_js_files` lists the relative path, length and SHA-256 of every bundled .js, .cjs and .mjs file, including nested lazy chunks. `bundle_js_sha256` hashes that manifest. `bundle_js_bytes` totals JavaScript only. Other assets such as JSON and native modules are outside this inventory. `bundle_bytes` and `bundle_sha256` describe the entrypoint.
- Reuse one build for repeated runs of each revision. Identical compiled inputs can produce [different bundled bytes](evidence/7c031fa/README.md). Match the harness, runtime, machine, concurrency, fixtures and cache conditions. Alternate repeated base and candidate runs when practical. OS caches are uncontrolled and usually warm.
- `samples.jsonl` holds raw process rows, disk totals and nested operation samples in helper stdout. The runner checks CLI version, list and export output (`passed`) and requires successful helper assertions and exactly the requested operation counts (`passed: helper output`). Setup emits no operations. Launch controls report `none`. Failed checks report `failed`, and commands that failed or left descendants report why checks were skipped.
- `summary.json` gives n/min/median/max elapsed time per label and final load average. Three samples cannot establish p95. `failures.jsonl` records command errors and captured output, retaining the original cause when cleanup also fails. Earlier raw rows survive.

### Resource accounting

Process wall time ends when the pidfd reports exit. Linux `wait4` CPU includes waited descendants. Process peak RSS is the largest individual high-water mark. Operation RSS is a resident snapshot. Each row includes the runner's lifetime peak just before launch, and `control/spawn-floor` measures `/bin/true` at both ends. Treat peaks near either reference as inconclusive. Subtraction cannot isolate workload memory. Hashing and comparisons use chunks to limit memory carried into later processes.

OS block counters and `/proc/self/io` have different scopes. The latter records `rchar` and `wchar` syscall bytes, including sockets and the counter reads, plus kernel `read_bytes`, `write_bytes` and `cancelled_write_bytes`. Kernel byte counts stay near zero on tmpfs. Caching, filesystems and writeback affect the values. These counters cannot establish physical device traffic or fsync counts.

### Failure and cleanup

`cleanup.json` records fixture removal, direct-child reaping and the result of verifying each process group. Each command has its own group and deadline. The runner sends TERM, waits up to two seconds, sends KILL and verifies the group through `/proc` before reaping its leader. The unreaped leader reserves the group ID. An unreadable process table leaves verification incomplete with a null survivor list. The runner still attempts KILL and reaping. A descendant outliving a successful leader fails the run. Processes that leave the group with `setsid` or `setpgid` escape this guarantee.

SIGINT, SIGTERM and SIGHUP set a flag and wake the runner. A pending signal takes precedence over a simultaneous exit. Repeated signals allow cleanup to finish. After cleanup the runner decides the outcome once, before writing the receipts. A signal received by then means exit 128 plus the signal number, including when a workload also failed. Any workload or cleanup failure yields a nonzero exit. SIGKILL of the runner or host failure prevents cleanup. In that case remove the recorded fixture directory, including its temporary TLS credentials.

### Tests and hosted reports

`pnpm test:bench` drives the public runner with synthetic Node executables. It covers a successful run, a failed behavior check, an export missing each required file, an unlaunchable Node, a hanging probe with a descendant, a signal sent by a workload with and without a simultaneous workload failure, a fixture root that cannot be removed, a nonzero exit, a timed-out group ignoring SIGTERM, SIGINT/SIGTERM/SIGHUP to the runner and a descendant outliving a successful leader. Test teardown kills only recorded fakes whose identity it can prove, and fails explicitly when a fake's owner cannot be observed; its classification branches have their own deterministic tests. The runner fingerprints a built CLI and the peer tests import its compiled ledger and identity functions. Verifier tests use the archived 9394bb0 reports and change individual fields to exercise failure detection.

Linux Node 24 Verify runs the harness tests after package smoke. It also checks all real helpers with empty stores and 10 KiB inputs, then checks the viewer with 100 documents and sync with one document. These correctness and cleanup checks write to separate runner temporary directories. The separate resource workflow builds on Node 24, then runs helper tests and measures on Node 20 and 24 independently. Changes to the harness or its workflow trigger one CLI sample at each of 0 and 100 records per runtime. Manual dispatch requests two samples across all workloads once the workflow is available on the default branch. The PR report identifies the tested GitHub merge commit in `environment.json`. Use the associated Actions run to identify the PR head. Timing values are report-only.

The workflow always attempts to upload `artifacts/resources/`, including partial reports after a failed measurement. Missing files fail the upload. An early build or preflight failure may produce no report. On success the job requests the ZIP by upload ID using read-only Actions access. Only a 404 from the initial API request is retried, with at most four attempts and a three-minute step limit. The storage request carries no GitHub token and rejects further redirects. The job checks the upload digest before extraction, compares the downloaded files with the originals, and checks revision, runtime, sample counts, behavior, resource counters, summary and cleanup. The verifier rejects parser candidates and uses `--workspace` to recompute the runtime, lockfile, harness, dist and bundle fingerprints from the job’s own checkout. It also checks the CLI version and every process command against the workspace, fixture path and requested profile. Omit this flag when inspecting historical reports on a different build. Both modes recompute the snapshot hash from the reported export entries. The runner and report verifier share checks for per-operation resource counters. Version 2 reports require the peer deadline and history readiness fields. Older unversioned reports remain readable offline without inferring values for missing fields. These checks impose no timing thresholds.

The hosted full baseline remains a follow-up for the default-branch forward port. Run the manual workflow there and check both downloaded reports before treating full hosted coverage as established. To check the same report format locally after a clean build, run the following with Node 20 or 24 on PATH.

```sh
python3 scripts/bench/run.py baseline --samples 2 --timeout 1800 --out artifacts/bench/full
python3 scripts/bench/verify_report.py artifacts/bench/full "$(git rev-parse HEAD)" "$(node -p 'process.versions.node.split(".")[0]')" workflow_dispatch --workspace
```

Commit concise evidence under `scripts/bench/evidence/`; CI uploads full raw results. Performance PRs should include exact commands, revisions, spread, behavior and cleanup outcomes. Keep runtime-upgrade effects separate from source changes. This suite's acceptance is reproducibility and cleanup, not a runtime gain. Compare each workload against itself across revisions.

## Origin signature companion

See [R8 full operations and the separate capacity probes](evidence/signatures-94-r8/README.md) for the measured `08d5b2b` and `a97f965` builds, commands, raw data and limits. The [earlier matrix](evidence/signatures-94.md) used `610c931` and `999c75d`.

Each sample uses separate setup and measured processes. Setup must produce no stdout. The runner retains stderr for diagnostics. With 0 records, `signature-history` emits 13 observations and `signatures` emits 17. At 100 records, get and corruption checks bring the totals to 15 and 19. At 1,000 or more records each churn phase runs ⌈18,000 / count⌉ times instead of three. The runner checks the exact labels and counts before accepting each process. The pairing driver checks them again when aggregating the raw output.

Issue 94 adds opt-in `signatures` and `signature-history` workloads. The first measures full reads and configured warm owned-worker no-op passes over real TLS. Public validating store operations establish actual receiver custody, followed by confirmed zero-transfer TLS reconciliation before timing. It does not measure initial sync, cold daemon launch or separate hosts. Both peers share one process and signature cache. Signature fixtures use the same equal-size HTML body for every record, as in the pinned comparisons. `signature-history` omits worker setup and measures full reads, re-signing churn and bounded retention independently.

Use `--implementation-dist` with `--implementation-ref` to compare preserved builds from actual source pins. The pairing driver fingerprints selected JavaScript and companion sources before the first block. It checks each process's environment and complete runner invocation against that plan, including the unique output path for each block. Operations must identify the uncached parent, full candidate or benchmark-only `keys` adapter as requested.

In `environment.json`, use `signature_implementation.dist_js_sha256` for the selected implementation. Paths in this digest are relative to the selected dist. The separate `fingerprints.dist_js_sha256` uses repository-relative paths and the stale-input check covers the checkout. Both digests use `path-nul-size-nul-content-v2`. Independently verify the selected build against its source and build receipt. The R8 archive retains its historical format and requires its pinned driver.

The signature worker checks a completed pass on the selected route. After timing it requires positive request and byte counts, zero rejections, matching signed records and committed receipts on both peers, and confirmed sender obligations for the receiver's current storage incarnation.

`signature_pairs.py` reverses variant order on alternate blocks. It verifies the two spawn controls, setup and measured child against the plan and fixture root. Only the measured child's stdout supplies observations. The driver writes `commands.jsonl` and `pairs-summary.json`. Take the median of each operation's within-block `cpu_ratio` values from `paired` for comparisons with the parent and `paired_vs_keys` for full versus keys. Use `--variants parent,keys,candidate` for both.

Collection and aggregation check signature counters, cache usage, memory, I/O, no-op traffic and worker closure. On INT, TERM or HUP the pairing driver forwards cancellation to the active runner and waits for its supervised cleanup. It records the runner's actual exit status, stops admitting blocks and reports an incomplete comparison even if the final runner exited successfully during cancellation.

```sh
python3 scripts/bench/signature_pairs.py --parent-dist "$PARENT_DIST" --parent-ref "$PARENT_SHA" \
  --candidate-dist "$CANDIDATE_DIST" --candidate-ref "$CANDIDATE_SHA" --node "$NODE20" --node "$NODE24" \
  --cells 100:10240 --variants parent,keys,candidate --out "$OUT"
```
