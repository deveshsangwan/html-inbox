# Viewer lifecycle qualification

PR120 exposes the existing viewer shutdown completion to its owner. Browser fixtures close the browser, plain HTTP servers and owned viewer before removing their temporary root. The original qualification covers the reader-facing server API, process identity checks and admitted-mutation ordering. The integrated checks below cover the revised startup lock rollback.

## Acquisition ordering on Linux

The shared fixture and the document isolation caller now register one setup promise before creating the temporary directory. Teardown fences further launches, waits for outstanding acquisitions and disposes late handles. A rejected acquisition keeps its cause and fixture directory. Playwright context and page operations run after acquisition so closing the browser can interrupt them.

The negative control used the tests from `b0851fc47fb01494144a37939bf0e22687cc344a` with only `scripts/browser-fixtures.mjs` taken from `075cf84fa1959afbb27565f4048b025031415466`. Node 24.19.0 ran the following command.

```sh
node --test --test-reporter=tap --test-name-pattern='teardown joins a pending' scripts/viewer-fixture-browser.test.mjs
```

All six cases failed with exit 1 and zero cancellations. The old helper attempted root removal with two live viewer listeners or a pending static listen, advanced to context creation after a late browser launch, and lost evidence on launch rejection.

At `329a90be1120a1cfc9d9b90d3866283fb4adc59d`, Node 24.19.0 typecheck and build passed with tsc-rs 0.7.0. Node 20.20.2 and 24.19.0 each passed 82 focused tests. The full Node 24 browser run passed 95 and skipped one. Both runs joined their children and left empty temporary directories. The following commands reproduce the candidate checks with frozen dependencies and Playwright Chromium available. Run the focused line on each runtime after the Node 24 build.

```sh
node node_modules/tsc-rs/bin/tsc-rs -p packages/cli/tsconfig.json --noEmit
node node_modules/tsc-rs/bin/tsc-rs -p packages/cli/tsconfig.json
node --test --test-reporter=tap scripts/viewer-fixture-browser.test.mjs scripts/document-isolation-browser.test.mjs packages/cli/dist/viewer-owned-lifecycle.test.js packages/cli/dist/sync-maintenance.test.js packages/cli/dist/hub-http.test.js
node scripts/run-browser-tests.mjs
```

## Integrated qualification

The ordinary merge at `b7f89aa1a6f9c2482cca5fd2b5c0837721203591` included PR114 at `55b492f476e4674049218ca4b563ef2ec53faf02`. The same Node 24 typecheck, build and full browser commands above exited 0. The browser suite passed 96 and skipped the opt-in live CDN check. The expanded focused command below exited 0 with 119 passes on each runtime. It adds shutdown, mutation, ownership, startup race, Tailscale and hub browser coverage, including teardown during a pending isolation browser launch without an abort.

```sh
node --test --test-reporter=tap scripts/viewer-fixture-browser.test.mjs scripts/document-isolation-browser.test.mjs packages/cli/dist/viewer-mutation-shutdown.test.js packages/cli/dist/viewer-shutdown.test.js packages/cli/dist/viewer-startup-races.test.js packages/cli/dist/viewer-tailscale-lifecycle.test.js packages/cli/dist/viewer-record-shutdown-race.test.js scripts/hub-browser.test.mjs packages/cli/dist/viewer-owned-lifecycle.test.js packages/cli/dist/sync-maintenance.test.js packages/cli/dist/hub-http.test.js
```

The outer inventory check exited 1 after all five commands passed. The Linux subreaper joined all children without forced termination. No fixture root remained. One 262,144-byte Chromium temporary file remained in the private run directory. A separate cleanup command moved that file to private evidence, verified an empty temporary directory and exited 0. The original receipt is preserved.

| Private evidence | SHA-256 |
| --- | --- |
| Original run receipt | `9c87a078df2e1a363ce8fceb45a58e4c56eb6f09e920981d162f35a721def6dd` |
| Retained Chromium file | `8a39d2abd3999ab73c34db2476849cddf303ce389b35826850f9a700589b4a90` |
| Separate cleanup receipt | `c4e116243fc427792e73e7f62497695a9071ac89ea3fd19e99e195f7859f30b4` |

## Finalization and rollback qualification

The finalization child now holds the real viewer await until delivery confirmation. This replaces a detached loop that could keep polling if viewer startup rejected. On marker observation failure, the parent prints only the selected phases, launch-relative and commit-relative milliseconds, and child exit state. It preserves the original error. A late marker, missing confirmation or failed viewer startup can each prevent observation by the parent deadline.

Three controls ran on disposable copies of `08e340f8832ecd32f4c5ae046995e2e07fcb113f`. Each selected test failed once, with no cancellations.

- Restoring the `e02be01` viewer made the readiness interruption test report the cleanup failure in place of the interruption.
- Removing the setup join made the isolation test observe closed listeners while the browser launch was still held.
- Changing only the parent's marker lookup path produced the original marker timeout even though the child recorded confirmation and rename. This checks diagnostic visibility without changing a deadline.

The first concurrent Linux run exited 1. Two transport cases passed. Three CLI finalization cases failed cleanup because the audit runner waited until the tests exited to reap adopted children. Exited processes were still visible as zombies to the fixture. A fourth case, status without a signal, timed out at launch +5,038 ms. Its commit was at +931 ms, viewer readiness at +2,386 ms, and no confirmation phase had been observed. The run joined all descendants on exit. Five TLS directories were preserved privately and the temporary inventory cleared. Original receipt SHA-256 `83f4c67948721b9c57621f9dd0280a4008c931b6df519570956ed0fb7614272d`.

On `613235603f44a45887721d4ae261d83dc6ff472f`, the corrected runner reaped adopted children during execution. Typecheck and build passed. Each runtime passed the 121 focused tests and six selected finalization and transport tests below. The two selected files ran sequentially. The full Node 24 browser suite passed 97 with one opt-in skip. The marker control produced the expected failure with confirmation at +1,693 ms, rename at +1,694 ms and observation timeout at +5,010 ms. Cleanup succeeded. The wrapper exited 0 with all descendants joined, no forced termination and an empty temporary directory. Receipt SHA-256 `36119d5084cee2166a06f96413cfdd8572a6e6064399dd8a580e448bcc0df428`.

```sh
node --test --test-concurrency=1 --test-reporter=tap --test-name-pattern='^actual confirmed CLI (viewer|status) finalization|^receiver worker handles a (truncated|malformed) genuine history error' packages/cli/dist/sync-finalization-lifecycle.test.js packages/cli/dist/sync-transport-lifecycle.test.js
```

At that pin, [Ubuntu Node 20](https://github.com/deveshsangwan/html-inbox/actions/runs/48967074563/job/150609195699) and [Ubuntu Node 24](https://github.com/deveshsangwan/html-inbox/actions/runs/48967074563/job/150609195697) passed TAP 128–131 and 136–138 under normal hosted source sharding, including all three post-custody HTTPS controls. The [Windows Node 24 source job](https://github.com/deveshsangwan/html-inbox/actions/runs/48967074563/job/150609195672) failed TAP 74 with EPERM during the document-to-trash rename by independent deleters. The next section records a controlled comparison of overlapping inspection and the subsequent native checks.

## Shared Windows deletion correction

Commit `83af5130ea2f0ddb54472686ed6100c07e603683` moves Windows document scans and metadata opens inside the existing per-document lock. It compares the selected directory's device and inode across the wait and still checks the document snapshot and storage identity before rename. The replacement test copies identical bytes into a new directory while lock acquisition is pending. A separate injected EPERM checks a single rename attempt and the original error.

The coordinator compared the old and revised policies on Linux at `460c6a2` using the same worker input blobs as `6132356`. Selecting the Windows branches in the worker and test guard exposed two scans and one metadata open by a contender while rename was gated. The revised branch observed zero of each. Both Node 20.20.2 and 24.19.0 passed ten selected checks in that simulation and all 74 deletion tests on native Linux. The first window was blocked before execution. The admitted comparison exited 0. Patch SHA-256 `16acbb482a3b537d64c19c3256d06a75980b6014ded12849d7dfb0bd9aab5a95`, log SHA-256 `041db54637eb18c81d8d3ddf6ff167eaa702a3294d843293d71be4785fe52fa2`.

The comparison establishes the overlap. The handle responsible for either historical Windows rename failure remains unknown. The native Windows checks include the gated contender, directory replacement, single-attempt EPERM and four independent child processes.

## Integrated viewer and deletion checks

The tested draft at `72ef4621acea03204d5166651fdcc82594aa90d4` includes PR #114 at `7e07aae939d55fa624bc36df0d7a01a03ec13b87`. Startup now tracks attempted lock release directly, reports uncertain rollback without assuming a journal exists and distinguishes owner close from native reader close in the log.

All nine commands exited 0 on Linux at this exact commit. Node 24.19.0 ran typecheck, build and the full browser suite (97 passed, one opt-in CDN skip). Node 20.20.2 and 24.19.0 each passed both deletion suites (74), the expanded lifecycle selection above (121) and the following finalization and transport selection (9). The two files used Node's default concurrency and included all three real post-custody HTTPS checks.

```sh
node --test --test-reporter=tap packages/cli/dist/document-deletion.test.js packages/cli/dist/document-deletion-worker.test.js
node --test --test-reporter=tap --test-name-pattern='^actual confirmed CLI (viewer|status) finalization|^real post-custody HTTPS completion|^receiver worker handles a (truncated|malformed) genuine history error' packages/cli/dist/sync-finalization-lifecycle.test.js packages/cli/dist/sync-transport-lifecycle.test.js
```

All descendants joined. The runner forced no termination. The receipt includes adopted processes with nonzero and signal exit statuses whose individual causes were not traced. The inventory wrapper exited 1 for one 262,144-byte Chromium temporary file. Separate preservation exited 0, moved that file to private evidence and confirmed empty temporary inventory. No test was repeated.

| Evidence | SHA-256 |
| --- | --- |
| Original receipt | `78411059abe6c17a1b480ddf516329cedb852ac3b40c0ac4fb9f193e25fb64f3` |
| Retained Chromium file | `8a39d2abd3999ab73c34db2476849cddf303ce389b35826850f9a700589b4a90` |
| Separate cleanup receipt | `2c8312f792a864d7a78deac6c006b2ffe2b4abb1050c9d659241eff917814a7a` |

[Hosted verification at 72ef462](https://github.com/deveshsangwan/html-inbox/actions/runs/48971840610) used merge `3869d6a` over `7e07aae`. [Windows source](https://github.com/deveshsangwan/html-inbox/actions/runs/48971840610/job/150624193422) passed 432 with 870 skipped. TAP 74 (four independent children), 132 (gated contender), 136 (directory replacement) and 142 (single-attempt EPERM) all ran and passed. [Windows browser](https://github.com/deveshsangwan/html-inbox/actions/runs/48971840610/job/150624193114) passed 95 with three skips. The full log included 98 owner-close entries and three intentional shutdown error injections. There was no EPERM or ERR_NO_BUFFER_SPACE. These results leave the historical cause unresolved.

[Ubuntu Node 24 shard 1/2](https://github.com/deveshsangwan/html-inbox/actions/runs/48971840610/job/150624193353) failed TAP 495 waiting for fresh revision 2 custody after credential rotation. The retry cleared the block. Three attempts subsequently reported `verified-transport-failed`, with zero revision 2 receiver receipts. The job reaped 23 children, verified six runtime PIDs absent, rebound six ports and removed the root. The four finalization and three real HTTPS cases passed. Verify reported the aggregate failure only. The underlying transport cause remains unknown.

The [readiness merge at `858017f`](https://github.com/deveshsangwan/html-inbox/commit/858017fa7b7a3c333ad98b78d482556a60e47cc6) brings in #114 at `cba620ede911ed5592a4de13a2be0ed5c84935e1`. Only benchmark scripts and workflows changed. The product and lifecycle inputs are identical to the preceding Linux test revision. [Normal CI at 858017f](https://github.com/deveshsangwan/html-inbox/actions/runs/48972452495) passed all 16 Actions jobs on merge `e2da004`. CodeRabbit passed and Macroscope skipped. [Ubuntu 24](https://github.com/deveshsangwan/html-inbox/actions/runs/48972452495/job/150626142621) passed the credential rotation case at TAP 495. The preceding timeout remains unexplained. [Windows source](https://github.com/deveshsangwan/html-inbox/actions/runs/48972452495/job/150626142573) passed all four deletion controls. [Windows browser](https://github.com/deveshsangwan/html-inbox/actions/runs/48972452495/job/150626142556) reported only the three intentional shutdown failure injections.

## Compound deletion failures and child teardown

At `462af1b977e00250db0fd3fec06329af712ce282`, a failure before quarantine keeps its message, error kind and code when releasing the lock also fails. The existing worker protocol carries the release error in the cause field, with a separate message limit. The public IPC tests inject a primary message longer than 2,048 characters and check that an identity conflict stays distinct from an ordinary error and from committed cleanup failure. The four-child test joins all workers before reporting errors.

Two admission attempts exited 75 and 143 before test execution. The supervised run used a disposable archive of the candidate. Its Node 24.19.0 control build used the worker from `858017f` and replaced the test join with the former immediate `Promise.all`. The first command below exited 1 with three failures and zero cancellations. The held-sibling check observed early settlement, the ordinary IPC case received EIO instead of EPERM and the identity case lost its error kind. The Windows-only metadata inspection case skipped on Linux.

After restoring both candidate files byte for byte, the Node 24 typecheck and build above exited 0. The last two commands each exited 0 on Node 20.20.2 and 24.19.0. Each runtime passed 85 deletion and viewer tests with the one Windows-only skip, plus the selected credential rotation test. Each credential fixture reaped 23 children, verified six absent runtime PIDs, rebound six ports and removed its root. The supervised run exited 0 with all descendants joined, no forced termination and empty temporary inventory.

```sh
node --test --test-reporter=tap --test-name-pattern='^a failed deletion waits|^public deletion preserves both failures' packages/cli/dist/document-deletion-worker.test.js
node --test --test-reporter=tap packages/cli/dist/document-deletion.test.js packages/cli/dist/document-deletion-worker.test.js packages/cli/dist/viewer-document-deletion.test.js
node --test --test-reporter=tap --test-name-pattern='^explicit retry resolves a rotated route' packages/cli/dist/sync-worker-credentials.test.js
```

| Evidence | SHA-256 |
| --- | --- |
| Runner | `387944fd2b779370498d80781f6bf3e91dbb54c827a7fced4f6c62d6d10fa2a0` |
| Negative control log | `1e6e1a1f9b6ea23541e15b1e638911d3469803868427bdb65686d82dd8542349` |
| Run receipt | `5be2334d8e3cf3abc843362607280f11528f7ccd64c41f37cf947cfcd9ab56cf` |

[Hosted verification at 4b8da36](https://github.com/deveshsangwan/html-inbox/actions/runs/48974609328) passed all 16 Actions jobs on merge `3464462`. [Windows source](https://github.com/deveshsangwan/html-inbox/actions/runs/48974609328/job/150632985739) passed 436 tests, including TAP 74–78 for four-child coordination, the held sibling and all three compound failure cases. The Windows-only inspection case ran. The gated overlap, directory replacement and single-attempt EPERM checks passed at TAP 136, 140 and 146. [Windows browser](https://github.com/deveshsangwan/html-inbox/actions/runs/48974609328/job/150632985732) passed 95 with three skips and only the three intentional shutdown errors.

## Denied rename and failed cleanup

At `8bad8db68d8535b9a3f7aa48648b6215454d6fd5`, the worker preserves a denied rename after verifying storage even if another deleter has removed the document since unlock. A failed lock payload write and a failed purge each retain a subsequent unlock failure. After commit, the existing bounded IPC chain carries the cleanup error and committed metadata, the purge error, then the release error. Nested primary context is included in the bounded message, so very long messages can still truncate it. The in-process diagnostic keeps the primary stack.

In a disposable archive of that revision, replacing only the worker with `4b8da36` and building on Node 24.19.0 made all four selected controls fail with no cancellations. The old worker returned EIO instead of EPERM for a failed lock write, omitted the nested identity detail, lost the unlock cause after purge failure and returned a missing-document result after the sibling committed.

```sh
node --test --test-reporter=tap --test-name-pattern='^rename EPERM survives|^a failed purge and unlock|^public deletion preserves both failures across IPC during (lock-write|nested-identity)-and-unlock' packages/cli/dist/document-deletion-worker.test.js packages/cli/dist/document-deletion.test.js
```

After byte-for-byte restoration of the candidate worker, Node 24 typecheck and build passed. The three-suite deletion command in the previous section passed 89 tests on each of Node 20.20.2 and 24.19.0, with one Windows-only skip. The outer waiting terminal exited 143 while queued. The same supervised session continued, entered the serial gate once, and exited 0. All descendants joined, with no forced termination and empty temporary inventory.

| Evidence | SHA-256 |
| --- | --- |
| Runner | `6cbfd867d8df439f919d3b4a04567a59d7cda22501c634623c8f3db2a759b3cb` |
| Negative control log | `68cca2cd0776a444edabefb21f11a31c44f38d2b302fae1ade07d122eb8e62ba` |
| Run receipt | `62312e37c47e812c8f7298bfc13dbbb2e99d3e05c4a475fcaf35725cc1a01099` |

The ordinary merge at `649859ad491d8c74d574c164ace83ba92c6ad532` brought in PR114 at `4fdaeddee62734362e791b4682b74b31693cdff9`. Only benchmark files and the Verify workflow changed. The tested product and deletion test inputs are identical to `8bad8db`.

[Hosted verification at cb61617](https://github.com/deveshsangwan/html-inbox/actions/runs/48976401258) passed all 16 Actions jobs including [Verify](https://github.com/deveshsangwan/html-inbox/actions/runs/48976401258/job/150640713752). [Windows source](https://github.com/deveshsangwan/html-inbox/actions/runs/48976401258/job/150638756648) passed 440 tests, including TAP 74–80, 85, 139, 143, 149 and 150. [Windows browser](https://github.com/deveshsangwan/html-inbox/actions/runs/48976401258/job/150638756497) passed 95 with three skips and only intentional shutdown errors.

## Lock acquisition and release checks

The worker now reports a failed identity check during unlock and leaves the lock untouched. It preserves a lock payload write error when closing the descriptor also fails. A failed rename can reconcile with a missing source only for ENOENT. Lock acquisition returns absence explicitly, and only EEXIST from the exclusive open signals contention.

Each Linux control used the candidate tests and the preceding worker in a disposable build. The commands below used Node 24.19.0 and TAP. Both exited 1 with no cancellations.

- `5382b47396eda7be18aeca6bafecb28ba206d0c5` against `cb61617` reproduced five failures. The prior worker swallowed one-shot unlock identity errors before and after commit, lost a lock write error during close and returned absence for EACCES and EBUSY after a sibling committed.
- `e0714a9aea38e6b1d2415c03f149f13ba280cd7b` against `5382b47` reproduced both missing rejections after a sibling committed during failed lock creation. The worker test file had zero matching cases and TAP counted that file as one pass.

```sh
node --test --test-reporter=tap --test-name-pattern='^rename (EACCES|EBUSY) is reconciled|^an unverifiable unlock|^a lock write failure survives' packages/cli/dist/document-deletion-worker.test.js packages/cli/dist/document-deletion.test.js
node --test --test-reporter=tap --test-name-pattern='^lock payload (EIO|EEXIST) survives' packages/cli/dist/document-deletion-worker.test.js packages/cli/dist/document-deletion.test.js
```

After restoring each candidate worker byte for byte, Node 24 typecheck and build passed. The three-suite deletion command above passed 95 tests on `5382b47` and 97 on `e0714a9` on both Node 20.20.2 and 24.19.0. Each skipped the Windows-only inspection case. The first waiting terminal exited 143 while queued. The supervised session continued and entered once. Both supervised runs exited 0 with all children joined, no forced termination and empty temporary inventories.

| Candidate | Negative control SHA-256 | Run receipt SHA-256 |
| --- | --- | --- |
| `5382b47` | `b9ad639ab6052e6807ad67fda0c150f15339184ddc544d19a51d54b9ee9a3d22` | `28250b559376c71786de28e6ae442217eb8f044f0e977c3cd88fd6bc24853b6b` |
| `e0714a9` | `149b6d9a8f80af3536a1b344955015a929da8466217a1ed791e5705f83adca60` | `2f583c9b9c7c45db28adb7be98d0e14f8e510b8a91f9bda14260c7d2ef9491d4` |

The ordinary merge at `66c41f69c56f354bc4b32972ec4f19bdc96cde94` included PR114 at `ddf7b79ae71f08f530d8be35c736e0296485662a`. Its changes are confined to the benchmark directory. The tested product and test inputs match `e0714a9`.

## Foreground record observation

[PR113 macOS Node 20 job 150656058646](https://github.com/deveshsangwan/html-inbox/pull/113/checks?check_run_id=150656058646) recorded one successful hardlink guard and a successful second stop, followed by foreground exit 1 at TAP 557. The preserved job log has SHA-256 `5bc4e40227eae4b9fa04788d493083326380f1918eddc1e436177b7fc059876c`. It omits foreground stderr. The actual native failure remains unexplained.

The observer test, fixture and CLI entry matched PR113 at `6474b896cc09b03eae3257082fbe6efe6d8ed71a` before this test change. The foreground viewer publishes readiness before the CLI finishes its own status read. Both tests at `add7e3dca26c79c7cc17286daa1a002615b401e8` require the loopback listening prefix from the fixture's existing stderr buffer and an independent running status with the correct PID. The 8-second readiness and 30-second test limits, hardlink, privacy, stop, foreground exit and listener assertions are unchanged. New failure diagnostics expose only three booleans.

In the disposable Linux build, a gate armed before viewer startup held the foreground CLI immediately before the final status read. The old test released the gate after creating the alias. The candidate released it when the readiness predicate first rejected a running status without the listening message. Only the fixture-owned child received the signal. A separate missing-marker control injected a private stderr canary. No gate or canary ships in the CLI.

Node 20.20.2 reproduced exit 1 at the old final assertion, after the foreground private-file failure, strict alias checks and successful second stop. Both gated candidate cases passed. Removing the marker made readiness time out as intended with `listening=false`, `privateFileGuard=true`, `shutdownFailed=false` and no canary. On restored input, Node 24 typecheck and build passed, and both runtimes passed all 37 viewer checks. The waiting terminal exited 143 in the queue. The same supervised run later exited 1 because the runner immediately signalled two adopted children during drain. The original receipt did not identify their commands. The runner reaped all children, and the temporary inventory was empty.

| Observer evidence | SHA-256 |
| --- | --- |
| Old guard | `33eb7c4aca221911d88e3976774062977cb34bc877f58457311252d08026df90` |
| Both revised cases | `01ebb35aafeb62d5fec71f831d7a2675a0775858da9279b06658b0c766f762d1` |
| Missing marker | `d72040ae7de86d9dd1586bf02e20c8d57e681c176378bc672a722a6fe8baced8` |
| Original supervisory result | `6e415e8a38994c92519ff8d4b6ea3e895a49020011a7c82d66c8e41ea7ff54cc` |

## Managed reader navigation

The `4f1a7f4` merge of PR114 at `3a0fa96` changed only benchmark files. In [Ubuntu Node 24 Browser](https://github.com/deveshsangwan/html-inbox/actions/runs/48982854834/job/150659673504), the managed source test saw zero rows instead of three immediately after Back to inbox following revocation. The backend variant passed, and both fixtures reported cleanup. [Verify](https://github.com/deveshsangwan/html-inbox/actions/runs/48982854834/job/150662556059) only aggregated that failure. The job log, SHA-256 `f246582a59a1837ec6ca31166d0ba0627634221b21cbd579f7e9d3b0b88836fd`, does not establish the navigation state or response status.

Commit `02807b509ca3d0d08377b3e989ea701927b89f28` applies only [PR81's reader test change](https://github.com/deveshsangwan/html-inbox/commit/8d97237d58d46f07586202159e53d949fe8d3c74). Both variants require the exact root URL and visible search box after every return. The three-row count, detached identity, search and isolation assertions stay strict.

The integrated Linux run used a bounded grace period before forced cleanup. Node 24.19.0 typecheck and build passed. The six viewer suites passed all 37 tests on each runtime. Both managed variants passed on Node 20.20.2 and in the full Node 24 browser suite (97 passed, one opt-in skip).

```sh
node --test --test-reporter=tap packages/cli/dist/viewer-{record-observation,owned-lifecycle,mutation-shutdown,record-shutdown-race,shutdown,lifecycle}.test.js
node --test --test-reporter=tap scripts/sync-reader-browser.test.mjs
node scripts/run-browser-tests.mjs
```

All six commands exited zero. The runner reaped all children and sent no forced signals. Ten adopted browser children had raw wait status 15 (SIGTERM). The wrapper exited 1 for one zero-byte Chromium temporary file. A separate cleanup moved it into private evidence storage and confirmed an empty temporary directory. Original receipt SHA-256 `8b5ff8c0848cd2236d76ab81f8d06d51224b444ec80ba7d685373f92b977510c`, cleanup SHA-256 `a5cb8d7bca64eca231bb90440c5cb90780ff7481faccce7b0a45bdb51a2b8fb9`.

The `06465fc` merge incorporated PR114 at `75b89136347093481a190b946cf02acb9bf5d355`. Only benchmark files and the Verify workflow changed from the tested `02807b5`.

## Storage revalidation after a denial

[Hosted run 48988404803](https://github.com/deveshsangwan/html-inbox/actions/runs/48988404803) passed all 16 Actions jobs for `3708468` on `75b8913`. [Windows](https://github.com/deveshsangwan/html-inbox/actions/runs/48988404803/job/150677108535) passed 448 source tests including the four workers and inspection-and-unlock. [macOS](https://github.com/deveshsangwan/html-inbox/actions/runs/48988404803/job/150677108534) passed both foreground cases. Ubuntu [Node 20](https://github.com/deveshsangwan/html-inbox/actions/runs/48988404803/job/150677108804) and [Node 24](https://github.com/deveshsangwan/html-inbox/actions/runs/48988404803/job/150677108511) passed the deletion and finalization cases. Both [Node 20](https://github.com/deveshsangwan/html-inbox/actions/runs/48988404803/job/150677108538) and [Node 24](https://github.com/deveshsangwan/html-inbox/actions/runs/48988404803/job/150677108518) passed the truncated and malformed transport cases.

The new public worker controls inject a persistent identity read failure during lock payload failure or after successful unlock following a denied rename. With the `3708468` worker on Node 24 the first cause was EIO instead of EPERM in both cases. The ordinary denial passed. Exit 1, two failures, one pass, no cancellations.

On `ba8c3aa2408b10ca98d7440ed36ac67e533799f1`, failed storage revalidation preserves the outer identity conflict (HTTP 409), the original denial and any release failure within two IPC cause levels. Messages are bounded at 2,048 characters. Deeper details may be omitted. A successful check leaves an ordinary denial unclassified as a conflict (HTTP 500). The same candidate forwards synchronous throws from the delayed test listener to its existing startup error handler.

```sh
node --test --test-reporter=tap --test-name-pattern='^public deletion preserves the denial across storage revalidation' packages/cli/dist/document-deletion-worker.test.js
node --test --test-reporter=tap packages/cli/dist/document-deletion-worker.test.js packages/cli/dist/document-deletion.test.js packages/cli/dist/viewer-document-deletion.test.js
node --test --test-reporter=tap scripts/viewer-fixture-browser.test.mjs
```

The first command used the prior worker in a disposable build. After byte-for-byte restoration, Node 24 typecheck and build passed. The other commands passed 100 deletion/viewer tests with one Windows-only skip and 18 fixture tests on each of Node 20.20.2 and 24.19.0. The waiting terminal disconnected with exit 143 before admission. The original supervised run entered once and exited 0 with all children joined, no forced termination and empty temporary inventory. Negative log SHA-256 `103b18d6dce1a1b7df28acb88630f896ad236dd700c2e69beefd0c0f996ebec7`, receipt SHA-256 `2fbca84416e4590ac3a00fa4806122d2c29ece39a3c4db7a561492df85bfeccc`.

PR114 at `32bbbf2` was included before these checks. The subsequent `b345300` merge of `62cece1` changed only benchmark Python files and documentation. All product and test inputs above match the tested source.

## Persistent identity loss at unlock and Windows file IDs

[Run 48993698736](https://github.com/deveshsangwan/html-inbox/actions/runs/48993698736) passed all 16 jobs at `4839723` over `62cece1`. [Windows source](https://github.com/deveshsangwan/html-inbox/actions/runs/48993698736/job/150693846512) passed 451 tests including inspection-and-unlock and the three revalidation controls. Those controls did not cover persistent identity loss beginning before unlock or distinct directory IDs that round to the same number.

`5297209` retains the failed release through the single read-only storage recheck. Persistent identity loss yields HTTP 409 with denial and failed release beneath it. If the recheck succeeds, a failed release still propagates even when a missing source would otherwise yield HTTP 404. Neither unlock nor rename is retried.

`cf62cb65bd54af3cf210345ad479e63edeb0e016` compares Windows directory device and inode as local bigints before lock acquisition, after acquisition and before rename. The regression replaces a real directory and simulates file IDs 2⁵³ and 2⁵³ + 1. The wire format, POSIX selection order and other filesystem checks are unchanged.

With the `4839723` worker, Node 24 failed the new identity classification assertion while the missing-source control passed. Selecting the Windows branches on Linux, the old worker missed the expected replacement rejection on Node 20.20.2 and 24.19.0. These are controlled failures, not an attribution of native EPERM.

```sh
node --test --test-reporter=tap --test-name-pattern='rename-before-unlock|missing-before-unlock' packages/cli/dist/document-deletion-worker.test.js
node --test --test-reporter=tap --test-name-pattern='^Windows preserves a replacement' packages/cli/dist/document-deletion.test.js
```

Node 24 typecheck and build passed. Each runtime passed 12 selected Windows-branch checks on Linux. After restoring the original candidate build byte for byte, the three-suite deletion command above passed 102 tests per runtime with two Windows-only skips. Supervised exit 0, no forced signals, all children joined and temporary inventory empty.

| Evidence | SHA-256 |
| --- | --- |
| Persistent failure control | `74274ff673fe941210279af52fdcd2cfb5d5e8fa4d127576fa57acd78195d317` |
| Colliding IDs on Node 20 | `799f18f33f75126485c17c0424a15a37ed1e2ba7352bd2eabe533f817921bb13` |
| Colliding IDs on Node 24 | `ddb214723ba6056ec06fc440332cd4a30f6006465c078338246f2ef971627b84` |
| Supervised receipt | `2f03746199b7f5ed75e265d4d37c525f14ac674cf49c95da32c471e28c832d75` |

## Review boundaries

- A signal during startup lock release can finish rollback after the lock has been released. The startup call rejects and joins that shutdown. A competing startup still has to establish that it can replace the viewer record. The release-failure test throws after releasing the real lock. In that window a concurrent `ensureViewer` could see a healthy viewer just before rollback stops it. A stranded lock remains outside this test's coverage.
- A Windows deletion contender still checks directory identity with `lstat` and checks for disappearance while waiting. The controlled comparison counts directory enumeration and metadata opens only. Other readers do not acquire this deletion lock.
- Fixture teardown waits for acquisition to settle. A permanently hung operation can keep the hook pending. An acquisition rejection conservatively retains its directory even if the other resources close cleanly. The shutdown log distinguishes owner-initiated and native reader close.
- The earlier `329a90b` runner recorded joined children without counting forced termination. The `b7f89aa` runner recorded an empty forced-termination list.
- [Ubuntu Node 20 shard 1/2 at e02be01](https://github.com/deveshsangwan/html-inbox/actions/runs/48961735013/job/150592272349) timed out observing the viewer finalization marker. The parent budget begins after launch, while the child's 5,000 ms foreground budget starts at durable commit. The marker requires real viewer readiness, a confirmed delivery lookup, and marker publication. The failing log leaves the missing or delayed step unresolved.

## Historical evidence

- The [original ordering regression and candidate qualification](https://github.com/deveshsangwan/html-inbox/blob/075cf84fa1959afbb27565f4048b025031415466/artifacts/shared-viewer-lifecycle/qualification.md) document the first red and green. The [complete archive](https://github.com/deveshsangwan/html-inbox/tree/075cf84fa1959afbb27565f4048b025031415466/artifacts/shared-viewer-lifecycle) contains all 131 historical files, including raw log archives, checksums, runners and independent review dispositions.
- At implementation `742870fd1e7bb9c30d868632814c8e9aacf66a3f`, the [first attempt](https://github.com/deveshsangwan/html-inbox/tree/3a0af75adb08d8870b02e2569f624a8bcc84028b/artifacts/shared-viewer-lifecycle/round3/742870f-run1-inconclusive) was inconclusive. The [qualified rerun](https://github.com/deveshsangwan/html-inbox/tree/3a0af75adb08d8870b02e2569f624a8bcc84028b/artifacts/shared-viewer-lifecycle/round3/742870f-qualified) passed 95 lifecycle/browser and 85 ownership checks per runtime on Node 20.20.2 and 24.19.0. The full Node 24 browser suite passed 87 and skipped one opt-in test.
- The [macOS Node 20 transport failure on 3a0af75](https://github.com/deveshsangwan/html-inbox/actions/runs/45236870673/job/137910789836) observed a pending route at the strict upstream confirmation assertion. The [diagnostic successor on 075cf84](https://github.com/deveshsangwan/html-inbox/actions/runs/45238844899/job/137917706006) passed both the truncated and malformed genuine-history tests without emitting the diagnostic. The earlier pending result and the historical Windows EPERM remain unexplained.
