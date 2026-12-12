# Resource measurements

This prerequisite for #89 changes no production behavior and claims no speedup. Use Linux 5.3 or newer, Python 3.9 or newer (for `pidfd_open`) and OpenSSL. Build tools use Node 24; select the measured runtime separately with `--node`. Engine requirements stay unchanged.

The [qualification index](evidence/README.md) links the [complete Node 20 and 24 reports](evidence/bc5ffe0/README.md) and their reproduction commands.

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

`--sizes` accepts comma-separated 10240,1048576,9437184. CLI/viewer/managed/sync use the first size; parser uses all sizes and both dense-element/text shapes. `--counts` accepts 0,100,1000,5000,10000. Sync also accepts 1 for a quick transfer, no-op and repair check. The runner refuses record workloads whose largest count times the first size exceeds 1 GiB of fixture bodies, because peer and managed runs build every input in memory first. Combinations above 100 records or 10 KiB have not been qualified. Large managed/sync runs preserve current durability and can be expensive, and each peer pass has a fixed 300-second reconciliation deadline. `--timeout` sets the per-child deadline, up to 3600 seconds, and also bounds metadata probes. There are no timing assertions.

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

Only CLI commands run the release bundle. The viewer, worker, parser, managed storage and sync helpers load compiled JavaScript from `packages/cli/dist`. Every seeded, worker and peer document has an equal-size body carrying its own label, so byte checks also verify which document was returned.

* CLI measures the release bundle. Version checks the exact package version and list checks every fixture ID and all its seeded metadata. Export checks the root index, ownership marker and inbox index that every export writes, the canonical 128-bit base64url capability, manifest schema and timestamp, snapshot hash, file sizes and hashes, shell and copy files, assets, and each body against its source, then reports logical/allocated output file size. The ownership marker must be a regular file in a real directory, declare schema 1 and match the returned UUIDv4. Each sample exports to a fresh destination.
* Viewer runs the production HTTP server on ephemeral loopback. Index requests check HTTP status. After timing, the helper parses the HTML and verifies the complete set of document links or the empty heading. Content requests rotate through the documents. The helper constructs the expected bytes before timing and compares them after reading the response and stopping the counters. For each count, `viewer/first-index` records the first request and `viewer/index` covers the requested number of subsequent requests. Nonempty fixtures also record `viewer/first-content` and `viewer/content` separately. Index timing includes the client, server and response decoding. First index timing also includes any lazy initialization of Node’s fetch client. The first content request follows the first index request on the same server. Client and server share a process, so CPU/RSS include both. Idle uses a one-second window, not a long-term idle guarantee.
* Worker runs the production owned runtime with synthetic documents and zero routes. Setup starts with an empty run history. Timing begins after the first successful run is visible under the store mutation lock. Its persisted timestamp appears in every window. The worker's pass observer counts passes during one-second windows. A window containing a later pass gets the `worker/maintenance` label, and its commit must finish before the next window. Normal timer reads remain part of idle CPU. A pass starting between observations is attributed to the next window. Its maintenance label protects the idle samples, but the window may capture only part of that pass. A later wake can begin its lifecycle read before the pass event, so that read may fall in the preceding idle window. The whole-process row includes setup and teardown.
* Managed storage measures enrollment, serial durable publications and snapshot/status reads, then checks every document's title and bytes. It creates no receiver and no TLS credentials.
* Peer sync runs production reconciliation and ingestion over authenticated loopback TLS. Every sample has fresh sender/receiver stores; source setup is labelled `peer/source-*`, separate from the managed workload. Initial transfer, no-op reconciliation and missing-body repair have separate samples. Each records the API deadline in `deadlineMs` and must make at least one wire request with no rejections and positive request and response bytes. Each outbound pass must report `historyReady: true` after manifest activation, even when no bodies transfer. Receiver body counts must match the requested transfers. Request bytes must cover the uncompressed bodies sent by the current protocol. After each pass, outside the timed interval, the receiver must hold exactly the sender's canonical identities with matching body and metadata hashes, one committed receipt per identity on the configured route revision with the receiver identity, storage incarnation and state fingerprint, and each document's own bytes. The sender must persist identical receipts and confirmed outbox entries with matching fingerprints, receiver storage incarnation and receipt disposition. The repair target is chosen from the state verified after the no-op pass. Each sample's sender and receiver stores are deleted after verification, outside timing, so disk use does not grow with the sample count; managed runs delete their store the same way. Commit counters count `ledger-renamed`; wire counters count server request/response payload bytes, excluding TLS/IP framing. CPU includes both in-process peers. These measure actual sync rather than prototype estimates.

Process rows for managed and sync cover the whole helper process: TLS setup, store creation and the per-document verification above, which reparses the ledger for each document and grows faster than linearly with record count. Compare production work with the nested operation samples, not these process totals.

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

SIGINT, SIGTERM and SIGHUP set a flag and wake the runner. A pending signal takes precedence over a simultaneous exit. Repeated signals allow cleanup to finish. After cleanup the runner decides the outcome once, before writing the receipts. A signal received by then means exit 128 plus the signal number, including when a workload also failed. Any workload or cleanup failure yields a nonzero exit. SIGKILL of the runner or host failure prevents cleanup. In that case remove the recorded fixture directory, including its temporary TLS credentials.

### Tests and hosted reports

`pnpm test:bench` drives the public runner with synthetic Node executables. It covers a successful run, a failed behavior check, an export missing each required file, an unlaunchable Node, a hanging probe with a descendant, a signal sent by a workload with and without a simultaneous workload failure, a fixture root that cannot be removed, a nonzero exit, a timed-out group ignoring SIGTERM, SIGINT/SIGTERM/SIGHUP to the runner and a descendant outliving a successful leader. Test teardown kills only recorded fakes whose identity it can prove, and fails explicitly when a fake's owner cannot be observed; its classification branches have their own deterministic tests. The runner fingerprints a built CLI and the peer tests import its compiled ledger and identity functions. Verifier tests use the archived 9394bb0 and bc5ffe0 reports and change individual fields to exercise failure detection.

Linux Node 24 Verify runs the harness tests after package smoke. It also checks all real helpers with empty stores and 10 KiB inputs, then checks the viewer with 100 documents and sync with one document. These correctness and cleanup checks write to separate runner temporary directories. If the smoke step fails, Verify attempts to upload the JSON and JSONL reports produced so far. This excludes fixture roots and credential files. A failure before report creation leaves only the job log. The separate resource workflow builds on Node 24, then runs helper tests and measures on Node 20 and 24 independently. Changes to the harness or its workflow trigger one CLI sample at each of 0 and 100 records per runtime. Manual dispatch requests two samples across all workloads once the workflow is available on the default branch. The PR report identifies the tested GitHub merge commit in `environment.json`. Use the associated Actions run to identify the PR head. Timing values are report-only.

The workflow always attempts to upload `artifacts/resources/`, including partial reports after a failed measurement. Missing files fail the upload. An early build or preflight failure may produce no report. On success the job requests the ZIP by upload ID using read-only Actions access. Only a 404 from the initial API request is retried, with at most four attempts and a three-minute step limit. The storage request carries no GitHub token and rejects further redirects. The job checks the upload digest before extraction, compares the downloaded files with the originals, and checks revision, runtime, sample counts, behavior, resource counters, summary and cleanup. The verifier rejects parser candidates and uses `--workspace` to recompute the runtime, lockfile, harness, dist and bundle fingerprints from the job’s own checkout. It also checks the CLI version and every process command against the workspace, fixture path and requested profile. Omit this flag when inspecting historical reports on a different build. Offline verification checks all arguments against one recorded runtime and checkout prefix without accessing those paths. It cannot establish the identity of the original executables. Both modes recompute the snapshot hash and pair each export with its logical disk total, including the manifest’s own serialized bytes. Allocated size varies by filesystem. The runner and report verifier share checks for per-operation resource counters. Version 2 reports require the peer deadline and history readiness fields. Offline verification accepts unversioned CLI and full reports only with the 9394bb0 runner fingerprint. The one-document peer profile requires a versioned report. For transitional reports with a framed digest but no report version, use the verifier at their measured revision. These checks impose no timing thresholds.

The hosted full baseline remains a follow-up for the default-branch forward port. Run the manual workflow there and check both downloaded reports before treating full hosted coverage as established. To check the same report format locally after a clean build, run the following with Node 20 or 24 on PATH.

```sh
python3 scripts/bench/run.py baseline --samples 2 --timeout 1800 --out artifacts/bench/full
python3 scripts/bench/verify_report.py artifacts/bench/full "$(git rev-parse HEAD)" "$(node -p 'process.versions.node.split(".")[0]')" workflow_dispatch --workspace
```

Commit concise evidence under `scripts/bench/evidence/`; CI uploads full raw results. Performance PRs should include exact commands, revisions, spread, behavior and cleanup outcomes. Keep runtime-upgrade effects separate from source changes. This suite's acceptance is reproducibility and cleanup, not a runtime gain. Compare each workload against itself across revisions.
