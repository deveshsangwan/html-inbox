# Testing the 1.0 candidate

This integration branch is for review. Keep 0.7.4 on its own line until its release and maintenance handoff have been decided. The 1.0 version in the manifest enables real installer and resolver tests. Publication remains disabled by the [release policy](../release-policy.md).

## Before merging or publishing

- Finish the 0.7.4 release from its compatibility checkout on `main` first, or qualify `release/0.7` as the sole 0.7.x publisher. For ongoing maintenance confirm protection, approval for the npm environment and matching release policies on both branches before moving `main` to 1.0. Otherwise neither branch can publish the next patch.
- Keep 1.x publishing disabled until the final archive passes the release gates. The CI runtime matrix covers Linux on 24.19.0 and 26, macOS on 26 and Windows on 24.19.0. Require package smoke and viewer lifecycle checks on macOS 24.19.0 and Windows 26, plus managed sync lifecycle on macOS 24.19.0. Record any failures before promising this minimum. Building with Node 24 does not exercise that runtime matrix.

## Upgrade and rollback

1. Use the original executable to stop each viewer, hub and sync worker. Verify that they stopped. Record the exact executable, inbox bindings, saved exposure, service settings and mounted sources. Take a consistent private backup of each stopped library and catalog.
2. Test the candidate on a disposable library first. Use Node 24.19.0 or newer. Node 20 users should stay on 0.7.x. Install matching skills and check every selected library as described in the [resolver](../../skills/html-inbox/references/cli-resolution.md). If a marker, identity or binding is ambiguous, stop.
3. Reopen the same binding and compare report IDs, preferences, exported routes and peer identity. Resume only the intended services. Confirm receipt and replay behavior before relying on remote delivery. No data conversion is expected. Existing oversized ordinary bodies can need a higher `HTML_INBOX_MAX_BYTES` to reopen. Concurrent listings can return 503 with a retry hint. [Live paging](106-live-paging.md) is opt-in.
4. For recovery stop the new services and restore the quiescent backup offline. Recheck the original identities and exposure before restarting. The old-client readback in the test proves cross-version visibility for those samples only. Never start independent writers on the same home.

## Reproduce the package checks

From a clean checkout with pinned dependencies and OpenSSL, set `PATCH` to the absolute path of the trusted 0.7.4 tarball and `NODE20` to a Node 20 executable. Use Linux and Node 24.19.0. Reuse the **same** tarball on Node 26 by running the two smoke and network commands inside the temporary directory's lifetime with Node 26 first on PATH.

```bash
set -euo pipefail
: "${PATCH:?}" "${NODE20:?}"
pnpm build
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
(cd packages/cli && npm pack --pack-destination "$work")
candidate="$work/html-inbox-1.0.0.tgz"
mkdir "$work/old" "$work/new"
tar -xzf "$PATCH" -C "$work/old"
tar -xzf "$candidate" -C "$work/new"
entry="$work/new/package/bundle/index.js"
node scripts/compat/check-runtime-floor.mjs "$entry" "$NODE20"
node scripts/package-smoke.mjs "$candidate" --upgrade-from "$PATCH"
node scripts/patch-upgrade-network.mjs "$work/old/package/bundle/index.js" "$entry" --modern
```

On Linux the same packed 1.0.0 CLI passed ordinary and managed upgrades from 0.7.4 on Node 24.19.0 and 26.15.1. Node 24 also passed a direct 0.7.3 upgrade. Both supported runtimes checked delivery in both directions with 0.7.4, stopped upgrades, replay without retransmission, and a new publication. The Node 20.20.2 refusal check covered eight paths, including IPC deletion. Each supported runtime also exercised a simulated 24.18.99.

## Evidence still needed

Use the existing 0.7.3 package as a published control and retain raw timings, failures, CPU, peak RSS, bytes and delivery results. Run each workload serially, alternating versions on the same host. These are proposed checks for the candidate. They do not establish supported library sizes.

| Workload | Starting target | What remains |
| --- | --- | --- |
| Startup and idle (#95) | Start within the existing 10 s bound and use at most 5% of one core over 65 s at 100 and 1,000 records | Repeat with a caught-up peer, a missing body and no peer. The separate 1,000-record no-route experiment was above 5%. |
| Export and delivery (#96, #98) | Complete at 100 and 1,000 reports with all selected bytes or confirmed receipts and no partial replacement | Repeat on a read-only mount and with interrupted transfers. Ledger reads still scale with document count. |
| Viewer (#91, #102, #106, #107) | At 1,000 rows, keep the opt-in first response under 64 KiB for the [synthetic corpus](../../scripts/bench/next/library.md) and preserve full search order | Target missed with deletion controls enabled (90,976 viewer bytes and 97,048 hub bytes). Keep paging opt-in. Measure browser readiness, actual filesystem reads, memory under contention and slow readers. A response-size result cannot predict interaction time. |

Only advertise sizes demonstrated with the final package. The 10,000-record format ceiling needs separate qualification. Review [storage and refusal evidence](../adr/0002-library-compatibility.md), supported platforms, branch protections, the npm approval environment and tag ordering before activating publication. A 1.0 runtime change does not authorize #104 or #105 migration.
