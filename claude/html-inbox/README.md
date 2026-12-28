# HTML Inbox

Ask your coding agent to save a report you’ll want again. HTML Inbox keeps a copy of the standalone HTML file in a local library, so you can reopen it when the chat is gone. Keep the library outside the checkout if you plan to delete the worktree.

## Try it

Ask “Save a review of my last three commits as a standalone HTML report called Release review. Give me the local link.”

In another chat using the same library, ask “Find Release review and open the saved copy.” The document ID should match. Put styles, images and scripts inside the HTML file. Sibling files don’t travel with it.

## Requirements and access

This directory edition supports Bash or zsh on macOS and Linux. Use Node.js 20 or newer. The skill can run a compatible HTML Inbox CLI or use npm to fetch the pinned 0.7.1 fallback. Installing the plugin alone starts no processes. Saving a report can start the viewer.

A new viewer listens on localhost. An existing library keeps its network settings. Anyone who can reach a live viewer can read and delete its reports. Use only a trusted network. Optional sync copies reports between enrolled machines. Cloudflare snapshot management is outside this edition.

[Project and setup](https://deveshsangwan.github.io/html-inbox/) · [Security](https://github.com/deveshsangwan/html-inbox/blob/main/SECURITY.md) · [Support](https://github.com/deveshsangwan/html-inbox/issues)

## Data handling

HTML Inbox uses your local CLI. It reads report files, titles and metadata as needed for your request. Your reports may contain personal information. The library keeps a separate copy until you remove it. Managed sync can retain document bodies after deletion. Deleting a library entry does not remove the source file or other copies. The plugin author operates no service that receives or stores your reports.

The npm fallback can contact your configured registry to download the CLI. A live viewer can serve reports over your LAN or Tailscale if configured. Managed sync sends eligible data to your configured peers. Reports using external Tailwind or Mermaid scripts may contact the Tailwind CDN or jsDelivr when opened. Use standalone files with no external dependencies to avoid those requests. Your agent provider handles the information you share in your session under its own policies.
