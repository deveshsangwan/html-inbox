# HTML Inbox Remote

Use this optional skill when you want to publish a read-only copy of an HTML Inbox library on Cloudflare Pages. It can check a snapshot’s status, set up a destination, publish a new version, recover an interrupted operation or revoke the current production link.

## Start with a status check

Ask “Check whether my HTML Inbox snapshot has a pending deployment. Don’t publish anything or show the link.” The skill checks the selected library and filters command output to keep private links out of routine status reports.

## Before you publish

Use Node.js 20 or newer and a compatible HTML Inbox CLI, or npm for the pinned 0.7.1 fallback. Cloudflare operations need your own authorized Cloudflare account and credentials. Installing this plugin does not upload anything.

A snapshot can include every eligible original in the selected library. Synced imports are excluded. Anyone with the unlisted link can read the snapshot. Revoking the production link can leave older deployment URLs accessible. Use a dedicated library with material you can share. For private phone access to a live library, use the main HTML Inbox skill instead.

[Project](https://deveshsangwan.github.io/html-inbox/) · [Security](https://github.com/deveshsangwan/html-inbox/blob/main/SECURITY.md) · [Support](https://github.com/deveshsangwan/html-inbox/issues)
