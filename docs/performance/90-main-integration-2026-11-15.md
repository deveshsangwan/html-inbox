# Formatter integration with the updated compatibility parent

This receipt records the merge and focused correctness checks for [PR #115](https://github.com/deveshsangwan/html-inbox/pull/115), related to [issue #90](https://github.com/deveshsangwan/html-inbox/issues/90). The [full original receipt](https://github.com/deveshsangwan/html-inbox/blob/f30f5ceb5d64f05b72f747da70c2a3ac8c500d89/docs/performance/90-main-integration-2026-11-15.md) includes the 23 November 2026 correction.

## Source pins and resolution

The tested candidate was `6fcd5e81b7181f3fcd44102cbf78f2ee6aef7dd6` (tree `ac4012ae41a220fdf152b87707be511b0e2cadd1`). The merge had two parents.

- The formatter branch at `9f21a8dc1f1f4c7ac6e3b685e47078fbabe35cf6`.
- `release/0.7` at `c4bdc98b91acc15fa67ecf5fdc2ed754e2f090fd`. This parent included `main` at `ff0bc4cda2db35cd014c6fcd31a3ffe659b12f17` with PRs #126, #127, #125 and #128. The merge preserved the 0.6.3 metadata and 0.6.2 ownership-recovery guidance.

The only conflict was in the setup for `renderLibrary` in [viewer-render.ts](../../packages/cli/src/viewer-render.ts). The resolution kept PR #125's selected-source availability check, escaped inbox name in the empty title, publish target, document count and ARIA associations. It then created one lazy formatter closure before rendering the list. The document shell kept its own closure. Both return invalid date strings before constructing `Intl.DateTimeFormat`.

The incoming hub and filter coverage stayed unchanged, including the native GET form's `requestSubmit()` and `#inbox-filter` focus behavior. PR #115 also added a date-localization test to [viewer-browser.test.mjs](../../scripts/viewer-browser.test.mjs).

## Test coverage

The formatter construction test in [viewer-render.test.ts](../../packages/cli/src/viewer-render.test.ts) gained two cases. The first selected an empty inbox while another source was unavailable. It checked the escaped inbox name and the filter's ARIA references to the help text, document count and empty title. The second selected an unavailable inbox and checked the fallback title. Neither render constructed a formatter, even with an invalid timezone.

At `6fcd5e8`, the unit test passed `timeZone: "UTC"` directly and the browser test read dates after client-side localization. Neither could detect the static exporter dropping the UTC option. On 23 November, commit `7d4c6f3` added a test in [static-export.test.ts](../../packages/cli/src/static-export.test.ts) that exports a real snapshot under a non-UTC process timezone and checks UTC text in both the index and the document shell.

## Historical validation

On the validation host, `pnpm typecheck` and `pnpm build` passed on Node 24.19.0. On each of Node 20.20.2 and 24.19.0, 42 focused tests and 19 browser tests passed at `6fcd5e8`. Only the opt-in live CDN test was skipped on each runtime. These counts rely on host-local records and cannot be reproduced from the repository alone.

The [original benchmark](90-formatters.md) covers the earlier measured revisions. The 15 November validation included no new benchmark or independent review. The focused checks alone cannot establish a speedup or release readiness.

## Unresolved historical failures

- During [local validation of the `5a8dba8` merge](88-main-integration-2026-11-15.md), the recoverable history gate test expected confirmed publication (exit 0) but got durable pending (exit 2). The cause remains unresolved.
- [Push CI run 43671738643](https://github.com/deveshsangwan/html-inbox/actions/runs/43671738643) at `c4bdc98` recorded failures in queue observation and foreground startup locking on Ubuntu with Node 20. The aggregate Verify job failed. These failures remain unresolved.

Later successful jobs for [PR #114](https://github.com/deveshsangwan/html-inbox/pull/114) at `08d5b2b` did not explain either failure.
