# Resource measurements

For the standalone Chromium benchmark, see [Library preview scrolling](preview-scroll.md).

This prerequisite for #89 changes no production behavior and claims no speedup. Use Linux 5.3 or newer, Python 3.9 or newer (for `pidfd_open`) and OpenSSL. Build tools use Node 24; select the measured runtime separately with `--node`. Engine requirements stay unchanged.

The [qualification index](evidence/README.md) links the [complete Node 20 and 24 reports](evidence/bc5ffe0/README.md) and their reproduction commands.

Build the release bundle and run the two-sample baseline used by the manual Resource report workflow. This sets the timeout to 1,800 seconds per child.

```sh
pnpm build && pnpm --filter html-inbox bundle && pnpm bench baseline --samples 2 --timeout 1800 --out artifacts/bench/baseline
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

`--sizes` accepts comma-separated values from 10240, 1048576 and 9437184. CLI, viewer, managed and sync use the first size. Signature workloads require exactly one size. The parser uses every size with both dense-element and text inputs.

`--counts` accepts 0, 100, 1000, 5000 and 10000 for the standard workloads. Sync also accepts 1 for a quick transfer, no-op and repair check, and 129 for two holdings pages. The separate `managed-read` comparison accepts only 1 and 100 with 10 KiB bodies.

The runner refuses record workloads whose largest count times the first size exceeds 1 GiB of fixture bodies because peer and managed runs build every input in memory first. The 129-record check with 10 KiB bodies covers sync behavior only. Baseline combinations above 100 records or 10 KiB remain unqualified. Large managed and sync runs preserve current durability and can be expensive. Each peer pass has a fixed 300-second reconciliation deadline. `--timeout` sets the per-child deadline up to 3600 seconds and also bounds metadata probes. There are no timing assertions.

The parser candidate must export synchronous `validateHtml`; it is trusted code that runs inside the helper process. Exact validation results must match the production validator on the measured input and a small adversarial corpus before timing. This does not replace the full validation unit tests. The helper measures the prebuilt fixture’s UTF-8 byte length before warm-up and checks it against the requested size. The measured validator gets one warm-up call per fixture with or without a candidate, so nested parser samples are comparable between the two modes. Candidate process totals also include running the production validator as the oracle, and that oracle call also warms parser code the candidate may share, so compare candidates only through the nested parser samples. Parser operation timings exclude module startup and input construction; process timings include them and behavior checks. Never compare parser microbenchmarks directly to end-to-end publication or full sync.

## Managed complete reads for #96


At the [b249 integration checkpoint](https://github.com/deveshsangwan/html-inbox/blob/6169df8db82d31c1955412a260f7d44db80c9381/docs/performance/96-integration-120.md),
the existing bundles predated the merge. The subsequent [caf2d6f smoke](https://github.com/deveshsangwan/html-inbox/blob/6169df8db82d31c1955412a260f7d44db80c9381/scripts/bench/evidence/issue-96/actual-parent-smoke-caf2d6f.md)
rebuilt both bundles and exercised explicit parent selection on Node 20.20.2 and
24.19.0. That receipt covers the revisions it names.

`managed-read` requires a clean app-managed baseline checkout with built
release artifacts. `--expected-baseline-commit` accepts exactly 40 hexadecimal
SHA characters, resolves case to lowercase and must equal that checkout's
actual clean HEAD. Abbreviations, ref names and malformed values reject; the
flag is invalid on other workloads. It does not infer a parent from branches.
`environment.json` records the resolved expected SHA next to both actual
commits, compiled JS maps and bundle hashes. Build provenance still requires
recorded build commands.

The explicit legacy default is `610c931b7b22920cce59cf03e49c0de15ebaf2a2`.
Use the default to reproduce older commands. For a comparison against a
particular parent, pass its full SHA. The b249 smoke used this command shape:

```sh
python3 scripts/bench/run.py managed-read \
  --baseline-repo /absolute/path/to/clean-b249-checkout \
  --expected-baseline-commit b24927abf4cae14c9bbf1753ff6ea2cfb7a945ad \
  --node /absolute/path/to/node20 \
  --counts 1 --sizes 10240 --samples 1 --timeout 30 \
  --out /absolute/fresh/managed-read-b249-node20
```

The [seven-pair measurement](https://github.com/deveshsangwan/html-inbox/blob/6169df8db82d31c1955412a260f7d44db80c9381/scripts/bench/evidence/issue-96/paired-performance-c491419.md)
used the same explicit b249 argument at c491419. Earlier runs against 610 used
the default:

```sh
python3 scripts/bench/run.py managed-read \
  --baseline-repo /absolute/path/to/clean-610-checkout \
  --node /absolute/path/to/node20 \
  --counts 1,100 --sizes 10240 --samples 7 --timeout 60 \
  --out artifacts/bench/managed-read-legacy-node20
```

Repeat separately with the exact Node 24 binary and a new output directory.
Defaults for this mode are 1/100 owned records, 10 KiB bodies, concurrency one
and seven baseline/candidate pairs. Each pair reverses the preceding pair's
order. Setup enrolls real legacy records through `ManagedSyncStore.enroll`,
including its validation, signatures, identity anchor and durable commits.
Both revisions read the same enrolled home and body files. Body bytes differ
by record ID. No ledger is edited or accepted state fabricated. Setup, output
comparison and evidence copying occur outside primary process timings.

The primary metric is complete release CLI `export --json` elapsed time from
process launch through exit. The command includes real selection, validation,
body/copy rendering, manifest generation and output publication. It uses a
fixed capability and a fresh destination. Process CPU, peak RSS and kernel
block counts support that metric. Historical measurements through the [incremental comparison](evidence/issue-96/incremental-119/README.md)
used 5 ms polling. The integrated runner detects exit with a pidfd. Each
runtime now includes the common spawn-floor controls. Keep the runner revision
fixed within a comparison. The paired summaries exclude these controls.

The companion's complete batch consumes the actual `LocalDocumentBackend`
interface. The parent lists then serially fetches every visible body; the
candidate enters its real `withReadView` callback and does the same work before
draining. There is no CLI batch command. Both consumers check metadata and
digest every complete body, releasing each buffer before the next read. Batch
operation elapsed/CPU and resident memory after drain exclude module/input
setup; separate process measurements include them. These are supporting
complete-read measurements, not parser or signature microbenchmarks.

Controls outside the measured pairs export through the actual API with fixed capability, owner,
timestamp and appearance options. They compare every emitted path and byte,
complete metadata/body results, manifest entries and snapshot hashes. A second
real enrolled fixture includes colliding imported IDs with distinct bytes, an
owned tombstone and a suppressed import. Export must omit all imports; batch
must return exactly the visible owned and imported records. The frozen
mutation/lifetime probes qualify concurrent changes separately from timings.

The release CLI exposes no owner or generation-time flags. Primary CLI output
therefore retains those generated values. The comparator checks their exact
schemas and serialization, every manifest entry and derived hash, while
requiring equal bytes for every other file. It records the two precise nonce
files, owners and timestamps. `outputDir` also differs in the exact captured
stdout. This is explicit CLI nondeterminism, not whole-output byte equality.
The fixed-option API control supplies that stronger comparison. No broad
normalization or validation suppression is used. Unexpected stderr fails.

`pairs.jsonl` retains every metric, absolute/relative candidate-minus-parent
delta, order and output comparison. `paired-summary.jsonl` reports paired
delta min/median/max and median relative change without pooling runtimes.
`behavior.jsonl` records the untimed controls. `probe-equivalence.jsonl` records
the same stable-byte comparison for the two instrumented CLI exports at each
count, separate from timings. `outputs/` preserves complete
generated export trees, including partial staging/backup trees on failures.
Libraries, ledgers, donor keys and catalog material remain only in the owned
temporary root and are removed after child cleanup. Raw stdout/stderr,
commands, exits and owned PIDs/groups stay in the existing runner receipts.

Separate count probes repeat complete CLI/batch operations with an explicit
preload. They count actual bounded ledger/body reads and `/proc/self/io`
deltas without skipping any native read or validation. Their elapsed/CPU/RSS
include instrumentation and startup and are excluded from primary timing
labels. Unchanged N-record fixtures should read N+2 complete ledgers for CLI
selection plus export, and N+1 for batch. Full serialized ledger bytes per
body remain O(N); fewer parses do not establish zero-I/O reads or full #96
completion. `/proc` and block counts do not prove physical device traffic.

The preload retains exact raw before/after `/proc/self/io` text. The Python
companion requires all seven named fields as decimal integers, rejects
missing/malformed/duplicate/unknown fields or decreasing counters, and saves
parsed before/after values and independently computed deltas alongside that
text. Missing values never become zero. It also checks syscall-read bytes
and counts against the separately observed native FileHandle activity.
Physical read/write byte counters may legitimately be zero. Parent-side
parsing occurs outside the count process metrics. Requalification evidence
must independently recompute the saved raw deltas without using this parser.

The initial 76b20f5 smoke exposed an invalid regex parser that wrote all-zero
`/proc` dictionaries. Its [partial receipt](https://github.com/deveshsangwan/html-inbox/blob/6169df8db82d31c1955412a260f7d44db80c9381/scripts/bench/evidence/issue-96/ci-harness-76b20f5.md)
preserves the original data and bounded passing facts. Those profiles do not
qualify this source repair or support zero-I/O/performance claims.

The comparator unit cases use synthetic export files solely to test its
accept/reject rules. Application workloads always use real enrollment and
export. A smoke request should use `--counts 1 --samples 1`, exercise both
exact runtimes sequentially, and make no benefit claim.
The workload rejects optimized Python execution because its output oracle
uses assertions. Metadata probes for both checkouts use the runner's owned
process groups. Both builds undergo the same staleness checks. Their recorded
maps include lazy JavaScript chunks. A batch must emit exactly one operation row with the requested role,
count or control name and finite, nonnegative elapsed, CPU and RSS values.
Primary, behavior and I/O labels remain separate. The seed attests the
visible and owned counts and the ledger digest. The raw row records
immediate command checks. Read `behavior.jsonl`, `pairs.jsonl`, `paired-summary.jsonl` and
the final success flag for the cross-process comparisons. A partial run
is not accepted as a comparison.

## Workloads

Only CLI commands run the release bundle. The viewer, worker, parser, managed storage and sync helpers load compiled JavaScript from `packages/cli/dist`. Every seeded, worker and peer document in the baseline has an equal-size body carrying its own label, so byte checks also verify which document was returned.

### CLI

Each run checks the exact version and every seeded list entry. Each export goes to a fresh destination. Checks cover the root and inbox indexes, canonical 128-bit base64url capability, shell, assets, copy files and original body bytes. A regular ownership marker in a real directory must declare schema 1 and match the returned UUIDv4. The manifest must match its on-disk serialization, timestamp, file sizes, hashes and snapshot hash. Each export records logical and allocated file size.

### Viewer and worker

- The production viewer runs on ephemeral loopback. The helper checks HTTP status, then verifies the index links or empty heading and exact response bodies outside timing. Reports must start with idle, then alternate index and content for a nonempty library, rotating document IDs. An empty library has only index requests after idle.
- `viewer/first-index` and `viewer/first-content` separate the first request to each endpoint from the requested number of subsequent samples. The first index includes lazy client startup. The first content request follows on the same server. CPU and RSS include client and server.
- The owned worker has synthetic documents, zero routes and no previous run. Timing starts after successful bookkeeping is visible under the store mutation lock. Every one-second sample records the persisted timestamp. Normal timer reads count toward idle CPU.
- A pass marks a window as `worker/maintenance`. The helper waits for its commit before taking another sample. A pass first observed between windows counts toward the next window, which may capture only part of the work. A lifecycle read before the pass event can fall in the preceding window.

### Managed storage and peer sync

Managed storage measures enrollment, serial durable publications and status reads, then checks every document’s title and bytes without starting a receiver. Both storage workloads check each input buffer’s byte length before timing. Their `bodyBytes` field sums those input bytes. Storage writes can differ. The runner checks phase order for each repetition, which uses fresh stores deleted after verification.

Peer sync runs production reconciliation and ingestion over authenticated loopback TLS. Sender setup uses `peer/source-*` labels. Each repetition measures initial transfer, no-op reconciliation and repair of a body removed after verifying the no-op.

- Every pass records `deadlineMs` and requires `historyReady: true` after manifest activation. It must make requests with positive payloads and no rejections. Receiver transfer counts must match the requested work. Request bytes must cover the uncompressed bodies.
- After each pass the receiver must hold exactly the sender’s canonical identities, matching body and metadata hashes, the correct original bytes and one committed receipt per identity. Checks include route revision, receiver identity, storage incarnation and state fingerprint.
- The sender must persist identical receipts and confirmed outbox entries with matching fingerprints, receiver incarnation and disposition.
- Commit counters count `ledger-renamed`. Wire counters cover server request and response payloads, excluding TLS and IP framing. CPU includes both peers.

Use nested samples for production operation costs. Process rows also include setup, teardown and document checks that reparse the ledger per document. This verification cost grows faster than linearly with record count.

On a no-op pass both peers must report zero body opens, bytes read, hashes and transfers. They can still write ledger state. During initial delivery, offers commit individually. Throughput for large batches of new receipts remains unmeasured.

Report v3 requires `ledgerReplacementBytes` on peer enrollment and publication and on both sides of each reconciliation pass. Each successful rename counts the serialized UTF-8 buffer including its newline, even if directory fsync later fails. The per-store total measures logical replacements and says nothing about physical writes. Offline verification accepts supported older reports without this field and validates it when present.

Current runs check no-op body counters after timing. The [archived acknowledgement measurements](evidence/issue-97-plan.md) timed a stat per commit and snapshot and receipt checks. Use identical instrumentation on both sides of a timing comparison, including when measuring an older build.

## Reading a report

- `environment.json` identifies the commit, working tree, invocation, timeouts, runtime, parser, host, filesystem, load, fixtures and cache policy. SQLite versions describe Node when exposed. The current store has no SQLite dependency.
- `dist_js_sha256` hashes compiled JavaScript in sorted path order. The `dist_js_format` value `path-nul-size-nul-content-v2` identifies entries consisting of a repository-relative UTF-8 path, NUL, decimal byte count, NUL and the file bytes. The runner checks the number of bytes read against the size of the open file. Older reports without a format field omitted the size. Use their pinned runner for reproduction and compare digests only within the same format and path root.
- The runner hashes the Node binary, compiled JavaScript, harness, lockfile and optional candidate. Under `fingerprints`, `bundle_js_files` lists the relative path, length and SHA-256 of every bundled .js, .cjs and .mjs file, including nested lazy chunks. `bundle_js_sha256` hashes that manifest. `bundle_js_bytes` totals JavaScript only. Other assets such as JSON and native modules are outside this inventory. `bundle_bytes` and `bundle_sha256` describe the entrypoint.
- Reuse one build for repeated runs of each revision. Identical compiled inputs can produce [different bundled bytes](evidence/7c031fa/README.md). Match the harness, runtime, machine, concurrency, fixtures and cache conditions. Alternate repeated base and candidate runs when practical. OS caches are uncontrolled and usually warm.
- `samples.jsonl` holds raw process rows, disk totals and nested operation samples in helper stdout. The runner checks CLI version, list and export output (`passed`) and requires successful helper assertions and exactly the requested operation counts (`passed: helper output`). Setup emits no operations. Launch controls report `none`. Failed checks report `failed`, and commands that failed or left descendants report why checks were skipped.
- `summary.json` gives n/min/median/max elapsed time per label and final load average. Failed commands, failed checks and commands with surviving descendants remain in the raw samples when available and are excluded from elapsed-time groups. Three samples cannot establish p95. `failures.jsonl` records command errors and captured output, retaining the original cause when cleanup also fails. Earlier raw rows survive.

### Resource accounting

Process wall time ends when the pidfd reports exit. Linux `wait4` CPU includes waited descendants. Process peak RSS is the largest individual high-water mark. Operation RSS is a resident snapshot. Each row includes the runner's lifetime peak just before launch, and `control/spawn-floor` measures `/bin/true` at both ends. Treat peaks near either reference as inconclusive. Subtraction cannot isolate workload memory. Hashing and comparisons use chunks to limit memory carried into later processes.

OS block counters and `/proc/self/io` have different scopes. The latter records `rchar` and `wchar` syscall bytes, including sockets and the counter reads, plus kernel `read_bytes`, `write_bytes` and `cancelled_write_bytes`. Kernel byte counts stay near zero on tmpfs. Caching, filesystems and writeback affect the values. These counters cannot establish physical device traffic or fsync counts.

### Failure and cleanup

`cleanup.json` records fixture removal, direct-child reaping and the result of verifying each process group. Each command has its own group and deadline. The runner sends TERM, waits up to two seconds, sends KILL and verifies the group through `/proc` before reaping its leader. The unreaped leader reserves the group ID. An unreadable process table leaves verification incomplete with a null survivor list. The runner still attempts KILL and reaping. A descendant outliving a successful leader fails the run. Processes that leave the group with `setsid` or `setpgid` escape this guarantee.

Before launching any children, the runner restores the default SIGCHLD disposition. Inheriting an explicitly ignored SIGCHLD would let Linux automatically reap the leader and discard its exit status and resource usage. Embedded callers should close `Interrupts` after joining their children to restore their handlers and wakeup descriptor.

For a timeout or interruption with successful group cleanup and reap, `failures.jsonl` includes a `reaped` diagnostic. Elapsed time stops when the wait aborts. CPU, peak RSS and block counts include the child’s lifetime through termination. A zero exit after TERM still fails the run. These diagnostics never enter the timing summary.

SIGINT, SIGTERM and SIGHUP set a flag and wake the runner. A pending signal takes precedence over a simultaneous exit. Repeated signals allow cleanup to finish. After cleanup the runner decides the outcome once, before writing the receipts. A signal received by then means exit 128 plus the signal number, including when a workload also failed. Any workload or cleanup failure yields a nonzero exit. SIGKILL of the runner or host failure prevents cleanup. In that case remove the recorded fixture directory, including its temporary TLS credentials.

### Tests and hosted reports

`pnpm test:bench` exercises the public runner, production ledger identities and archived 9394bb0 and bc5ffe0 reports. Synthetic cases cover invalid output, interrupted and timed-out commands, probes, descendants, cleanup failures and uncertain process identity. Teardown signals only fakes whose identity it can prove.

- **Verify** runs the tests on Linux Node 24 after package smoke. It exercises all helpers with empty stores and 10 KiB inputs, the viewer with 100 documents and one-document peer sync with workspace verification. On failure it attempts to upload the three smoke directories’ JSON and JSONL reports. Fixture roots and credential files remain excluded. If no report exists, use the job log.
- **Resource report** builds on Node 24 and tests and measures separately on Node 20 and 24. Harness or workflow changes trigger one CLI sample each at 0 and 100 records. The recorded commit is the tested GitHub merge. Use the Actions run for the PR head. Manual dispatch requests two samples across all workloads. Timing data carries no thresholds.
- The resource workflow always attempts to upload `artifacts/resources/`, including partial reports. Missing files fail the upload. After success the job downloads by upload ID with read-only Actions access. Only an initial API 404 is retried, up to four attempts in a three-minute step. Storage receives no GitHub token and further redirects are rejected. The job checks the digest before extraction, compares downloaded bytes with the originals and verifies the report.

### Verifying reports

Both live and offline checks validate per-operation counters. The report verifier checks revision, runtime, sample counts, behavior, resource counters, summary and cleanup. It rejects parser candidates and pairs each export with its exact logical disk total, including the manifest. Allocated size varies by filesystem.

- Choose `pull_request` for the 0/100 CLI report, `workflow_dispatch` for the two-sample full report or `peer-smoke` for one-document sync. Other targeted profiles rely on the runner’s live checks.
- `--workspace` checks the exact Node, CLI and parse5 versions, runtime, lockfile, harness, dist and bundle fingerprints, and every command against the current workspace and fixture selection.
- Omit the flag to read a historical report. Offline checks require one recorded runtime and checkout prefix without accessing those paths. They cannot establish the original executables’ identities.
- Workspace verification requires version 3. Both v2 and v3 require peer deadlines and history readiness. Only CLI and full reports with the 9394bb0 runner fingerprint can be unversioned. For transitional unversioned reports with a framed digest, use the verifier at the measured revision.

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

`signature_pairs.py` reverses variant order on alternate blocks. With three variants it rotates the middle position after each forward/reverse pair. Use `--pairs 6` to cover every order once per runtime. Historical R8 kept keys in the middle for all five blocks.

The driver verifies the two spawn controls, setup and measured child against the plan and fixture root. Only the measured child's stdout supplies observations. The driver writes `commands.jsonl` and `pairs-summary.json`. Take the median of each operation's within-block `cpu_ratio` values from `paired` for comparisons with the parent and `paired_vs_keys` for full versus keys. Use `--variants parent,keys,candidate` for both.

Collection and aggregation check the reported mode against the selected build, signature counters, cache usage, memory, I/O, no-op traffic and worker closure. Each isolated snapshot, list, get and churn read must attempt one verification per record. Cold snapshots and freshly signed churn records must invoke native verification for every record. Worker activity can vary with the pass duration.

On INT, TERM or HUP the pairing driver forwards cancellation to the active runner and waits for its supervised cleanup. It records the runner's actual exit status, stops admitting blocks and reports an incomplete comparison even if the final runner exited successfully during cancellation.

```sh
python3 scripts/bench/signature_pairs.py --parent-dist "$PARENT_DIST" --parent-ref "$PARENT_SHA" \
  --candidate-dist "$CANDIDATE_DIST" --candidate-ref "$CANDIDATE_SHA" --node "$NODE20" --node "$NODE24" \
  --cells 100:10240 --variants parent,keys,candidate --pairs 6 --out "$OUT"
```
