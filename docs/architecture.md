# HTML Inbox Architecture

HTML Inbox is a local-first inbox for trusted users publishing untrusted HTML. Documents may use the official Tailwind browser CDN or Mermaid v11 CDN so reports can stay small instead of embedding generated CSS and JavaScript.

## Command

```sh
html-inbox publish ./report.html --title "SvelteKit Migration Report" --type report
```

`publish` validates the file, stores the original HTML unchanged, writes metadata, and makes it visible in the local viewer.

## Storage

The 0.3 library selector resolves explicit flags, environment bindings, then a configured default. Registered entries without a binding require a one-operation terminal choice or fail for automation. See [selection rules](named-inboxes.md#select-a-publishing-destination). With no registered entries or bindings, the legacy default home is:

```text
~/.html-inbox
```

Override with:

```sh
HTML_INBOX_HOME=/path/to/inbox
```

Unenrolled document layout:

```text
documents/<id>/index.html
documents/<id>/metadata.json
```

`index.html` is the original uploaded HTML bytes. `metadata.json` holds the generated id, title, type, publish time, and source file name.

For ordinary library operations on POSIX filesystems that enforce Unix permissions, `private-storage.ts` creates and tightens managed directories to `0700` and files to `0600`. It rejects symbolic links and unexpected file types at the managed paths it checks, but does not change ownership. On Windows, Node's `chmod` does not establish owner-only ACLs. Privacy relies on existing file and directory ACLs and the permissions inherited when new paths are created. The CLI does not install or verify those ACLs, so a permissive `HTML_INBOX_HOME` can expose documents and remote state without a warning. The [Windows storage prerequisites](threat-model.md#windows-storage-prerequisites) apply to all local storage described as private here, including staging, trash, exports, and temporary credential logs.

New records include a storage schema version. Legacy records without the field are read as schema version 1. Publishing validates metadata and writes both files in the private `documents/.staging/<id>` area, then makes the complete record visible with one same-filesystem directory rename. Interrupted staging records are never listed. A corrupt committed record is skipped with a diagnostic instead of breaking the rest of the library.

## Managed storage and replication

Explicit POSIX enrollment replaces the legacy documents directory with a regular-file barrier and creates a checked managed ledger, immutable bodies, signed canonical origin history and durable obligations. Original ownership, imported provenance, terminal deletion and destination-local suppression remain distinct. Origin keys, peer/source/destination UUIDs, epochs, route revisions and approved scopes are validated independently of transport credentials. Redistribution and complete-history delegation require their own explicit grants; reader reachability and local hub membership grant neither.

The independent worker owns dedicated authenticated HTTPS ingestion and explicit outgoing routes. Credentials, CA files and TLS keys are operator-provisioned private references; no pairing, discovery, certificate bypass, firewall change or automatic supervision is added. Viewer process control and public reader routes remain separate from ingestion and sync administration. A missing body or incomplete inventory cannot invent origin deletion.

Managed ownership records use schema 2; the managed ledger uses schema 1. Writers and workers need coordinated compatible runtimes. The default foreground wait is 30 seconds, request budget 5 seconds, reconciliation period 30 seconds and pass budget 60 seconds. Managed bodies are limited to 10 MiB, descriptors 64 KiB, ledger metadata 64 MiB and canonical records including terminal history 10,000. The ordinary `HTML_INBOX_MAX_BYTES` setting cannot raise these bounds. Retained bodies, tombstones and orphans have no general reclamation or secure-erasure guarantee. See [migration/rollback](named-inboxes.md#upgrade-to-060), [managed architecture](phase2-sync/architecture.md) and [worker operations](phase2-sync/worker-operations.md).

## Backend

Named library selection and the optional local reading hub are described in [named inboxes](named-inboxes.md). A private per-user catalog binds intentional names to canonical homes and expected UUIDs. CLI operations resolve one destination before calling the existing store and lifecycle. Hub membership is separate trusted local configuration; it never controls publishing or auto-mounts catalog entries. `inbox-catalog.ts`, `inbox-selection.ts`, and `inbox-picker.ts` own name bindings and destination choice. Catalog inspection and picker reads do not create missing sources or tighten permissions.

`DocumentSource` in `documents.ts` is the read-only reader contract. `LocalDocumentSource` implements same-machine, same-account hub reads independently of `LocalDocumentBackend` storage preparation. It validates the canonical home, durable UUID, file types, ownership where available, and bounded reads without creating paths, changing modes, or writing runtime records. A corrupt committed source record makes that source unavailable. `hub-config.ts` freezes explicit name/home/UUID mounts; `hub.ts` provides their source objects to the shared reader. Healthy mounts remain readable when another source fails, and the shell marks results incomplete. Every reachable hub reader can read every mount, including sources whose standalone viewer is stopped or private.

The local document store exposes these operations:

- `publish(input)`
- `listDocuments()`
- `getDocumentMetadata(id)` for metadata-only views and confirmation
- `getDocument(id)` for original document bytes
- `deleteDocument(id)`

Deletion first renames a committed document into the private trash area so it disappears from the library atomically, then removes the trash record. If removal fails after the rename, the document is already absent from the live library and the operation reports the cleanup failure. Trash is an internal cleanup location, with no Undo. Deletion preserves the original publish source file and existing exported or remote snapshots. Search is a server-rendered filter over title, type, and source file name. This describes the ordinary unenrolled backend. Opt-in managed sync uses a separate ledger, signed history, retained bodies and authenticated routes; see [managed architecture](phase2-sync/architecture.md). Reader authentication and multi-user roles are not added.

The hub explicitly binds a deletion writer for each mounted source to its captured canonical root, durable inbox UUID, and filesystem identity. This binding supports existing local libraries accessible to the same OS account. It does not add mutation to arbitrary document sources. Each deletion revalidates that binding; an unavailable or replaced source fails without recreating directories or choosing another source. Catalog name changes and list filters cannot retarget it.

Unenrolled deletion runs in a short-lived helper using the existing Node executable. The helper checks its working directory against the captured inbox identity and performs mutations through relative paths. This keeps those operations attached to the selected root when its external pathname changes, without changing the viewer's working directory. A per-document lock serializes cooperating CLI, viewer, and hub deletions through quarantine and purge. A detected root change after removal reports a cleanup failure. Other same-account processes remain trusted; arbitrary concurrent changes to descendants are outside this guarantee.

## Viewer

Each viewer or hub listener admits four library requests to `/` at a time. Additional requests receive HTTP 503 with a one-second retry hint. The listener keeps the slot while the source reads finish and the response drains, even if a client disconnects during a read. Health checks and document routes use no listing slots. [Listing measurements and limits](../scripts/bench/next/listing.md) describe the scope of this bound.

The viewer binds `127.0.0.1:3217` by default. Explicit LAN exposure selects a listening IP and serves the complete live inbox to reachable readers. Tailscale exposure keeps the backend on loopback and uses HTTPS Serve within the user's existing tailnet. Every reachable live viewer or hub reader can permanently delete individual documents. There is no startup grant, reader login, or network-mode restriction. The owner's selected network determines which readers are trusted with this authority. Publishing, process control, service management, and hub membership have no reader HTTP endpoints. Hubs run in the foreground on loopback port 3218 by default, support explicit LAN binding, and do not manage Tailscale Serve, boot services, or source lifecycles.

The reader accepts only explicit `Host` values derived from its configuration and reported interface URLs. Tailscale's exact verified DNS name is trusted configuration. Forwarded-host and identity headers do not authorize requests. The reader's `/health` response is anonymous. A separate loopback control listener returns the opaque inbox identity, protocol version, PID, and process identity through a private endpoint recorded under the inbox home.

Live deletion requests require a process-scoped CSRF token and a matching Origin. These checks protect requests from other origins; they do not distinguish owners from reachable readers. Live shell responses use `frame-ancestors 'none'`. Stored document content retains its original bytes, opaque-origin iframe sandbox, and document CSP. Static exported or hosted snapshots are independent read-only copies and contain no live deletion controls or live viewer credentials.

`ViewerReaderServer.close()` stops request admission and joins admitted mutation handlers after native listener closure. A disconnected client can still have a managed transaction or deletion helper in progress. Viewer lifecycle cleanup awaits that join before removing its matching process record and reporting stopped. Startup preserves that record while its owner is live or cannot be shown dead; closed listeners do not establish that the owner has finished. Managed replacement retains the existing anchored process-start death proof. Ordinary malformed records remain recoverable when stopped, while private-file and I/O failures prevent replacement. Existing finite CLI stop waits retain the record and report failure if shutdown has not completed. Successful reader close establishes settlement of its admitted requests, not successful deletion, worker shutdown, or an offline snapshot of all inbox writers.

Use `HTML_INBOX_PORT` when the port is taken:

```sh
HTML_INBOX_PORT=4321 html-inbox viewer
```

`viewer` and unenrolled `publish` share the same detached startup path. Managed publication durably saves before independent viewer readiness and delivery; its result reports those outcomes separately. The child runs `viewer --foreground`, retains the selected inbox and exposure configuration, and writes diagnostics in protected local storage. Startup serialization prevents concurrent callers from creating duplicate viewers. Saved configuration survives `stop`; the active process record identifies only the current viewer. Status and stop use the recorded local control endpoint instead of a network reader URL.

Native detachment creates a separate session on POSIX, but retains service-manager ownership such as a Linux systemd cgroup. Scope cleanup can terminate the detached viewer. Persistent availability requires an explicitly configured supervisor. Graceful shutdown logs its timestamp, PID, and first trigger before cleanup and completion after removing the matching process record. A signal reason identifies the received signal, not its sender.

Versions 0.2.x, 0.3.x, 0.4.x, 0.5.x, 0.6.x, 0.7.x and the 1.0 candidate share private control protocol 3. Compatible running viewers retain their loaded code until restarted. The control health check is the source of truth for readiness. A viewer can be reused only when its protocol and opaque home identity match. Shutdown also matches the saved PID and per-process identity against current control health before signaling. Tailscale readiness additionally requires verification of the live Serve route. A private ownership journal tracks the exact HTTPS route and backend; startup failures and shutdown remove only that verified route, preserving the journal when external changes make cleanup unsafe.

Boot configuration is an explicit service operation. Linux systemd system units and macOS LaunchDaemons run the foreground viewer as a selected normal user before login. Definitions preserve the inbox, exposure, port, executable paths, and required environment. Installation and removal require administrator privileges, reject unrelated definitions, and preserve documents. See [service setup](self-hosting.md).

Documents render through a viewer-owned path inside a sandboxed iframe. The app shell lists documents and opens one document at a time; raw files are never rendered directly into the shell DOM.

## Copying saved content

Viewer options opens a native copy dialog without replacing the preview frame. It prepares plain document text and ordered preformatted code blocks from the saved HTML through the shared parse5 extractor. Body structure and preformatted whitespace are retained; scripts, styles, metadata, templates, noscript, and explicit hidden subtrees are omitted. CSS visibility and live document state are not reconstructed. Copy selection uses the dialog textarea's offsets; selections inside the opaque preview use the browser's own Copy command.

Preparation reads `/documents/<id>/copy.json`, or `/sources/<name>/documents/<id>/copy.json` for a hub mount, through the already-selected `DocumentSource`. Ordinary shells still read metadata only. The resource is GET/HEAD-only JSON with no-store and nosniff headers. The shell allows same-origin connections for preparation; document CSP and sandboxing remain unchanged. The client bounds streamed bytes, validates the versioned payload, rejects redirects, and ignores cancelled or stale work. It inserts only text values, then writes the clipboard on a fresh activation. Missing or rejected clipboard access leaves manual selection available.

Extraction checks the configured input limit before parsing, but the existing standalone backend read remains unbounded before that check. Encoded copy JSON is limited to 10 MiB; excessive output or invalid UTF-8 produces an unavailable result without truncating content or disabling the preview. Parsing is synchronous. Static exports derive a sibling `copy.json` from the same buffer used for original content and include it in the hashed inventory under the capability path. This adds one file per document against provider upload limits; large libraries can therefore reach a provider's file ceiling sooner. Existing deployments change only when their owner regenerates and publishes a snapshot.

## Appearance and reading layout

The library renders every document as a row that is complete without JavaScript. The viewer script turns those rows into a wall of previews, adds local day labels, folds repeated titles from the same inbox behind the newest, and marks documents that arrived after the browser's first visit. The preview size and the list of seen document IDs live in `localStorage`. Selecting a document stores the current list in `sessionStorage`, and the document shell builds its strip of nearby documents from it without another library read. A shell opened directly has no strip.

**Back to inbox** steps back to the history entry the document was opened from, so the browser can show the library it kept in memory. The library then reads its own address once and reloads only if the set of documents changed. The live listing is sent with `private, no-cache` because Safari never keeps a `no-store` HTTPS page in memory. A browser may therefore write the listing, with its titles and file names, to its own cache. Documents, reader pages and static snapshots stay `no-store`. Browsers without the Navigation API follow the link and load the library again at the same place.

Live previews load from `/documents/<id>/preview`, or `/sources/<name>/documents/<id>/preview` for a hub mount. The response is the original bytes followed by one viewer script that applies the appearance and scrolls the page. Its policy allows only that script, by hash, so document scripts and CDN requests stay blocked. Static snapshots have no preview resource; the library frames the exported content with an empty `sandbox` attribute. The library creates preview frames as rows come near the screen, loads at most four at once, and removes frames that move away.

The viewer serves two embedded Barlow font files under `/assets/` and never requests a font from another host.

The inbox list uses a compact header and responsive document rows. A document shell uses one toolbar with navigation, title, appearance, frame visibility, and a details menu. Each live list row's three-dot menu and document options offer Delete for one document. Its modal identifies the title, filename, and inbox, defaults to Cancel, and explains permanent deletion and the retained source file and snapshots. There is no bulk deletion. Hide frame removes the toolbar and document border/margins, leaving a Show frame control. The same iframe stays mounted so toggling retains its scroll and JavaScript state. Browser chrome remains outside the viewer's control.

`preferences.json` under the selected inbox home stores the setup appearance, `system`, `light`, or `dark`. A missing file resolves to System. `preferences --json` reads without creating a file; an explicit `--appearance` writes the preference. The reader has no preference-writing endpoint. The shell embeds the saved default for readers without a browser override, and a static export captures it at export time. Browser-local appearance overrides take priority, with System resolving against that reader's OS. They never update the local preferences file.

Live viewer shells log unreadable preference errors and fall back to System so appearance settings cannot prevent reading documents. The invalid file is preserved; CLI preference commands and export paths retain strict validation.

The viewer passes its resolved appearance to the sandboxed iframe with `{ type: "html-inbox:appearance", theme: "light" | "dark" }` on iframe load and theme changes. Documents opt in with a validated message listener and paired palettes. The opaque-origin sandbox and CSP remain intact; no parent DOM or storage access is required. The skill's [appearance reference](../skills/html-inbox/references/document-appearance.md) defines this contract and links a skeleton that contains only this wiring. Its [design reference](../skills/html-inbox/references/document-design.md) covers how generated documents should look.

Document content remains original bytes. The iframe canvas follows the viewer's color scheme instead of forcing a white backing behind dark document text. This fixes transparent-canvas contrast but cannot convert arbitrary hardcoded palettes. New skill-generated documents support both themes, and their standalone fallback follows the OS. Authored photos, chart series, and intentional white paper previews retain their colors.

## Validation

HTML is untrusted by default. HTML policy validation uses an HTML5 parser before storage:

- accept inline scripts and recognize canonical Tailwind browser and Mermaid v11 external script entry URLs
- warn on inline event handlers such as `onclick`, which the document CSP blocks
- allow HTTPS navigation in anchor `href` attributes, plus relative and fragment links
- warn on other external script and asset URLs; the document CSP separately determines which requests can run

Validation is a gate, not a sanitizer. Accepted HTML is still rendered only in the sandboxed viewer path. The iframe enables scripts without `allow-same-origin`, popup, or top-navigation permission, so documents receive an opaque origin and cannot access the viewer DOM or same-origin storage. Links and allowed scripts can navigate the current preview frame, while `_blank` links remain blocked. Its CSP permits inline document configuration and the allowlisted CDN script paths, blocks inline script attributes, and continues to block connections, frames, forms, objects, and non-data image, media, and font loads.

Input is bounded before reading. Ordinary HTML input/read limits default to 10 MiB and can be configured through `HTML_INBOX_MAX_BYTES`. A lower setting can also reject managed publishing; a larger setting cannot raise the managed 10 MiB body cap. The managed descriptor, ledger and canonical-record bounds are separate, as is the 10 MiB encoded copy-JSON cap. Metadata fields have explicit length limits.

Ordinary publishing checks the running viewer’s advertised read limit before saving. Older viewers may omit it. If a limit differs, restart the viewer with a suitable limit before publishing larger reports. Boot services save the ordinary document limit at installation. To change the limit for an existing service, reinstall it with `HTML_INBOX_MAX_BYTES` in the installer environment. Restarting an unchanged service keeps its installed settings.

A single-library ordinary reader captures `HTML_INBOX_MAX_BYTES` at construction. It checks the size before opening an HTML body and reads up to the observed size plus one byte to detect growth. It checks the opened descriptor and final path for regular-file type, device, inode, size and modification time. Concurrent permission repair can change ctime. These checks do not provide a filesystem snapshot or detect every same-length in-place rewrite. Only complete bodies proceed to rendering and export. A client disconnect or aborted export can stop the next ordinary read chunk after a pending filesystem call returns.

A stored body above the configured limit stays on disk and remains listed. The viewer returns HTTP 503 for content and preview, and the existing unavailable `too-large` result for copy. Static export fails before replacing a snapshot. Set the limit at least as high as the original size and restart the reader or rerun export to reopen the document. The limit applies per body. Concurrent requests, parser objects, metadata and the extra allocation when concatenating chunks can still raise peak memory. Managed verification and the separate hub reader retain their own checks.

Supported CDN entry URLs are deliberately limited to the canonical major-version URLs:

- `https://cdn.jsdelivr.net/npm/@tailwindcss/browser@4`
- `https://cdn.tailwindcss.com` (including its official plugin query)
- `https://cdn.jsdelivr.net/npm/mermaid@11/dist/mermaid.esm.min.mjs`

Mermaid's CSP source includes its `dist/` subtree because the entry module loads diagram chunks from that directory. The Tailwind CDN origin is also broader than its canonical supported entry URL. A noncanonical script URL inside those sources can produce a warning and still load; a warning does not prove runtime blocking. Opening a document that uses a CDN or navigating to an external page makes a remote request. Viewer responses default to `no-referrer`, but author markup or script can override that default or include data in the destination URL. Review validation and the document CSP together before supporting another CDN or major version, and add accept/reject coverage.

## Remote publishing

Remote publishing follows [ADR 0001](adr/0001-static-remote-inbox.md). The local library remains the only mutable source of truth. A provider-independent module generates a static snapshot of eligible local originals under a 128-bit capability path, and a deployment workflow sends that immutable snapshot through a Cloudflare Pages adapter. Every metadata.origin report is excluded, including synced imports, detached imports and fork-inherited originals. Remote publishing administration remains local and the root of the deployed site does not list inboxes. Live deletion changes only the source library; existing exports and deployments retain their copied documents until explicitly replaced or removed.

The provider-independent export layout is:

```text
index.html
__html-inbox/ownership.json
i/<capability>/
  index.html
  snapshot-manifest.json
  security-headers.json
  assets/viewer.css
  assets/viewer.js
  documents/<id>/
    index.html
    content/index.html
    copy.json
```

The root page contains no capability path. The owner marker contains only a schema version and opaque owner UUID. The manifest records sorted file digests and an aggregate snapshot hash without local paths. Original document bytes are copied to `content/index.html`; generated shell pages continue to embed them in sandboxed iframes.

`security-headers.json` lives behind the capability path so the generic static output has no predictable file that discloses the bearer link. It is an adapter input rather than a file browsers consume. It describes common, root, shell, and document policies without provider routing syntax. A provider adapter must apply them to every corresponding route alias and must fail rather than publish without equivalent headers.

The Cloudflare Pages adapter translates those policies into a compact `_headers` file in a disposable copy of the snapshot. The copy is deployed from its own root with Wrangler Direct Upload, then removed whether deployment succeeds or fails. The provider-neutral snapshot is never modified. Deployment preparation verifies every listed file digest, rejects extra and missing files, and checks the journaled snapshot hash before invoking Wrangler. A global common rule combines with separate root, inbox-shell, document-shell, and document-content rules so the content CSP never merges with the stricter shell CSP. A precise document copy-resource rule supplies JSON MIME without applying HTML sandbox policy to the payload.

Wrangler is invoked as an argument array through an exact version pin. The Cloudflare account is selected with `CLOUDFLARE_ACCOUNT_ID`; API tokens remain inherited process credentials and are never command arguments, persisted state, or error output. The adapter validates the current Direct Upload limits (20,000 files and 25 MiB per file) and `_headers` limits (100 rules and 2,000 characters per line) before invoking Wrangler.

Project and deployment-history reads use the Cloudflare REST API. The pinned Wrangler list commands emit display rows that omit production-branch and commit-message fields needed for recovery. The adapter obtains existing OAuth or environment credentials through Wrangler, confines its credential-command logs to private temporary files, and removes those logs on completion. Credentials are never recorded in remote state.

Wrangler's immutable deployment URL is the deployment receipt. The canonical project hostname is derived only when that receipt contains the expected deployment-hash prefix, which accounts for Pages assigning a globally unique subdomain different from the requested project name. A caller may describe that hostname as current production only after verifying it deployed the project's configured production branch. Callers must preserve the immutable URL for recovery and avoid presenting it as revocable.

Export writes one document at a time to a private sibling staging directory and retains only file hashes and metadata in memory. It moves a recognized prior export to a backup and installs the complete snapshot with same-filesystem renames. On POSIX, the previous export directory needs owner read and execute permissions for backup cleanup. Export checks both directories and their ownership markers before deleting the backup. If installation fails, export attempts to restore the backup and reports its path if restoration fails. Static export does not mutate the local library and does not own provider credentials or deployment state.

Use one writer per export location. The output path may be briefly absent between renames. Export checks that each rename destination is vacant, but the check and rename are separate operations. On POSIX, a rename can replace an empty directory another writer creates in that interval, including during restoration.

The stable remote target is the Cloudflare account ID plus project name, never an inferred hostname. Remote configuration, the active operation, receipts, and operation-scoped snapshots live under `<HTML_INBOX_HOME>/remote` with the filesystem protections described above. `state.json`, `operation.json`, and snapshots under `work` can contain bearer capabilities or report contents and require restricted Windows ACLs. One atomic mutation lock prevents concurrent remote writers; a stale lock is recoverable because durable intent is stored separately.

Publish and revoke write intent before invoking the adapter and attach the first 160 bits of the snapshot digest as Cloudflare commit metadata. If the process loses the deploy response, reconciliation lists deployment history and looks for that digest before retrying. A received deployment URL is checkpointed into the operation before the main state is finalized. Finalization is idempotent if a process exits between the state rename and operation cleanup.

Revoke rotates the state to a new undisclosed capability and deploys an empty inbox there. The old production capability path is absent from the replacement snapshot. A later publish uses the rotated capability, so revocation never restores a previously shared link accidentally. Unlisted capability URLs are bearer links, not authentication, and older immutable deployment URLs remain a separate history-pruning concern.
