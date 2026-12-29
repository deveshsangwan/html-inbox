# HTML Inbox

**Save the HTML your coding agent makes. Find it again after you close the chat.**

Say your agent made a chart of slow SQL queries. Three days later you want to try the index it suggested. Which chat was that report in?

Ask Codex or Claude Code to save the report to HTML Inbox before you close the chat. Later, search for `query` or skim the previews. HTML Inbox keeps a local copy of each page you publish. It doesn’t read your chat history.

**Two 30-second demos** · [Find the SQL review again](https://deveshsangwan.github.io/html-inbox/#find-it-again) · [Read a report from your home server on your phone](https://deveshsangwan.github.io/html-inbox/#demo)

[![HTML Inbox showing saved reports, plans and dashboards grouped by day](docs/assets/library.png)](https://deveshsangwan.github.io/html-inbox/#find-it-again)

[Website](https://deveshsangwan.github.io/html-inbox/) | [Documentation](https://deveshsangwan.github.io/html-inbox/docs/) | [Install for Claude Code or Codex](#set-up-your-agent) | [npm](https://www.npmjs.com/package/html-inbox) | [Upgrading](#update-skills-and-the-cli)

## Why I built it

Thariq Shihipar’s [The Unreasonable Effectiveness of HTML](https://x.com/trq212/status/2052809885763747935) got me asking coding agents for HTML. A chart or a side-by-side comparison was often easier to read than a long answer in a terminal.

Part of the idea for HTML Inbox came from using Theo Browne’s T3 Code on my phone. My agents ran on a home server. When an agent saved `review.html`, I couldn’t open that server path on my phone. A link to `localhost` just pointed back to the phone.

I started by opening the inbox over my home Wi-Fi. Then I set up Tailscale Serve so I could read a review while out for a walk. I keep work and personal reports in separate inboxes on my Mac and sync just the personal one to the server.

## CLI usage and privacy

This build has no usage collector. Once a collector is configured, the CLI will send a usage report by default after the first successful local save each UTC week, including saves by agents. It contains only the week and whether the CLI recorded a save under the same user home in the previous week. The receiving service can see your IP address and request time.

**To disable this before the first command**, set `HTML_INBOX_TELEMETRY_DISABLED=1` in the environment that runs the CLI or agent. For a persistent opt-out across inboxes and `npx`, run `touch ~/.html-inbox-telemetry-disabled` on macOS or Linux, or `New-Item -ItemType File "$HOME/.html-inbox-telemetry-disabled"` in PowerShell. See [CLI usage and privacy](docs/cli-usage.md) for details.

## Try it

Save the [sample report](https://raw.githubusercontent.com/deveshsangwan/html-inbox/main/examples/report.html) as `report.html`. With Node.js 20 or newer and npm, run this command in the same folder.

```sh
npx html-inbox@0.7 publish ./report.html --title "SvelteKit migration report" --type report
```

In a new inbox, `publish` saves the report on your computer and starts a local viewer in the background. Open the printed link on that computer, then choose **Back to inbox**. Search for `migration` to find the saved report by title. You can also search by type or filename.

Publishing saves a copy. You can close the chat or remove a temporary Git worktree and keep the report if the library lives outside the worktree. Embed images and styles in the page so they travel with it.

The [saved reviews tutorial](https://deveshsangwan.github.io/html-inbox/docs/saved-reviews.html) walks through saving a review in Codex, checking the copy before removing a worktree and reopening it in Claude Code.

![Searching for Checkout in the reviews inbox finds the before and after versions by filename and time](site/assets/review-search.png)

## Read the report on your phone over LAN or Tailscale

If your agent runs on a remote machine, its localhost link only works there. Choose how your phone will reach the viewer.

- **On a trusted local network**, [LAN mode](https://deveshsangwan.github.io/html-inbox/docs/lan.html#selected-address) serves the library over HTTP. Use the server’s LAN address to limit which interface listens.
- **Over Tailscale**, connect both devices to your tailnet and check the [prerequisites](https://deveshsangwan.github.io/html-inbox/docs/tailscale.html#prerequisites), including MagicDNS, HTTPS and permission to use Serve.

**Restrict access to trusted readers first.** Anyone who can reach the live viewer can read and delete documents throughout the library. There is no separate reader login.

On the machine that saved the report, stop the running viewer with `npx html-inbox@0.7 viewer stop`. Choose one command for the same inbox.

| Network | Start the viewer |
| --- | --- |
| Trusted LAN | `npx html-inbox@0.7 viewer --lan --host 192.168.1.20` (replace the example IP with the server’s LAN address) |
| Tailscale | `npx html-inbox@0.7 viewer --tailscale` |

Open the printed address on your phone and tap the report. The viewer must stay running. HTML Inbox remembers this mode. To return to local access, stop the viewer again and run `npx html-inbox@0.7 viewer --loopback`.

See the [phone reading tutorial](https://deveshsangwan.github.io/html-inbox/docs/phone-reading.html) for a dedicated inbox and a prompt for a narrow screen.

<details>
<summary>See the example review on a phone</summary>

<img src="site/assets/phone-review.png" width="320" alt="Checkout retries in the phone viewer, with the risk, change and test stacked in one column" />

</details>

## Keep work and personal reports separate

Create [named inboxes](https://deveshsangwan.github.io/html-inbox/docs/named-inboxes.html#work-personal) for `work` and `personal`. Once they exist, add `--inbox personal` to publish, list and viewer commands for that library. For example, ask your agent to “Save this report to my personal inbox in HTML Inbox.”

Use different ports for simultaneous viewers on the same computer. Only one HTML Inbox viewer can use `--tailscale` per Tailscale hostname. It needs the HTTPS root on port 443, even if you choose a different local port.

A shared hub gives readers access to all mounted inboxes, including deletion. Keep work out of any hub you expose to personal devices.

## Sync reports from a personal Mac to a home server

Suppose a migration report already lives on your home server. Configure a route from the Mac’s personal inbox to the server’s personal inbox, then publish a dashboard on your Mac. Once it arrives, you can read both pages from your phone even while the Mac is asleep. The home server and its viewer must stay online. You can also configure routes between servers.

Follow the [personal sync tutorial](https://deveshsangwan.github.io/html-inbox/docs/personal-sync.html) to set up a one-way route between selected inboxes on macOS or Linux. The route can carry existing reports as well as new ones. Sync uses HTTPS on both LAN and Tailscale. Neither viewer mode enables it.

[Back up before enrollment](https://deveshsangwan.github.io/html-inbox/docs/named-inboxes.html#upgrade-060), then [configure workers](https://github.com/deveshsangwan/html-inbox/blob/main/docs/phase2-sync/worker-operations.md) with matching routes, credentials and TLS. Deleting an original propagates to authorized copies on reconnection. Deleting a received copy hides it only in that inbox. Managed storage retains the bytes.

## Set up your agent

Choose **one** install method per agent. The plugins bundle the same skill you can install with the skills CLI. Run the commands on the machine where your agent works. HTML Inbox needs Node.js 20 or newer and npm for the CLI fallback.

**Claude Code** · Install from the [HTML Inbox marketplace on GitHub](https://github.com/deveshsangwan/html-inbox/tree/plugin-directory).

```sh
claude plugin install html-inbox --marketplace deveshsangwan/html-inbox#plugin-directory
```

**Codex** · Add the marketplace once, then install the plugin.

```sh
codex plugin marketplace add deveshsangwan/html-inbox@plugin-directory
codex plugin add html-inbox@html-inbox-plugins
```

**Skills CLI** · For a standalone skill, use Node.js 22.20.0 or newer and npm.

```sh
npx skills add deveshsangwan/html-inbox --skill html-inbox -g
```

### Try it in a new chat

Open a new session in a project with a few commits.

> Review the last five commits. Turn the main changes and risks into a standalone HTML report titled “Release review”. Save it to HTML Inbox and give me the link.

Later, ask “Find my Release review in HTML Inbox.” See [how to save and reopen reports with Codex and Claude Code](https://deveshsangwan.github.io/html-inbox/docs/agent-setup.html#reports).

The skill installs agent instructions. The npm package supplies the executable. The installers are independent: adding a skill does not install a global CLI, and installing the CLI does not add a skill.

On first use, the skill reuses a working, stable `html-inbox` 0.2.x, 0.3.x, 0.4.x, 0.5.x, 0.6.x, or 0.7.x executable or selects the tested fallback `npx --yes html-inbox@0.7.1`. That published fallback supports named libraries, hubs, reader copying, live-reader deletion and managed sync on Linux and macOS. The [CLI resolution reference](skills/html-inbox/references/cli-resolution.md) defines the exact acceptance rules and fallback pin. It keeps that command prefix for the operation and preserves your inbox selection, catalog, port, saved viewer exposure, and Tailscale executable override. It checks actual command support before using newer features and reports unavailable capabilities without changing your destination or upgrading the pin. The HTML Inbox runtime requires Node.js 20 or newer. The fallback needs npm and registry access or a cached package.

### Skills CLI options

`-g` installs the skill for your user across projects. Omit it to install in the current project. The installer lets you choose target agents; use `--agent codex` or `--agent claude-code` to choose explicitly:

```sh
npx skills add deveshsangwan/html-inbox --skill html-inbox --agent codex
```

List the repository's available skills without installing them:

```sh
npx skills add deveshsangwan/html-inbox --list
```

### Optional Cloudflare snapshots

For read-only Cloudflare Pages snapshots, add the remote plugin after the main plugin. Skip this for local reports, LAN or Tailscale.

**Claude Code**

```sh
claude plugin install html-inbox-remote@html-inbox-plugins
```

**Codex**

```sh
codex plugin add html-inbox-remote@html-inbox-plugins
```

**Skills CLI**

```sh
npx skills add deveshsangwan/html-inbox --skill html-inbox-remote -g
```

The main skill covers the live viewer, LAN, Tailscale, and boot services. The remote skill covers static snapshots of eligible local originals with bearer URLs. Each skill can be installed independently. See [agent setup](https://deveshsangwan.github.io/html-inbox/docs/agent-setup.html) for first use and the [official skills CLI](https://github.com/vercel-labs/skills#readme) for installer options.

## Install the CLI for terminal use

Node.js 20 or newer is required. Install the CLI globally:

```sh
npm install --global html-inbox
html-inbox --help
```

For occasional use without a global install:

```sh
npx html-inbox --help
```

You can add a skill later using the commands above. The operational examples below assume the installed `html-inbox` command; from a source checkout, run the same command as `corepack pnpm html-inbox ...`.

## How it works

The CLI validates and stores each document, then opens it through a viewer with an isolated document frame and a restrictive Content Security Policy. The viewer listens on loopback by default, with explicit LAN and Tailscale reader modes for self-hosting.

Every reachable live viewer or hub reader can delete individual documents. Unenrolled inboxes permanently remove the saved files. Publishing and process management stay in the local CLI. Optional Cloudflare Pages publishing deploys read-only static snapshots of eligible local originals. Synced imports, detached imports and fork-inherited originals are excluded. LAN and Tailscale modes serve the live library. See [ADR 0001](docs/adr/0001-static-remote-inbox.md).

The CLI is packaged as a self-contained `html-inbox` executable with no runtime package dependencies.

Library commands select explicit `--inbox` / `--home`, then process `HTML_INBOX_NAME` / `HTML_INBOX_HOME`, then a configured default. Without a binding or default, registered entries require a one-operation choice by exact name or `#N` row in a fully interactive terminal. Redirecting stdin, stdout, or stderr disables the picker. Pipelines, non-TTY callers, and `--json` fail with available names and selector guidance on stderr, leaving stdout empty. Even one entry requires a choice. With no registered entries, legacy `~/.html-inbox` first use remains. A choice never saves a current inbox or default.

Use `html-inbox inbox list --running [--json]` for registered, verified running viewers. Human status, catalog, and document lists use text or tables; use advertised `--json` flags for automation. Check running-only, viewer JSON, and service JSON support separately. Unenrolled plain publication, detached viewer startup, and hub startup retain URL-only stdout. Managed publication prints a saved-local and delivery receipt; its JSON reader URL is `viewer.url`. Exit 2 means durable pending, 3 durable blocked, and 130 cancellation after save when a saved result is present. Preserve that report and its intended target instead of publishing it again. In 0.3.0, viewer status/stop and service commands print readable text by default; add `--json` in scripts that previously parsed their default JSON. Published 0.2.x commands emit JSON without that flag; check help before adding it to an older executable. JSON never prompts; CLI deletion still requires `--force` and remote revocation `--yes`.

## Update skills and the CLI

If you installed a plugin, use your agent’s plugin manager for updates. For a global skill installed with the skills CLI, run the following command.

```sh
npx skills update html-inbox -g
```

For a project installation, run `npx skills update html-inbox -p` from that project. Use `html-inbox-remote` in place of `html-inbox` to update the optional Cloudflare skill. Omitting the skill name updates all skills in the selected scope. Interactive `npx skills update` without scope flags prompts for project, global, or both; `skills check` is an update alias, not a read-only check.

You can also rerun the original individual `skills add` command with the same scope and agent selection. Refresh the complete skill directory, including bundled references and scripts. The skill's npm fallback stays pinned to its tested version until updated skill instructions change it.

### Before upgrading the CLI

Use the old executable to stop all verified viewers, hubs and independent sync workers. Keep the same inbox binding. Confirm that everything has stopped before you back up the library and install the new version. Restart the components you use after upgrading.

If ownership checks fail, publishing and signing stay blocked. Preserve the inbox and follow the [ownership recovery guide](docs/phase2-sync/ownership-recovery.md). Never bypass the checks. Quarantine does not restore the old identity or re-enable publishing.

Read the [changelog](CHANGELOG.md) or go straight to the upgrade notes for [0.7.3](CHANGELOG.md#upgrade-to-073), [0.7.2](CHANGELOG.md#upgrade-to-072), [0.7.1](CHANGELOG.md#upgrade-to-071), [0.7.0](CHANGELOG.md#upgrade-to-070) and [0.6.2](CHANGELOG.md#upgrade-to-062).

HTML Inbox 0.7.x supports Node.js 20 and newer. Install the compatibility line with `npm install -g html-inbox@0.7`. The planned 1.x line initially targets Node >=24.19.0, subject to qualification. See the [release policy and remaining activation gates](docs/release-policy.md).

Version 0.6.0 adds opt-in managed synchronization on POSIX systems, with independently running workers and explicit route, credential and TLS configuration. Ordinary unenrolled libraries remain supported on Windows. Managed publication and deletion have different delivery and retention outcomes; read the [0.6.0 migration and rollback limits](docs/named-inboxes.md#upgrade-to-060) before enrollment. Version 0.5.0 introduced live-reader deletion, 0.4.0 reader copying, and 0.3.0 named libraries and local hubs. Check the executable's `--help` and the running reader for actual capabilities. Updating a skill does not update the CLI or a running viewer.

Upgrading from 0.2.x, 0.3.x, or 0.4.x to 0.5.0 changes live reader permissions. After an authorized update and restart, every reachable loopback, LAN, and Tailscale reader can permanently delete individual documents. Every live hub reader can delete from all mounted inboxes, including stopped or privately served sources; filters do not limit authority. Deletion is always available in 0.5.x. Publishing, process control, and hub membership stay in the local CLI. Original source files and existing static copies remain unchanged, and static snapshots remain read-only.

Before an authorized upgrade, review saved exposure and frozen hub membership because these determine who gains deletion authority. Stop each old viewer with the executable that started it and the same inbox binding, then confirm shutdown through status. Use Ctrl-C for foreground viewers and hubs. Keep the old executable until shutdown is verified, then upgrade and restart the intended viewers and hubs. Existing session authorization covers these steps when it includes the permission change.

Versions 0.2.x through 0.7.x share private control protocol 3. Compatible running viewers keep their loaded code until restarted. The 0.5.0 update preserves stored documents and saved exposure. Existing static readers gain 0.4.0 copy controls only through owner-controlled snapshot regeneration and publishing.

For the 0.3 upgrade, add `--json` to viewer status/stop and service commands used by automation. Once catalog entries exist, bind unbound jobs with `--inbox`, absolute `--home`, `HTML_INBOX_NAME` / `HTML_INBOX_HOME`, or a deliberate default. With no entries, legacy home selection remains. The [named-inbox migration guide](docs/named-inboxes.md#upgrade-from-02x) covers the change.

Before changing CLI versions, stop an older viewer using the executable that started it. The new CLI refuses to control unverifiable older process records. Confirm the viewer has stopped before installing the new version. For a global install:

```sh
html-inbox viewer stop
npm install --global html-inbox@latest
html-inbox --version
html-inbox viewer
```

Stop an old foreground viewer with Ctrl-C. If you use a boot service, follow the [service update instructions](https://deveshsangwan.github.io/html-inbox/docs/boot-services.html#updating) to uninstall and reinstall it when Node or CLI paths change. Updates preserve stored documents and saved exposure settings.

## Set up a source checkout for development

Use Node.js 24 for source development and release tooling. The installed CLI supports Node.js 20 or newer. Clone the repository and use its pinned pnpm version and lockfile:

```sh
git clone https://github.com/deveshsangwan/html-inbox.git
cd html-inbox
corepack enable
corepack pnpm install --frozen-lockfile
corepack pnpm build
corepack pnpm html-inbox --help
```

Run subsequent source commands from the checkout root. See [Development](#development) for the full test gate.

## Publish a document

```sh
html-inbox publish ./examples/report.html \
  --title "Quarterly migration report" \
  --type report
```

Unenrolled publication stores the original HTML in the selected library, starts or reuses the background viewer, and prints its usable document URL. Managed publication saves durably before independent viewer/delivery work and reports those states separately, including a missing viewer. With no registered libraries, binding, or default, first use stores documents under `~/.html-inbox`. Set `HTML_INBOX_HOME` to choose another library or `HTML_INBOX_PORT` to select a port. Publishing preserves saved exposure and reuses an exposed viewer's network URL when that viewer is ready.

On POSIX filesystems that enforce Unix permissions, ordinary library operations create and tighten managed directories to `0700` and files to `0600`. Catalog inspection, picker reads, and hub source reads do not repair source permissions. On Windows, privacy depends on the filesystem's existing and inherited access control lists. The CLI does not install or verify owner-only Windows ACLs. Keep `HTML_INBOX_HOME` in a protected local user directory and restrict access to its files and subdirectories, including `remote` state containing bearer capabilities. Follow the [Windows storage prerequisites](docs/threat-model.md#windows-storage-prerequisites) before storing sensitive reports or configuring remote publishing.

HTML documents are limited to 10 MiB by default. `HTML_INBOX_MAX_BYTES` sets the ordinary publish/read input limit. It cannot raise managed storage's separate 10 MiB body cap; a lower input limit can still reject managed publication. Managed descriptors are bounded to 64 KiB, the ledger to 64 MiB, and canonical records including terminal history to 10,000. Enrollment can block on oversized, corrupt, unsupported-metadata or over-capacity legacy content; inspect the failure without discarding history or bypassing the barrier. See [managed limits](docs/named-inboxes.md#upgrade-to-060).

Start or reuse the viewer in the background. The command returns after a verified readiness check, and the viewer keeps running when the terminal closes:

```sh
html-inbox viewer
```

Use `html-inbox viewer --foreground` to keep it attached for debugging, containers, or a service manager. Failed background startup reports an error and keeps diagnostics under the protected inbox home.

Detachment does not escape an agent's systemd scope or provide automatic restart. If that scope is stopped, its viewer stops too. Use the explicit [boot service](docs/self-hosting.md#start-at-boot) for links that must survive agent cleanup, logout, or reboot.

Versions 0.2.x, 0.3.x, 0.4.x, 0.5.x, 0.6.x, and 0.7.x share private control protocol 3. Stop a viewer started by 0.1.0 with its original executable before upgrading; newer CLIs refuse to signal incompatible or unverified process records. Restart an existing compatible viewer after updating to load the new code and reader controls.

Manage the local library and viewer:

```sh
html-inbox list
html-inbox delete <document-id>
html-inbox viewer status
html-inbox viewer stop
```

Use `--json` with `publish`, `list`, `preferences`, `delete`, viewer status/stop, or service commands for automation. Non-interactive CLI deletion requires `--force`. The viewer also supports server-rendered search across title, type, and source file name.

In a live viewer or combined hub, choose **Delete** from a document's three-dot menu in the list or its document options. The confirmation shows the title, filename, and inbox, explains permanent deletion, and defaults to Cancel. Confirming removes that document from its original inbox. There is no Undo or bulk deletion. The original source file, existing exports, and remote snapshots remain unchanged. Static exported or hosted copies are read-only and contain no live viewer credentials.

For an inbox enrolled in managed sync, deleting an original also propagates deletion to its authorized copies when they reconnect. Deleting a received copy hides it only in the selected inbox. Saved bytes remain retained, so managed deletion does not free disk space. Existing exports and hosted snapshots stay independent.

## Reading documents and appearance

The inbox has a compact searchable list. Documents open beneath a slim toolbar on mobile and desktop. **Hide frame** gives the document the available browser area; the small **Show frame** button restores the toolbar. The iframe remains mounted, preserving document state and scroll. Document metadata is available in the details menu.

Choose **Viewer options → Copy content...** to copy saved **Document text** or individual **Code blocks** as plain text. Use **Copy all**, select a portion and choose **Copy selection**, or pick a numbered code block. Code indentation, tabs, and trailing whitespace are preserved after normal HTML parsing. The preview stays loaded while the dialog is open.

Copy text comes from the saved HTML, so scripted changes, edited form values, and chart visuals may be missing; CSS-hidden text can remain. To copy a selection from the current preview, use the browser's keyboard, context menu, or touch Copy. When automatic copying is unavailable or denied, use **Select all** in the dialog and your device's Copy command. This fallback also supports ordinary HTTP LAN readers. Copying changes only the reader's clipboard, and works in named viewers, the live hub, and newly generated static snapshots.

If text stays fully selected after **Select all**, close and reopen the dialog before selecting a smaller portion.

Appearance defaults to **System**, with **Light** and **Dark** overrides in the reader. The selected appearance applies to the inbox, frame, and documents that support it. Browser choices persist on that origin and device; they do not write to the CLI's preferences or sync across devices. Selecting System follows the reader's OS. The inbox page has a light and dark switch, and switching to the look the device already uses returns to System.

Set the initial appearance for readers without a browser override:

```sh
html-inbox preferences --appearance system
html-inbox preferences --appearance dark
html-inbox preferences --json
```

The saved default lives in `<HTML_INBOX_HOME>/preferences.json`, or `~/.html-inbox/preferences.json` with the default home. Static exports capture it when created. Explicit agent setup offers this choice once and can be skipped; ordinary publishing never waits for an appearance question. Older CLIs, including 0.2.0, lack `preferences`; the skill checks command support before using it.

New documents generated with the skill include light and dark styles and follow viewer appearance, with an OS fallback when opened standalone. Existing HTML remains unchanged; hardcoded colors may need adaptation. Intentional white paper previews and chart or image colors stay authored. See the [document appearance contract](https://github.com/deveshsangwan/html-inbox/blob/main/skills/html-inbox/references/document-appearance.md) and the skill's [design reference](https://github.com/deveshsangwan/html-inbox/blob/main/skills/html-inbox/references/document-design.md).

## Serve the live inbox on a home server

Expose the complete live library to devices that can reach a LAN port:

```sh
html-inbox viewer --lan
html-inbox viewer --lan --host 192.168.1.20 --port 4321
```

LAN mode trusts everyone who can reach that port. There is no password, login, or reader token. First LAN startup, or a switch from another mode, binds `0.0.0.0` unless `--host` is supplied. An existing LAN configuration retains its saved host, including with explicit `--lan`. The CLI reports concrete interface URLs instead of a wildcard browser URL. `--host` selects an IP address on a multi-interface server, and `--port` overrides `HTML_INBOX_PORT`. The operating system's firewall determines which devices can reach the listener.

Use an existing installed, connected Tailscale client to serve HTTPS within your tailnet:

```sh
html-inbox viewer --tailscale
```

Tailscale must already be signed in, with MagicDNS and HTTPS available. Reader access follows your tailnet policy. HTML Inbox keeps its backend on loopback, checks existing Serve and Funnel configuration, and refuses a conflicting route. It reports the verified HTTPS tailnet URL. It never installs Tailscale, logs in, changes access rules, enables Funnel, or resets all Serve configuration. Cleanup removes only its verified owned route. See the [Tailscale integration notes](docs/tailscale.md).

`--loopback`, `--lan`, and `--tailscale` are mutually exclusive. Status reports the active mode and URLs. Commands without explicit networking options reuse the saved configuration, including after `viewer stop`. To return an exposed viewer to loopback, run `viewer stop`, then `viewer --loopback`. Publishing through the local CLI updates the live inbox for its readers. Every reachable reader can also delete documents, with no startup grant, login, or mode restriction. Reader health responses contain no inbox or process identity; publishing and lifecycle control have no reader HTTP endpoints.

## Start the viewer at boot

Boot services are installed explicitly. Linux uses a systemd system service; macOS uses a LaunchDaemon. Both start before login and run the viewer as a selected normal user. Installation and removal require administrator privileges; ordinary viewer startup does not change boot configuration.

```sh
html-inbox viewer service status
```

See the [service setup instructions](docs/self-hosting.md) for installation, removal, custom inbox paths, exposure configuration, and behavior under `sudo`. A boot service needs deliberately installed Node and CLI executables at stable absolute paths. Do not use an npm cache entry from the skill fallback as the persistent service executable. Keep the selected paths available across reboot. Removing a service preserves the library's documents.

## Export a static inbox

Build a provider-independent static snapshot without contacting a hosting service:

```sh
html-inbox export --out ./html-inbox-export
```

The command prints the private inbox path, document count, and content hash. The deployed site root deliberately does not link to the inbox. Treat the generated `/i/<capability>/` path as a bearer secret: anyone who receives it can read that snapshot.

Exports preserve the original document bytes, include a browser-side library search, and replace a recognized prior export from a sibling staging directory. The same filesystem privacy prerequisites apply to the export output and its parent directory. Unrelated directories are refused. `security-headers.json` records the semantic security policies that a hosting adapter must install on every corresponding route alias. Use `--json` for automation or `--capability <value>` to reproduce a known 128-bit path; normally the command should generate the capability for you.

## Publish a remote inbox

HTML Inbox can deploy eligible local originals as an unlisted static snapshot to a Cloudflare Pages project you own. Public static and cloud exports exclude every report with origin provenance, including synced imports, detached imports and originals inherited by a fork. Reading or relaying an authorized copy does not authorize public republication. Authenticate Wrangler once:

```sh
npx --yes wrangler@4.86.0 login
```

For non-interactive use, provide a Cloudflare API token with Account / Cloudflare Pages / Edit permission through `CLOUDFLARE_API_TOKEN`. The account ID is explicit configuration, not a secret; the token is inherited by Wrangler and is never written into HTML Inbox state or passed as a command argument.

Configure a target and publish:

```sh
html-inbox remote init \
  --account <cloudflare-account-id> \
  --project <pages-project-name>
html-inbox remote publish
```

`remote init` creates the Pages project when it does not exist. An existing project requires `--adopt` because the first publish will replace its complete contents. The publish command prints the production capability URL. Anyone with that URL can read and reshare the complete snapshot; this is an unlisted bearer link, not authentication.

Inspect and recover remote state:

```sh
html-inbox remote status
html-inbox remote reconcile
```

Every mutation records durable intent in local files under the storage protections described above before its remote side effect. If a request times out after Cloudflare may have accepted it, `remote reconcile` checks deployment history for the operation ID and snapshot digest before retrying.
If project creation was ambiguous, reconciliation requires `--adopt` before accepting the discovered project.

Revoke the shared production route:

```sh
html-inbox remote revoke
```

Revocation rotates to a new undisclosed empty capability and removes the previously shared route from the production deployment. It cannot erase older immutable deployment URLs; prune sensitive deployment history in Cloudflare before treating historical content as inaccessible. Use `--json` on remote commands for automation and `--yes` for non-interactive revoke.

## Supported HTML

HTML Inbox accepts UTF-8 `.html` and `.htm` files. HTTPS links in `<a href>` are allowed, along with relative and fragment links; other navigation is rejected. Non-allowlisted external resources produce advisory warnings. The runtime CSP blocks many warned features, but its script permissions are broader than the canonical Tailwind browser and Mermaid v11 entry URLs recognized by validation; a warning does not prove blocking. Accepted HTML is still untrusted: validation is a compatibility and policy gate, not sanitization.

Document-relative assets also produce advisory warnings. See [HTML compatibility](docs/html-compatibility.md) for supported resources and ways to embed them.

Documents render inside an iframe sandbox without `allow-same-origin`, popup, or top-navigation permission. Links and allowed scripts can navigate the current preview frame; `_blank` links remain blocked. Viewer responses default to `no-referrer`, but author markup or script can override that policy or place data directly in a destination URL. Do not open stored document files directly in a browser. Choose LAN or Tailscale exposure explicitly. Everyone who can reach the live viewer can read and delete documents in the complete library; hub filters do not restrict that authority.

See [the architecture](docs/architecture.md) and [threat model](docs/threat-model.md) before changing storage, validation, rendering, or hosting behavior.

Existing local users can follow the [remote migration guide](docs/remote-migration.md). Maintainers should use the [release checklist](docs/releasing.md); registry publication is not automatic.

## Development

Use Node.js 24 from the checkout root. Build or run the unit and integration tests:

```sh
corepack pnpm typecheck
corepack pnpm build
corepack pnpm test
```

Install Chromium before running the full verification gate:

```sh
corepack pnpm exec playwright install chromium
corepack pnpm verify
```

`verify` runs typechecking, a clean build, unit and integration tests, Chromium browser tests, website checks, and the package smoke test. Named tests exercise validation, storage, static export determinism, Cloudflare command recording, remote-operation recovery, security headers, and escaping of untrusted metadata. The browser suite checks theme persistence, search, and document isolation. The full CI matrix builds with Node 24 and tests the CLI on Linux with Node 20 and 24, macOS with Node 20, and Windows with Node 24.

Pull requests select checks from the complete merge diff, including when the target branch changes. Title and description edits leave running checks alone. The **Select checks** log lists the decision. Website checks always run. Changes to the website checker scripts run the full matrix. CLI source edits run Source and Browser, while the independent Skills checks use disposable executables and the published npm fallback. Edits to up to six top-level CLI test files alone run those suites on all four platform combinations, alongside typechecking, the build, harness and package checks. Deleted suites, larger batches and changes to shared inputs expand coverage. An unknown path, an unverifiable diff or a push to `main` or `release/0.7` runs the full matrix.

For draft PRs that need the broad Source suite but no Skills checks, **Draft feedback** runs all source tests on Linux and Windows with Node 24. Browser coverage stays unchanged. Marking the PR ready for review triggers **Verify** with Linux and macOS Node 20 source coverage restored. Only Verify should be required for merging. Workflow edits and unknown inputs always get the full matrix, even in drafts.

For full Source runs, Linux and macOS run the two deadline-sensitive sync groups on separate runners for each Node version. Each group checks its compiled inventory and runs serially. The general job runs the remaining suites in parallel. When renaming a serial suite, update its [shard assignment](scripts/run-unit-tests.mjs).

On Windows, the full Source job runs all suites together with Node's default test concurrency. For focused checks, each platform and Node version runs the selected files serially in a single job. When both browser and skill checks are selected, they share a macOS runner.

When adding dependencies between suites, update [the selection rules](scripts/ci-scope.mjs) and run `pnpm test:harness`. Local `pnpm verify` always runs the full local suite.

### TypeScript compiler

`typecheck`, `build`, and the CLI package's `prepack` use [tsc-rs](https://github.com/pingdotgg/ts-rust/tree/v0.7.0), pinned to `0.7.0`, with the standard checker settings. The existing ES2022 target, Node16 modules and resolution, strict checks, Node types, declaration emit, and `src`/`dist` layout remain configured in the two tsconfigs. There are no project references, watch commands, or framework typechecks.

`build` emits JavaScript and declarations. The CLI package's `bundle` command bundles `dist/index.js` with ncc; `npm pack` compiles and bundles through `prepack`. Keep the emitting build in validation: [upstream issue 86](https://github.com/pingdotgg/ts-rust/issues/86) can hide declaration diagnostics during `--noEmit` checks. The published CLI contains the ncc bundle, not the intermediate declarations.

No repository code imports the TypeScript compiler API, so there is no direct `typescript` dependency. ncc retains its own bundled JavaScript TypeScript compiler for TypeScript inputs; this repository feeds it emitted JavaScript. That upstream implementation and editor language services are separate from the migrated CLI commands.

Use the frozen lockfile and keep optional dependencies enabled. CI needs `@tsc-rs/linux-x64` on Linux and `@tsc-rs/win32-x64` on Windows; the npm package also supports macOS and Linux/Windows arm64. No Rust toolchain is needed. pnpm explicitly disables the optional `tsc-rs` postinstall optimization, so its Node launcher starts the native compiler without running dependency build scripts. Check the installed release with `corepack pnpm list tsc-rs --depth 0`; `tsc-rs --version` reports the underlying TypeScript `7.1.0-dev`, not `0.7.0`. To roll back, revert the migration commit with `git revert`, then reinstall with `corepack pnpm install --frozen-lockfile`.

Documentation changes do not require an npm release. npm receives changes to `packages/cli/README.md` with the next normal package release.

## License

MIT
