// Opt-in loader check with already-installed clients. No user messages or model turns.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { cp, mkdir, mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { test } from "node:test";
import { buildPlugins } from "./build-plugins.mjs";
import { spawnDiscoveryClient } from "./skill-cli-fixtures.mjs";

for (const client of ["codex", "claude"]) {
  test(`${client} discovers both HTML Inbox skills`, async (t) => {
    const { cwd, env } = await createClientHome(t);
    const root = path.join(env.HOME, client === "codex" ? ".agents" : ".claude", "skills");
    await cp(new URL("../skills/", import.meta.url), root, { recursive: true });

    const skills = await discover(client, { cwd, env });

    for (const name of ["html-inbox", "html-inbox-remote"]) {
      const matches = skills.filter(skill => skill.name === name);
      assert.equal(matches.length, 1, name);

      const directory = path.join(root, name);
      const source = await readFile(path.join(directory, "SKILL.md"), "utf8");
      const description = /^description: (.+)$/m.exec(source)[1];
      const [skill] = matches;

      if (client === "codex") {
        assert.equal(skill.enabled, true);
        assert.equal(skill.path, path.join(directory, "SKILL.md"));
        assert.equal(skill.description, description);

        const metadata = await readFile(path.join(directory, "agents/openai.yaml"), "utf8");
        assert.equal(skill.interface.shortDescription, /^  short_description: "(.+)"$/m.exec(metadata)[1]);
      } else {
        assert.equal(skill.source, "user");
        assert.equal(skill.description, description + skill.descriptionEnding);
      }
    }
  });

  for (const name of ["html-inbox", "html-inbox-remote"]) {
    test(`${client} installs and discovers only the selected ${name} plugin`, async t => {
      const { cwd, env } = await createClientHome(t);
      const root = path.join(cwd, "local");
      await buildPlugins(root);

      const id = name + "@html-inbox-local";

      function run(...args) {
        const options = { cwd, env, encoding: "utf8", timeout: 20_000 };

        if (process.platform !== "win32") {
          return execFileSync(client, ["plugin", ...args], options);
        }

        // Only fixed test values enter cmd to support npm's Windows shims.
        const cmd = path.join(env.SystemRoot, "System32", "cmd.exe");
        const command = [client, "plugin", ...args].join(" ");

        return execFileSync(cmd, ["/d", "/v:off", "/c", command], { ...options, windowsVerbatimArguments: true });
      }

      if (client === "claude") {
        run("validate", "--strict", "./local");
        run("validate", "--strict", "--profile", "directory", "./local/plugins/" + name);
      }

      run("marketplace", "add", "./local");
      run(client === "claude" ? "install" : "add", id);

      const skills = await discover(client, { cwd, env });
      const selected = skills.filter(skill => skill.name.startsWith("html-inbox"));
      assert.deepEqual(selected.map(skill => skill.name), [name + ":" + name]);

      const [skill] = selected;
      const source = await readFile(path.join(root, "plugins", name, "skills", name, "SKILL.md"), "utf8");
      const description = /^description: (.+)$/m.exec(source)[1];
      assert.ok(skill.description.includes(description));

      if (client === "codex") {
        const { installed } = JSON.parse(run("list", "--marketplace", "html-inbox-local", "--json"));
        assert.deepEqual(installed.map(plugin => plugin.pluginId), [id]);
        assert.equal(installed[0].enabled, true);
        assert.equal(skill.pluginId, id);
        assert.equal(skill.enabled, true);
        assert.equal(await readFile(skill.path, "utf8"), source);
      } else {
        const plugin = JSON.parse(run("list", "--json")).find(entry => entry.id === id);
        assert.equal(plugin.enabled, true);
        assert.equal(await readFile(path.join(plugin.installPath, "skills", name, "SKILL.md"), "utf8"), source);

        const inventory = run("details", id);
        for (const component of ["Agents", "Hooks", "MCP servers", "LSP servers"]) {
          assert.ok(inventory.includes(component + " (0)"), inventory);
        }
      }

      run(client === "claude" ? "uninstall" : "remove", id);
      const remaining = JSON.parse(run("list", "--json"));
      const ids = client === "codex" ? remaining.installed.map(entry => entry.pluginId) : remaining.map(entry => entry.id);
      assert.ok(!ids.includes(id), `${id} still installed`);

      run("marketplace", "remove", "html-inbox-local");
      const sources = JSON.parse(run("marketplace", "list", "--json"));
      const marketplaces = client === "codex" ? sources.marketplaces : sources;
      assert.ok(!marketplaces.some(entry => entry.name === "html-inbox-local"), "Local marketplace still registered");
    });
  }
}

async function createClientHome(t) {
  const home = await mkdtemp(path.join(await realpath(tmpdir()), "html-inbox-discovery-"));
  t.after(() => rm(home, { recursive: true, force: true, maxRetries: 3 }));

  const cwd = path.join(home, "project");
  const temp = path.join(home, "tmp");
  await mkdir(cwd);
  await mkdir(temp);

  const env = {
    PATH: process.env.PATH,
    HOME: home, USERPROFILE: home, TMPDIR: temp, TMP: temp, TEMP: temp,
    CODEX_HOME: path.join(home, ".codex"),
    CLAUDE_CONFIG_DIR: path.join(home, ".claude"),
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1", DISABLE_AUTOUPDATER: "1",
    HTTP_PROXY: "http://127.0.0.1:1", HTTPS_PROXY: "http://127.0.0.1:1",
    ANTHROPIC_BASE_URL: "http://127.0.0.1:1",
  };

  if (process.platform === "win32") {
    env.SystemRoot = process.env.SystemRoot;
    env.PATHEXT = ".COM;.EXE;.BAT;.CMD";
  }

  await mkdir(env.CODEX_HOME);

  return { cwd, env };
}

async function discover(client, options) {
  const child = spawnDiscoveryClient(client, options);
  const closed = new Promise(resolve => child.once("close", (code, signal) => resolve({ code, signal })));

  await once(child, "spawn");

  try {
    if (client === "codex") {
      child.stdin.write('{"id":1,"method":"initialize","params":{"clientInfo":{"name":"skill_check","version":"1"}}}\n');
    } else {
      child.stdin.end('{"type":"control_request","request_id":"test","request":{"subtype":"initialize"}}\n');
    }

    for await (const line of createInterface({ input: child.stdout })) {
      const message = JSON.parse(line);

      if (client === "claude") {
        if (message.type !== "control_response" || message.response.request_id !== "test") {
          continue;
        }

        assert.equal(message.response.subtype, "success");

        return message.response.response.commands;
      }

      if (message.id === 1) {
        assert.ifError(message.error);
        child.stdin.write('{"method":"initialized"}\n');
        child.stdin.write('{"id":2,"method":"skills/list","params":{"forceReload":true}}\n');
      }

      if (message.id === 2) {
        assert.ifError(message.error);
        const [result] = message.result.data;
        assert.deepEqual(result.errors, []);

        return result.skills;
      }
    }

    assert.fail(`No discovery response from ${client}`);
  } finally {
    child.stdin.end();
    const { code, signal } = await closed;
    assert.equal(code, 0, `${client} exited with ${signal ?? code}`);
  }
}
