# HTML Inbox

**Run your agent on a home server. Read its reports on your phone or Mac.**

HTML Inbox is a searchable local library for HTML reports, dashboards and plans from Codex, Claude Code and other tools. Skim previews across projects or search by title, type or filename.

- **Read from another device.** Using T3 Code from your phone while your agent runs on a home server? Open the library on your [trusted LAN](https://deveshsangwan.github.io/html-inbox/docs/lan.html) or over HTTPS with [Tailscale Serve](https://deveshsangwan.github.io/html-inbox/docs/tailscale.html). A new inbox stays local by default.
- **Keep work and personal reports separate.** [Named inboxes](https://deveshsangwan.github.io/html-inbox/docs/named-inboxes.html#work-personal) have their own documents, viewer settings and sync configuration.
- **Sync between your Mac and servers.** [Managed sync](https://deveshsangwan.github.io/html-inbox/docs/named-inboxes.html#sync) can copy personal reports from your Mac to a home server over your local network (LAN) or Tailscale while work stays local. You choose which Linux or macOS inboxes participate and configure each route.

[Watch the 30-second demo](https://deveshsangwan.github.io/html-inbox/#demo) | [Website](https://deveshsangwan.github.io/html-inbox/) | [Documentation](https://deveshsangwan.github.io/html-inbox/docs/) | [GitHub](https://github.com/deveshsangwan/html-inbox) | [Upgrading](https://github.com/deveshsangwan/html-inbox/blob/main/README.md#update-skills-and-the-cli)

![HTML Inbox library showing generated reports, plans and dashboards as page previews grouped by day](https://raw.githubusercontent.com/deveshsangwan/html-inbox/main/docs/assets/library.png)

## CLI usage and privacy

This build has no usage collector. Once a collector is configured, the CLI will send a usage report by default after the first successful local save each UTC week, including saves by agents. It contains only the week and whether the CLI recorded a save under the same user home in the previous week. The receiving service can see your IP address and request time.

**To disable this before the first command**, set `HTML_INBOX_TELEMETRY_DISABLED=1` in the environment that runs the CLI or agent. For a persistent opt-out across inboxes and `npx`, run `touch ~/.html-inbox-telemetry-disabled` on macOS or Linux, or `New-Item -ItemType File "$HOME/.html-inbox-telemetry-disabled"` in PowerShell. See [CLI usage and privacy](https://github.com/deveshsangwan/html-inbox/blob/main/docs/cli-usage.md) for details.

## Try it

Save the [sample report](https://raw.githubusercontent.com/deveshsangwan/html-inbox/main/examples/report.html) as `report.html`. With Node.js 20 or newer and npm, run this command in the same folder.

```sh
npx html-inbox@0.7 publish ./report.html --title "SvelteKit migration report" --type report
```

In a new inbox, `publish` saves the report on your computer and starts a local viewer in the background. Open the link it prints, then choose **Back to inbox** to see the library.

Publishing saves a copy. You can close the chat or remove a temporary Git worktree and keep the report if the library lives outside the worktree. Embed images and styles in the page so they travel with it.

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

## Keep work and personal reports separate

Create [named inboxes](https://deveshsangwan.github.io/html-inbox/docs/named-inboxes.html#work-personal) for `work` and `personal`. Once they exist, add `--inbox personal` to publish, list and viewer commands for that library. For example, ask your agent to “Save this report to my personal inbox in HTML Inbox.”

Use different ports for simultaneous viewers on the same computer. Only one HTML Inbox viewer can use `--tailscale` per Tailscale hostname. It needs the HTTPS root on port 443, even if you choose a different local port.

A shared hub gives readers access to all mounted inboxes, including deletion. Keep work out of any hub you expose to personal devices.

## Sync reports from a personal Mac to a home server

Suppose a migration report already lives on your home server. Configure a route from the Mac’s personal inbox to the server’s personal inbox, then publish a dashboard on your Mac. Once it arrives, you can read both pages from your phone even while the Mac is asleep. The home server and its viewer must stay online. You can also configure routes between servers.

Sync uses HTTPS on both LAN and Tailscale. Neither viewer mode enables it. [Back up before enrollment](https://deveshsangwan.github.io/html-inbox/docs/named-inboxes.html#upgrade-060), then [configure workers](https://github.com/deveshsangwan/html-inbox/blob/main/docs/phase2-sync/worker-operations.md) with matching routes, credentials and TLS. Deleting an original propagates to authorized copies on reconnection. Deleting a received copy hides it only in that inbox. Managed storage retains the bytes.

## Set up your agent

Install the main skill for agent publishing and viewer operation. The current skills CLI requires Node.js 22.20.0 or newer and npm for installation and updates:

```sh
npx skills add deveshsangwan/html-inbox --skill html-inbox -g
```

Once the skill is loaded, try this in a project with a few commits.

> Review the last five commits. Turn the main changes and risks into a standalone HTML report titled “Release review”. Save it to HTML Inbox and give me the link.

Later, ask “Find my Release review in HTML Inbox.” See [how to save and reopen reports with Codex and Claude Code](https://deveshsangwan.github.io/html-inbox/docs/agent-setup.html#reports).

A skill supplies agent instructions; this npm package supplies the executable. The installers are independent. Adding a skill does not install a global CLI, and installing the CLI does not add a skill.

On first use, the skill reuses a working, stable `html-inbox` 0.2.x, 0.3.x, 0.4.x, 0.5.x, 0.6.x, or 0.7.x executable or uses its tested, version-pinned npm fallback for the operation. The tested fallback is the published `npx --yes html-inbox@0.7.1`; it includes named selection, the picker, hubs, reader copying, live-reader deletion and managed sync on Linux and macOS. The [CLI resolution reference](https://github.com/deveshsangwan/html-inbox/blob/main/skills/html-inbox/references/cli-resolution.md) defines the exact acceptance rules and pin. It preserves your inbox selection, catalog, port, saved viewer exposure, and Tailscale executable override. It checks actual command support before using newer features and reports unavailable capabilities without changing your destination or upgrading the pin. The HTML Inbox runtime requires Node.js 20 or newer. The fallback needs npm and registry access or a cached package.

`-g` installs for your user across projects. Omit it for the current project. Choose an agent interactively or add `--agent codex` or `--agent claude-code`:

```sh
npx skills add deveshsangwan/html-inbox --skill html-inbox --agent codex
npx skills add deveshsangwan/html-inbox --list
```

`--list` shows the repository's available skills without installing them. The optional Cloudflare skill installs separately:

```sh
npx skills add deveshsangwan/html-inbox --skill html-inbox-remote -g
```

The main skill handles the live viewer, LAN, Tailscale, and boot services. The remote skill handles Cloudflare Pages static snapshots, recovery, and revocation. Neither skill requires the other to be installed. See [agent setup](https://deveshsangwan.github.io/html-inbox/docs/agent-setup.html) and the [official skills CLI](https://github.com/vercel-labs/skills#readme).

## Install the CLI for terminal use

Node.js 20 or newer is required. Install once for regular use:

```sh
npm install --global html-inbox
html-inbox --help
```

Or run it without a global install:

```sh
npx html-inbox --help
```

You can add a skill later with the commands above. Read the [documentation website](https://deveshsangwan.github.io/html-inbox/docs/) for installation, publishing, self-hosting, static sharing, command reference, and troubleshooting. Source and maintainer guides are in the [project repository](https://github.com/deveshsangwan/html-inbox#readme).

## How it works

HTML Inbox stores generated HTML reports in a local library, previews them through a sandboxed viewer, and can publish unlisted snapshots of eligible local originals to a user-owned Cloudflare Pages project. Public static and cloud exports exclude synced imports, detached imports and fork-inherited originals. The live viewer listens on loopback by default.

Library commands choose explicit `--inbox` / absolute `--home`, then process `HTML_INBOX_NAME` / `HTML_INBOX_HOME`, then a configured default. Without a binding or default, registered entries require a choice by exact name or `#N` row for that operation, with stdin, stdout, and stderr all attached to TTYs. Redirecting any one of those streams disables the picker. Pipelines, non-TTY callers, and `--json` fail with names and explicit-selector guidance on stderr, leaving stdout empty. Even one entry requires a choice; no choice changes a default or current inbox. With no registered entries, legacy first use at `~/.html-inbox` remains. `HTML_INBOX_HOME` also works with the legacy fallback.

Human status, catalog, and document lists use text or tables. Use advertised `--json` flags for automation and `html-inbox inbox list --running [--json]` for registered, verified running viewers. Check running-only, viewer JSON, and service JSON support separately. Unregistered libraries are not auto-discovered. Unenrolled plain publication, detached viewer startup, and hub startup keep URL-only stdout. Managed publication prints a saved-local and delivery receipt; JSON uses `viewer.url` for the reader link and includes `local.durable`, delivery and worker state. Exit 2 means durable pending, 3 durable blocked, and 130 cancellation after save when a saved result is present. Preserve the saved report, intended target and retry obligations; nonzero delivery status does not authorize duplicate publication or a new target. In 0.3.0, viewer status/stop and service commands print readable text by default; add `--json` in scripts that previously parsed their default JSON. Published 0.2.x commands emit JSON without that flag; check help before adding it to an older executable. JSON never prompts; CLI deletion still requires `--force` and remote revocation `--yes`.

On POSIX filesystems that enforce Unix permissions, ordinary library operations create and tighten managed directories to `0700` and files to `0600`. Catalog inspection, picker reads, and hub source reads do not repair source permissions. On Windows, privacy relies on existing and inherited filesystem ACLs. The CLI does not install or verify owner-only Windows ACLs. Use a protected local user directory and restrict access throughout its subtree, including remote-state files containing bearer capabilities. See the [Windows storage prerequisites](https://github.com/deveshsangwan/html-inbox/blob/main/docs/threat-model.md#windows-storage-prerequisites) before storing sensitive content. Exports and temporary credential logs need protected locations too.

## Update skills and the CLI

Skill updates and npm package updates are separate. Update the global main skill by name:

```sh
npx skills update html-inbox -g
```

For project scope, run `npx skills update html-inbox -p` from that project. Substitute `html-inbox-remote` to update the optional Cloudflare skill. Omitting the name updates all skills in the selected scope. Interactive `npx skills update` without scope flags prompts for scope; `skills check` is an update alias, not a read-only check.

You can also rerun the original `skills add` command with the same scope and agent selection. Refresh the whole skill, including its bundled references and scripts. The npm fallback remains pinned until updated skill instructions change it.

### Before upgrading the CLI

Use the old executable to stop all verified viewers, hubs and independent sync workers. Keep the same inbox binding. Confirm that everything has stopped before you back up the library and install the new version. Restart the components you use after upgrading.

If ownership checks fail, publishing and signing stay blocked. Preserve the inbox and follow the [ownership recovery guide](https://github.com/deveshsangwan/html-inbox/blob/main/docs/phase2-sync/ownership-recovery.md). Never bypass the checks. Quarantine does not restore the old identity or re-enable publishing.

Read the [changelog](https://github.com/deveshsangwan/html-inbox/blob/main/CHANGELOG.md) or go straight to the upgrade notes for [0.7.3](https://github.com/deveshsangwan/html-inbox/blob/main/CHANGELOG.md#upgrade-to-073), [0.7.2](https://github.com/deveshsangwan/html-inbox/blob/main/CHANGELOG.md#upgrade-to-072), [0.7.1](https://github.com/deveshsangwan/html-inbox/blob/main/CHANGELOG.md#upgrade-to-071), [0.7.0](https://github.com/deveshsangwan/html-inbox/blob/main/CHANGELOG.md#upgrade-to-070) and [0.6.2](https://github.com/deveshsangwan/html-inbox/blob/main/CHANGELOG.md#upgrade-to-062).

HTML Inbox 0.7.x supports Node.js 20 and newer. Install the compatibility line with `npm install -g html-inbox@0.7`. The planned 1.x line initially targets Node >=24.19.0, subject to qualification. See the [release policy and remaining activation gates](https://github.com/deveshsangwan/html-inbox/blob/main/docs/release-policy.md).

Version 0.6.0 adds opt-in managed synchronization on POSIX systems, with independent workers and explicit route, credential and TLS configuration. Ordinary unenrolled libraries remain supported on Windows. Read the [0.6.0 migration and rollback limits](https://github.com/deveshsangwan/html-inbox/blob/main/docs/named-inboxes.md#upgrade-to-060) before enrollment. Version 0.5.0 introduced live-reader deletion, 0.4.0 reader copying, and 0.3.0 named libraries and local hubs. Check the executable's `--help` and the running reader for actual capabilities. Updating a skill does not update the CLI or a running viewer.

Upgrading from 0.2.x, 0.3.x, or 0.4.x to 0.5.0 changes live reader permissions. After an authorized update and restart, every reachable loopback, LAN, and Tailscale reader can permanently delete individual documents. Every live hub reader can delete from all mounted inboxes, including stopped or privately served sources; filters do not limit authority. Deletion is always available in 0.5.x. Publishing, process control, and hub membership stay in the local CLI. Original source files and existing static copies remain unchanged, and static snapshots remain read-only.

Before an authorized upgrade, review saved exposure and frozen hub membership because these determine who gains deletion authority. Stop each old viewer with the executable that started it and the same inbox binding, then confirm shutdown through status. Use Ctrl-C for foreground viewers and hubs. Keep the old executable until shutdown is verified, then upgrade and restart the intended viewers and hubs. Existing session authorization covers these steps when it includes the permission change.

Versions 0.2.x through 0.7.x share private control protocol 3. Compatible running viewers keep their loaded code until restarted. The 0.5.0 update preserves stored documents and saved exposure. Existing static readers gain 0.4.0 copy controls only through owner-controlled snapshot regeneration and publishing.

For the 0.3 upgrade, add `--json` to viewer status/stop and service commands used by automation. Once catalog entries exist, bind unbound jobs with `--inbox`, absolute `--home`, `HTML_INBOX_NAME` / `HTML_INBOX_HOME`, or a deliberate default. With no entries, legacy home selection remains. The [named-inbox migration guide](https://github.com/deveshsangwan/html-inbox/blob/main/docs/named-inboxes.md#upgrade-from-02x) covers the change.

Before changing CLI versions, stop an older viewer with the executable that started it. The new CLI refuses unverified older process records. Confirm the viewer has stopped before installing the new version:

```sh
html-inbox viewer stop
npm install --global html-inbox@latest
html-inbox --version
html-inbox viewer
```

Stop an old foreground viewer with Ctrl-C. Reinstall boot services after Node or CLI updates so they capture the correct executable paths. See [service updates](https://deveshsangwan.github.io/html-inbox/docs/boot-services.html#updating). Your documents and saved exposure settings persist.

## Managed sync in 0.6.0

Enrollment is a deliberate POSIX format upgrade, not part of installation or ordinary publishing. Before a consistent backup or enrollment/runtime change, stop older writers through their original executable and verify every independent worker, viewer and mounting hub has settled. Pausing retries is not quiescence because authorized incoming pushes can continue. There is no in-place downgrade or unenroll command; an older CLI must not write an enrolled home. Preserve an offline pre-enrollment backup and follow the explicit restore-quarantine/fork procedure for copied homes.

Managed bodies are capped at 10 MiB, descriptors 64 KiB, ledger metadata 64 MiB and canonical records including terminal history 10,000. HTML_INBOX_MAX_BYTES can change the ordinary input/read limit but cannot raise managed caps. Retained bodies and orphans have no general reclamation or secure-erasure guarantee. Routes, origin grants, credentials and TLS are explicit configuration; worker supervision is separate and manual. Read the [operator guide](https://github.com/deveshsangwan/html-inbox/blob/main/docs/phase2-sync/worker-operations.md) and [migration limits](https://github.com/deveshsangwan/html-inbox/blob/main/docs/named-inboxes.md#upgrade-to-060) before acting.

## Use the viewer

Start or reuse a background viewer, inspect it, and stop it:

```sh
html-inbox viewer
html-inbox viewer status
html-inbox viewer stop
```

Startup waits for verified readiness. Use `--foreground` for debugging, containers, or service managers. Unenrolled publication starts or reuses the same viewer and prints its document URL. Managed publication durably saves before independent viewer/delivery work; its receipt reports readiness separately, with `viewer.url` only when available.

Detachment does not escape an agent's systemd scope or provide automatic restart. Use an explicit [boot service](https://github.com/deveshsangwan/html-inbox/blob/main/docs/self-hosting.md#start-at-boot) for links that must survive agent cleanup, logout, or reboot. Graceful shutdown diagnostics include the timestamp, PID, and shutdown reason in `viewer.log`, foreground stderr, or the service journal.

Versions 0.2.x, 0.3.x, 0.4.x, 0.5.x, 0.6.x, and 0.7.x share private control protocol 3. Stop a viewer started by 0.1.0 with its original executable before upgrading; newer CLIs refuse incompatible or unverified process records. Restart an existing compatible viewer after updating to load the new code and reader controls.

Explicit self-hosting modes serve the complete live inbox for reading and searching:

```sh
html-inbox viewer --lan --host 192.168.1.20 --port 4321
html-inbox viewer --tailscale
```

LAN mode trusts everyone who can reach the port, with no login or reader token. First LAN startup or a switch from another mode binds `0.0.0.0` without `--host`; existing LAN configuration retains its saved host, including with explicit `--lan`. Tailscale mode uses an already installed and connected Tailscale client, HTTPS Serve, and your tailnet access policy. MagicDNS and HTTPS must be available. The backend stays on loopback. HTML Inbox refuses conflicting Serve/Funnel settings, preserves unrelated services, and removes only its verified owned route. Every reachable live reader can read and permanently delete individual documents, including on loopback. Deletion needs no startup grant or separate login. Publishing and viewer management remain local CLI operations.

Choose **Delete** from a live document's three-dot menu in the list or its document options. The confirmation shows its title, filename, and inbox, defaults to Cancel, and explains that deletion is permanent. A hub deletes from the document's original mounted inbox, bound to its captured canonical root, UUID, and filesystem identity under the same OS account. Filters do not limit deletion authority. There is no Undo or bulk deletion. The original source file, existing exports, and remote snapshots remain unchanged. Static exported and hosted copies are read-only and contain no live viewer credentials.

For an inbox enrolled in managed sync, deleting an original also propagates deletion to its authorized copies when they reconnect. Deleting a received copy hides it only in the selected inbox. Saved bytes remain retained, so managed deletion does not free disk space. Existing exports and hosted snapshots stay independent.

`--loopback`, `--lan`, and `--tailscale` are mutually exclusive. Commands without explicit networking options reuse the saved configuration. Stop an exposed viewer, then start with `--loopback` to return to local access. `--port` overrides `HTML_INBOX_PORT`; `HTML_INBOX_HOME` selects the library. Use `HTML_INBOX_TAILSCALE_COMMAND` to select an existing Tailscale executable when needed.

Explicit `viewer service install`, `viewer service uninstall`, and `viewer service status` commands manage boot startup on Linux systemd and macOS LaunchDaemons. Installation and removal require administrator privileges, but the viewer runs as a selected normal user before login. See [service setup](https://github.com/deveshsangwan/html-inbox/blob/main/docs/self-hosting.md) for user selection, custom homes, and persisted executable paths. Boot services require deliberately installed Node and CLI executables at stable absolute paths; an npm cache entry from the skill fallback is not a durable installation. Removing a service preserves documents.

## Reading documents and appearance

The inbox has a compact searchable list. Documents open beneath a slim toolbar on mobile and desktop. **Hide frame** gives the document the available browser area; the small **Show frame** button restores the toolbar. The iframe remains mounted, preserving document state and scroll. Document metadata is available in the details menu.

Choose **Viewer options → Copy content...** to copy saved **Document text** or individual **Code blocks** as plain text. Use **Copy all**, select a portion and choose **Copy selection**, or pick a numbered code block. Code indentation, tabs, and trailing whitespace are preserved after normal HTML parsing. The preview stays loaded while the dialog is open.

Copy text comes from the saved HTML, so scripted changes, edited form values, and chart visuals may be missing; CSS-hidden text can remain. To copy a selection from the current preview, use the browser's keyboard, context menu, or touch Copy. When automatic copying is unavailable or denied, use **Select all** in the dialog and your device's Copy command. This fallback also supports ordinary HTTP LAN readers. Copying changes only the reader's clipboard, and works in named viewers, the live hub, and newly generated static snapshots.

If text stays fully selected after **Select all**, close and reopen the dialog before selecting a smaller portion.

Appearance defaults to **System**, with **Light** and **Dark** overrides in the reader. The selected appearance applies to the inbox, frame, and documents that support it. Browser choices persist on that origin and device; they do not write to the CLI's preferences or sync across devices. Selecting System follows the reader's OS.

Set the initial appearance for readers without a browser override:

```sh
html-inbox preferences --appearance system
html-inbox preferences --appearance dark
html-inbox preferences --json
```

The saved default lives in `<HTML_INBOX_HOME>/preferences.json`, or `~/.html-inbox/preferences.json` with the default home. Static exports capture it when created. Explicit agent setup offers this choice once and can be skipped; ordinary publishing never waits for an appearance question. Older CLIs, including 0.2.0, lack `preferences`; the skill checks command support before using it.

New documents generated with the skill include light and dark styles and follow viewer appearance, with an OS fallback when opened standalone. Existing HTML remains unchanged; hardcoded colors may need adaptation. Intentional white paper previews and chart or image colors stay authored. See the [document appearance contract](https://github.com/deveshsangwan/html-inbox/blob/main/skills/html-inbox/references/document-appearance.md) and the skill's [design reference](https://github.com/deveshsangwan/html-inbox/blob/main/skills/html-inbox/references/document-design.md).

Unlisted remote URLs are bearer links, not authentication. Anyone with a capability URL can read and reshare that snapshot.
