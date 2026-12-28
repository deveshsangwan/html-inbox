import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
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
const securityResources = [
  "skills/html-inbox/references/managed-sync.md",
  "skills/html-inbox-remote/scripts/remote.cjs",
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

export function selectSkillFiles(tracked, read) {
  const files = plugins.flatMap(plugin => plugin.files.map(file => `skills/${plugin.name}/${file}`));

  // The managed sync guide and snapshot helper ship together. Older commits have neither.
  if (securityResources.some(file => tracked.includes(file))) {
    files.push(...securityResources);
  }

  for (const file of files) {
    if (!tracked.includes(file)) {
      throw new Error("Missing plugin resource: " + file);
    }

    if (!file.endsWith(".md")) {
      continue;
    }

    const directory = file.split("/").slice(0, 2).join("/") + "/";
    const links = read(file).toString().matchAll(/\]\((\.\.?\/[^)#]+)(?:#[^)]*)?\)/g);
    for (const [, link] of links) {
      const target = path.posix.join(path.posix.dirname(file), link);

      if (!target.startsWith(directory) || !files.includes(target)) {
        throw new Error(`${file} references an unpackaged resource: ${target}`);
      }
    }
  }

  return files;
}

async function renderIcon(svg) {
  // Render as an image in an offline page so the SVG cannot execute scripts or fetch resources.
  const { chromium } = await import("playwright");
  const browser = await chromium.launch();

  try {
    const page = await browser.newPage({ offline: true });
    const data = await page.evaluate(async source => {
      const image = new Image();
      image.src = source;
      await image.decode();

      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 512;
      canvas.getContext("2d").drawImage(image, 0, 0, 512, 512);

      return canvas.toDataURL("image/png").split(",")[1];
    }, "data:image/svg+xml;base64," + svg.toString("base64"));

    return Buffer.from(data, "base64");
  } finally {
    await browser.close();
  }
}

export async function buildPlugins(destination) {
  // Both clients cache by version. Pin every input to the same committed snapshot.
  const commit = git("rev-parse", "HEAD").toString().trim();
  const version = "0.0.0-local.g" + commit.slice(0, 12);
  const read = file => git("cat-file", "blob", commit + ":" + file);
  const tracked = git("ls-tree", "-r", "-z", "--name-only", commit, "--", "skills").toString().split("\0");
  const files = selectSkillFiles(tracked, read);
  const icon = await renderIcon(read("site/assets/favicon.svg"));

  // Keep the exclusive create outside the cleanup path. An existing folder belongs to the caller.
  mkdirSync(destination);

  try {
    writeMarketplace(destination, { version, read, files, icon });
  } catch (error) {
    rmSync(destination, { recursive: true, force: true });

    throw error;
  }
}

function writeMarketplace(destination, { version, read, files, icon }) {
  const iconPath = "./assets/icon.png";

  for (const { name, description } of plugins) {
    const directory = path.join(destination, "plugins", name);
    const manifest = { name, description, version, author, license: "MIT" };
    writeJson(directory, ".claude-plugin/plugin.json", { ...manifest, icon: iconPath });
    writeJson(directory, "plugin.json", {
      $schema: "https://agent-plugins.org/schemas/1.0.0/plugin.schema.json",
      ...manifest,
      extensions: {
        "com.openai": {
          requires_local_executor: true,
          interface: { composerIcon: iconPath, logo: iconPath },
        },
      },
    });

    writeFile(directory, iconPath, icon);
    writeFile(directory, "LICENSE", read("LICENSE"));
    writeFile(directory, "README.md", read("docs/agent-plugins.md"));

    for (const file of files.filter(file => file.startsWith(`skills/${name}/`))) {
      writeFile(directory, file, read(file));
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
  await buildPlugins(destination);
  console.log(destination);
}
