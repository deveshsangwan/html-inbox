# Resolve the CLI

The 0.7.x line supports Node >=20. Use a compatible installed 0.7.x release for managed sync. The planned 1.x line requires Node >=24.19.0 after qualification. Stop before using this resolver on a modern prototype library. Runtime and format detection remain pending.

Use the references and scripts shipped with this skill. A missing resource is an installation problem. Never replace it with instructions fetched at runtime. Check that the executable paths, working directory, npm configuration and registry are trusted before running even a version probe. In particular, npx can select project-local code. A version string checks compatibility only. If trust is unclear, stop before executing code. Preserve the intended absolute library binding when resolving any working-directory issue.

Resolve once before the first command in an operation. A global CLI installation is optional. Installing or updating this skill changes agent instructions and resources; npm installation changes the executable. Keep those installers independent and run either installer only when the user chooses it.

Check `node --version` first. Use Node.js 20 or newer. The fallback also needs npm and access to its configured registry, or a cached copy of the pinned package. If a prerequisite is missing, report it and stop before publishing. These runtime requirements apply to an already-installed skill. Installing or updating it with the current `npx skills` installer requires Node.js 22.20.0 or newer.

Use an installed `html-inbox` only when `--version` succeeds and its trimmed output matches `^0\.(2|3|4|5|6|7)\.(0|[1-9][0-9]*)$`. This accepts stable 0.2.x, 0.3.x, 0.4.x, 0.5.x, 0.6.x, and 0.7.x releases. Missing executables, failed checks, malformed versions, older versions, prereleases, and other minor or major versions select `npx --yes html-inbox@0.7.1`. Check that fallback's `--version` succeeds and prints exactly `0.7.1` before using it. Keep the version pinned; `latest` and unversioned npx are not this fallback.

The fallback uses the published and independently verified 0.7.1 package. It supports named inboxes, the terminal picker, running-only catalog listing, local hubs, revised human/JSON output, reader copying and always-available live-reader deletion. It also has the managed-sync commands on Linux and macOS. Check help before managed work; an unavailable capability requires an authorized CLI upgrade, never another inbox, target or fallback pin. Installed stable 0.6.x and 0.7.x are accepted. The CLI version does not prove that an existing reader or worker has loaded compatible code.

Check actual help before dispatching a feature-dependent command. For reader features, inspect the running reader or generated snapshot. A CLI version check does not prove that an existing viewer or snapshot has the copy dialog.

Keep `HTML_INBOX_HOME`, `HTML_INBOX_NAME`, `HTML_INBOX_CATALOG_HOME`, `HTML_INBOX_PORT`, `HTML_INBOX_TAILSCALE_COMMAND`, and inherited authentication/environment settings unchanged for the check and every subsequent command. Preserve the selected library's `viewer-config.json`. Ordinary publish/start calls omit networking flags so the CLI retains saved exposure. A fallback does not authorize a destination or exposure change.

## Before any library operation

Run the resolver block by itself before issuing the first library command. Inspect the selected prefix in that shell. In Bash or zsh, use `printf '%s\n' "${inbox_cli[@]}"` and check for `npx`. In PowerShell, check whether `$inboxPrefix.Count` is nonzero.

Before using **an installed 0.2.x through 0.5.x CLI**, confirm that the selected library is unenrolled. Check every mounted source before using a hub. A genuinely new library or one known to have been used only with those versions or the earlier 0.5.0 fallback is unenrolled. A missing executable, inaccessible path or failed status command does not establish that history.

If setup history is insufficient, first verify the intended existing home and the exact same inbox binding. Only a compatible 0.6.x or 0.7.x CLI can perform this check. The pinned 0.7.1 fallback qualifies on Linux and macOS. On that home, `sync status` exits 1 with the diagnostic `html-inbox: Sync command requires an enrolled inbox` when unenrolled. It does not return a successful unenrolled status. Successful sync status means enrolled. Any other error, missing home or uncertainty about the binding leaves enrollment unknown. With an older CLI, stop on enrolled or unknown sources. The version resolver and a rejected development build cannot establish enrollment.

## Bash or zsh

Run this in the shell that will execute the operation. `inbox` then invokes the selected command prefix with each argument preserved:

```bash
node -e 'if (Number(process.versions.node.split(".")[0]) < 20) { console.error("HTML Inbox requires Node.js 20 or newer"); process.exit(1); }' || exit 1

inbox_cli=(html-inbox)
if inbox_version=$(command html-inbox --version) && [[ $inbox_version =~ ^[[:space:]]*0[.](2|3|4|5|6|7)[.](0|[1-9][0-9]*)[[:space:]]*$ ]]; then
  inbox_cli=(html-inbox)
else
  inbox_cli=(npx --yes html-inbox@0.7.1)
  inbox_version=$(command "${inbox_cli[@]}" --version) || exit 1

  if [[ ! $inbox_version =~ ^[[:space:]]*0[.]7[.]1[[:space:]]*$ ]]; then
    printf 'Unexpected HTML Inbox fallback version: %s\n' "$inbox_version" >&2
    exit 1
  fi
fi

inbox() {
  command "${inbox_cli[@]}" "$@"
}
```

## PowerShell on Windows

Replace `<installed-skill-directory>` with this skill's absolute installation path. Resolve native applications rather than aliases, functions, or npm's `.ps1` shims. The bundled [Windows dispatcher](../scripts/windows-cli.cjs) reads arguments as JSON and runs npm shims through their Node entry points. This avoids CMD reparsing filenames and titles containing shell-significant characters and works without changing PowerShell's script execution policy. Unsupported installed wrappers fail their check and select the npm fallback.

```powershell
$inboxNode = Get-Command node.exe -CommandType Application -ErrorAction Stop | Select-Object -First 1
$inboxNodeVersion = ((& $inboxNode.Source --version) -join "`n").Trim()
if ($LASTEXITCODE -ne 0 -or $inboxNodeVersion -notmatch '^v([0-9]+)\.' -or [int]$Matches[1] -lt 20) {
  throw "HTML Inbox requires Node.js 20 or newer"
}

$inboxInstalled = Get-Command html-inbox -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
$inboxExecutable = $null
$inboxPrefix = @()
$inboxRunner = Join-Path '<installed-skill-directory>' 'scripts/windows-cli.cjs'
if (-not (Test-Path -LiteralPath $inboxRunner -PathType Leaf)) { throw "Missing installed skill resource: $inboxRunner" }

function inbox {
  $inboxPreviousInvocation = $env:HTML_INBOX_SKILL_INVOCATION
  $inboxInvocationArguments = [string[]]@($inboxPrefix + $args)
  $env:HTML_INBOX_SKILL_INVOCATION = ConvertTo-Json -Compress -InputObject @{ command = $inboxExecutable; args = @($inboxInvocationArguments) }

  try {
    & $inboxNode.Source $inboxRunner
  } finally {
    $env:HTML_INBOX_SKILL_INVOCATION = $inboxPreviousInvocation
  }
}

if ($inboxInstalled) {
  $inboxExecutable = $inboxInstalled.Source
  try {
    $inboxVersion = ((inbox --version) -join "`n").Trim()

    if ($LASTEXITCODE -ne 0 -or $inboxVersion -notmatch '^0\.(2|3|4|5|6|7)\.(0|[1-9][0-9]*)$') {
      $inboxExecutable = $null
    }
  } catch {
    [Console]::Error.WriteLine("Installed HTML Inbox version check failed: $_")
    $inboxExecutable = $null
  }
}

if (-not $inboxExecutable) {
  $inboxExecutable = (Get-Command npx.cmd -CommandType Application -ErrorAction Stop | Select-Object -First 1).Source
  $inboxPrefix = @('--yes', 'html-inbox@0.7.1')
  $inboxVersion = ((inbox --version) -join "`n").Trim()

  if ($LASTEXITCODE -ne 0) { throw "HTML Inbox npm fallback failed; see the original npm error above" }
  if ($inboxVersion -cne '0.7.1') { throw "Unexpected HTML Inbox fallback version: $inboxVersion" }
}
```

In a new shell or later operation, resolve again with the same inbox environment. For Cloudflare operations return to the remote skill and use `inboxRemote` for every remote action. It captures both output streams locally.

## Local operations only

The remaining viewer, service and enrollment instructions apply only to separately requested local work. Use `inbox` throughout. Inspect or stop a detached viewer through the selected CLI even when the earlier npx invocation has exited. Bash/zsh commands can also use the complete selected prefix directly, including `--yes html-inbox@0.7.1` for the fallback. In Windows PowerShell, retain the `inbox` dispatcher for every invocation so argument transport stays intact.

Service status can use the selected prefix. Boot service installation and removal are separate, explicitly requested administrator operations through stable absolute Node and CLI paths as described in the main skill. An npx cache path is not a durable service installation. A persistent CLI installation is needed only when the user chooses a boot service.

## Failures and older viewers

Earlier versions of this skill used a 0.5.0 fallback. A viewer it started keeps running its old code, and the 0.7.1 fallback can publish to it, check it and stop it. The new library design appears after that viewer restarts.

An upgrade from 0.2.x, 0.3.x, or 0.4.x to 0.5.0 changes live reader permissions after restart. Explain that every reachable loopback, LAN, Tailscale, and hub reader can permanently delete documents, including every mounted hub inbox regardless of filters. Before an authorized upgrade, review saved exposure and frozen hub membership. Existing session authorization covers the upgrade when it includes that permission change; ask only if authorization is missing. Stop old viewers with their original CLI and the same inbox binding, and confirm `stopped` before switching versions. Use Ctrl-C for foreground viewers and hubs. Keep the old executable until shutdown is verified, then upgrade and restart the intended viewers and hubs. Deletion is always available in 0.5.x. Publishing and process control remain CLI operations; original source files and existing read-only static snapshots remain unchanged.

Stable 0.2.x, 0.3.x, 0.4.x, 0.5.x, 0.6.x, and 0.7.x use the same private control protocol, version 3. Updating the CLI does not reload a running viewer. Restart a verified viewer after an authorized update to load new reader behavior or diagnostics. The older 0.1.x upgrade boundary remains: stop that viewer with its original executable before switching CLIs; stored documents remain intact.

If npm, the registry, or the network fails, stop. Keep diagnostics private and summarize the missing prerequisite or failure without URLs, credentials or raw output. Retry only after that condition is resolved. A successful version check proves executable availability. Unenrolled publication succeeds on exit 0 with its returned document URL. Managed publication can save durably and return 2 pending, 3 blocked, or 130 cancelled after save. Inspect the saved result: local.durable establishes persistence; delivery and worker describe remaining work; viewer.url is the reader URL when available. Report these states separately and preserve the saved report, intended target and obligations. Do not duplicate-publish, change target or invent a URL because delivery is nonzero. Exit 1 or absent saved evidence requires inspection of the uncertainty before retrying.

CLI compatibility does not prove an existing viewer's process identity or protocol compatibility. Status and stop can exit successfully while reporting an `incompatible` or `conflict` state. For machine output, check help before adding `--json` to 0.3.x, 0.4.x, 0.5.x, 0.6.x, or 0.7.x status/stop commands; legacy 0.2.x status/stop commands already emit JSON without that flag. Inspect the state and reason; a zero exit code alone does not prove shutdown. If status/start/publish reports an older viewer or an unverified process record, leave its record and process intact. Stop the older viewer through its original executable or original foreground terminal, then retry resolution and startup. The resolver never deletes `viewer.json`, changes its PID, signals a recorded PID, or bypasses the CLI's private-control checks. Preserve the old executable until its viewer is stopped when updating skills or the CLI.

Only for separately authorized manual recovery of an already-exited older viewer, prove the recorded process is gone and its port is unused before removing only stale `viewer.json`. A fallback selection alone supplies neither proof.

## Managed enrollment and upgrades

Managed sync is opt-in and requires a capable 0.6.x or 0.7.x CLI on POSIX. Ordinary Windows libraries remain supported. Before enrollment, use the main skill's bundled managed sync reference. Stop older readers and writers with their original executable; verify every independent worker, viewer and mounted hub has settled before a consistent backup. A capable verified viewer may remain only under the enrollment contract. Ownership schema 2 and managed ledger schema 1 are different boundaries. Coordinate writer/worker versions; an older CLI is not a rollback path for an enrolled home. Preserve a quiescent pre-enrollment backup for an explicit offline rollback. Copies and restores require inspection, quarantine and a deliberate fork under the documented rules. Enrollment, runtime installation, route/TLS configuration and manual supervision are separate user-authorized operations.
