# Independent reviews and disposition

Both fresh reviews inspected the same frozen commit `427942f72a2f7187d6840d7d058357d32e0a51df` against immediate parent `610c931b7b22920cce59cf03e49c0de15ebaf2a2`. Both briefs supplied the complete issue, contract, diff, raw evidence paths and full rubric, and requested independent functionality, quality and performance-evidence verdicts. Spec/standards labels set emphasis without narrowing scope. Neither reviewer mutated files or ran heavy work.

| Reviewer | Functionality | Quality | Performance evidence | Material blockers |
|---|---|---|---|---|
| Codex gpt-6.1-sol, reasoningEffort high | PASS | PASS | PASS within documented scope | None |
| Claude Code claude-sonnet-5-5, effort medium | No blocker found | No blocking breach; low findings below | Valid with documented caveats | None |

Sol independently recomputed every min/median/max for all 54 groups from 162 final raw samples; checked output hashes, exact adversarial equivalence, all 196 compiled-file hashes per variant, runtime/script fingerprints, selected-eight source/compiled correspondence and the 17 successful check logs. Sonnet checked the selected source/compiled hashes and summarized results, and explicitly did not independently decompress raw samples/check logs or rerun them. The latter is a review limitation, not a claim of duplicate raw-data verification.

## Standards axis

1. **Low, compact helper layout, `backend-listing.test.ts:15`, `listing.cjs:14`, `listing.py:22`. Accepted in part.** Expanded the fixture fields and result literal, and separated setup, build, measurement, error and recording steps with semantic paragraphs. The post-review changes in those three files alter whitespace only. Declined extracting more functions solely to shorten this scoped companion; its build/run/cleanup phases are already separated, and no new reusable boundary is needed.
2. **Low, index claim before slot acquisition, `backend.ts:127`. Rejected as a standards breach or defect.** A worker claims its unique index synchronously before yielding, then waits for admission. The index is claimed, not lost. After a fatal error the listing returns no partial result, so abandoned claims cannot omit a successful record. Acquisition stays outside the try/finally so an unacquired slot cannot be released. Existing guards express the behavior; no production comment or mechanism was added.
3. **Low heuristic, move global limit into another module, `backend.ts:18`. Rejected.** The state belongs to this one ordinary-listing operation and must be shared across backend instances. A separate module would retain the same global state while adding an interface and file. The user requested a local implementation without a concurrency framework. Filesystem mocks test externally visible aggregate reads and failures rather than exposing private semaphore internals.
4. **Suggestion, combine `hasFailed` and `firstError`, `backend.ts:123`. Rejected.** JavaScript permits throwing undefined. The boolean intentionally distinguishes no failure from an undefined rejection and preserves that exact thrown value. A wrapper could encode the same distinction, but does not fix a defect or simplify this loop enough to justify churn.
5. **Suggestion, indexed null array/filter, `backend.ts:121`. No change requested or needed.** The reviewer explicitly considered this acceptable. Indexed slots retain stable tie order; result memory scaling is documented.
6. **Suggestion, remove 32-reader reproduction/source patching, `listing.py:36`. Rejected; interruption limitation accepted.** Reproducing both parameters against the pinned parent is an explicit requirement. Removing this companion would make the decision harder to reproduce. The narrow runner restores source in finally, creates no checkout and never changes the parent branch. SIGKILL/host failure can bypass finally, so repeat it only from a clean committed worktree. If interrupted that way, inspect the source diff and restore `packages/cli/src/backend.ts` from that pinned commit before continuing. The raw measured artifacts remain intact. No general runner abstraction was introduced.

## Spec axis

Sol reported no material findings and one optional test suggestion at `backend-listing.test.ts:28`: combine a failing listing with another listing's queued workers and distinguish sibling errors. **Deferred as optional coverage, not an observed defect.** Existing tests cover shared admission across three instances, fatal-error draining, permission propagation, recovery after failure and held hardening siblings. Inspection establishes FIFO slot transfer and per-list failure state; the reviewer found no defect. The combined scenario would add useful protection but is not needed to resolve a correctness finding. No additional test/build or review was started while another issue owns the heavy-work slot.

## Post-review verification and remaining gates

The formatting follow-up leaves production `backend.ts` byte-identical to the reviewed/measured eight-reader source. Non-whitespace content of all three formatted files is identical to the reviewed commit; Python ASTs are identical. `node --check scripts/bench/listing.cjs` and `git diff --check` pass. This is not a new implementation or material fix, so no extra review or sustained measurement was requested.

`fingerprints.json` identifies the measured/reviewed versions. `post-review-fingerprints.json` identifies the three formatted files. Historical raw data and manifests were not rewritten. The recorded full suites ran on the frozen review revision; final-head CI must qualify this formatting/documentation follow-up. No local heavy work ran after the slot release.

Root audit and required final-head CI remain separate gates. PR #116 remains draft. No merge, watch, release or publication was performed.

## Follow-up, 23 November 2026

Production `backend.ts` is unchanged in this follow-up. Its SHA-256 still equals the `a71a57af…` fingerprint. The text above remains the historical disposition for `427942f`. `post-review-fingerprints.json` still records the formatted `52cdb70` test file; the regression tests below supersede that file entry.

Council round 1 reviewed `3a61d7c`: Claude Opus 5.5 at high effort scored 8.0/10 and GPT-6.2 Sol at high effort scored 9.0/10. Neither found a production defect. Both reported that the first cross-listing test accepted either sibling error and left queueing and draining to scheduling. Sol reported that tie order depended on the filesystem returning records in seed order. Opus reported that the drain assertion could not fail for the failing listing, and that early rejection escaped the first test in about one run in eight. The regression tests now cover:

- **Shared bound and tie order.** Three backends list 96 records. `readdir` returns them in an explicit order that is neither ascending nor descending. The first enumerated record's read cannot finish until a later record with the same timestamp has been read by all three listings, so within every listing a later tied record completes first. Results must match the enumeration order, and aggregate active metadata reads stay between two and eight.
- **Failure across listings.** The failing listing holds all eight permits before a second listing starts, and the second listing must make no metadata read until a permit is released. One failing-listing worker finishes, claims another record and queues behind the second listing. Two distinct errors are then released in a fixed order. The failed listing must reject with the first error object and have no reads in flight at the moment it settles. The queued worker must skip its read after receiving a permit, which leaves exactly eight failing-listing reads. The second listing's home also has an explicit enumeration, and that listing must return every record in that order. Two further listings of that home then enumerate together, so their sixteen workers request permits in one turn. Exactly eight record directories may begin hardening before any is released. A leaked permit admits fewer and a permit released twice admits more.
- **November FIFO test, superseded in December.** One listing held all eight permits while two single-record listings queued in a known order. This version checked which listing settled first. The current test checks admission order directly, since completion order also depends on filesystem scheduling.
- **Thrown `undefined`.** A warning callback that throws `undefined` while a malformed record is being reported must make the listing reject with exactly `undefined`.
- **Unchanged earlier coverage:** hardening-sibling drain, corruption, missing, symlink, unsafe-entry and permission behaviour, and records removed after enumeration.

Council round 2 reviewed `0ec8db6`. GPT-6.2 Sol at high effort scored 9.0/10, again with no production defect. It found that the cross-listing test still assumed the healthy home enumerated in seed order, that the late tied read relied on timing, that the reproduction note understated checkout writes, and that the earlier note about `undefined` was too broad. For malformed JSON, a warning callback that throws `undefined` reaches the listing worker unchanged. When hardening returns `incomplete`, the callback runs inside the filesystem try block. Its thrown `undefined` then produces a `TypeError` in the catch block that reads `.code`, as on the parent. After its rate limit cleared, Claude Opus 5.5 returned 8.0/10 for this same revision and independently reproduced the tie-test flake.

Mutants of a compiled copy were each run three times on Node 24.19.0. Each of these failed at least one test every run:

- no post-acquire guard;
- keeping the last error;
- leaking a permit after failure;
- placing results in completion order;
- per-listing instead of shared permits;
- serialising whole listings;
- rejecting before workers drain;
- treating an `undefined` rejection as success;
- dropping the hardening-sibling drain.

Council round 3 reviewed `41482fb`. GPT-6.2 Sol at high effort scored 9.2/10 and Claude Opus 5.5 at high effort scored 9.0/10. Neither found a production defect. Opus found that a permit released twice on the error or skip path survived every test, because each check after a failure ran one listing at a time. It also noted that FIFO order could be tested cheaply. Sol found that the README attributed HTTP memory to allocations the companion never broke down, and that a 20 ms sleep could be a single event-loop turn. Opus noted that the direct-mode `output_hash` and `candidate_diff` look more meaningful than they are. The tests and README now cover those points.

After the round-3 fixes, mutants of a compiled copy were again each run three times on Node 24.19.0. Each of these failed at least one test every run, so no listed mutant survives:

- the mutants listed above;
- releasing a permit twice on the skip path;
- releasing a permit twice on the error path;
- serving waiters LIFO instead of FIFO.

Council round 4 reviewed `6832f50`. Claude Opus 5.5 at high effort scored 9.2/10 and GPT-6.2 Sol at high effort scored 9.1/10. Neither found a production defect. The round-4 follow-up makes these changes:

- **Failing-home enumeration.** Sol showed that the queued-worker assertion depended on the failing home's directory order. If `.staging` came ninth, a worker that ignored the failure returned at the unsafe-ID guard without a counted read. The failing home now lists a real record ninth.
- **Runner cleanup.** Sol found that `listing.py` created the fixture directory before the protected block that removes it. The environment capture now runs inside that block. A successful run is unaffected, and both recorded runs report successful cleanup. `listing.py` therefore no longer matches `post-review-fingerprints.json`; the recorded samples came from the earlier runner.
- **NCC wording.** At Sol's request, the integration receipt now says the remediation left the observed cache bytes in place, rather than that no cache was rewritten. `tool_identity_exact=false` is unchanged.
- **Timeouts and corruption cases.** Following Opus, every listing test has a timeout. The corruption test also covers a metadata ID that does not match its directory and a symlinked `index.html`.
- **README.** The README notes that a failed listing's waiting worker must still receive a permit before the listing rejects. It corrects two rounded percentages, 14.1% and 7.3%, from the raw samples.

Removing the loop’s `!hasFailed` guard preserves the output. Each worker can acquire at most one extra permit before its post-acquire check returns. This can delay rejection while other listings hold permits.

## Later qualification

Round 5 Opus scored [88cf1ac](https://github.com/deveshsangwan/html-inbox/commit/88cf1ac1e2408382c2d195a9141e48ee42620414) 9.3/10. GPT-6.2 Sol scored the same revision 9.1/10. Neither reviewer found a listing production defect. Sol verified all 54 final measurement groups and flagged gate cleanup, sibling draining on ENOENT, the archived 32-reader diff, and the extra permit wait. The warning and extra-permit qualifications above incorporate the two documentation findings.

The catalog change in [e2f99a9](https://github.com/deveshsangwan/html-inbox/commit/e2f99a93958a7434e0eac8cd594c267a2547cf32) applies to catalog JSON record reads. It compares the pathname and opened descriptor using exact BigInt device and inode values. Separate device and inode regressions demonstrate that Number conversion collapsed distinct identities in the parent. The original Windows job recorded unexpected fulfillment without recording the intercept count or identities. Its cause remains unknown. The change leaves the listing pool, other filesystem identity checks, and historical measurements outside its scope. [Original Windows job](https://github.com/deveshsangwan/html-inbox/actions/runs/45231408790/job/137891617193) · [Successor CI](https://github.com/deveshsangwan/html-inbox/actions/runs/45237889953)

## December follow-up

The FIFO test now records admission at the first directory check for each waiting record. The failure test holds all eight permits after transfer to the healthy listing. The failed listing must still be pending after all its active reads finish, until the queued worker receives a permit and exits without reading record nine. Both tests release their gates and join the listings in `finally`.

The [current reproduction instructions](README.md#reproduce) supersede the historical in-place build procedure. Compilation and seeding use private output trees. The runner rejects identical compiled backends before measuring. The historical samples, including the original 32-reader working-tree diff, retain their original fingerprints.

### December implementation review, round 1

Claude Opus 5.5 High scored [248b8f0](https://github.com/deveshsangwan/html-inbox/commit/248b8f0219711ed8c8b78022eacf8726583f1361) 8.6/10 and GPT-6.3 Astra High scored it 9.3/10. Both passed functionality, code quality and the historical evidence. The follow-up narrows the first-error description to worker observation, bounds setup waits inside test cleanup, compares all diagnostics after the adversarial probes, and checks runtime versions and input provenance. The catalog discriminator tests now have explicit deadlines.

The ordinary API keeps its FIFO handoff. Removing cancelled waiters would require a second acquisition outcome and queue ownership for each request. This change accepts the documented delay while queued workers exit. The bound covers active metadata work. Request admission, client disconnects and total response memory are outside that contract. [Issue #91](https://github.com/deveshsangwan/html-inbox/issues/91) stays open for the maintainer's acceptance decision and the 1.x forward-port.

The maintainer assigned the catalog precision repair to this PR after the Windows failure. The broader file-identity inventory is tracked separately under [#87](https://github.com/deveshsangwan/html-inbox/issues/87). Other identity comparisons need their own compatibility checks, especially where identities cross process or persistence boundaries. Integrate #116 before [#122](https://github.com/deveshsangwan/html-inbox/pull/122) so the shared ordinary listing block ships with its regressions.

### December implementation review, round 2

Claude Opus 5.5 High scored [15d6e47](https://github.com/deveshsangwan/html-inbox/commit/15d6e47edd47d0f3f3abdecb24ff16acb1fa0f1a) 9.0/10 and GPT-6.3 Astra High scored it 9.3/10. Both passed functionality, quality and the historical evidence.

The [reproduction notes](README.md#reproduce) distinguish the earlier unused test module from the reviewed source and the actual production hashes. They identify the interleaved listing regression as the proof of tie stability. The runner now accepts an explicit baseline, and the diagnostic companion rejects incomplete or duplicate builds. A subtest verifies that exactly eight permits remain available immediately after the failure. The production loop stays local to preserve the common implementation agreed with #122.

### December implementation review, round 3

Claude Opus 5.5 High and GPT-6.3 Astra High each scored [74a843d](https://github.com/deveshsangwan/html-inbox/commit/74a843d6425ab50fd95ad926fd9a3d318946ce82) 9.2/10. Both passed functionality and code quality for the assigned component and passed the historical performance evidence. [Verify](https://github.com/deveshsangwan/html-inbox/actions/runs/48966093051) and both [resource jobs](https://github.com/deveshsangwan/html-inbox/actions/runs/48966093082) succeeded.

The follow-up keeps installed dependency resolution available to external output directories, checks each compiled JavaScript inventory against the run manifest, identifies missing compiler output by variant and refuses dirty build inputs. Gate timeouts identify the stalled step. The catalog tests also accept matching device and inode values above the safe integer range on the first attempt.

The third criterion of [#91](https://github.com/deveshsangwan/html-inbox/issues/91) remains open. This component bounds active metadata work. Request admission, response writes, metadata byte budgets and disconnect cancellation need a separate design decision. The measured workloads cannot establish a total memory ceiling.

### December implementation review, round 4

Claude Opus 5.5 High scored [a54d0b0](https://github.com/deveshsangwan/html-inbox/commit/a54d0b0294095bab8944ec602e780024e26927a5) 9.3/10 and GPT-6.3 Astra High scored it 9.6/10. Both passed the component’s functionality, quality and evidence and independently verified the [December comparison](december-12/README.md). Both kept criterion three open.

The admission tests now observe entry to directory hardening on both homes, independently of which system call the storage helper makes first. The queued worker must skip hardening as well as the metadata read. The evidence includes the two inventories from the measurement window. The eight-permit limit still requires waiting for admitted operations and FIFO handoffs. Deadlines and cancellation across homes belong in the separate request-lifecycle design.

### December implementation review, round 5

Claude Opus 5.5 High scored [64c793b](https://github.com/deveshsangwan/html-inbox/commit/64c793b21402114b99139825bcec969ace92881e) 9.2/10 and GPT-6.3 Astra High scored it 9.6/10. Both passed the component’s functionality, code quality and evidence. The parent advanced during review. Integrating [cba620e](https://github.com/deveshsangwan/html-inbox/commit/cba620ede911ed5592a4de13a2be0ed5c84935e1) left production and seed logic unchanged.

The [tradeoff summary](december-12/README.md#tradeoffs) now counts all groups using unrounded medians. The [scope notes](README.md#decision-and-scope) describe sibling delay on direct lookups and permission repair after failure. The expanded comparison checks permission denial on both direct lookups and listing. The inherited incomplete-record warning callback behavior remains unchanged for compatibility. A 1.x forward-port needs to include the catalog precision fix from [e2f99a9](https://github.com/deveshsangwan/html-inbox/commit/e2f99a93958a7434e0eac8cd594c267a2547cf32) and its tests as well as the listing changes.

### December implementation review, round 6

Claude Opus 5.5 High scored [3505b32](https://github.com/deveshsangwan/html-inbox/commit/3505b329e7e7555915a9638bea70e23176b81fa6) 9.3/10 and GPT-6.3 Astra High scored it 9.6/10. Both passed functionality, quality and performance evidence for the bounded component. [Verify](https://github.com/deveshsangwan/html-inbox/actions/runs/48976119572) and both [resource jobs](https://github.com/deveshsangwan/html-inbox/actions/runs/48976119567) passed. Criterion three stays open.

The behavior probe now verifies permissive starting modes independently of umask. The [tradeoff summary](december-12/README.md#tradeoffs) distinguishes latency costs from the uncertainty of three observations. The first comparison of independent fixture runs failed on absolute paths in three symlink warnings. The follow-up substituted only the verified owned fixture prefixes and compared all fields. Within each run the full diagnostics agreed verbatim across builds.

Integrate #116 before #122 so that the tests accompany the shared code. The common hardening block retains its listing-specific comment and the exact measured source. The [scope notes](README.md#decision-and-scope) explain the general join rule for direct lookups too. For 1.x, verify that the storage and filesystem mocks still intercept the compiled calls. The current CommonJS output looks them up on each invocation. An ESM or bundled build could require different test hooks.

### December implementation review, round 7

Claude Opus 5.5 High scored [3793ca9](https://github.com/deveshsangwan/html-inbox/commit/3793ca9a8564331b7677e5cee74f17f9510625bd) 9.2/10 and GPT-6.3 Astra High scored it 9.7/10. Both passed functionality, code quality and performance evidence for the bounded component. The sibling-drain regression now covers both direct lookups alongside listing. The [reader-count decision](december-12/README.md#tradeoffs) identifies where 32 readers were competitive. The remaining request-lifecycle decision includes stalled reads, queued workers, per-request memory and disconnects.

The [Windows Source job](https://github.com/deveshsangwan/html-inbox/actions/runs/48977774820/job/150643126149) used Node 24.23.0 on merge `a7c95afc58712f3cb35711f335e5944969360331` of `3793ca9` into `4fdaedd`. These three tests ran without skips. The bounded replacement test verifies ten real replacements. Each precision test checks rejection of unequal identities and first-attempt acceptance of a matching large identity. These results do not identify the cause of the earlier Windows failure.

```text
ok 247 - catalog replacement retries stop after a bounded number of changing files
ok 248 - catalog compares the full dev before accepting an open record
ok 249 - catalog compares the full ino before accepting an open record
```

### December implementation review, round 8

Claude Opus 5.5 High scored [29ebf53](https://github.com/deveshsangwan/html-inbox/commit/29ebf53b31d9124364e1451c95ab4c33733d3a56) 9.2/10 and GPT-6.3 Astra High scored it 9.7/10. Both passed the assigned component, quality and evidence. [Windows Source](https://github.com/deveshsangwan/html-inbox/actions/runs/48984622046/job/150665131163) ran all six sibling-drain tests (TAP 6–11) and the three catalog controls (TAP 251–253) on Node 24.23.0.

The sibling tests now distinguish fulfillment from rejection before comparing results or error identity. The behavior probe verifies that all three symlinks lead to existing fixture targets even with a relative invocation. The archived probes used absolute arguments. The runner now requires an explicit baseline, superseding the historical default described in earlier rounds. This changes its fingerprint after the [December measurement](december-12/README.md). The workload and measured source remain pinned. Storage-specific latency and total request memory remain open decisions.

Keep the shared hardening block identical through #122 integration. Its comment explains the listing constraint and the [scope notes](README.md#decision-and-scope) describe the general rule. The cross-listing regression retains its explicit gates to make the sequence of permit transfers and worker failures observable.

### December implementation review, round 9

Claude Opus 5.5 High scored [17a435c](https://github.com/deveshsangwan/html-inbox/commit/17a435c85878c2c778fea915515004a5e9ba37a9) 9.3/10 and GPT-6.3 Astra High scored it 9.7/10. Both passed the component, code quality and performance evidence. [Windows Source](https://github.com/deveshsangwan/html-inbox/actions/runs/48988412218/job/150677131101) ran all six sibling-drain tests and all three catalog controls on Node 24.23.0. Both reviewers kept criterion three open.

The runner and behavior probe now reject changes in any compiled JavaScript other than `backend.js`. The recorded comparisons already satisfy this condition. The [reproduction instructions](README.md#reproduce) specify where to place the runner in a historical checkout. The shared listing implementation stays byte-identical to the measured backend and the corresponding #122 block. A later shared cleanup can revise naming and the direct-lookup comment without introducing divergent copies during integration.
