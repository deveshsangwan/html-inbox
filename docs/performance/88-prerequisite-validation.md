# Release-policy prerequisite for issue 88

The [release policy](../release-policy.md) separates the Node 20 compatibility line from a future modern storage release. This lets the [performance program](https://github.com/deveshsangwan/html-inbox/issues/87) qualify shared changes independently on each line. The prerequisite keeps CLI 0.6.3, Node >=20 and the existing storage and wire contracts. It makes no speedup claim.

## What the checks establish

- The release-policy and verifier tests use disposable registries and shell fixtures. They check publication refusals, archive identity and confirmation under a shared deadline.
- The skill tests exercise both resolver copies, including the verified 0.5.0 fallback when the installed version is an unpublished 0.7 development build.
- Package smoke exercises an installed archive. A successful local handoff with a recording substitute for npm publication cannot establish GitHub artifact transfer, identity exchange, public registry acceptance or provenance.

See [PR #113](https://github.com/deveshsangwan/html-inbox/pull/113) for results by revision and [issue #88](https://github.com/deveshsangwan/html-inbox/issues/88) for the remaining compatibility and modern activation work. Publication requires separate authorization.

## Historical evidence

The [original validation](https://github.com/deveshsangwan/html-inbox/blob/c563165b9fec5b73089b69386bcd5a50a4b1cb4e/docs/performance/88-prerequisite-validation.md), [integration and CI investigations](https://github.com/deveshsangwan/html-inbox/blob/c563165b9fec5b73089b69386bcd5a50a4b1cb4e/docs/performance/88-main-integration-2026-11-15.md) and [duration comparison script](https://github.com/deveshsangwan/html-inbox/blob/c563165b9fec5b73089b69386bcd5a50a4b1cb4e/docs/performance/88-ci-duration-ratio.py) are pinned to the revision that preserves the full records. Later passing jobs do not establish a cause for earlier failures or waive them.
