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

## Historical evidence

- The [original ordering regression and candidate qualification](https://github.com/deveshsangwan/html-inbox/blob/075cf84fa1959afbb27565f4048b025031415466/artifacts/shared-viewer-lifecycle/qualification.md) document the first red and green. The [complete archive](https://github.com/deveshsangwan/html-inbox/tree/075cf84fa1959afbb27565f4048b025031415466/artifacts/shared-viewer-lifecycle) contains all 131 historical files, including raw log archives, checksums, runners and independent review dispositions.
- At implementation `742870fd1e7bb9c30d868632814c8e9aacf66a3f`, the [first attempt](https://github.com/deveshsangwan/html-inbox/tree/3a0af75adb08d8870b02e2569f624a8bcc84028b/artifacts/shared-viewer-lifecycle/round3/742870f-run1-inconclusive) was inconclusive. The [qualified rerun](https://github.com/deveshsangwan/html-inbox/tree/3a0af75adb08d8870b02e2569f624a8bcc84028b/artifacts/shared-viewer-lifecycle/round3/742870f-qualified) passed 95 lifecycle/browser and 85 ownership checks per runtime on Node 20.20.2 and 24.19.0. The full Node 24 browser suite passed 87 and skipped one opt-in test.
- The [macOS Node 20 transport failure on 3a0af75](https://github.com/deveshsangwan/html-inbox/actions/runs/45236870673/job/137910789836) observed a pending route at the strict upstream confirmation assertion. The [diagnostic successor on 075cf84](https://github.com/deveshsangwan/html-inbox/actions/runs/45238844899/job/137917706006) passed both the truncated and malformed genuine-history tests without emitting the diagnostic. The earlier pending result and the historical Windows EPERM remain unexplained.
