// Opt-in loader check with already-installed clients. No user messages or model turns.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { cp, mkdir, mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { test } from "node:test";

for (const client of ["codex", "claude"]) {
  test(`${client} discovers both HTML Inbox skills`, async (t) => {
    const home = await mkdtemp(path.join(await realpath(tmpdir()), "html-inbox-discovery-"));
    t.after(() => rm(home, { recursive: true, force: true, maxRetries: 3 }));

    const cwd = path.join(home, "project");
    const temp = path.join(home, "tmp");
    const root = path.join(home, client === "codex" ? ".agents" : ".claude", "skills");
    await mkdir(cwd);
    await mkdir(temp);
    await cp(new URL("../skills/", import.meta.url), root, { recursive: true });

    const env = {
      PATH: process.env.PATH,
      HOME: home, USERPROFILE: home, TMPDIR: temp, TMP: temp, TEMP: temp,
      CODEX_HOME: path.join(home, ".codex"),
      CLAUDE_CONFIG_DIR: path.join(home, ".claude"),
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1", DISABLE_AUTOUPDATER: "1",
      HTTP_PROXY: "http://127.0.0.1:1", HTTPS_PROXY: "http://127.0.0.1:1",
      ANTHROPIC_BASE_URL: "http://127.0.0.1:1",
    };

    await mkdir(env.CODEX_HOME);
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
}

async function discover(client, options) {
  const args = client === "codex" ? ["app-server"] : [
    "--print", "--input-format", "stream-json", "--output-format", "stream-json",
    "--verbose", "--tools", "", "--no-session-persistence",
  ];
  const child = spawn(client, args, { ...options, timeout: 20000, stdio: ["pipe", "pipe", "inherit"] });
  const closed = once(child, "close");

  try {
    await once(child, "spawn");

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
    const [code, signal] = await closed;
    assert.equal(code, 0, `${client} exited with ${signal ?? code}`);
  }
}
