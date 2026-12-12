# Viewer lifecycle qualification

PR120 exposes the existing viewer shutdown completion to its owner. Browser fixtures close the browser, plain HTTP servers and owned viewer before removing their temporary root. The reader-facing server API, process identity checks, startup lock rollback and admitted-mutation ordering are covered by the original qualification.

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

At that pin, [Ubuntu Node 20](https://github.com/deveshsangwan/html-inbox/actions/runs/48967074563/job/150609195699) and [Ubuntu Node 24](https://github.com/deveshsangwan/html-inbox/actions/runs/48967074563/job/150609195697) passed TAP 128–131 and 136–138 under normal hosted source sharding, including all three post-custody HTTPS controls. The [Windows Node 24 source job](https://github.com/deveshsangwan/html-inbox/actions/runs/48967074563/job/150609195672) failed TAP 74 with EPERM during the document-to-trash rename by independent deleters. That failure is under separate investigation.

## Shared Windows deletion correction

Commit `83af5130ea2f0ddb54472686ed6100c07e603683` moves Windows document scans and metadata opens inside the existing per-document lock. It compares the selected directory's device and inode across the wait and still checks the document snapshot and storage identity before rename. The replacement test copies identical bytes into a new directory while lock acquisition is pending. A separate injected EPERM checks a single rename attempt and the original error.

The coordinator compared the old and revised policies on Linux at `460c6a2` using the same worker input blobs as `6132356`. Selecting the Windows branches in the worker and test guard exposed two scans and one metadata open by a contender while rename was gated. The revised branch observed zero of each. Both Node 20.20.2 and 24.19.0 passed ten selected checks in that simulation and all 74 deletion tests on native Linux. The first window was blocked before execution. The admitted comparison exited 0. Patch SHA-256 `16acbb482a3b537d64c19c3256d06a75980b6014ded12849d7dfb0bd9aab5a95`, log SHA-256 `041db54637eb18c81d8d3ddf6ff167eaa702a3294d843293d71be4785fe52fa2`.

The comparison establishes the overlap. The handle responsible for either historical Windows rename failure remains unknown. The native Windows checks include the gated contender, directory replacement, single-attempt EPERM and four independent child processes.

## Review boundaries

- A signal during startup lock release can finish rollback after the lock has been released. The startup call rejects and joins that shutdown. A competing startup still has to establish that it can replace the viewer record. The release-failure test throws after releasing the real lock, so a stranded lock remains outside its coverage.
- Fixture teardown waits for acquisition to settle. A permanently hung operation can keep the hook pending. An acquisition rejection conservatively retains its directory even if the other resources close cleanly. The shutdown log distinguishes owner-initiated and native reader close.
- The earlier `329a90b` runner recorded joined children without counting forced termination. The `b7f89aa` runner recorded an empty forced-termination list.
- [Ubuntu Node 20 shard 1/2 at e02be01](https://github.com/deveshsangwan/html-inbox/actions/runs/48961735013/job/150592272349) timed out observing the viewer finalization marker. The parent budget begins after launch, while the child's 5,000 ms foreground budget starts at durable commit. The marker requires real viewer readiness, a confirmed delivery lookup, and marker publication. The failing log leaves the missing or delayed step unresolved.

## Historical evidence

- The [original ordering regression and candidate qualification](https://github.com/deveshsangwan/html-inbox/blob/075cf84fa1959afbb27565f4048b025031415466/artifacts/shared-viewer-lifecycle/qualification.md) document the first red and green. The [complete archive](https://github.com/deveshsangwan/html-inbox/tree/075cf84fa1959afbb27565f4048b025031415466/artifacts/shared-viewer-lifecycle) contains all 131 historical files, including raw log archives, checksums, runners and independent review dispositions.
- At implementation `742870fd1e7bb9c30d868632814c8e9aacf66a3f`, the [first attempt](https://github.com/deveshsangwan/html-inbox/tree/3a0af75adb08d8870b02e2569f624a8bcc84028b/artifacts/shared-viewer-lifecycle/round3/742870f-run1-inconclusive) was inconclusive. The [qualified rerun](https://github.com/deveshsangwan/html-inbox/tree/3a0af75adb08d8870b02e2569f624a8bcc84028b/artifacts/shared-viewer-lifecycle/round3/742870f-qualified) passed 95 lifecycle/browser and 85 ownership checks per runtime on Node 20.20.2 and 24.19.0. The full Node 24 browser suite passed 87 and skipped one opt-in test.
- The [macOS Node 20 transport failure on 3a0af75](https://github.com/deveshsangwan/html-inbox/actions/runs/45236870673/job/137910789836) observed a pending route at the strict upstream confirmation assertion. The [diagnostic successor on 075cf84](https://github.com/deveshsangwan/html-inbox/actions/runs/45238844899/job/137917706006) passed both the truncated and malformed genuine-history tests without emitting the diagnostic. The earlier pending result and the historical Windows EPERM remain unexplained.
