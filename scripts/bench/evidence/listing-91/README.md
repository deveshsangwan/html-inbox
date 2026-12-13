# Ordinary listing bounds, issue #91

> Historical record for parent `610c931`, reviewed revision `427942f` and formatting follow-up `52cdb70`. Its status lines describe that state. For the integrated head, see [the 15 November integration receipt](integration-2026-11-15.md) and the dated follow-ups in [reviews.md](reviews.md). No measurement here was taken on a later head.

Immediate parent: `610c931b7b22920cce59cf03e49c0de15ebaf2a2` on `perf/89-bench`, Node >=20 release line. No inherited benchmark or compatibility policy changes.

## Decision and scope

Primary decision metric: peak process RSS of ordinary metadata listing at 5,000 records, with exact output and safety behavior preserved. Record elapsed time and CPU tradeoffs at 100/1,000/5,000 records, for one direct list, four simultaneous lists across backend instances, and four simultaneous production viewer HTTP index requests. Compare the unbounded parent with fixed loops at 8 and 32, sharing the same respective aggregate limit across instances. No runtime-upgrade speedup claims.

The change affects ordinary `LocalDocumentBackend.listDocuments`. Managed dispatch and the read-only `LocalDocumentSource` remain unchanged. It retains validation, hardening, corruption warnings and stable createdAt sorting. Concurrent warning arrival order was already nondeterministic under the parent's Promise.all; warning contents and valid record order are preserved.

Each listing creates up to eight workers. A FIFO shared by backend instances in the same loaded module admits at most eight active metadata reads. Each read can have two file-hardening operations in flight, for a total of at most sixteen. Storage preparation, enrollment checks, directory enumeration, direct metadata lookups and managed or read-only source operations are outside the limit.

The first rejection observed by a listing worker wins. A failed file-hardening call drains its sibling before the worker sees that rejection. In the meantime another worker can start a record or report its own error first. Once a worker observes a fatal error, the listing stops starting records and drains admitted work. Skipped records receive no permission repair and produce no warnings during that listing. The unbounded parent continued hardening other records in the background after rejecting. Workers already queued take their turn, return their permits and exit. This can delay rejection behind other listings. Keeping that handoff preserves FIFO order and one release per acquired permit.

Ordinary `getDocumentMetadata` and `getDocument` bypass the listing permits but share the same file hardening. When one file operation fails, these direct lookups also wait for its sibling to settle before reporting the outcome. That can delay a failure compared with the unbounded parent. In both paths, neither operation can outlive `hardenDocument`. The listing-specific reason is to prevent early reuse of a permit.

A client disconnect does not cancel an ordinary listing. There is no filesystem deadline. A stalled read can hold a permit across homes, and eight stalled reads can block further admissions. Releasing a permit while its filesystem work is still running would break the bound.

With R simultaneous listings, there are at most 8R workers including those waiting for permits. Directory entries, indexed metadata results, sorting/filtering arrays and HTTP rendering/response strings remain O(N) per request, or O(NR) across concurrent requests. For comparable record sizes, those allocations scale with both library size and request count. The finite measurements establish no total memory ceiling. Criterion three of [#91](https://github.com/deveshsangwan/html-inbox/issues/91) remains open. The existing backend reads each metadata file in full before validation, so unusually large metadata files can still consume large buffers within those eight slots; no new byte limit is imposed. No result cache, persistent worker, service or general concurrency framework was added.

## Reproduce

The current behavior probe resolves the fixture to an absolute path and verifies that each symlink reaches the intended existing target. It explicitly sets and verifies starting modes of 0755 for the good record directory and 0644 for both files, even under umask 0077. It checks for 0700 and 0600 immediately after listing. Earlier archived probes recorded final modes only, so their logs alone cannot distinguish repair from restrictive creation modes.

The recorded builds used Node 24.19.0 and pnpm 11.7.0 with the frozen lockfile. Measured runtimes were Node 20.20.2 and 24.19.0. Use Linux, Python 3, Node 24 on PATH, the installed lockfile dependencies and a checkout containing Git object `610c931`. Choose a new ext4 output directory outside `packages/cli`, off tmpfs. From the repository root, with the current runner and either source limit, run

```sh
python3 scripts/bench/listing.py --base 610c931b7b22920cce59cf03e49c0de15ebaf2a2 --out artifacts/listing-final --node20 /absolute/node20 --node24 /absolute/node24 --samples 3
```

The runner verifies both executable majors and checks every sample against the detected version. Before compilation it rejects Git-reported changes to CLI source, build configuration, lockfile and workload inputs. It records the checkout revision and the runner’s own SHA-256 separately, allowing use of the current driver with the historical production tree.

The current runner copies the checkout's CLI sources and build configuration into a temporary directory under `--out`. The required `--base <commit>` selects only the baseline `backend.ts`. The command above pins the historical parent. For a new comparison, supply the exact current stack parent. The runner prints and records its full commit ID. Check that pin before interpreting a comparison. The other two variants set the copied candidate's single `LISTING_READ_LIMIT` declaration to 8 and 32. The installed `tsc-rs -p tsconfig.json` builds each from an empty output tree. The runner keeps completed builds as `dist-base`, `dist-8` and `dist-32` alongside their logs. It seeds synthetic fixtures using the isolated 32-reader build, as in the recorded run. The output root provides a CommonJS package boundary and a `node_modules` link to this checkout for compilation and execution, even outside the repository. Keep the checkout and its frozen dependencies available while using the builds. No step writes the checkout’s backend or uses its maintained `dist`.

The runner requires three different compiled backends and identical paths and hashes for every other JavaScript file. It stops before seeding if another module changed. The behavior probe also checks this isolation when reading a saved manifest.

To repeat the historical production comparison, start with a disposable checkout of `427942f` and its frozen dependencies. Copy the current `scripts/bench/listing.py` into that checkout at the same relative path. The runner locates the repository from its own file location, so invoking a copy in another tree would use that other tree’s inputs. Run the command above from the disposable checkout with the explicit historical baseline. Keep its original workload and CLI files. A run on a later checkout uses that checkout's other modules, tests and workloads for every variant. Such a run cannot reconstruct the earlier whole builds or establish that the recorded results apply to the newer head.

One test artifact differs even at `427942f`. The [archived final manifests](final/environment.json) record the same earlier `backend-listing.test.js` in all three variants (SHA-256 `1c44aff3c243d6d099eafab4a1df1c7a8ae3a1881f338331ea5367584e14e21d`). It had three tests and a 32-read ceiling. The [reviewed source](https://github.com/deveshsangwan/html-inbox/blob/427942f72a2f7187d6840d7d058357d32e0a51df/packages/cli/src/backend-listing.test.ts) checks eight and adds the removed-record case. The separate [Node 20](checks/check-targeted-20.log.gz) and [Node 24](checks/check-targeted-24.log.gz) qualification logs include that fourth test. The measurement workload never loads the test module. The selected production backend source and compiled JavaScript match the measured hashes.

The companion accepts no real library. It strips inherited runtime configuration for fixtures and measurements, runs builds, seeds and samples sequentially with a 180-second deadline per invocation, and closes each production HTTP server. Temporary build and fixture directories are cleaned up on success, exceptions and Python keyboard interrupts. Abrupt termination or host failure can leave temporary directories under `--out`. Use a fresh output path for a retry.

The historical runner replaced the checkout's backend during compilation, restored it in `finally` and left the 32-reader build in the checkout's `dist`. A failure writing `environment.json` could also have left fixtures behind. Both recorded runs report successful fixture cleanup. The isolation changes postdate the recorded samples and runner fingerprints.

This host uses ext4 on `/dev/nvme0n1p2`; `/tmp` is tmpfs and was not used for these listing fixtures. Fixtures contain distinct IDs/titles and 10 KiB bodies, with tied createdAt timestamps. The benchmark checks the resulting order, which here also matches ascending ID order. The current [listing regression](../../../../packages/cli/src/backend-listing.test.ts) distinguishes stable ties from ID sorting by supplying an interleaved enumeration and delaying the first tied read. Files are initially written with private permissions. OS caches are uncontrolled and warm after fixture construction and one direct list per child; HTTP cases also warm one request. No cold-cache or physical disk traffic result is claimed.

Three fresh child samples per variant/runtime/count/mode rotate base/8/32, 8/32/base, 32/base/8. Direct timings include production listing; HTTP timings include in-process clients/server, rendering and transfer. Assertions run after the measured operation. Peak RSS is the process high-water mark, including startup, warmup, client/server and completed operation, not an operation-only resident delta. Process CPU is cumulative user+system CPU; operation CPU excludes startup/warmup. Driver wall time also includes child startup, behavior checks and server close. No p95 is inferred from three samples.

Each direct result equals independently constructed full metadata, including order. Each HTTP response equals a warmed full production response, and SHA-256 response hashes must match across every variant and both runtimes. For direct modes the recorded `output_hash` hashes the companion's own expected metadata, so its equality across variants is guaranteed; the real check is the `deepEqual` against that metadata. The historical `environment.json` field `candidate_diff` captured unstaged changes to the backend. In the archived final run the working tree already contained the 32-reader candidate, so its diff is `4215125..04ec2b4`. Use each build’s `source_sha256` to identify the variant measured. No warning is permitted for valid fixtures. Separate regression tests cover corruption, missing HTML/records, metadata and directory symlinks, unsafe entry names, permission hardening, injected EACCES propagation, aggregate active reads and sibling drain on chmod failure. Existing read-only source and managed-reader tests qualify unchanged dispatch/safety behavior.

`environment.json` records actual filesystem/kernel, runtime/build identifiers, backend source hashes and SHA-256 of all compiled JS files. `samples.jsonl.gz` preserves every raw command/result, sample and stdout/stderr. `cleanup.json` records fixture removal. Results are warm filesystem comparisons, not device measurements.

## Attempts and limitations

The preliminary run is retained separately. It measured the first worker-loop candidate before the failed-hardening sibling-drain fix and explicit first-error preservation while draining workers. Process CPU reporting was added while that preliminary run was active, so earlier preliminary rows lack this field. Do not use it as final-head evidence. No preliminary sample failed. The final repeat uses fixed source and workload files for all samples.

The workloads measure in-process listing. Full builds and package smoke tests separately qualify the bundle. A total memory budget needs a separate design for request admission, streaming or API changes. That work lies outside this PR's bounded metadata component and remains open under #91. Hardware and cache conditions can change the best limit.

## Selected setting and result

Use up to eight workers per listing and eight metadata slots shared by instances of the same loaded backend module. Primary memory gains repeat beyond the sample spread on both runtimes. Compared with 32, 8 reduces single-list and large HTTP peak RSS while retaining most throughput gains. This is a memory-first choice, not a claim that 8 is always faster. The production source SHA-256 is `a71a57af866018854f56434c893f783a8c48dc752e6fa87a006a839eb66795aa`, identical to the final measured 8-reader build.

At 5,000 records, median parent → selected candidate:

| Node | Operation | RSS MiB, delta | Elapsed ms, delta | Process CPU ms, delta |
|---|---|---|---|---|
| v20.20.2 | direct1 | 226.9 → 74.7, -152.2 (-67.1%) | 595.6 → 541.1, -54.5 (-9.1%) | 2923.7 → 2413.2, -510.5 (-17.5%) |
| v20.20.2 | direct4 | 515.2 → 95.7, -419.5 (-81.4%) | 2569.7 → 2226.5, -343.2 (-13.4%) | 7228.7 → 5570.1, -1658.7 (-22.9%) |
| v20.20.2 | http4 | 1018.0 → 408.1, -609.8 (-59.9%) | 4508.3 → 4289.0, -219.4 (-4.9%) | 11042.7 → 9613.5, -1429.2 (-12.9%) |
| v24.19.0 | direct1 | 258.0 → 86.4, -171.6 (-66.5%) | 515.2 → 504.0, -11.2 (-2.2%) | 2487.5 → 2210.6, -276.9 (-11.1%) |
| v24.19.0 | direct4 | 549.4 → 104.2, -445.2 (-81.0%) | 2387.4 → 2061.9, -325.5 (-13.6%) | 6441.6 → 5576.9, -864.7 (-13.4%) |
| v24.19.0 | http4 | 1045.6 → 409.4, -636.2 (-60.8%) | 4013.9 → 3796.9, -217.0 (-5.4%) | 9979.4 → 8858.1, -1121.3 (-11.2%) |

The final 5,000-record direct-list RSS ranges do not overlap the parent ranges. Single-list Node 24 elapsed ranges overlap; its 2.2% median reduction is not a reliable speedup claim. Four-list elapsed improves by 13.4%/13.6% on Node 20/24. HTTP elapsed improves by 4.9%/5.4% in medians, but some ranges overlap. CPU and the large memory reduction support the decision without relying on those small latency changes.

At 5,000 records, 8 versus 32 has 15.2%/14.1% less single-list RSS on Node 20/24, at 7.3%/0.4% more elapsed time. Four-list elapsed is 8.5%/3.8% higher for 8; process CPU is 1.5%/6.3% higher. HTTP RSS is 36.8%/29.2% lower for 8; HTTP elapsed is 4.4% higher on Node 20 and 4.8% lower on Node 24. See [all medians and ranges](results.md) and [machine-readable summary](summary.json) rather than extrapolating these three-sample comparisons.

Small-workload regressions are disclosed: Node 20 at 100 records HTTP peak RSS rises from 112.2 to 114.1 MiB, and Node 24 at 100 records cumulative HTTP CPU rises from 423.1 to 445.2 ms. Single-list elapsed at 100 records on Node 24 rises from 13.6 to 14.4 ms; at 1,000 records on Node 20 it rises from 111.8 to 113.6 ms. The latter elapsed ranges overlap. Returned results and HTTP response allocations remain outside the read cap and still contribute to peak RSS. The companion records only process-wide high-water RSS, with no per-allocation breakdown, so no constant-RSS guarantee is claimed. Eight slots can stagger request completions and rendering allocations differently from 32, so their HTTP RSS difference includes scheduling and GC effects rather than only metadata buffers.

Both preliminary and final samples have zero failures. Both fixture trees were removed. No measurement job overlapped a suite or another local measurement in this issue slot. Runtime comparisons are separated in every table. Full source/bundle verification results are recorded alongside the evidence after qualification.

`direct4` and `http4` elapsed values are batch completion times for four simultaneous requests, not per-request percentile distributions. The HTTP companion uses the production index handler with the backend, loopback ephemeral ports and control-server lifecycle, without preferences or deletion capabilities. This keeps the complete HTML deterministic across processes. It does not measure viewer service startup, preference-file I/O or mutation controls.

For an exact adversarial before/after comparison after the listing runner, use the compiled artifacts it saved:

```sh
/absolute/node20 scripts/bench/listing-behavior.cjs "$PWD/artifacts/listing-behavior-20" "$PWD/artifacts/listing-final/dist-base" "$PWD/artifacts/listing-final/dist-8" "$PWD/artifacts/listing-final/dist-32"
/absolute/node24 scripts/bench/listing-behavior.cjs "$PWD/artifacts/listing-behavior-24" "$PWD/artifacts/listing-final/dist-base" "$PWD/artifacts/listing-final/dist-8" "$PWD/artifacts/listing-final/dist-32"
```

Before creating a fixture, the companion requires the three variant directories from one run in base, 8, 32 order. It checks for distinct `backend.js` hashes and matches each complete JavaScript inventory against `environment.json`. Use trusted local output. The manifest detects accidental substitutions and does not authenticate a build. It refuses an existing fixture path, compares full returned metadata, sorted exact warning strings, hardened modes and injected EACCES propagation across the same three production builds, and removes its fixture tree. Warning arrival order is deliberately ignored because the parent made it nondeterministic. The current companion also checks that the missing, traversal and permission probes add no diagnostics. The historical companion saved the six listing warnings before comparing them. The archived probes injected EACCES through `getDocumentMetadata`. The current probe uses a separate single-record home and checks that `getDocumentMetadata`, `getDocument` and `listDocuments` each propagate the injected error object. Failing directory hardening before the sibling operations start avoids leaving other record reads running on the unbounded parent.


## Verification

Frozen install, typecheck and build passed. The selected source and compiled backend hashes match the final measured 8-reader artifacts. [Fingerprints](fingerprints.json) also identify both runtime binaries, the companion scripts and the packaged bundle.

All 17 recorded commands exited 0; see [exact commands and durations](checks.jsonl) and compressed raw logs in `checks/`.

- Node 20.20.2: 37 targeted tests; full suite 1,328 passed, two skipped; harness/skills 161 passed, two skipped; browser 73 passed, one skipped; installed-package smoke passed.
- Node 24.19.0: 37 targeted tests; full suite 1,327 passed, three skipped; harness/skills 161 passed, two skipped; browser 73 passed, one skipped; installed-package smoke passed.
- Benchmark cleanup, website checks and pinned published skill-fallback smoke passed.
- Exact adversarial comparison passed for parent/8/32 on both runtimes, including full diagnostic strings within each runtime. Both owned behavior fixture trees were removed.

Existing skips include the optional old `b843e126` CLI not supplied, Windows-only taskkill coverage, live CDN checks not enabled, and Node 24.19.0's native generated IPv6 SAN rejection. No test was weakened or skipped for this change. macOS/Windows and final-head CI still require the PR matrix; local evidence is Linux only. Reviews and root verification are separate gates and are not claimed by these test results.

Resource CPU and high-water RSS are sampled in the child after the measured operation and result assertions, before output hashing/serialization and server close. They cover startup, warmup and the operation through that point, rather than exited-process wait4 accounting. Driver wall time includes the entire child lifecycle. No whole-process-tree, physical-I/O or cold-cache claim is made.

Evidence packaging initially asserted 18 check rows, but the command manifest contains 17 successful checks. That archival assertion failed before copying logs, and was corrected to 17. No test or measurement failed, and no production code changed in this correction.

## Reviews

Both requested independent reviews completed on `427942f72a2f7187d6840d7d058357d32e0a51df` with no material blocker. See [verdicts, coverage limitations and every finding disposition](reviews.md). The follow-up changes only helper/test formatting and this documentation; production source is byte-identical to the measured/reviewed eight-reader build. Original fingerprints remain historical; [post-review fingerprints](post-review-fingerprints.json) identify the formatted companions. Root audit and final-head CI are pending; the PR stays draft.
