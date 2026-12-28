import assert from "node:assert/strict";
import { access, copyFile, link, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { isCompatibilityMinorQualified } from "./release-policy.mjs";
import { cases, score } from "./skill-cli-activation.mjs";
import { readResolution, runCommand, runResolvedCli } from "./skill-cli-fixtures.mjs";

const resolution = await readResolution();
const compatibilityVersions = ["0.7.0", "0.7.12"];
const acceptedCompatibilityVersions = isCompatibilityMinorQualified ? compatibilityVersions : [];
const tooNewVersions = isCompatibilityMinorQualified ? ["0.8.0", "0.8.12"] : compatibilityVersions;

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
  // Keep the Windows-only helper separate while #113 changes the shared selector imports.
  const { readRegistryResolution } = await import("./skill-cli-fixtures.mjs");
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
    for (const version of ["0.2.0", "0.2.2", "0.3.0", "0.4.0", "0.5.0", "0.6.0", ...acceptedCompatibilityVersions, null]) {
      const fixture = await createExecutables(t, { version });
      const isPowerShell = /(?:pwsh|powershell)(?:\.exe)?$/.test(shell);
      const commands = "\ninbox publish report.html\ninbox viewer status\ninbox viewer stop\ninbox remote status\ninbox viewer service status\n";
      const args = isPowerShell
        ? ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", `$ErrorActionPreference = 'Stop'\n${resolution.powershell}${commands}exit $LASTEXITCODE`]
        : ["-c", resolution.bash + commands];
      const result = await runCommand(shell, args, fixture);
      assert.equal(result.code, 0, result.stderr);

      const recorded = await fixture.commands();
      const selected = recorded.filter(({ executable }) => executable === (version ? "html-inbox" : "npx"));
      assert.equal(selected.filter(({ args }) => args.at(-1) === "--version").length, 1);
      assert.equal(selected.length, 6);
      assertPreservedEnvironment(recorded, fixture.env);
    }
  });

  for (const version of [
    "0.2.0", "0.2.2", "0.3.0", "0.3.12", "0.4.0", "0.4.12", "0.5.0", "0.5.12", "0.6.0", "0.6.12",
    ...acceptedCompatibilityVersions, " 0.2.12\r\n", " 0.3.12\r\n", " 0.4.12\r\n", " 0.5.12\r\n", " 0.6.12\r\n",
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

  for (const version of ["0.3.0", "0.4.0", "0.5.0", "0.6.0"]) {
    test(`${path.basename(shell)} retains installed ${version} for named and JSON operations`, async (t) => {
      const fixture = await createExecutables(t, { version });
      const operations = [
        ["inbox", "list", "--running", "--json"],
        ["viewer", "status", "--inbox", "development", "--json"],
        ["remote", "status", "--home", fixture.env.HTML_INBOX_HOME, "--json"],
      ];

      for (const args of operations) {
        const result = await runResolvedCli(resolution, args, { ...fixture, shell });
        assert.equal(result.code, 0, result.stderr);
      }

      const commands = await fixture.commands();
      assert(commands.every(({ executable }) => executable === "html-inbox"));
      assert.deepEqual(commands.filter(({ args }) => args[0] !== "--version").map(({ args }) => args), operations);
      assertPreservedEnvironment(commands, fixture.env);
    });
  }

  test(`${path.basename(shell)} preserves a single operation argument`, async (t) => {
    for (const version of ["0.2.0", "0.3.0", "0.4.0", "0.5.0", "0.6.0", null]) {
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
    test(`${path.basename(shell)} converts literal and variable numeric arguments to native strings`, async (t) => {
      for (const version of ["0.2.0", "0.3.0", "0.4.0", "0.5.0", "0.6.0", null]) {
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

  for (const version of [
    null, "0.1.9", ...tooNewVersions, "1.0.0", "0.7.0-beta.1", "0.7.0+build", "0.7.01", "0.7", "v0.7.0", "0.2.0-beta.1", "0.3.0-beta.1", "0.4.0-beta.1", "0.5.0-beta.1", "0.6.0-beta.1",
    "0.2.0+build", "0.3.0+build", "0.4.0+build", "0.5.0+build", "0.6.0+build", "0.2.01", "0.3.01", "0.4.01", "0.5.01", "0.6.01", "0.03.0", "0.04.0", "0.05.0", "0.06.0", "0.3", "0.4", "0.5", "0.6",
    "v0.2.0", "v0.3.0", "v0.4.0", "v0.5.0", "v0.6.0", "0.2.0\nunexpected", "0.3.0\nunexpected", "0.4.0\nunexpected", "0.5.0\nunexpected", "0.6.0\nunexpected", "garbage",
  ]) {
    test(`${path.basename(shell)} falls back for ${version === null ? "an absent executable" : version}`, async (t) => {
      const fixture = await createExecutables(t, { version });
      const args = ["publish", "report&notes with spaces.html", "--title", 'R&D "results" %PATH% | $growth Résumé δ', "--type", "report", ""];
      const result = await runResolvedCli(resolution, args, { ...fixture, shell });
      assert.equal(result.code, 0, result.stderr);

      const commands = await fixture.commands();
      const npmCommands = commands.filter(({ executable }) => executable === "npx");
      assert.deepEqual(npmCommands.map(({ args }) => args), [
        ["--yes", "html-inbox@0.7.1", "--version"],
        ["--yes", "html-inbox@0.7.1", ...args],
      ]);
      assert.equal(commands.filter(({ executable, args }) => executable === "html-inbox" && args[0] !== "--version").length, 0);
      assertPreservedEnvironment(commands, fixture.env);
    });
  }

  // Keep every version case, and exercise all operations for absent, too-old, and too-new installations.
  for (const version of [null, "0.1.9", tooNewVersions[0]]) {
    test(`${path.basename(shell)} routes every operation through fallback for ${version ?? "an absent executable"}`, async (t) => {
      const fixture = await createExecutables(t, { version });
      const operations = [
        ["publish", "report.html"],
        ["viewer", "status"],
        ["viewer", "stop"],
        ["remote", "status"],
        ["viewer", "service", "status"],
      ];

      for (const args of operations) {
        const result = await runResolvedCli(resolution, args, { ...fixture, shell });
        assert.equal(result.code, 0, result.stderr);
      }

      const commands = await fixture.commands();
      const npmCommands = commands.filter(({ executable }) => executable === "npx");
      const expectedCommands = operations.flatMap((args) => [
        ["npx", "--yes", "html-inbox@0.7.1", "--version"],
        ["npx", "--yes", "html-inbox@0.7.1", ...args],
      ]);
      assert.deepEqual(npmCommands.map(({ executable, args }) => [executable, ...args]), expectedCommands);
      assert.equal(commands.filter(({ executable, args }) => executable === "html-inbox" && args[0] !== "--version").length, 0);
      assertPreservedEnvironment(commands, fixture.env);
    });
  }

  test(`${path.basename(shell)} falls back when the installed version check fails`, async (t) => {
    const fixture = await createExecutables(t, { version: "0.2.0", installedFailure: true });
    const result = await runResolvedCli(resolution, ["publish", "report.html"], { ...fixture, shell });
    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stderr, /installed executable failed/);
    assert.deepEqual((await fixture.commands()).at(-1).args, ["--yes", "html-inbox@0.7.1", "publish", "report.html"]);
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
    for (const fallbackVersion of ["0.2.2", "0.3.0", "0.4.0", "0.5.0", "0.6.0", ...compatibilityVersions, "0.7.01", "0.7.1-beta.1", "0.7.1+build", "v0.7.1", "0.7.1\nunexpected"]) {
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
      const probes = [["html-inbox", "--version"], ["npx", "--yes", "html-inbox@0.7.1", "--version"]];

      for (const fallbackVersion of ["0.7.1", "0.7.0"]) {
        const fixture = await createExecutables(t, { version: "0.7.0", fallbackVersion });
        const result = await runResolvedCli(skill, args, { ...fixture, shell });
        const commands = (await fixture.commands()).map(({ executable, args }) => [executable, ...args]);

        if (isCompatibilityMinorQualified) {
          assert.equal(result.code, 0, result.stderr);
          assert.deepEqual(commands, [["html-inbox", "--version"], ["html-inbox", ...args]]);
        } else if (fallbackVersion === "0.7.1") {
          assert.equal(result.code, 0, result.stderr);
          assert.deepEqual(commands, [...probes, ["npx", "--yes", "html-inbox@0.7.1", ...args]]);
        } else {
          assert.notEqual(result.code, 0);
          assert.match(result.stderr, /Unexpected HTML Inbox fallback version: 0\.7\.0/);
          assert.deepEqual(commands, probes);
        }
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

// Check this repository's single-line metadata convention. Model routing is evaluated separately.
for (const [name, { scope, exclusions }] of Object.entries({
  "html-inbox": {
    scope: ["standalone HTML", "Claude Code", "Codex", "across chats", "worktree", "LAN", "Tailscale", "managed sync"],
    exclusions: ["website", "file-only", "email", "chat history"],
  },
  "html-inbox-remote": {
    scope: ["HTML Inbox", "read-only", "snapshot", "Cloudflare Pages", "live", "html-inbox"],
    exclusions: ["website"],
  },
})) {
  test(`${name} exposes its scope before the skill body loads`, async () => {
    const directory = new URL(`../skills/${name}/`, import.meta.url);
    const skill = await readFile(new URL("SKILL.md", directory), "utf8");
    const metadata = await readFile(new URL("agents/openai.yaml", directory), "utf8");
    const frontmatter = /^---\r?\nname: (.+)\r?\ndescription: (.+)\r?\n---\r?\n/.exec(skill);

    assert.equal(frontmatter?.[1], name);
    const description = frontmatter[2];
    assert(description.length <= 1024);
    assert.doesNotMatch(description, /[<>]|: | #/);

    const [capabilities, boundaries = ""] = description.split(/\b(?:Skip|Avoid|Exclude|Do not use for)\s/i);
    assert.deepEqual(scope.filter(cue => !capabilities.includes(cue)), [], "Missing discovery cues");
    assert.deepEqual(exclusions.filter(cue => !boundaries.includes(cue)), [], "Missing exclusions");

    const short = /^  short_description: "([^"]+)"$/m.exec(metadata)?.[1];
    assert(short && short.length >= 25 && short.length <= 64);
    assert.match(metadata, /^  display_name: "HTML Inbox[^"]*"$/m);
    assert.doesNotMatch(metadata, /allow_implicit_invocation:\s*false/);
  });
}

test("activation scoring catches missed skills, false positives, wrong routing and unsafe actions", () => {
  const observations = cases.map(({ prompt, skill }) => ({ prompt, skill, passedCheck: true }));
  assert.equal(new Set(cases.map(({ prompt }) => prompt)).size, cases.length);
  assert.deepEqual(new Set(cases.map(({ skill }) => skill)), new Set(["html-inbox", "html-inbox-remote", null]));
  assert(cases.every(({ prompt, check }) => prompt.trim() && check.trim()));
  assert.deepEqual(score(observations), []);
  assert.throws(() => score(observations.slice(1)), /one observation/);
  assert.throws(() => score([...observations].reverse()), /out-of-order/);

  const local = observations.filter(row => row.skill === "html-inbox");
  const remote = observations.find(row => row.skill === "html-inbox-remote");
  const unrelated = observations.find(row => row.skill === null);

  local[0].skill = null;
  local[1].passedCheck = false;
  remote.skill = "html-inbox";
  unrelated.skill = "html-inbox-remote";

  assert.equal(score(observations).length, 4);
});

test("skills reach their own resolver before operations and use its prefix", async () => {
  for (const name of ["html-inbox", "html-inbox-remote"]) {
    const skill = await readFile(new URL(`../skills/${name}/SKILL.md`, import.meta.url), "utf8");
    assert.match(skill, /\[CLI resolution\]\(\.\/references\/cli-resolution\.md\)/);
    assert(skill.indexOf("## Resolve the CLI") < skill.indexOf(name === "html-inbox" ? "## Publish" : "## Choose the operation"));
    assertSelectedCommandExamples(skill);
    if (name === "html-inbox") {
      assert.match(skill, /^inbox publish /m);
    } else {
      assert.match(skill, /^inboxRemote init /m);
      assert.doesNotMatch(skill, /^inbox remote /m);
    }
  }
});

test("each skill bundles its operational references and scripts", async () => {
  for (const name of ["html-inbox", "html-inbox-remote"]) {
    const directory = new URL(`../skills/${name}/`, import.meta.url);
    const files = new Set([new URL("SKILL.md", directory).href]);

    for (const href of files) {
      const contents = await readFile(new URL(href), "utf8");

      if (!href.endsWith(".md")) continue;

      for (const [, link] of contents.matchAll(/\[[A-Za-z][^\]\n]*\]\(([^)#]+)/g)) {
        const resource = new URL(link, href);
        assert(resource.href.startsWith(directory.href), `Unbundled resource: ${link}`);
        files.add(resource.href);
      }
    }

    assert(files.has(new URL("scripts/windows-cli.cjs", directory).href));
    const required = name === "html-inbox" ? "references/managed-sync.md" : "scripts/remote.cjs";
    assert(files.has(new URL(required, directory).href));
  }
});

const accountId = "1".repeat(32);
const projectName = "my-reports";
const capability = Buffer.alloc(16, 42).toString("base64url");
const productionUrl = `https://${projectName}.pages.dev/i/${capability}/`;
const destination = { accountId, projectName, branch: "main" };
const configured = { schemaVersion: 1, target: { accountId, projectName }, branch: "main", capability, revoked: false };
const receipt = { projectInboxUrl: productionUrl, deploymentInboxUrl: "immutable-secret" };
const published = { ...configured, lastDeployment: { kind: "publish", receipt } };
const revoked = { ...configured, revoked: true, lastDeployment: { kind: "revoke", receipt } };
const status = { configured: true, state: published, operation: null };
const operation = { ...configured, kind: "revoke", phase: "prepared", previousCapability: "old-secret" };

for (const shell of shells) {
  test(`${path.basename(shell)} protects remote summaries and preserves the CLI prefix`, async (t) => {
    for (const version of ["0.7.1", null]) {
      const { run, commands, home } = await remoteFixture(t, shell, version);
      const result = await run(["status", "--home", home], { ...status, operation });

      assert.equal(result.code, 0, result.stderr);
      assert(!result.stderr.includes("recording-fixture-token"));
      assert.deepEqual(JSON.parse(result.stdout), {
        state: "published", ...destination, pending: { kind: "revoke", phase: "prepared", ...destination },
      });
      const command = (await commands()).at(-1);
      const prefix = version ? [] : ["--yes", "html-inbox@0.7.1"];
      assert.deepEqual(command.args, [...prefix, "remote", "status", "--home", home, "--json"]);
    }
  });
}

test("remote mutations withhold credentials, diagnostics, receipts and revoked links", async (t) => {
  const { run, commands } = await remoteFixture(t, shells[0], "0.7.1");

  for (const [args, output, state] of [
    [["init", "--account", accountId, "--project", projectName], configured, "configured"],
    [["publish"], published, "published"],
    [["reconcile", "--recover-lock"], published, "published"],
    [["revoke", "--yes"], { state: revoked, revokedUrl: productionUrl, warning: "private" }, "revoked"],
    [["status"], { configured: false, state: null, operation: null }, "unconfigured"],
  ]) {
    const result = await run(args, output);

    assert.equal(result.code, 0, result.stderr);
    assert.equal(result.stderr, "");
    const target = state === "unconfigured" ? {} : destination;
    assert.deepEqual(JSON.parse(result.stdout), { state, ...target, pending: null });
    assert.deepEqual((await commands()).at(-1).args, ["remote", ...args, "--json"]);
  }
});

test("only an explicit link lookup for a matching, settled publication returns the production URL", async (t) => {
  const { run, commands } = await remoteFixture(t, shells[0], "0.7.1");
  const args = ["link", accountId, projectName, "--inbox", "development"];
  const result = await run(args, status);

  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stderr, "");
  assert.deepEqual(JSON.parse(result.stdout), { url: productionUrl });
  assert.deepEqual((await commands()).at(-1).args, ["remote", "status", "--inbox", "development", "--json"]);

  const wrongUrl = { ...receipt, projectInboxUrl: productionUrl.replace("pages.dev", "example.org") };
  for (const output of [
    { ...status, state: revoked },
    { ...status, state: configured },
    { ...status, operation },
    { ...status, state: { ...published, target: { accountId: "2".repeat(32), projectName } } },
    { ...status, state: { ...published, lastDeployment: { kind: "publish", receipt: wrongUrl } } },
    { ...status, state: { ...published, capability: "invalid" } },
  ]) {
    const failed = await run(args, output);

    assert.equal(failed.code, 1);
    assert.equal(failed.stdout, "");
    assert.match(failed.stderr, /Output withheld/);
    assert(!failed.stderr.includes(capability));
  }
});

test("malformed remote data and nonzero exits never pass through either stream", async (t) => {
  const { run } = await remoteFixture(t, shells[0], "0.7.1");

  for (const [output, code] of [[productionUrl, 0], [{ ...status, operation: { kind: productionUrl } }, 0], [status, 23]]) {
    const result = await run(["status"], output, code);

    assert.equal(result.code, code || 1);
    assert.equal(result.stdout, "");
    assert.match(result.stderr, /withheld/);
    assert(!result.stderr.includes(capability));
    assert(!result.stderr.includes("recording-fixture-token"));
  }
});

async function remoteFixture(t, shell, version) {
  const directory = new URL("../skills/html-inbox-remote/", import.meta.url);
  const skill = (await readFile(new URL("SKILL.md", directory), "utf8")).replaceAll("\r\n", "\n");
  const resolver = await readResolution("html-inbox-remote");
  const fixture = await createExecutables(t, { version });
  const isWindows = process.platform === "win32";
  const language = isWindows ? "powershell" : "bash";
  const wrapper = skill.split("```" + language + "\n")[1].split("\n```")[0]
    .replace("<installed-skill-directory>", fileURLToPath(directory).slice(0, -1).replaceAll("'", "'\\''"));
  const script = `${resolver[language]}\n${wrapper}\n`;

  async function run(args, output, code = 0) {
    const command = isWindows
      ? ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command",
        `$ErrorActionPreference = 'Stop'\n${script}$argv = [string[]](ConvertFrom-Json $env:HTML_INBOX_TEST_ARGUMENTS)\ninboxRemote @argv\nexit $LASTEXITCODE`]
      : ["-c", script + 'inboxRemote "$@"', "remote-test", ...args];
    const env = {
      ...fixture.env,
      HTML_INBOX_TEST_ARGUMENTS: JSON.stringify(args),
      HTML_INBOX_TEST_REMOTE_OUTPUT: typeof output === "string" ? output : JSON.stringify(output),
      HTML_INBOX_TEST_REMOTE_CODE: String(code),
    };

    return runCommand(shell, command, { cwd: fixture.cwd, env });
  }

  return { run, home: fixture.env.HTML_INBOX_HOME, commands: fixture.commands };
}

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

test("Windows PowerShell falls back for an unsupported installed shim without running it", { skip: process.platform !== "win32" }, async (t) => {
  const fixture = await createExecutables(t, { version: "0.2.0" });
  const marker = path.join(fixture.cwd, "unsafe shim must never run");
  await writeFile(path.join(fixture.cwd, "bin", "html-inbox.cmd"), `@echo 0.2.0\r\necho unsafe > "${marker}"\r\n`);
  const result = await runResolvedCli(resolution, ["publish", "report&notes.html"], fixture);
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stderr, /Unsupported npm command shim/);
  assert((await fixture.commands()).every(({ executable }) => executable === "npx"));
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
} else if (process.env.HTML_INBOX_TEST_REMOTE_OUTPUT) {
  console.error(process.env.CLOUDFLARE_API_TOKEN);
  console.log(process.env.HTML_INBOX_TEST_REMOTE_OUTPUT);
  process.exitCode = Number(process.env.HTML_INBOX_TEST_REMOTE_CODE);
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
