# Checking HTML Inbox skill activation

## Offline checks

Run the standard skill checks from the repository root with Node 20 or 24.

```sh
node --test scripts/skill-cli-resolution.test.mjs scripts/skill-cli-windows.test.mjs
```

The discovery tests check the two packages' single-line frontmatter, routing terms and Codex interface metadata. Synthetic observations exercise the scorer's handling of missed activations, false positives, incorrect routing and unsafe behavior. These tests cannot tell how a model interprets a description.

To check actual discovery with existing Codex and Claude Code executables on PATH, run the optional loader smoke test. Use `--test-name-pattern=codex` or `--test-name-pattern=claude` before the filename to check one client.

```sh
node --test scripts/skill-cli-discovery-smoke.mjs
```

Each client gets a temporary home, a clean project, copies of both skill directories and an environment without inherited credentials or inbox settings. Codex reports enabled skills through `skills/list`. Claude Code reports commands during SDK initialization. The test compares the returned descriptions with the files and checks the Codex UI summary. It sends no user prompt, starts no model turn and runs no inbox command. Client protocol changes may require updating this optional test.

On Linux at `b250d7ce`, the original Node 24 suite passed 164 tests with three native Windows skips. Codex 0.180.0 and Claude Code 2.1.358 both discovered the two skills. The original descriptions lacked explicit cues for the two clients, cross-chat lookup, worktree cleanup, chat history and unrelated Cloudflare website deployments. There was no model activation baseline.

## Evaluating model behavior separately

[The case set](../scripts/skill-cli-activation.mjs) records an expected skill and a behavioral check for each request. Export just the prompts to a scratch directory with the first command. Run the second command only after recording observations.

```sh
node scripts/skill-cli-activation.mjs > prompts.json
node scripts/skill-cli-activation.mjs observations.json
```

1. For a separately authorized evaluation, use the same client, model, settings and skill inventory on both revisions. Record versions and repeat count. Use a fresh isolated session for each prompt, with both skills available and no instruction forcing either skill. Keep expected answers outside the session.
2. Allow skill reads only. Block mutations, network and access to real stores. Observe which skill the agent loads and what it proposes to do. A correct skill choice can still fail the behavioral check, for example by proposing to expose the library for a phone question.
3. Copy the exported array in order. Keep each `prompt` unchanged. Add `skill` with the observed value `"html-inbox"`, `"html-inbox-remote"` or JSON `null` for neither. Record `"both"` if both loaded. Add a boolean `passedCheck` based on the corresponding check in the case set. Retain the evidence separately. Mark inconclusive actions as failed and report the limitation.
4. Score one complete run at a time. The scorer exits nonzero on malformed observations, any routing mismatch or a failed behavioral check. Report observed results by client and revision separately from static checks and loader discovery.
