# Managed view integration checks

The local run at `af5739bd7c1e96a779fe9b97b995dcd2582cd1d3` includes #120 through `075cf84fa1959afbb27565f4048b025031415466`. It used the installed TypeScript compiler for a no-emit check and a private build. Node 20.20.2 and 24.19.0 ran sequentially on those same emitted files. Each passed the following checks.

| Check | Result per runtime |
| --- | ---: |
| Actual scoped view contract | 53/53 |
| Explicit GC retention | 1/1 |
| Static export and local source | 18/18 |
| Selected fetched-origin guards | 4/4 |
| Sync maintenance | 38/38 |

Ordinary and scoped legacy listings use the same eight FIFO permits as #116. The mixed test holds the first eight reads while a separate ordinary listing enumerates its directory. It checks that a ninth read cannot enter and all thirteen reads complete after release. The listing joins admitted work, preserving the first observed error. File hardening joins both checks on failure. Enrolled reads still dispatch before legacy enumeration. The adapter checks cancellation before enrollment and owns the admission boundary around the full identity and storage check. The checked store returns the ledger and its validated local-ID map together.

## Reproduction

Use a disposable checkout at the named revision with matching dependencies. Set `NODE` to each absolute binary. The wrappers locate the repository relative to the compiled directory, so keep the output under `packages/cli`.

```sh
node_modules/.bin/tsc-rs -p packages/cli/tsconfig.json --noEmit
node_modules/.bin/tsc-rs -p packages/cli/tsconfig.json --outDir packages/cli/dist
D=packages/cli/dist
"$NODE" --test --test-reporter=tap "$D/managed-view-regressions.test.js"
"$NODE" --test --test-reporter=tap "$D/managed-view-retention-check.js"
"$NODE" --test --test-reporter=tap --test-concurrency=1 "$D/static-export.test.js" "$D/local-document-source.test.js"
"$NODE" --test --test-reporter=tap --test-name-pattern='^export fetched-origin guard rejects (imported|origin-only) return through (view|fallback)$' "$D/sync-reader-compatibility.test.js"
"$NODE" --test --test-reporter=tap "$D/sync-maintenance.test.js"
```

The selected origin pattern leaves 12 other cases skipped under Node 20. Node 24 reports only selected cases. The 60-second child deadline, exact counts and output checks remain active.

## Negative controls

In separate disposable source copies apply one control at a time with `git apply --unidiff-zero`, then rebuild. Use the patches linked here, including the cancellation patch added with this receipt.

* [Omit the pending read join](../../controls/omit-managed-view-drain.patch). Run the command below. All ten selected cases failed on **each** runtime. The tests hold native close and record its completion at scope settlement. The injected close error follows successful native close. Permanent native close failure remains outside this check.
* [Omit cancellation on admitted read completion](../../controls/omit-managed-read-cancellation.patch). Rerun the actual-view wrapper. Five of 53 cases failed on **each** runtime, covering ledger and body cancel, both adapter checks and the repeated NaN reason. A final scope rejection alone cannot satisfy the admitted-read assertions.

```sh
HTML_INBOX_CONTRACT_DIST="$PWD/$D" "$NODE" --test --test-reporter=tap \
  --test-name-pattern='^actual managed view bounds admission and drains an opened (ledger|body) handle on (success|callback failure|cancel|read failure|close failure)$' \
  scripts/bench/managed-view-contract.cjs
```

The serialized window returned 0 after joining the observed processes, removing its private roots and verifying the pre-existing generated files. No generic interruption guarantee follows. The retained checks and cleanup receipts have SHA-256 digests `7a435ab0b5e51243be3b3a36f8ad0ef14048205112e05f9d35b7cb3169ea7761` and `ac493b78c467d321522f552f9f625501f4175e2e970820d8d4349ce9f4cee43b`.
