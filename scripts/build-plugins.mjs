import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const marketplace = "html-inbox-local";
const author = { name: "Devesh Sangwan" };
const sharedFiles = ["SKILL.md", "agents/openai.yaml", "references/cli-resolution.md", "scripts/windows-cli.cjs"];
const reportFiles = [
  "assets/document-template.html",
  "references/document-appearance.md",
  "references/document-design.md",
  "references/library-selection.md",
];
const plugins = [
  {
    name: "html-inbox",
    description: "Save, find and reopen HTML reports in local inboxes.",
    files: [...sharedFiles, ...reportFiles],
  },
  {
    name: "html-inbox-remote",
    description: "Manage read-only HTML Inbox snapshots on Cloudflare Pages.",
    files: sharedFiles,
  },
];

function git(...args) {
  return execFileSync("git", args, { cwd: root });
}

function writeFile(directory, file, value) {
  const target = path.join(directory, file);
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileSync(target, value);
}

function writeJson(directory, file, value) {
  writeFile(directory, file, JSON.stringify(value, null, 2) + "\n");
}

function copyBlob(commit, directory, source, destination = source) {
  writeFile(directory, destination, git("cat-file", "blob", commit + ":" + source));
}

export function buildPlugins(destination) {
  // Both clients cache by version. Pin every input to the same committed snapshot.
  const commit = git("rev-parse", "HEAD").toString().trim();
  const version = "0.0.0-local.g" + commit.slice(0, 12);

  // Require a fresh directory so old hooks or configuration cannot join the package.
  mkdirSync(destination);

  for (const { name, description, files } of plugins) {
    const directory = path.join(destination, "plugins", name);
    const manifest = { name, description, version, author, license: "MIT" };
    writeJson(directory, ".claude-plugin/plugin.json", manifest);
    writeJson(directory, "plugin.json", {
      $schema: "https://agent-plugins.org/schemas/1.0.0/plugin.schema.json",
      ...manifest,
      extensions: { "com.openai": { requires_local_executor: true } },
    });

    // Keep unrelated checkout files and new, unreviewed skill assets out of both caches.
    copyBlob(commit, directory, "LICENSE");
    copyBlob(commit, directory, "docs/agent-plugins.md", "README.md");

    for (const file of files) {
      copyBlob(commit, directory, `skills/${name}/${file}`);
    }
  }

  writeJson(destination, ".claude-plugin/marketplace.json", {
    name: marketplace,
    owner: author,
    metadata: { description: "Local HTML Inbox skills and optional Cloudflare snapshots." },
    plugins: plugins.map(({ name, description }) => ({ name, description, source: "./plugins/" + name })),
  });
  writeJson(destination, ".agents/plugins/marketplace.json", {
    name: marketplace,
    plugins: plugins.map(({ name }) => ({
      name,
      source: { source: "local", path: "./plugins/" + name },
      policy: { installation: "AVAILABLE", authentication: "ON_INSTALL" },
      category: "Productivity",
    })),
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const destination = path.resolve("dist/agent-plugins");
  mkdirSync(path.dirname(destination), { recursive: true });
  buildPlugins(destination);
  console.log(destination);
}
