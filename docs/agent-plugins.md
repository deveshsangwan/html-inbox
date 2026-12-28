# Local HTML Inbox plugins

Use these plugins as an alternative to installing the same skills individually.
`html-inbox` saves, finds and reopens local HTML reports. Only install
`html-inbox-remote` if you want to manage Cloudflare Pages snapshots.
Installation adds skill instructions and supporting files. It grants no tool
permissions, starts no viewer and publishes nothing. When used, the skills
can run the HTML Inbox CLI or its pinned npm fallback. Review commands and
the selected inbox's saved network exposure before approving them.

## Install from GitHub

For a ready-to-use package, choose your agent in the [installation guide](https://deveshsangwan.github.io/html-inbox/docs/agent-setup.html#plugins).
The [GitHub marketplace](https://github.com/deveshsangwan/html-inbox/tree/plugin-directory)
is called `html-inbox-plugins`. It has its own release schedule. The instructions
below build a local marketplace called `html-inbox-local` from a specific checkout.

## Build once

From a trusted [HTML Inbox checkout](https://github.com/deveshsangwan/html-inbox)
with Git, Node.js 24 and pnpm, run these commands at the repository root.
The first two prepare the existing Playwright dependency and its Chromium
headless shell. Skip them if already installed. The build renders the site's
SVG favicon offline into a 512 × 512 PNG shared by both plugin formats.

```sh
pnpm install --frozen-lockfile
pnpm exec playwright install --only-shell chromium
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

For snapshots, use the command for your client after adding its marketplace.
Both clients install for your user. Verify as above, looking for the skill
`html-inbox-remote:html-inbox-remote`.

```sh
claude plugin install html-inbox-remote@html-inbox-local
claude plugin details html-inbox-remote@html-inbox-local

codex plugin add html-inbox-remote@html-inbox-local
```

Uninstall each plugin you added (substitute `html-inbox-remote` for
`html-inbox` before the `@` for snapshots), then remove the marketplace.
To refresh after removal, move the generated folder aside, rebuild and
reinstall.

```sh
claude plugin uninstall html-inbox@html-inbox-local
claude plugin marketplace remove html-inbox-local

codex plugin remove html-inbox@html-inbox-local
codex plugin marketplace remove html-inbox-local
```

## Verification

Check the file list, packaged resources and icons, then run the optional
discovery tests with both CLIs on PATH. These run Claude's strict directory
validation and install and remove each plugin in temporary homes. They send
no model prompt. Directory validation covers local checks only.

```sh
node --test scripts/skill-cli-plugins.test.mjs scripts/agent-plugins-browser.test.mjs
node --test scripts/skill-cli-discovery-smoke.mjs
```

Tested with Claude Code 2.1.358 and Codex CLI 0.180.0. See the
[Claude marketplace guide](https://code.claude.com/docs/en/plugins/create-marketplace),
[Claude manifest reference](https://code.claude.com/docs/en/plugins/manifest-reference)
and [OpenAI plugin packaging guide](https://developers.openai.com/plugins/build/plugins).
