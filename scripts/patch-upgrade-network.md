# Mixed-version sync check for 0.7.4

The 0.7.4 release build runs this check before artifact upload on both Node 24 and 20, after the installed upgrade smoke check. The version assertions intentionally restrict the test to this pair of releases. A later patch requires its own archive pins and expectations.

For local verification run on Linux or macOS with OpenSSL on the path. Use the [verified 0.7.3 and candidate archives](../docs/releasing.md#prepare-074) from the package smoke test. Both archives must be trusted. This test executes their bundled code. It never installs a global CLI.

From the repository root, with the pinned dependencies installed and the release procedure’s `previous`, `candidate` and `NODE20_BIN` variables still set, run the following with Node 24 as the default.

```bash
set -euo pipefail
pnpm build
(
  work=$(mktemp -d)
  trap 'rm -rf -- "$work"' EXIT
  mkdir "$work/previous" "$work/candidate"
  tar -xzf "$previous" -C "$work/previous"
  tar -xzf "$candidate" -C "$work/candidate"
  entries=("$work/previous/package/bundle/index.js" "$work/candidate/package/bundle/index.js")
  node scripts/patch-upgrade-network.mjs "${entries[@]}"
  PATH="$NODE20_BIN:$PATH" node scripts/patch-upgrade-network.mjs "${entries[@]}"
)
```

The test uses the checkout's compiled fixtures for disposable named homes, registration, temporary TLS credentials, listener leases, independent storage checks and cleanup. It runs the bundled CLIs for enrollment, mapping, worker lifecycle, delivery, status, viewer shutdown, reconciliation and listing. It uses a fresh pair for each direction and runs them sequentially.

Each pair must confirm a mixed-version delivery over authenticated loopback HTTPS and match the receiver's stored HTML bytes. Both workers and the viewer must stop before the older executable is replaced. On restart with 0.7.4 on both sides, identities and storage incarnations must persist. An explicit outbound reconciliation must report zero transfers, keep the same receiving document ID and leave exactly one document. A fresh save with the same content must then produce a distinct second document with confirmed custody.

Zero transfers applies only to the explicit reconciliation. Startup and background traffic are outside that count. The check does not cross operating systems or Node versions within a pair, install an OS service, change on-disk formats, or exercise an upgrade in the middle of a transfer.
