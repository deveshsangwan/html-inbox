# Changelog

All notable changes to HTML Inbox will be documented here.

## 0.7.4 - Unreleased

- Add a favicon and home screen icon to live inboxes, shared hubs and report tabs. New static exports embed the favicon without adding a file.
- Keep your place in the library when you go back after deleting the open document.
- Recheck the destination and ownership marker when replacing a static export. If the exporter detects a replacement, it stops. If it cannot restore the original, the error includes the backup path.
- Reject an invalid viewer port before saving a managed report. On POSIX, publishing a named pipe now fails without waiting for a writer.
- Reject inconsistent sync checkpoints and incomplete publication settings. Clean up incomplete staging reservations when a write fails and the original lease can still be identified.
- Fix the working directory in generated systemd sync worker units and reject misleading Cloudflare Pages hostnames in deployment output.

### Upgrade to 0.7.4

Node.js 20 and newer remain supported. The viewer protocol, managed ledger, ownership and sync wire formats are unchanged. No library conversion is required. Both skills keep their 0.7.1 npm fallback.

Stop viewers, hubs and independent sync workers using the old CLI and confirm they have stopped. Keep a backup of the stopped library. After the release, install with `npm install -g html-inbox@0.7` and restart the components you use. Regenerate existing static exports to include the favicon. If you use a generated systemd sync worker unit, compare it with a newly rendered unit before updating the installed service.

## 0.7.3 - 2026-12-26

- Update the npm README, description and keywords. The guide shows how to read reports on a phone, keep work and personal inboxes separate, and sync selected inboxes over LAN or Tailscale.
- Add a [30-second demo](https://deveshsangwan.github.io/html-inbox/#demo), example prompts and setup guides for Codex and Claude Code.
- Add a [guide for agents](https://deveshsangwan.github.io/html-inbox/llms.txt), a sitemap and metadata for the two skills.

### Upgrade to 0.7.3

This patch changes documentation and package metadata. If you use 0.7.2, you can keep your installed CLI and running services. Commands, storage, permissions and sync behavior are unchanged. Both skills still use 0.7.1 as their npm fallback.

## 0.7.2 - 2026-12-23

- Replace the library's toolbar. The inbox names are now the heading, each with its number of documents, in place of the inbox dropdown. Search opens in the heading's place. A light and dark switch replaces the Appearance menu on this page and sits beside the size slider. Switching to the look the device already uses returns to System.
- Open a managed inbox after a restart gives its disk a different device number. Earlier versions refused the inbox with `Managed ownership anchor changed (dev)`, which stopped publishing, reading and sync until the number happened to match again. Affected inboxes work again after the upgrade, with the same identity and routes. The device number is still required when the inbox home is itself the root of a mounted volume. An inbox whose path or inode changed, as copying or moving normally causes, is still refused.
- Move both skills' npm fallback from 0.5.0 to 0.7.1, so agents without an installed CLI get the current design and, on Linux and macOS, managed sync. A viewer already running from the 0.5.0 fallback keeps the old design until it is restarted.
- Keep the opened document's place more reliably when going back to a library that is still loading.
- Land a press on the control under the pointer when it closes an empty search on a narrow screen.

### Upgrade to 0.7.2

Node.js 20 and newer remain supported. Commands, viewer protocol 3, managed ledger schema 1 and ownership schema 2 are unchanged from 0.7.1. Stored documents, saved exposure, reader preferences and sync enrollment stay as they are.

Stop running viewers, mounted hubs and independent sync workers with their original executable, and confirm shutdown. Then install the compatibility line with `npm install -g html-inbox@0.7` and restart the components you use. If an inbox was refused only because of its device number, first make sure its disk was not replaced, cloned or restored from a backup. The upgrade opens it without a quarantine or fork.

## 0.7.1 - 2026-12-23

- Show the library as a wall of document previews that scroll under the pointer, with day labels and a size slider whose smallest setting is a list. Previews never run document scripts, so pages drawn by Tailwind, Mermaid or their own script can look plain until opened.
- Mark documents that arrived since the browser's first visit, and fold documents with the same title behind the newest one.
- Add a strip of nearby documents, with previous and next links, under a document opened from the library.
- Return to the opened document's place in the library, with the search kept, when using Back to inbox.
- Show the library again without reloading it when going back from a document, in browsers that keep pages in memory. It reloads only when documents were added or removed meanwhile. The live library page is now sent with `private, no-cache` instead of `no-store`, so a browser may keep a copy of the list. Documents stay `no-store`.
- Replace the origin inbox ID beside synced titles with a label on detached copies only. Document details and search still include the origin.
- Embed the Barlow typeface under the SIL Open Font License. Static exports contain the two font files and their licence.
- Redesign the website and documentation to match.
- Have the skill design each document around its subject. A new design reference covers the finding, picture and look, and the template no longer supplies a finished style to copy. The previous template page is now `examples/appearance.html`.

### Upgrade to 0.7.1

Node.js 20 and newer remain supported. Commands, viewer protocol 3, managed ledger schema 1 and ownership schema 2 are unchanged from 0.7.0. Stored documents, saved exposure and sync enrollment stay as they are.

Stop running viewers, mounted hubs and independent sync workers with their original executable, and confirm shutdown. Then install the compatibility line with `npm install -g html-inbox@0.7` and restart the components you use. A running viewer keeps the old design until it restarts. Regenerate and republish static exports to give them the new design.

The skill updates separately from the CLI with `npx skills update html-inbox -g` for a global installation, or `-p` from the project for a project installation. See [Update skills and the CLI](README.md#update-skills-and-the-cli).

## 0.7.0 - 2026-12-15

- Search and switch inboxes from the viewer with improved keyboard navigation, focus restoration, empty states and browser history. The hub applies inbox filters immediately and preserves the search text. Search and Enter still work without JavaScript.
- Reduce formatter creation during rendering and limit concurrent metadata reads across ordinary listings. Large results still take memory proportional to the number of records.
- Load fewer modules for help and version commands. Some small commands can use slightly more CPU.
- Reuse checked ledger data within managed exports and bounded batches, and cache successful signature verification within fixed limits. Each managed body read still checks the current ledger.
- Serialize worker scheduling, preserve pending retries and commit matching holdings receipts together. Unchanged receipts avoid redundant writes. Large-library idle CPU remains under investigation.
- Improve deletion diagnostics and use full file identities for replacement checks in the catalog, portable ownership cleanup and Windows deletion.

### Upgrade to 0.7.0

Node.js 20 and newer remain supported. Install the compatibility line with `npm install -g html-inbox@0.7`. This release includes the hub filtering changes previously prepared as 0.6.3.

Stop running viewers, mounted hubs and independent sync workers with their original executable and confirm shutdown before upgrading. Preserve a consistent offline backup. Restart the components you use after upgrading. Regenerate static exports to pick up reader changes.

The viewer retains protocol 3. Managed libraries retain ledger schema 1 and ownership schema 2. Installation leaves stored documents, exposure settings and sync enrollment unchanged. Managed sync requires a compatible installed CLI on POSIX. The 0.5.0 skill fallback cannot run managed sync. See the [ownership recovery limits](#upgrade-to-062) and [migration and rollback guidance](docs/named-inboxes.md#upgrade-to-060).

## 0.6.2 - 2026-11-15

- Allow explicit restore quarantine after an ownership-anchor change when saved same-home workers and viewers are conclusively dead. Keep publication, signing, communication and uncertain ownership fail closed.
- Inspect worker lifetime ownership independently of runtime records, reclaim dead locks through checked ownership, and retain lifecycle exclusions through fork and catalog completion.
- Persist a private maintenance claim so interrupted quarantine and fork can resume without confusing maintenance ownership with the former worker. Revalidate runtime, anchor and reader identity inside mutation transactions, including interrupted-fork recovery.
- Report which ownership-anchor fields changed without claiming that copying or moving caused the change. Add disposable CLI, crash, ambiguous-owner and replacement-race regressions.
- Keep the queue-expiry regression focused on actual queue waiting by moving durable fixture setup outside its request budget.

### Upgrade to 0.6.2

No CLI, viewer-protocol or managed-ledger/ownership-schema migration is required from 0.6.1. Stop verified running viewers, hubs and independent sync workers using the old executable before updating, then restart the components you use. Updating the package does not reload running processes or alter stored documents, routes, credentials or exposure settings.

An anchor mismatch still does not prove original ownership. If normal lifecycle commands reject ownership, preserve the store and follow the [ownership recovery guide](docs/phase2-sync/ownership-recovery.md); do not delete runtime records or rewrite anchors to bypass the checks. Quarantine disables signing and clears saved control/exposure state, including viewer configuration and copied Tailscale ownership records. It does not restore publication. A fresh fork is a separate explicit decision that changes future identity and requires coordinated peer grants and configuration. Trusted original-identity recovery remains unavailable, and actual macOS reboot/remount safety is unproven.

The [0.6.0 migration and rollback limits](docs/named-inboxes.md#upgrade-to-060) still apply. This release does not automatically quarantine, fork or reanchor a legacy store.

## 0.6.1 - 2026-11-07

- Prevent a sync pause during request admission from permanently blocking delivery. Preserve queued work and allow delivery after resume.
- Retry valid concurrent ledger and worker-record replacements without returning unlinked snapshots or relaxing ownership, permission, size, or hardlink checks.
- Keep worker and viewer shutdown within their existing deadlines while retrying verified record changes. Await recursive viewer reads before asynchronous descriptor cleanup to avoid unhandled rejections.
- Publish the initial inbox identity atomically across concurrent viewer startup and managed enrollment, so readers cannot observe a partially written UUID and creators retain one identity.
- Speed up CI with parallel test groups, source sharding, fewer redundant resolver launches, and pinned browser setup. Add deterministic race regressions and correct fixture timing and cleanup assumptions.

### Upgrade to 0.6.1

No additional CLI, permission, viewer-protocol, or managed-format migration is required from 0.6.0. Stop existing viewers, hubs, and independent sync workers through their verified lifecycle using the old executable before updating, then restart the components you use. Updating the package does not reload running processes; viewer shutdown does not stop the sync worker. Stored documents, routes, credentials, and saved exposure remain unchanged.

The [0.6.0 enrollment and rollback limits](docs/named-inboxes.md#upgrade-to-060) still apply. Initial identity creation uses the existing conservative ownership protocol: a process killed before its creation-lock record is complete can require manual recovery after confirming no initializer is running. Unknown lock owners are never automatically removed.

## 0.6.0 - 2026-10-28

- Add opt-in POSIX managed inbox enrollment with signed origin history, explicit authenticated HTTPS routes, intended-server custody receipts, push, pull and approved relay.
- Run synchronization in an independently owned worker with durable obligations, bounded retries/backoff, explicit pause/retry, credential freshness and sanitized fatal-stop reporting. Viewer shutdown does not stop synchronization. Boot supervision remains a manual operator operation.
- Distinguish durable local publication from delivery and viewer readiness. Managed human output is multiline; JSON has `local.durable`, `delivery`, `worker` and `viewer.url`. Exit 2 means durable pending, 3 durable blocked, and 130 cancellation after save when a saved result is present. Saved work and its intended target remain intact.
- Sign terminal deletion for managed local originals and suppress imported copies only in their destination. Retain payload bodies with no disk-reclamation or secure-erasure guarantee. Preserve ordinary unenrolled purge behavior and existing static copies.
- Restrict public static/cloud exports to eligible local originals, excluding synced imports, detached imports and fork-inherited originals. Reading or relaying a copy grants no public republication authority.
- Bind managed writers to canonical home, filesystem identity and inbox UUID; publish ownership atomically, check stale ledger generations safely, drain admitted mutations/watchers before shutdown, and preserve unsafe/unknown authority failures.
- Support explicit copied-home quarantine and fork while retaining provenance. Keep reader deletion, sandbox/CSP, named selection, Tailscale route ownership and ordinary Windows behavior.
- Use bounded native HTTP for private viewer health, including rejected HTTP upgrades, and wait within the existing deadline for direct Windows portable-reaper read-open denial. Preserve other operational and compound cleanup errors.
- On deployment timeout or output-limit failure, send a final SIGKILL to the command's POSIX process group when its direct child closes, preserving the original error.
- Correct public output, export, deletion, migration and release guidance. Both skills accept installed stable 0.6.x and retain a published, verified 0.5.0 preparation fallback, which has no managed-sync commands.

### Upgrade to 0.6.0

Ordinary installation does not enroll a library. Read the [opt-in migration and rollback limits](docs/named-inboxes.md#upgrade-to-060) before `sync enroll`. Stop older writers/readers through their original executable and make a quiescent backup, including the independent worker and mounted hubs. Managed enrollment is POSIX-only. Ownership schema 2 and managed ledger schema 1 require coordinated CLI/writer/worker compatibility; viewer control protocol 3 alone is insufficient.

There is no in-place downgrade or unenroll operation. An older runtime must not write an enrolled home. Keep an offline pre-enrollment backup for an explicit rollback. Copied or restored homes can require quarantine and a fresh fork; inherited reports remain detached imports. Trusted old-owner recovery, general orphan/body reclamation, indistinguishable restore detection and universal power-loss recovery are not provided. Explicit routes, credentials, TLS and manual supervision remain operator responsibilities.

The final focused physical follow-up passed 257/257 application checks on the preceding exact e42f2f5 head. Its original observer-wrapper failures remain separately qualified; the full transport/crash/liveness matrix was not repeated. Earlier failed and interrupted receipts remain historical evidence. Final 0.6.0 source verification and independent documentation reviews are recorded in the release audit.

## 0.5.0 - 2026-10-25

- Add permanent single-document deletion to live list-row menus and document options, with a confirmation naming the title, filename, and inbox and defaulting to Cancel. There is no Undo or bulk deletion.
- Give every reachable live loopback, LAN, Tailscale, and hub reader deletion authority. Hub readers can delete from every mounted inbox, regardless of filters or standalone viewer exposure. Publishing, process control, and hub membership remain local CLI operations.
- Protect live requests with process-scoped CSRF tokens, matching Origin, Host validation, and `frame-ancestors 'none'`. Preserve the original document sandbox, CSP, and bytes.
- Bind hub deletion to each captured canonical root, inbox UUID, and filesystem identity. Revalidate the source and use a root-bound helper and per-document lock; fail on unavailable or replaced sources without creating storage or choosing another target.
- Remove the record from the live library before purging its files, and report a cleanup failure accurately when the record is already absent. Preserve original source files and existing exports and remote snapshots. Static copies remain read-only and contain no live deletion controls or viewer credentials.
- Retain 0.4.0 copy controls and their selectable-text fallback, named inbox and JSON behavior, Windows catalog locks, and shutdown diagnostics. Accept stable installed 0.5.x CLIs in both skills, alongside 0.2.x through 0.4.x, with the published and verified 0.4.0 fallback.

### Upgrade to 0.5.0

This is a permission change for live readers upgrading from 0.2.x, 0.3.x, or 0.4.x. After restart on 0.5.0, every reachable reader can permanently delete documents on every live exposure and every hub mount. Deletion is always available, and filters do not limit its authority. Before an authorized upgrade, review saved exposure and frozen hub membership to understand who gains deletion authority. See the [upgrade instructions](docs/named-inboxes.md#upgrade-to-050).

Stop old viewers with their original verified CLI and the same library binding, and confirm shutdown before installing the update. Use Ctrl-C for foreground viewers and hubs. Retain the old executable until shutdown is verified; follow the existing service update workflow for boot installations. Versions 0.2.x through 0.5.x share private control protocol 3, but installing an executable does not reload a running viewer. Stored documents, preferences, and saved exposure persist. Publishing and process control stay in the CLI. Original source files and existing static copies remain unchanged, and static snapshots stay read-only.

Package publication and upgrading a running installation are separate operations. The skills keep their fallback pinned to published 0.4.0, which includes reader copying and named inboxes but has no UI deletion.

## 0.4.0 - 2026-10-25

- Add Viewer options → Copy content for saved document text, selected passages in the dialog, and individual preformatted code blocks as plain text.
- Preserve parsed code whitespace and useful paragraph, list, table-cell/row, and line-break boundaries. Explain that saved extraction can differ from live or CSS-hidden content.
- Keep native preview Copy available and provide selectable text when automatic clipboard access is unavailable or denied, including ordinary HTTP LAN readers.
- Share bounded parse5 extraction across read-only local and source-qualified hub resources and new static snapshots. Preserve original HTML bytes, document sandbox/CSP, source isolation, and preview state.
- Include each static document's copy JSON in the hashed inventory and apply its JSON response type. Each document adds one upload file against provider limits.
- Accept stable installed 0.4.x CLIs in both skills, retaining earlier supported lines and the already-published 0.3.0 npm fallback.
- Retry unlinked catalog metadata observed during atomic default replacement while preserving regular-file, hardlink, and read-only safety checks.

### Upgrade to 0.4.0

No additional CLI, permission, or control-protocol migration is required from 0.3.x. The 0.3.0 explicit JSON and library-selection requirements remain in effect. Versions 0.2.x, 0.3.x, and 0.4.x share private control protocol 3. Restart an existing viewer through its verified lifecycle after an authorized CLI update to load the copy interface; installing a new executable does not reload a running viewer. Stored documents and saved exposure remain unchanged. Stop a 0.1.x viewer with its original executable before upgrading.

Existing static deployments retain their previous interface until their owner regenerates and publishes a snapshot. New snapshots contain a sibling `copy.json` per document, so libraries reach provider file limits sooner. Copying changes the reader's clipboard, not an inbox. The hub and exposed browser readers remain read-only. HTML source, Markdown, rich HTML, live rendered extraction, browser deletion, and inbox replication are not added by this release.

## 0.3.0 - 2026-10-25

- Add intentionally named independent inboxes with a private per-user catalog, in-place registration, explicit creation, and durable location/identity validation.
- Resolve a library once per operation using explicit selectors, process-bound environment, then an optional configured default. There is no shared current or last-used inbox.
- Offer a one-operation terminal picker when named inboxes exist without a binding or default. Scripts and JSON mode fail with selector guidance instead of prompting; an empty catalog retains legacy first-use behavior.
- Use readable viewer, service, catalog, and document-list output by default, preserve machine-readable schemas with `--json`, and add `inbox list --running` for privately verified registered viewers.
- Add an optional local read-only hub with explicit source membership, combined list/search, inbox filters and source-qualified document links. Stopped libraries remain readable; unavailable sources produce incomplete results without changing source paths, permissions, identities, or original bytes.
- Retry Windows catalog-lock creation while a prior lock is pending deletion, bounded by the existing acquisition deadline; retain permanent permission errors.
- Update documentation and both skills for the human and agent workflows. Skill resolvers accept stable installed 0.2.x and 0.3.x executables and retain a published 0.2.2 fallback with feature-specific capability checks.

### Upgrade to 0.3.0

Automation parsing `viewer status`, `viewer stop`, or `viewer service` output must add `--json` after upgrading. JSON mode never confirms a destructive operation: deletion still requires `--force`, and remote revocation requires `--yes`. Plain publishing and viewer/hub startup retain URL-only stdout.

Once named inboxes are registered, unbound automation needs `--inbox NAME`, an absolute `--home PATH`, a consistent `HTML_INBOX_NAME` / `HTML_INBOX_HOME` binding, or an intentionally configured default. Without any named entries, the legacy `~/.html-inbox` behavior remains. Terminal picks affect only that operation and do not save a default. Existing homes can be registered in place; no document move, merge, or automatic import occurs.

Catalog, picker, and hub inspection validate existing roots and identities without repairing permissions or creating missing paths. Make selected sources readable to the same OS account and retain protected local storage; Windows privacy still depends on owner-restricted ACLs. Ordinary owned-library writes retain their managed-directory/file permission behavior. Every reachable hub reader can read every explicitly mounted source; filters do not restrict access. Reading membership never changes publishing destinations or auto-adds new libraries.

The private control protocol remains compatible with 0.2.x. Restart an existing viewer through the normal verified lifecycle after updating to load the new interface and code; stored documents and saved exposure remain intact. Stop a 0.1.0 viewer with its original executable before upgrading. Update CLI and skills separately. This release covers one machine and OS account; it adds no reader mutations, library copying, or network replication.

## 0.2.2 - 2026-10-25

- Record timestamped shutdown requests and completion with the viewer PID and first trigger, preserving serialized startup and cleanup.
- Clarify external script warnings so they do not promise blocking for noncanonical URLs inside permitted CSP sources. Validation rules and runtime security policy are unchanged.
- Explain why detached viewers remain owned by a launching systemd scope and point persistent reader links to the existing explicit boot service workflow.
- Preserve the original failure and attempt every cleanup stage in the synthetic scope test harness, including setup failures, with manager-free regression coverage in CI.

The CLI and process-control protocol are unchanged. After updating, restart an existing 0.2.x viewer to load the new diagnostics; stored documents and saved exposure settings persist. Persistent service installation remains an explicit administrator operation. Stop viewers started by 0.1.0 with their original executable before upgrading.

## 0.2.1 - 2026-10-20

- Replace stacked viewer headers with a compact toolbar and responsive inbox list on mobile and desktop.
- Add Hide frame and Show frame controls that preserve document scroll and interactive state.
- Follow System appearance by default with saved Light and Dark browser overrides and an optional setup default through the new `preferences` command.
- Keep theme-aware documents in sync with the viewer, fix transparent dark document backgrounds, and provide a reusable dual-theme skill template and examples.
- Keep documents readable when the saved appearance file is invalid, logging the error and using System without overwriting the file.

Restart a running viewer to load the new interface. Version 0.2.x viewers keep the same process-control protocol and preserve stored documents. Stop a viewer started by 0.1.0 with its original executable before upgrading.

## 0.2.0 - 2026-10-04

- Start or reuse a background viewer from both `viewer` and `publish`, with `--foreground` for debugging and service managers.
- Add explicit LAN access with configurable IP addresses and ports, current network URLs, and strict Host validation.
- Add HTTPS access through an existing Tailscale Serve client, with verified route ownership and scoped cleanup that preserves unrelated services.
- Add boot service installation, removal, and status for Linux systemd system services and macOS LaunchDaemons, running as a selected normal user before login.
- Keep reader health anonymous and verify process management through a private loopback control endpoint.
- Improve concurrent startup, failed-child cleanup, shutdown, private diagnostics, and service privilege boundaries across supported platforms.
- Replace the source-checkout landing page with npm-first installation and a complete documentation website.
- Add a GitHub Actions trusted-publishing workflow for subsequent npm releases.

Stop any viewer started by version 0.1.0 before upgrading. The private process-control protocol changed, and version 0.2.0 refuses to signal an older process it cannot verify. Inbox documents are preserved.

## 0.1.0 - 2026-10-04

- Added a private local HTML library with atomic bounded storage, search, deletion, and viewer lifecycle controls.
- Isolated untrusted documents in sandboxed iframes with restrictive route-specific Content Security Policies.
- Added deterministic provider-independent static snapshot export under 128-bit bearer capability paths.
- Added a pinned Cloudflare Pages Direct Upload adapter with compact `_headers` policy translation and upload-limit validation.
- Added durable remote init, publish, status, reconcile, and capability-rotating revoke workflows.
- Added npm-first user documentation and separate local and remote operation skills.
- Added CI, installed-package smoke tests, a self-contained ncc bundle, documentation, threat model, and MIT license.

- Replaced incomplete self-check execution with independently cleaned-up tests and real-browser checks.
- Validated saved remote operations and deployment snapshots; use Cloudflare API metadata for reliable recovery.
- Consolidated document modules, adopted HTML5 parsing, and reduced duplicate file reads and CLI wrappers.
- Added process-specific viewer shutdown checks and consistent local/static search.
