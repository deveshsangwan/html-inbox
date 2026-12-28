# Local HTML Inbox plugins

Use these plugins as an alternative to installing the same skills individually.
`html-inbox` saves, finds and reopens local HTML reports. Only install
`html-inbox-remote` if you want to manage Cloudflare Pages snapshots.
Installation adds skill instructions and supporting files. It grants no tool
permissions, starts no viewer and publishes nothing. When used, the skills
can run the HTML Inbox CLI or its pinned npm fallback. Review commands and
the selected inbox's saved network exposure before approving them.

## Build once

From a trusted [HTML Inbox checkout](https://github.com/deveshsangwan/html-inbox)
with Git and Node.js 20 or newer, run the following from the repository root.
No dependency install is needed.

```sh
node scripts/build-plugins.mjs
```

Keep the generated `dist/agent-plugins` folder in place. The local marketplaces
refer to it. The build reads committed files from `HEAD`, ignores working tree
edits and refuses to overwrite an existing folder.

## Claude Code

```sh
claude plugin validate --strict ./dist/agent-plugins
claude plugin marketplace add ./dist/agent-plugins
claude plugin install html-inbox@html-inbox-local
claude plugin details html-inbox@html-inbox-local
```

Expect one skill and zero hooks, agents, MCP or LSP servers. In a new session
look for `/html-inbox:html-inbox`.

## Codex

```sh
codex plugin marketplace add ./dist/agent-plugins
codex plugin add html-inbox@html-inbox-local
codex plugin list --marketplace html-inbox-local --json
```

Check that `installed` lists the plugin with `enabled: true`. In a new session
look for `html-inbox:html-inbox` in the skills list.

## Optional plugin and updates

For snapshots, repeat the install and verification steps with
`html-inbox-remote@html-inbox-local`. Its skill is
`html-inbox-remote:html-inbox-remote`. Both clients install for your user.

To remove, run the matching commands below for installed plugins, then
remove the marketplace once per client. To refresh, remove the old local
registration, move the generated folder aside, rebuild and reinstall.

```sh
claude plugin uninstall html-inbox@html-inbox-local
claude plugin marketplace remove html-inbox-local

codex plugin remove html-inbox@html-inbox-local
codex plugin marketplace remove html-inbox-local
```

## Verification

Run `node --test scripts/skill-cli-plugins.test.mjs` for packaging checks.
With the CLIs on PATH, run the optional discovery checks in temporary homes.
They send no model prompt.

```sh
node --test scripts/skill-cli-discovery-smoke.mjs
```

Tested with Claude Code 2.1.358 and Codex CLI 0.180.0. See the
[Claude marketplace guide](https://code.claude.com/docs/en/plugins/create-marketplace),
[Claude manifest reference](https://code.claude.com/docs/en/plugins/manifest-reference)
and [OpenAI plugin packaging guide](https://developers.openai.com/plugins/build/plugins).
