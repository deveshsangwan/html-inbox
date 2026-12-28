import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

export async function readResolution(skillName = "html-inbox") {
  const directory = new URL(`../skills/${skillName}/`, import.meta.url);
  const otherName = skillName === "html-inbox" ? "html-inbox-remote" : "html-inbox";
  const otherDirectory = new URL(`../skills/${otherName}/`, import.meta.url);

  const reference = await readFile(new URL("references/cli-resolution.md", directory), "utf8");
  const otherReference = await readFile(new URL("references/cli-resolution.md", otherDirectory), "utf8");
  assert.equal(otherReference, reference, "Individually installed skills must carry the same resolution policy");

  const runner = await readFile(new URL("scripts/windows-cli.cjs", directory), "utf8");
  const otherRunner = await readFile(new URL("scripts/windows-cli.cjs", otherDirectory), "utf8");
  assert.equal(otherRunner, runner, "Both skills must carry their own identical Windows dispatcher");

  const shellExamples = reference.replaceAll("\r\n", "\n");
  const bash = /```bash\n([\s\S]*?)\n```/.exec(shellExamples)?.[1];
  const powershell = /```powershell\n([\s\S]*?)\n```/.exec(shellExamples)?.[1];
  assert(bash && powershell, "Both shell examples must be executable");

  const skillDirectory = fileURLToPath(directory).replaceAll("'", "''");

  return { bash, powershell: powershell.replace("<installed-skill-directory>", skillDirectory) };
}

function powerShellOperation(resolver) {
  return `$ErrorActionPreference = 'Stop'
${resolver}
$operationArguments = [string[]](ConvertFrom-Json $env:HTML_INBOX_TEST_ARGUMENTS)
inbox @operationArguments`;
}

export async function runResolvedCli(resolution, args, { cwd, env = {}, shell } = {}) {
  const command = shell ?? (process.platform === "win32"
    ? (await runCommand("where.exe", ["pwsh"])).stdout.trim().split(/\r?\n/)[0]
    : "/bin/bash");
  const isPowerShell = /(?:^|[/\\])(?:pwsh|powershell)(?:\.exe)?$/.test(command);
  const powershellArgs = resolution.scriptFile
    ? ["-File", resolution.scriptFile]
    : ["-Command", `${powerShellOperation(resolution.powershell)}\nexit $LASTEXITCODE`];
  const shellArguments = isPowerShell
    ? ["-NoLogo", "-NoProfile", "-NonInteractive", ...powershellArgs]
    : ["-c", `${resolution.bash}\ninbox "$@"`, "skill-operation", ...args];

  return runCommand(command, shellArguments, {
    cwd,
    env: { ...env, HTML_INBOX_TEST_ARGUMENTS: JSON.stringify(args) },
  });
}

export async function runCommand(command, args, { cwd, env = {}, timeout = 120_000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd,
      env: { ...process.env, ...env },
      stdio: ["ignore", "pipe", "pipe"],
      timeout,
      killSignal: "SIGKILL",
    });
    let stdout = "";
    let stderr = "";

    child.stdout.on("data", (chunk) => { stdout += chunk.toString(); });
    child.stderr.on("data", (chunk) => { stderr += chunk.toString(); });
    child.once("error", reject);
    child.once("close", (code, signal) => {
      if (signal) {
        reject(new Error(`${command} terminated with ${signal}.\n${stderr}`));
        return;
      }

      resolve({ code, stdout, stderr });
    });
  });
}

export async function readRegistryResolution(scriptDirectory) {
  const resolution = await readResolution();
  if (process.platform !== "win32") {
    return resolution;
  }

  // Run the registry smoke as a script so PowerShell reports a file and line on failure.
  // Record the dispatcher's status before the host exits. The viewer's JSON only describes the viewer.
  const scriptFile = path.join(scriptDirectory, "skill-operation.ps1");
  await writeFile(scriptFile, `try {
${powerShellOperation(resolution.powershell)}
  $dispatcherExit = $LASTEXITCODE
  [Console]::Error.WriteLine("Windows dispatcher exit: $dispatcherExit")
  exit $dispatcherExit
} catch {
  [Console]::Error.WriteLine($_.Exception.ToString())
  throw
}
`, { flag: "wx" });

  return { ...resolution, scriptFile };
}

export function spawnDiscoveryClient(client, { cwd, env }) {
  assert.ok(client === "codex" || client === "claude");
  const args = client === "codex" ? ["app-server"] : [
    "--print", "--input-format", "stream-json", "--output-format", "stream-json",
    "--verbose", "--tools", "", "--no-session-persistence",
  ];
  const options = { cwd, env, timeout: 20_000, stdio: ["pipe", "pipe", "inherit"] };

  if (process.platform !== "win32") {
    return spawn(client, args, options);
  }

  // Only fixed arguments enter cmd. Preserve the empty tools list through npm's .cmd shim.
  const command = [client, ...args.map(arg => arg === "" ? '""' : arg)].join(" ");
  const systemRoot = process.env.SystemRoot;

  return spawn(path.join(systemRoot, "System32", "cmd.exe"), ["/d", "/v:off", "/c", command], {
    ...options,
    env: { ...env, SystemRoot: systemRoot, PATHEXT: ".COM;.EXE;.BAT;.CMD" },
    windowsVerbatimArguments: true,
  });
}
