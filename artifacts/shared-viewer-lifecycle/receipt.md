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

## Review boundaries

- A signal during startup lock release can finish rollback after the lock has been released. The startup call rejects and joins that shutdown. A competing startup still has to establish that it can replace the viewer record. The release-failure test throws after releasing the real lock, so a stranded lock remains outside its coverage.
- Fixture teardown waits for acquisition to settle. A permanently hung operation can keep the hook pending. An acquisition rejection conservatively retains its directory even if the other resources close cleanly. Owned close shares the native reader-close shutdown reason.
- The earlier `329a90b` runner recorded joined children without counting forced termination. The `b7f89aa` runner recorded an empty forced-termination list.
- [Ubuntu Node 20 shard 1/2 at e02be01](https://github.com/deveshsangwan/html-inbox/actions/runs/48961735013/job/150592272349) timed out observing the viewer finalization marker. The parent budget begins after launch, while the child's 5,000 ms foreground budget starts at durable commit. The marker requires real viewer readiness, a confirmed delivery lookup, and marker publication. The failing log leaves the missing or delayed step unresolved.

## Historical evidence

- The [original ordering regression and candidate qualification](https://github.com/deveshsangwan/html-inbox/blob/075cf84fa1959afbb27565f4048b025031415466/artifacts/shared-viewer-lifecycle/qualification.md) document the first red and green. The [complete archive](https://github.com/deveshsangwan/html-inbox/tree/075cf84fa1959afbb27565f4048b025031415466/artifacts/shared-viewer-lifecycle) contains all 131 historical files, including raw log archives, checksums, runners and independent review dispositions.
- At implementation `742870fd1e7bb9c30d868632814c8e9aacf66a3f`, the [first attempt](https://github.com/deveshsangwan/html-inbox/tree/3a0af75adb08d8870b02e2569f624a8bcc84028b/artifacts/shared-viewer-lifecycle/round3/742870f-run1-inconclusive) was inconclusive. The [qualified rerun](https://github.com/deveshsangwan/html-inbox/tree/3a0af75adb08d8870b02e2569f624a8bcc84028b/artifacts/shared-viewer-lifecycle/round3/742870f-qualified) passed 95 lifecycle/browser and 85 ownership checks per runtime on Node 20.20.2 and 24.19.0. The full Node 24 browser suite passed 87 and skipped one opt-in test.
- The [macOS Node 20 transport failure on 3a0af75](https://github.com/deveshsangwan/html-inbox/actions/runs/45236870673/job/137910789836) observed a pending route at the strict upstream confirmation assertion. The [diagnostic successor on 075cf84](https://github.com/deveshsangwan/html-inbox/actions/runs/45238844899/job/137917706006) passed both the truncated and malformed genuine-history tests without emitting the diagnostic. The earlier pending result and the historical Windows EPERM remain unexplained.
