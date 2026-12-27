import assert from "node:assert/strict";
import { access, copyFile, link, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { isCompatibilityMinorQualified } from "./release-policy.mjs";
import { readRegistryResolution, readResolution, runCommand, runResolvedCli } from "./skill-cli-fixtures.mjs";

const resolution = await readResolution();
const [major, minor] = process.versions.node.split(".").map(Number);
const supportsModern = major > 24 || (major === 24 && minor >= 19);
const compatibilityVersions = ["0.7.0", "0.7.4", "0.7.12"];
const acceptedCompatibilityVersions = isCompatibilityMinorQualified ? compatibilityVersions : [];
const tooNewVersion = isCompatibilityMinorQualified ? "0.8.0" : "0.7.0";

const preservedEnvironmentNames = [
  "HOME", "USERPROFILE", "HTML_INBOX_HOME", "HTML_INBOX_NAME", "HTML_INBOX_CATALOG_HOME",
  "HTML_INBOX_PORT", "HTML_INBOX_TAILSCALE_COMMAND", "CLOUDFLARE_API_TOKEN",
];
const powershellPath = process.platform === "win32"
  ? (await runCommand("where.exe", ["pwsh"])).stdout.trim().split(/\r?\n/)[0]
  : undefined;
const shells = process.platform === "win32"
  ? [powershellPath, path.join(process.env.SystemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe")]
  : ["/bin/bash", ...await access("/bin/zsh").then(() => ["/bin/zsh"]).catch(() => [])];

test("Windows registry smoke preserves a failed native status even when stdout reports running", { skip: !powershellPath }, async (t) => {
  const fixture = await createExecutables(t, { version: "0.5.0" });
  const registryResolution = await readRegistryResolution(fixture.cwd);
  await writeFile(path.join(fixture.cwd, "recording", "html-inbox.cjs"), `
if (process.argv[2] === "--version") {
  console.log("0.5.0");
} else {
  console.log(JSON.stringify({ state: "running" }));
  process.exitCode = 23;
}
`);

  const result = await runResolvedCli(registryResolution, ["viewer", "status", "--json"], fixture);
  assert.equal(result.code, 23, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), { state: "running" });
  assert.match(result.stderr, /Windows dispatcher exit: 23/);
});

for (const shell of shells) {
  // Fixtures have private directories and logs. Overlap shell startup without
  // reordering the commands within any operation.
  describe(`${path.basename(shell)} CLI resolution`, { concurrency: 2 }, () => registerShellTests(shell));
}

function registerShellTests(shell) {
  test(`${path.basename(shell)} selects once and reuses its prefix throughout an operation`, async (t) => {
    for (const version of ["0.2.0", null]) {
      const fixture = await createExecutables(t, { version });
      const isPowerShell = /(?:pwsh|powershell)(?:\.exe)?$/.test(shell);
      const commands = "\ninbox publish report.html\ninbox viewer status\ninbox viewer stop\ninbox remote status\ninbox viewer service status\n";
      const args = isPowerShell
        ? ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", `$ErrorActionPreference = 'Stop'\n${resolution.powershell}${commands}exit $LASTEXITCODE`]
        : ["-c", resolution.bash + commands];
      const result = await runCommand(shell, args, fixture);
      assert.equal(result.code, 0, result.stderr);

      const recorded = await fixture.commands();
      const prefix = version ? ["html-inbox"] : ["npx", "--yes", "html-inbox@0.7.1"];
      const operations = [["--version"], ["publish", "report.html"], ["viewer", "status"],
        ["viewer", "stop"], ["remote", "status"], ["viewer", "service", "status"]];

      assert.deepEqual(recorded.map(({ executable, args }) => [executable, ...args]),
        operations.map(args => [...prefix, ...args]));
      assertPreservedEnvironment(recorded, fixture.env);
    }
  });

  for (const version of [
    "0.2.0", " 0.2.12\r\n", "0.3.0", "0.4.0", "0.5.0", "0.6.0", ...acceptedCompatibilityVersions,
    ...(supportsModern ? ["1.0.0", "1.0.1"] : []),
  ]) {
    test(`${path.basename(shell)} accepts installed ${JSON.stringify(version)} and preserves arguments/environment`, async (t) => {
      const fixture = await createExecutables(t, { version });
      const args = ["publish", "report&notes with spaces.html", "--title", 'R&D "results" %PATH% | $growth Résumé δ', "--type", "report", ""];
      const result = await runResolvedCli(resolution, args, { ...fixture, shell });
      assert.equal(result.code, 0, result.stderr);

      const commands = await fixture.commands();
      assert.deepEqual(commands.map(({ executable, args }) => [executable, ...args]), [
        ["html-inbox", "--version"],
        ["html-inbox", ...args],
      ]);
      assertPreservedEnvironment(commands, fixture.env);
    });
  }

  test(`${path.basename(shell)} forwards named and JSON operations to an installed CLI`, async (t) => {
    const fixture = await createExecutables(t, { version: "0.3.0" });
    const args = ["viewer", "status", "--inbox", "development", "--json"];
    const result = await runResolvedCli(resolution, args, { ...fixture, shell });

    assert.equal(result.code, 0, result.stderr);
    assert.deepEqual((await fixture.commands()).map(({ executable, args }) => [executable, ...args]), [
      ["html-inbox", "--version"],
      ["html-inbox", ...args],
    ]);
  });

  test(`${path.basename(shell)} preserves a single operation argument`, async (t) => {
    for (const version of ["0.2.0", null]) {
      const fixture = await createExecutables(t, { version });
      const result = await runResolvedCli(resolution, ["--version"], { ...fixture, shell });
      assert.equal(result.code, 0, result.stderr);
      assert.equal(result.stdout.trim(), version ?? "0.7.1");

      const commands = await fixture.commands();
      assert.equal(commands.length, 2);
      const prefix = version ? [] : ["--yes", "html-inbox@0.7.1"];
      assert.deepEqual(commands.at(-1).args, [...prefix, "--version"]);
    }
  });

  if (/(?:pwsh|powershell)(?:\.exe)?$/.test(shell)) {
    test(`${path.basename(shell)} cannot reuse a rejected CLI in the same session`, async (t) => {
      for (const [name, options] of [
        ["html-inbox", { version: "1.1.0" }],
        ["html-inbox-remote", { version: null, fallbackVersion: "0.7.0" }],
      ]) {
        const fixture = await createExecutables(t, options);
        const skill = await readResolution(name);
        const script = `$ErrorActionPreference = 'Stop'
try {
${skill.powershell}
  exit 2
} catch {
  if ($_.Exception.Message -notmatch 'Unsupported installed|Unexpected HTML Inbox fallback') { throw }
}

try {
  inbox publish report.html
  exit 3
} catch {
  if ($_.Exception.Message -notmatch 'Resolve a supported HTML Inbox CLI first') { throw }
}
exit 0`;
        const result = await runCommand(shell, ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", script], fixture);

        assert.equal(result.code, 0, result.stderr);
        assert.equal((await fixture.commands()).length, 1);
      }
    });

    test(`${path.basename(shell)} converts literal and variable numeric arguments to native strings`, async (t) => {
      for (const version of ["0.2.0", null]) {
        const fixture = await createExecutables(t, { version });
        const result = await runCommand(shell, [
          "-NoLogo", "-NoProfile", "-NonInteractive", "-Command",
          `$ErrorActionPreference = 'Stop'\n${resolution.powershell}\ninbox viewer --port 4321\n$port = 4322\ninbox viewer --port $port\nexit $LASTEXITCODE`,
        ], fixture);
        assert.equal(result.code, 0, result.stderr);

        const operations = (await fixture.commands()).slice(-2).map(({ args }) => args);
        const prefix = version ? [] : ["--yes", "html-inbox@0.7.1"];
        assert.deepEqual(operations, [
          [...prefix, "viewer", "--port", "4321"],
          [...prefix, "viewer", "--port", "4322"],
        ]);
      }
    });
  }

  test(`${path.basename(shell)} falls back only when absent and preserves arguments and environment`, async (t) => {
    const fixture = await createExecutables(t, { version: null });
    const args = ["publish", "report&notes with spaces.html", "--title", 'R&D "results" %PATH% | $growth Résumé δ', "--type", "report", ""];
    const result = await runResolvedCli(resolution, args, { ...fixture, shell });

    assert.equal(result.code, 0, result.stderr);
    const commands = await fixture.commands();
    assert.deepEqual(commands.map(({ executable, args }) => [executable, ...args]), [
      ["npx", "--yes", "html-inbox@0.7.1", "--version"],
      ["npx", "--yes", "html-inbox@0.7.1", ...args],
    ]);
    assertPreservedEnvironment(commands, fixture.env);
  });

  for (const version of [
    "0.1.9", tooNewVersion, "1.1.0", "1.0.0-rc.1", ...(!supportsModern ? ["1.0.0"] : []),
    "0.2.0-beta.1", "0.3.0+build", "0.4.01", "0.05.0", "0.6", "v0.2.0", "0.6.0\nunexpected", "garbage",
  ]) {
    test(`${path.basename(shell)} refuses installed ${JSON.stringify(version)} without falling back`, async (t) => {
      const fixture = await createExecutables(t, { version });
      const result = await runResolvedCli(resolution, ["publish", "report.html"], { ...fixture, shell });

      assert.notEqual(result.code, 0);
      assert.match(result.stderr, /Unsupported installed HTML Inbox version|requires Node.js 24.19.0/);
      assert.deepEqual((await fixture.commands()).map(({ executable, args }) => [executable, ...args]), [
        ["html-inbox", "--version"],
      ]);
    });
  }

  test(`${path.basename(shell)} stops when the installed version check fails`, async (t) => {
    const fixture = await createExecutables(t, { version: "1.0.0", installedFailure: true });
    const result = await runResolvedCli(resolution, ["publish", "report.html"], { ...fixture, shell });

    assert.notEqual(result.code, 0);
    assert.match(result.stderr, /installed executable failed/);
    assert.deepEqual((await fixture.commands()).map(({ executable, args }) => [executable, ...args]), [
      ["html-inbox", "--version"],
    ]);
  });

  test(`${path.basename(shell)} preserves npm failure and never attempts publishing`, async (t) => {
    const fixture = await createExecutables(t, { version: null, npmFailure: true });
    const result = await runResolvedCli(resolution, ["publish", "report.html"], { ...fixture, shell });
    assert.notEqual(result.code, 0);
    assert.match(result.stderr, /npm error ECONNREFUSED original-registry-failure/);
    assert.equal(result.stdout, "");
    assert.deepEqual((await fixture.commands()).map(({ args }) => args), [["--yes", "html-inbox@0.7.1", "--version"]]);
  });

  test(`${path.basename(shell)} rejects an unexpected fallback version before publishing`, async (t) => {
    for (const fallbackVersion of ["0.7.0", "0.7.01", "0.7.1-beta.1", "0.7.1+build", "v0.7.1", "0.7.1\nunexpected"]) {
      const fixture = await createExecutables(t, { version: null, fallbackVersion });
      const result = await runResolvedCli(resolution, ["publish", "report.html"], { ...fixture, shell });
      assert.notEqual(result.code, 0);
      assert.match(result.stderr, /Unexpected HTML Inbox fallback version/);
      assert.equal(result.stdout, "");
      assert.equal((await fixture.commands()).length, 1);
    }
  });

  for (const skillName of ["html-inbox", "html-inbox-remote"]) {
    test(`${path.basename(shell)} ${skillName} resolves installed 0.7.0 according to its release gate`, async (t) => {
      const skill = await readResolution(skillName);
      const args = ["viewer", "status", "--inbox", "development"];
      const fixture = await createExecutables(t, { version: "0.7.0" });
      const result = await runResolvedCli(skill, args, { ...fixture, shell });
      const commands = (await fixture.commands()).map(({ executable, args }) => [executable, ...args]);

      if (isCompatibilityMinorQualified) {
        assert.equal(result.code, 0, result.stderr);
        assert.deepEqual(commands, [["html-inbox", "--version"], ["html-inbox", ...args]]);
      } else {
        assert.notEqual(result.code, 0);
        assert.deepEqual(commands, [["html-inbox", "--version"]]);
      }
    });
  }

  test(`${path.basename(shell)} stops before CLI checks when Node is absent`, async (t) => {
    const fixture = await createExecutables(t, { version: "0.2.0" });
    await rm(path.join(fixture.cwd, "bin", process.platform === "win32" ? "node.exe" : "node"));
    const result = await runResolvedCli(resolution, ["publish", "report.html"], { ...fixture, shell });
    assert.notEqual(result.code, 0);
    assert.match(result.stderr, /node|Node/);
    assert.equal(result.stdout, "");
    await assert.rejects(readFile(path.join(fixture.cwd, "commands.jsonl")), { code: "ENOENT" });
  });

  if (!/(?:pwsh|powershell)(?:\.exe)?$/.test(shell)) {
    test(`${path.basename(shell)} uses native commands for both probe and operation despite shell functions`, async (t) => {
      const fixture = await createExecutables(t, { version: null });
      const shadowed = {
        ...resolution,
        bash: `html-inbox() { printf '0.2.0\\n'; }\nnpx() { printf '0.2.0\\n'; }\n${resolution.bash}`,
      };
      const args = ["publish", "report & $.html", "--title", 'Quarterly "results" & $growth'];
      const result = await runResolvedCli(shadowed, args, { ...fixture, shell });
      assert.equal(result.code, 0, result.stderr);
      assert.deepEqual((await fixture.commands()).map(({ args }) => args), [
        ["--yes", "html-inbox@0.7.1", "--version"],
        ["--yes", "html-inbox@0.7.1", ...args],
      ]);
    });
  }
}

test("skills reach their own resolver before operations and use its prefix", async () => {
  for (const name of ["html-inbox", "html-inbox-remote"]) {
    const skill = await readFile(new URL(`../skills/${name}/SKILL.md`, import.meta.url), "utf8");
    assert.match(skill, /\[CLI resolution\]\(\.\/references\/cli-resolution\.md\)/);
    assert(skill.indexOf("## Resolve the CLI") < skill.indexOf(name === "html-inbox" ? "## Publish" : "## Choose the operation"));
    assertSelectedCommandExamples(skill);
    assert.match(skill, /\binbox (?:publish|remote init)\b/);
  }
});

test("command examples exempt only stable absolute Node and CLI service administration", () => {
  for (const example of [
    "sudo /absolute/path/to/node /absolute/path/to/html-inbox viewer service install --user alice --loopback --port 3217",
    "sudo /absolute/path/to/node /absolute/path/to/html-inbox viewer service uninstall --user alice",
    'sudo env HTML_INBOX_HOME="/absolute/inbox with spaces" \\\n  /absolute/path/to/node /absolute/path/to/html-inbox \\\n  viewer service install --user alice',
  ]) {
    assertSelectedCommandExamples(example);
  }

  for (const example of [
    "sudo node /absolute/path/to/html-inbox viewer service install --user alice",
    "sudo /absolute/path/to/node html-inbox viewer service install --user alice",
    "sudo /absolute/path/to/node ./html-inbox viewer service install --user alice",
    "sudo /absolute/path/to/node /absolute/path/to/html-inbox viewer service status",
    "html-inbox viewer service uninstall --user alice",
    "html-inbox publish report.html",
  ]) {
    assert.throws(() => assertSelectedCommandExamples(example));
  }
});

test("Windows PowerShell resolves native npm shims and ignores function/script shadowing", { skip: process.platform !== "win32" }, async (t) => {
  const fixture = await createExecutables(t, { version: "0.2.0" });
  await writeFile(path.join(fixture.cwd, "bin", "html-inbox.ps1"), 'throw "blocked script shim should not execute"\n');
  const shadowed = {
    ...resolution,
    powershell: `function html-inbox { throw 'shadowing function should not execute' }\n${resolution.powershell}`,
  };
  const result = await runResolvedCli(shadowed, ["viewer", "status"], fixture);
  assert.equal(result.code, 0, result.stderr);
  assert.equal((await fixture.commands()).at(-1).executable, "html-inbox");
});

test("Windows PowerShell refuses an unsupported installed shim without running it", { skip: process.platform !== "win32" }, async (t) => {
  const fixture = await createExecutables(t, { version: "0.2.0" });
  const marker = path.join(fixture.cwd, "unsafe shim must never run");
  await writeFile(path.join(fixture.cwd, "bin", "html-inbox.cmd"), `@echo 0.2.0\r\necho unsafe > "${marker}"\r\n`);
  const result = await runResolvedCli(resolution, ["publish", "report&notes.html"], fixture);
  assert.notEqual(result.code, 0);
  assert.match(result.stderr, /Unsupported npm command shim/);
  await assert.rejects(readFile(path.join(fixture.cwd, "commands.jsonl")), { code: "ENOENT" });
  await assert.rejects(readFile(marker), { code: "ENOENT" });
});

async function createExecutables(t, { version, installedFailure = false, npmFailure = false, fallbackVersion = "0.7.1" }) {
  const cwd = await mkdtemp(path.join(tmpdir(), "html-inbox skill resolution "));
  // Windows can briefly retain an executable lock after its child process closes.
  t.after(() => rm(cwd, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  const bin = path.join(cwd, "bin");
  await mkdir(bin);
  const log = path.join(cwd, "commands.jsonl");
  const env = {
    HOME: path.join(cwd, "user home"),
    USERPROFILE: path.join(cwd, "user home"),
    HTML_INBOX_HOME: path.join(cwd, "custom inbox"),
    HTML_INBOX_NAME: "development",
    HTML_INBOX_CATALOG_HOME: path.join(cwd, "private catalog"),
    HTML_INBOX_PORT: "4321",
    HTML_INBOX_TAILSCALE_COMMAND: path.join(cwd, "tailscale override"),
    CLOUDFLARE_API_TOKEN: "recording-fixture-token",
    HTML_INBOX_TEST_LOG: log,
    HTML_INBOX_TEST_VERSION: version ?? "",
    HTML_INBOX_TEST_INSTALLED_FAILURE: String(installedFailure),
    HTML_INBOX_TEST_NPM_FAILURE: String(npmFailure),
    HTML_INBOX_TEST_FALLBACK_VERSION: fallbackVersion,
    PATH: process.platform === "win32" ? `${bin};${process.env.SystemRoot}\\System32` : bin,
  };

  if (process.platform === "win32") {
    await link(process.execPath, path.join(bin, "node.exe")).catch(() => copyFile(process.execPath, path.join(bin, "node.exe")));
  } else {
    await symlink(process.execPath, path.join(bin, "node"));
  }

  const source = `const fs = require("node:fs");
const path = require("node:path");
const executable = path.basename(process.argv[1], ".cjs");
const args = process.argv.slice(2);
const environment = Object.fromEntries(${JSON.stringify(preservedEnvironmentNames)}.map(key => [key, process.env[key]]));
fs.appendFileSync(process.env.HTML_INBOX_TEST_LOG, JSON.stringify({ executable, args, environment }) + "\\n");
if (executable === "html-inbox" && process.env.HTML_INBOX_TEST_INSTALLED_FAILURE === "true") {
  console.error("installed executable failed");
  process.exit(23);
}
if (executable === "npx" && process.env.HTML_INBOX_TEST_NPM_FAILURE === "true") {
  console.error("npm error ECONNREFUSED original-registry-failure");
  process.exit(1);
}
if (args.at(-1) === "--version") {
  console.log(executable === "npx" ? process.env.HTML_INBOX_TEST_FALLBACK_VERSION : process.env.HTML_INBOX_TEST_VERSION);
} else {
  console.log(JSON.stringify({ state: "stopped" }));
}
`;
  const recording = path.join(cwd, "recording");
  await mkdir(recording);
  for (const executable of version === null ? ["npx"] : ["html-inbox", "npx"]) {
    const script = path.join(recording, `${executable}.cjs`);
    await writeFile(script, source);
    const shim = process.platform === "win32"
      ? `@echo off\r\nSET "_prog=${process.execPath}"\r\n"%_prog%" "%dp0%\\..\\recording\\${executable}.cjs" %*\r\n`
      : `#!/bin/sh\nexec '${process.execPath.replaceAll("'", "'\\''")}' '${script.replaceAll("'", "'\\''")}' "$@"\n`;
    await writeFile(path.join(bin, executable + (process.platform === "win32" ? ".cmd" : "")), shim, { mode: 0o700 });
  }

  return {
    cwd,
    env,
    ...(powershellPath ? { shell: powershellPath } : {}),
    commands: async () => (await readFile(log, "utf8")).trim().split("\n").map((line) => JSON.parse(line)),
  };
}

function assertPreservedEnvironment(commands, env) {
  for (const { environment } of commands) {
    assert.deepEqual(environment, Object.fromEntries(preservedEnvironmentNames.map((name) => [name, env[name]])));
  }
}

function assertSelectedCommandExamples(skill) {
  const commands = skill.replace(/\\\r?\n[ \t]*/g, " ");
  const stableAdministration = /\bsudo[ \t]+(?:env[ \t]+(?:[A-Za-z_][A-Za-z0-9_]*=(?:"[^"\r\n]*"|'[^'\r\n]*'|[^\s"']+)[ \t]+)+)?\/absolute\/path\/to\/node[ \t]+\/absolute\/path\/to\/html-inbox[ \t]+viewer[ \t]+service[ \t]+(?:install|uninstall)\b/g;
  const ordinaryCommands = commands.replace(stableAdministration, "stable service administrator command");

  assert.doesNotMatch(ordinaryCommands, /\bhtml-inbox (?:publish|viewer|remote)\b/);
}

test("both installed skills check every library read-only and refuse unknown or incompatible mounts", async (t) => {
  const helpers = ["html-inbox", "html-inbox-remote"].map(name =>
    fileURLToPath(new URL(`../skills/${name}/scripts/check-library.cjs`, import.meta.url)));
  assert.equal(await readFile(helpers[0], "utf8"), await readFile(helpers[1], "utf8"));

  const root = await mkdtemp(path.join(tmpdir(), "skill preflight "));
  t.after(() => rm(root, { recursive: true, force: true }));
  const ordinary = path.join(root, "ordinary");
  const managed = path.join(root, "managed");
  const check = async (success, ...args) => {
    for (const helper of helpers) {
      const result = await runCommand(process.execPath, [helper, ...args]);
      assert.equal(result.code, success ? 0 : 1, JSON.stringify([helper, ...args]));
      assert.equal(result.stdout, "");
      assert.doesNotMatch(result.stderr, /private-canary/);
    }
  };

  await check(false, "0.7.1", ordinary);
  await check(true, "0.7.1", "--new", ordinary);
  await assert.rejects(access(ordinary), { code: "ENOENT" });
  await mkdir(ordinary);
  await check(true, "0.7.1", "--new", ordinary);
  await check(false, "0.7.1", "--new", ordinary, managed);
  await mkdir(path.join(ordinary, "documents"));
  await check(false, "0.7.1", "--new", ordinary);
  await check(true, "0.5.0", ordinary);
  await check(true, "0.7.4", ordinary);
  await check(supportsModern, "1.0.0", ordinary);
  await check(false, "1.1.0", ordinary);
  await check(false, "0.7.1", ordinary, managed);

  const startup = path.join(root, "startup");
  const identity = "deadcafe-0123-4123-a123-123456789012";
  const identityPath = path.join(startup, "instance-id");
  const preferences = path.join(startup, "preferences.json");
  await mkdir(startup);
  await check(false, "0.7.1", startup);
  await writeFile(preferences, JSON.stringify({ schemaVersion: 2, appearance: "dark" }));
  await check(false, "0.7.1", startup);
  await writeFile(preferences, JSON.stringify({ schemaVersion: 1, appearance: "dark" }));
  await check(true, "0.7.1", startup);
  await writeFile(identityPath, "private-canary");
  await check(false, "0.7.1", startup);
  await rm(preferences);
  await writeFile(identityPath, identity);
  await check(true, "0.5.0", startup);
  await check(false, "0.7.1", "--new", startup);

  const config = { port: 3217, exposure: "loopback", host: "127.0.0.1" };
  const urls = ["http://127.0.0.1:3217"];
  await writeFile(path.join(startup, "viewer.log"), "private-canary");
  await writeFile(path.join(startup, "viewer-config.json"), JSON.stringify({ version: 1, config, urls }));
  await writeFile(path.join(startup, "viewer.json"), JSON.stringify({ instanceId: identity, config, urls }));
  await check(true, "0.7.1", ordinary, startup);
  await check(supportsModern, "1.0.0", startup);
  await assert.rejects(access(path.join(startup, "documents")), { code: "ENOENT" });

  const unknown = path.join(startup, "unknown");
  await writeFile(unknown, "private-canary");
  await check(false, "0.7.1", startup);
  await rm(unknown);
  await link(identityPath, preferences);
  await check(false, "0.7.1", startup);
  await rm(preferences);
  if (process.platform !== "win32") {
    await symlink(identityPath, path.join(startup, "viewer-start.lock"));
    await check(false, "0.7.1", startup);
    await rm(path.join(startup, "viewer-start.lock"));
  }

  await writeFile(path.join(startup, "documents"), "HTML Inbox managed store v2\nUse an upgraded HTML Inbox client.\n");
  await check(false, "0.7.1", startup);
  await rm(path.join(startup, "documents"));
  await mkdir(path.join(startup, "sync"));
  await check(false, "0.7.1", startup);

  await mkdir(path.join(managed, "sync"), { recursive: true });
  const ledger = { schemaVersion: 1, inboxId: identity, migration: { phase: "complete" } };
  const ledgerPath = path.join(managed, "sync", "ledger.json");
  const documents = path.join(managed, "documents");
  await writeFile(path.join(managed, "instance-id"), identity + "\n");
  await writeFile(ledgerPath, JSON.stringify(ledger));
  await writeFile(documents, "future format");
  await check(false, "0.7.1", ordinary, managed);

  await writeFile(documents, "HTML Inbox managed store v2\nUse an upgraded HTML Inbox client.\n");
  await check(false, "0.5.0", ordinary, managed);
  await check(process.platform !== "win32", "0.7.1", ordinary, managed);
  await check(supportsModern && process.platform !== "win32", "1.0.0", ordinary, managed);
  for (const invalid of [
    { schemaVersion: 2 }, { migration: { phase: "intent" } }, { inboxId: "wrong" },
  ]) {
    await writeFile(ledgerPath, JSON.stringify({ ...ledger, ...invalid }));
    await check(false, "0.7.4", ordinary, managed);
  }

  await writeFile(ledgerPath, "private-canary");
  await check(false, "0.7.4", ordinary, managed);
  assert.equal(await readFile(ledgerPath, "utf8"), "private-canary");
  await rm(ledgerPath);
  await check(false, "0.7.4", ordinary, managed);
});

test("skill preflight retries only bounded ledger replacement races", { skip: process.platform === "win32" }, async (t) => {
  const home = await mkdtemp(path.join(tmpdir(), "ledger replacement "));
  t.after(() => rm(home, { recursive: true, force: true }));

  const identity = "deadcafe-0123-4123-a123-123456789012";
  const ledger = path.join(home, "sync", "ledger.json");
  const contents = JSON.stringify({ schemaVersion: 1, inboxId: identity, migration: { phase: "complete" } });
  await mkdir(path.dirname(ledger));
  await writeFile(path.join(home, "instance-id"), identity);
  await writeFile(path.join(home, "documents"), "HTML Inbox managed store v2\nUse an upgraded HTML Inbox client.\n");

  const preload = path.join(home, "replace-ledger.cjs");
  await writeFile(preload, `
const fs = require("node:fs");
const open = fs.openSync;
let attempts = 0;
fs.openSync = (file, ...args) => {
  if (file !== process.env.TEST_LEDGER) {
    return open(file, ...args);
  }

  attempts++;
  const mode = process.env.TEST_REPLACE;
  const replace = () => {
    fs.copyFileSync(file, file + ".next");
    fs.renameSync(file + ".next", file);
  };

  if (mode === "always" || (mode === "before" && attempts === 1)) {
    replace();
  }

  const fd = open(file, ...args);
  if (mode === "after" && attempts === 1) {
    replace();
  }

  return fd;
};

process.on("exit", () => console.log(attempts));
`);

  for (const name of ["html-inbox", "html-inbox-remote"]) {
    const helper = fileURLToPath(new URL(`../skills/${name}/scripts/check-library.cjs`, import.meta.url));
    for (const [mode, code, attempts] of [["before", 0, 2], ["after", 0, 2], ["always", 1, 3], ["malformed", 1, 1]]) {
      await writeFile(ledger, mode === "malformed" ? "private-canary" : contents);
      const result = await runCommand(process.execPath, ["--require", preload, helper, "0.7.1", home], {
        env: { TEST_LEDGER: ledger, TEST_REPLACE: mode },
      });

      assert.equal(result.code, code, mode);
      assert.equal(result.stdout.trim(), String(attempts), mode);
      assert.doesNotMatch(result.stderr, /private-canary/);
    }
  }
});
