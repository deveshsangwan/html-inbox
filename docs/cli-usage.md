# CLI usage and privacy

**This prototype has no collector configured.** It creates no usage state and sends no usage requests. A configured release would measure successful local saves by default, without a prompt. Check `html-inbox --help` for the destination in the executable you actually use. Even loopback-only inboxes would participate.

## Turn it off before the first command

Set `HTML_INBOX_TELEMETRY_DISABLED=1` in the environment that launches the CLI, including any agent or job runner. For example, use `export HTML_INBOX_TELEMETRY_DISABLED=1` in a POSIX shell or `$env:HTML_INBOX_TELEMETRY_DISABLED = "1"` in PowerShell. Any nonempty value disables measurement, including `0`. A nonempty `DO_NOT_TRACK` also disables it.

For a persistent opt-out, create an empty file on the **machine and user account running the CLI**. No CLI installation is required.

| Shell | Command |
| --- | --- |
| macOS or Linux | `touch ~/.html-inbox-telemetry-disabled` |
| PowerShell | `New-Item -ItemType File "$HOME/.html-inbox-telemetry-disabled"` |

Its presence wins across named inboxes, custom homes and catalogs, globally installed versions and `npx` sharing that OS home. Set it separately on a remote agent host or in a container with a different home. Either opt-out skips local recording and sending. Unset the variables and remove the file to resume on future saves. There is no queue or backfill. Opting out cannot recall an in-flight request or remove a contribution from a total.

## What counts

A profile is one OS user home, independent of the current directory, npm cache, inbox and package version. A configured CLI attempts one HTTPS POST at most per profile per week starting **Monday 00:00 UTC**. The entire application payload is the Monday date and one locally computed flag.

```json
{"week":"2026-12-28","previousWeek":true}
```

- Ordinary `publish` counts after the backend commits the staged document. Viewer or validation failure before the save contributes nothing.
- Managed `publish` counts after the local ledger commit returns. A later viewer failure, pending or blocked delivery, or interruption after the save does not undo the save. Sync retries, ingestion, worker and viewer traffic never trigger it.
- Help, version probes, listing, reading, exporting, remote publishing and installation never trigger it. There is no reader, report, export, website or Google Analytics integration.
- The CLI skips recognized CI and test environments, including `CI`, `GITHUB_ACTIONS`, `NODE_ENV=test` and Node's test runner, and npm's explicit offline mode. For custom automation and tests, set the disable variable explicitly. A noninteractive agent save is real CLI activity. Unmarked scripts and bots are indistinguishable from human-initiated saves.

The client sends no persistent ID, hash, fingerprint, command arguments, document content or metadata, path, inbox identity, host or network information, CLI version, agent label or exact time in the payload. No cookies, custom user agent, redirects or retry. **Transport still exposes IP addresses and timing** to the endpoint and network intermediaries. DNS and TLS can reveal the destination. This is not a promise of anonymous transport.

## Local behavior

The save path passes no document or command values to the measurement code. With a configured host, it checks exclusions and creates an empty dated directory under `~/.html-inbox-usage/` using exclusive directory creation. Concurrent CLI processes share the claim. The private directory uses mode `0700` on POSIX and inherits [Windows ACLs](threat-model.md#windows-storage-prerequisites). Filesystem timestamps can reveal local activity. The opt-out file is separate from this directory.

Only the winner starts a detached Node helper with ignored stdio and a minimal environment. It rechecks the opt-out, verifies the UTC week and claim, checks for the immediately preceding week's directory, and prunes older empty dated directories. Markers can persist during inactivity or after a crash. To clear local history, disable measurement first and remove the usage directory. Deleting state during use can cause double counting.

The CLI does a few local filesystem operations and occasional process startup. It never waits on DNS or a network response. A three-second helper deadline bounds a stalled send. State errors, shutdown, unavailable networking, a rejected POST or an interrupted helper can lose a count. The claim is consumed before sending, so a later save in the same week cannot retry that attempt. A prior local claim can set the flag even if its POST never arrived. A skipped week breaks the streak. Clock changes, restored or ephemeral homes and nonlocal filesystems can distort the result.

## Owner view and collector proposal

Use a dedicated first-party HTTPS endpoint, separate from the website, with a private aggregate database. No collector, account, credentials, deployment or runtime endpoint override is included. Keep the build hostname empty until the following controls are verified.

1. Admit only `POST /v1/cli-save` with no query string, JSON content type and at most 64 bytes. Compute the current Monday in UTC on the server. Compare the raw body to the two exact canonical JSON encodings for that week, one per boolean. Reject anything else, including other dates, unknown or duplicate keys and malformed input. Use a fixed empty response such as 204 on success. Disable automatic upstream retries.
2. Increment one counter row atomically. Bind the server-computed Monday and an integer 0 or 1 derived from the match. Never insert individual events. Give the writer only the permissions it needs and restrict the read-only query to the owner.
3. Disable request, access, error-detail, trace, body, IP, user-agent and precise timestamp logging across the edge, proxy, runtime, database and monitoring providers. Check defaults, backups, diagnostics, abuse logs and subprocessors with synthetic requests. Do not store or hash IPs for deduplication. If unavoidable metadata retention violates the owner's no-personal-data requirement, leave collection off. Use global volume and cost caps and a server-side kill switch. A public endpoint without identities is vulnerable to forged or replayed counts.
4. Agree on retention and disclosure before activation. A proposed limit is 13 weekly rows, purged on a schedule including backup expiry. Keep small totals private. Do not join these counters with website, npm or other logs.

For example, use this SQLite schema and parameterized update.

```sql
CREATE TABLE cli_weeks (
  week TEXT PRIMARY KEY NOT NULL,
  active INTEGER NOT NULL,
  previous INTEGER NOT NULL CHECK (previous BETWEEN 0 AND active)
);

INSERT INTO cli_weeks (week, active, previous) VALUES (:week, 1, :previous)
ON CONFLICT (week) DO UPDATE SET
  active = active + 1,
  previous = previous + excluded.previous;
```

The owner can run this in a private SQL console. Exclude the partial current week when comparing completed weeks.

```sql
SELECT week, active AS reporting_profiles, previous AS also_saved_last_week,
       round(100.0 * previous / active, 1) AS returning_share_pct
FROM cli_weeks ORDER BY week DESC LIMIT 13;
```

For example, 20 accepted requests with 8 positive flags means 40% of this week's reporting profiles also recorded a save last week. It does **not** establish that 40% of last week's users returned. There is no cohort matching, reliable unique-person count, document-open signal or way to reconcile lost submissions. Multiple machines can count separately and several people can share one profile.

## Review and rollout

Run `pnpm build`, `node --test packages/cli/dist/cli-telemetry.test.js` and `pnpm test:package`. The build and npm prepack reject a nonempty compiled hostname. The unconfigured test checks the real CLI before a synthetic save and blocks sender startup. Only disposable compiled copies can send to the loopback fixture. Package smoke checks the installed archive’s help before any save and keeps measurement disabled throughout. The distributable remains self-contained on Node 20+ with no analytics SDK. The configuration lives in [cli-telemetry-config.ts](../packages/cli/src/cli-telemetry-config.ts).

Promotion can proceed independently. There is no historical backfill. Before enabling this new outbound behavior, review the local-first promise, opt-out visibility, hosting and retention controls, abuse budget, exact release archive and rollout date. Publish the destination and effective policy in help, READMEs and release notes. Measure only after the configured release is available. Allow two full UTC weeks for the first full week-to-week comparison and annotate version adoption changes.

Before activating collection, update both the `html-inbox` and `html-inbox-remote` skills to notify users **before the first local save**. Explain the default request, destination, payload, visible network metadata and both opt-out methods. Give users time to opt out on the agent host before publishing. Verify the notice for both installed and `npx` paths before releasing a configured CLI, since an existing skill can pick up a newer installed version without a pin change.

The checkout is 0.7.3. Both skills accept installed stable 0.2.x through 0.7.x and otherwise use the independently tested `npx --yes html-inbox@0.7.1`. That fallback and existing releases have no signal. Keep the pin unchanged until a separately approved compatible release is published, verified and tested through both skill paths. See the [release policy](release-policy.md) and [fallback sequence](releasing.md#prepare-071).
