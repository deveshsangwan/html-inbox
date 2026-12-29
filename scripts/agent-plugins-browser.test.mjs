import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { buildPlugins } from "./build-plugins.mjs";

const names = ["html-inbox", "html-inbox-remote"];

function readJson(directory, file) {
  return JSON.parse(readFileSync(path.join(directory, file), "utf8"));
}

test("local marketplaces offer independent, skills-only plugins from the committed sources", async t => {
  const home = mkdtempSync(path.join(tmpdir(), "html-inbox-plugins-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));

  const root = path.join(home, "local marketplace");
  await buildPlugins(root);
  await assert.rejects(buildPlugins(root), { code: "EEXIST" });

  const claude = readJson(root, ".claude-plugin/marketplace.json");
  const codex = readJson(root, ".agents/plugins/marketplace.json");
  assert.equal(claude.name, "html-inbox-local");
  assert.equal(codex.name, claude.name);
  assert.deepEqual(claude.plugins.map(entry => entry.name), names);
  assert.deepEqual(codex.plugins.map(entry => entry.name), names);
  assert.deepEqual(readdirSync(path.join(root, "plugins")).sort(), names);

  for (const [index, name] of names.entries()) {
    const source = "./plugins/" + name;
    const directory = path.join(root, source);
    const { icon, ...manifest } = readJson(directory, ".claude-plugin/plugin.json");
    assert.equal(icon, "./assets/icon.png");
    const png = readFileSync(path.join(directory, icon));
    assert.equal(png.toString("hex", 0, 8), "89504e470d0a1a0a");
    assert.equal(png.readUInt32BE(16), 512);
    assert.equal(png.readUInt32BE(20), 512);
    assert.ok(png.length < 2_000_000);

    assert.equal(manifest.name, name);
    assert.match(manifest.version, /^0\.0\.0-local\.g[a-f0-9]{12}$/);
    assert.deepEqual(Object.keys(manifest).sort(), ["author", "description", "license", "name", "version"]);
    assert.deepEqual(readJson(directory, "plugin.json"), {
      $schema: "https://agent-plugins.org/schemas/1.0.0/plugin.schema.json",
      ...manifest,
      extensions: {
        "com.openai": {
          requires_local_executor: true,
          interface: { composerIcon: icon, logo: icon },
        },
      },
    });

    assert.deepEqual(claude.plugins[index], { name, source, description: manifest.description });
    assert.deepEqual(codex.plugins[index], {
      name,
      source: { source: "local", path: source },
      policy: { installation: "AVAILABLE", authentication: "ON_INSTALL" },
      category: "Productivity",
    });

    const git = (...args) => execFileSync("git", args, { cwd: new URL("../", import.meta.url) });
    const files = git("ls-tree", "-r", "--name-only", "-z", "HEAD", "--", "skills/" + name)
      .toString().split("\0").filter(Boolean);
    const entries = readdirSync(directory, { recursive: true, withFileTypes: true });
    const packaged = entries.filter(entry => !entry.isDirectory()).map(entry => {
      assert.ok(entry.isFile(), entry.name);

      return path.relative(directory, path.join(entry.parentPath, entry.name)).split(path.sep).join("/");
    });
    assert.deepEqual(packaged.sort(), [
      ".claude-plugin/plugin.json", "plugin.json", "assets/icon.png", "LICENSE", "README.md", ...files,
    ].sort());

    for (const file of files) {
      assert.deepEqual(readFileSync(path.join(directory, file)), git("cat-file", "blob", "HEAD:" + file), file);
    }

    const skill = readFileSync(path.join(directory, "skills", name, "SKILL.md"), "utf8");
    assert.match(skill, new RegExp(`^---\\nname: ${name}\\ndescription: .+\\n---\\n`));
  }
});
