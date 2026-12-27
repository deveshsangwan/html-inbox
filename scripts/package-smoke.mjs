import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import {
  mkdtemp,
  mkdir,
  readFile,
  readdir,
  realpath,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { tmpdir, userInfo } from "node:os";
import http from "node:http";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { checkRuntimeFloor } from "./compat/check-runtime-floor.mjs";
import { isStableVersion } from "./npm-registry.mjs";
import { readResolution, runResolvedCli } from "./skill-cli-fixtures.mjs";
import { superviseFixtureChild } from "./fixture-child.mjs";
import { createPackageTailscaleFixture } from "./package-tailscale-fixture.mjs";

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
// Canonical, so paths the CLI reports (such as macOS /private/var) match the fixture's spelling.
const temporaryRoot = await realpath(await mkdtemp(path.join(tmpdir(), process.platform === "win32" ? "html-inbox package-" : "html-inbox-package-")));
const npmUserConfig = path.join(temporaryRoot, "npm-user.npmrc");
const npmGlobalConfig = path.join(temporaryRoot, "npm-global.npmrc");
let viewer;
let tailscaleEnvironment;
let shouldRetainFixture = false;
let primaryFailure;
let viewerOwner;

try {
  await writeFile(npmUserConfig, "");
  await writeFile(npmGlobalConfig, "");

  const [, , candidate, option, previous] = process.argv;
  const hasCandidate = process.argv.length === 3 && candidate;
  const hasUpgrade = process.argv.length === 5 && candidate && option === "--upgrade-from" && previous;

  assert(process.argv.length === 2 || hasCandidate || hasUpgrade,
    "Usage: node scripts/package-smoke.mjs [candidate.tgz [--upgrade-from previous.tgz]]");

  let tarballPath = candidate ? path.resolve(repositoryRoot, candidate) : "";

  if (!tarballPath) {
    const packResult = await runNpm(
      // Explicit, so an inherited ignore-scripts setting cannot skip the prepack build being qualified.
      ["pack", "--ignore-scripts=false", "--pack-destination", temporaryRoot],
      path.join(repositoryRoot, "packages", "cli"),
      { npm_config_cache: path.join(temporaryRoot, "npm-cache") },
    );
    const tarballs = (await readdir(temporaryRoot)).filter((name) => name.endsWith(".tgz"));
    assert.equal(tarballs.length, 1, `Expected one package tarball.\n${packResult.output}`);
    tarballPath = path.join(temporaryRoot, tarballs[0]);
  }

  const consumerRoot = path.join(temporaryRoot, "consumer");
  const installedRoot = await installArchive(tarballPath, consumerRoot);
  const installedPackage = JSON.parse(
    await readFile(path.join(installedRoot, "package.json"), "utf8"),
  );
  const sourcePackage = JSON.parse(
    await readFile(path.join(repositoryRoot, "packages", "cli", "package.json"), "utf8"),
  );
  assert.equal(installedPackage.version, sourcePackage.version, "Archive must match the reviewed source version");
  // libnpmpublish consults manifest.tag before the default tag supplied by npm.
  assert.equal(installedPackage.tag, undefined, "Archive must not override the selected npm tag");
  assert.deepEqual(installedPackage.publishConfig, {
    access: "public",
    registry: "https://registry.npmjs.org/",
  }, "Archive publication settings must preserve the public registry and explicit command-line tag");
  assert.deepEqual(installedPackage.engines, sourcePackage.engines, "Archive must preserve the reviewed runtime contract");
  assert.deepEqual(
    await readFile(path.join(installedRoot, "README.md")),
    await readFile(path.join(repositoryRoot, "packages", "cli", "README.md")),
    "Packed and installed README must match the reviewed CLI README",
  );

  assert.deepEqual(installedPackage.bin, { "html-inbox": "bundle/index.js" });
  assert.equal(installedPackage.dependencies, undefined, "Offline smoke and consumer installs require a self-contained CLI");
  assert.equal(installedPackage.devDependencies, undefined);

  const executable = path.join(installedRoot, "bundle", "index.js");
  assert.equal((await stat(executable)).isFile(), true);
  await assertNoStaleChunks(path.dirname(executable));
  assert.equal(installedPackage.engines.node, ">=24.19.0");
  await checkRuntimeFloor(executable);
  assert.equal((await run(process.execPath, [executable, "--version"], consumerRoot)).output.trim(), installedPackage.version);
  const shimVersion = process.platform === "win32"
    ? await run("cmd.exe", ["/d", "/c", ".\\node_modules\\.bin\\html-inbox.cmd", "--version"], consumerRoot)
    : await run(path.join(consumerRoot, "node_modules", ".bin", "html-inbox"), ["--version"], consumerRoot);
  assert.equal(shimVersion.output.trim(), installedPackage.version);
  const installedBin = path.join(consumerRoot, "node_modules", ".bin");
  for (const skill of ["html-inbox", "html-inbox-remote"]) {
    const resolution = await readResolution(skill);
    const result = await runResolvedCli(resolution, ["--version"], {
      cwd: consumerRoot,
      env: {
        PATH: [installedBin, path.dirname(process.execPath), process.env.PATH].join(path.delimiter),
        npm_config_offline: "true",
        npm_config_cache: path.join(temporaryRoot, "npm-cache"),
      },
    });

    assert.equal(result.code, 0, result.stderr);
    assert.equal(result.stdout.trim(), installedPackage.version, skill);
  }

  const help = (await run(process.execPath, [executable, "--help"], consumerRoot)).output;
  assert.match(help, /remote init --account/);
  assert.match(help, /export --out <directory>/);
  assert.match(help, /viewer \[--foreground\]/);
  assert.match(help, /viewer service install/);

  const startupGuard = path.join(temporaryRoot, "startup-guard.cjs");
  await writeFile(startupGuard, `
const Module = require("node:module");
const load = Module._load;
Module._load = function (request, ...args) {
  // Canonical help/version must need no deferred ncc chunk (./NNN.index.js) and no network/process subsystem.
  if (/^(node:)?(http|https|http2|tls|net|crypto|child_process|readline(?:\\/promises)?)$/.test(request) ||
    /\\.index\\.js$/.test(request)) {
    throw new Error("Unexpected module during help/version: " + request);
  }
  return load.call(this, request, ...args);
};
`);
  for (const args of [[], ["--help"], ["-h"], ["--version"], ["-v"]]) {
    const result = await run(process.execPath, ["--require", startupGuard, executable, ...args], consumerRoot);
    assert.equal(result.stdout, args[0] === "--version" || args[0] === "-v" ? `${installedPackage.version}\n` : help);
    assert.equal(result.stderr, "");
  }

  if (previous) {
    assert(isStableVersion(installedPackage.version));
    const [major, minor, patch] = installedPackage.version.split(".").map(Number);
    const isModernTransition = installedPackage.version === "1.0.0";
    assert(isModernTransition || patch > 0, "Expected the 1.0 transition or a patch upgrade");

    const previousRoot = path.join(temporaryRoot, "previous");
    const previousPackage = await installArchive(path.resolve(repositoryRoot, previous), previousRoot);
    const manifest = JSON.parse(await readFile(path.join(previousPackage, "package.json"), "utf8"));
    assert.equal(manifest.name, "html-inbox");
    if (isModernTransition) {
      assert(["0.7.3", "0.7.4"].includes(manifest.version), "Expected the published baseline or reviewed patch candidate");
    } else {
      assert.equal(manifest.version, `${major}.${minor}.${patch - 1}`, "Expected the previous stable patch");
    }

    const previousCli = path.join(previousPackage, "bundle", "index.js");
    assert.equal((await run(process.execPath, [previousCli, "--version"], previousRoot)).stdout.trim(), manifest.version);
    await checkInstalledUpgrade(previousCli, executable, "ordinary", installedPackage.version);

    if (process.platform !== "win32") {
      await checkInstalledUpgrade(previousCli, executable, "managed", installedPackage.version);
    }
  }

  const isolatedHome = path.join(temporaryRoot, "home");
  const viewerPort = await findAvailablePort();
  const cliEnvironment = {
    HTML_INBOX_CATALOG_HOME: path.join(temporaryRoot, "catalog"),
    HTML_INBOX_HOME: isolatedHome,
    HTML_INBOX_PORT: String(viewerPort),
  };

  // Invoke the installed bundle without a shell so Windows preserves paths and titles with spaces.
  // The npm-installed command shim is checked separately above.
  const runInstalledCli = (args) => run(
    process.execPath,
    [executable, ...args],
    consumerRoot,
    cliEnvironment,
  );
  const status = await runInstalledCli(["remote", "status", "--json"]);
  assert.deepEqual(JSON.parse(status.stdout), {
    configured: false,
    state: null,
    operation: null,
  });

  await assert.rejects(runInstalledCli(["__delete-document"]), /Unknown command/);
  await assert.rejects(runInstalledCli(["--internal-viewer-owner-preflight"]), /requires one bounded input/);
  await assert.rejects(runInstalledCli(["--internal-viewer-owner-preflight", "x".repeat(8193)]), /input is too large/);

  // Own a foreground process so even a failed publish cannot strand a detached viewer.
  viewerOwner = { executable, env: cliEnvironment };
  viewer = await startInstalledViewer(executable, consumerRoot, cliEnvironment);
  const originalHtml = Buffer.from(
    '<!doctype html><html><head><title>Installed report</title></head><body><h1>Packaged quarterly results</h1><p>Revenue grew by 12%.</p></body></html>\n',
  );
  const sourcePath = path.join(consumerRoot, "quarterly-results.html");
  await writeFile(sourcePath, originalHtml);
  const published = await runInstalledCli(
    ["publish", sourcePath, "--title", "Installed quarterly report", "--type", "report"],
  );
  const documentUrl = new URL(published.stdout.trim());
  assert.equal(documentUrl.origin, viewer.origin);
  assert.match(documentUrl.pathname, /^\/documents\/[a-zA-Z0-9_-]+$/);
  const documentId = documentUrl.pathname.split("/").at(-1);

  const listed = await runInstalledCli(["list", "--json"]);
  const documents = JSON.parse(listed.stdout);
  assert.equal(Array.isArray(documents), true);
  assert.equal(documents.length, 1);
  assert.equal(documents[0].id, documentId);
  assert.equal(documents[0].title, "Installed quarterly report");
  assert.equal(documents[0].type, "report");
  assert.equal(documents[0].sourceFileName, "quarterly-results.html");

  const inbox = await fetch(viewer.origin, { signal: AbortSignal.timeout(3000) });
  assert.equal(inbox.status, 200);
  assert.match(await inbox.text(), /Installed quarterly report/);
  const shell = await fetch(documentUrl, { signal: AbortSignal.timeout(3000) });
  assert.equal(shell.status, 200);
  assert.match(await shell.text(), /<iframe sandbox="allow-scripts"/);
  const content = await fetch(`${documentUrl.href}/content`, {
    signal: AbortSignal.timeout(3000),
  });
  assert.equal(content.status, 200);
  assert.match(content.headers.get("content-security-policy"), /connect-src 'none'/);
  assert.deepEqual(Buffer.from(await content.arrayBuffer()), originalHtml);

  const exportRoot = path.join(temporaryRoot, "export");
  const exported = await runInstalledCli(
    ["export", "--out", exportRoot, "--json"],
  );
  const exportResult = JSON.parse(exported.stdout);
  assert.equal(exportResult.manifest.documentCount, 1);
  assert.equal(exportResult.outputDir, exportRoot);
  assert.match(exportResult.inboxPath, /^\/i\/[A-Za-z0-9_-]{22}$/);
  const snapshotInbox = path.join(exportRoot, exportResult.inboxPath.slice(1));
  assert.match(await readFile(path.join(snapshotInbox, "index.html"), "utf8"), /Installed quarterly report/);
  assert.match(
    await readFile(path.join(snapshotInbox, "documents", documentId, "index.html"), "utf8"),
    new RegExp(`${exportResult.inboxPath}/documents/${documentId}/content/`),
  );
  assert.deepEqual(
    await readFile(path.join(snapshotInbox, "documents", documentId, "content", "index.html")),
    originalHtml,
  );
  const manifest = JSON.parse(await readFile(path.join(snapshotInbox, "snapshot-manifest.json"), "utf8"));
  assert.deepEqual(manifest, exportResult.manifest);
  assert.match(manifest.snapshotHash, /^[a-f0-9]{64}$/);
  assert.equal((await stat(path.join(exportRoot, "index.html"))).isFile(), true);
  assert.equal(
    (await stat(path.join(exportRoot, "__html-inbox", "ownership.json"))).isFile(),
    true,
  );

  await deleteThroughViewer(viewer.origin, documentUrl);
  assert.deepEqual(JSON.parse((await runInstalledCli(["list", "--json"])).stdout), []);
  assert.deepEqual(await readFile(sourcePath), originalHtml);
  assert.deepEqual(await readFile(path.join(snapshotInbox, "documents", documentId, "content", "index.html")), originalHtml);

  const stopped = await runInstalledCli(["viewer", "stop", "--json"]);
  assert.equal(JSON.parse(stopped.stdout).state, "stopped");
  await viewer.close({ stopRequested: true });
  const viewerStatus = await runInstalledCli(["viewer", "status", "--json"]);
  assert.equal(JSON.parse(viewerStatus.stdout).state, "stopped");

  // Join every concurrent start before judging any, so cleanup never races a still-starting sibling.
  const backgroundStarts = await Promise.allSettled([
    runInstalledCli(["viewer"]),
    runInstalledCli(["viewer"]),
    runInstalledCli(["viewer"]),
  ]);
  const failedStarts = backgroundStarts.filter((start) => start.status === "rejected").map((start) => start.reason);
  if (failedStarts.length > 0) {
    throw new AggregateError(failedStarts, "Concurrent detached viewer starts failed");
  }

  for (const started of backgroundStarts) {
    assert.equal(started.value.stdout.trim(), viewer.origin);
  }

  const backgroundStatus = JSON.parse((await runInstalledCli(["viewer", "status", "--json"])).stdout);
  assert.equal(backgroundStatus.state, "running");
  assert.equal(typeof backgroundStatus.pid, "number");
  assert.equal((await fetch(`${viewer.origin}/health`)).status, 200);
  assert.equal(JSON.parse((await runInstalledCli(["viewer", "status", "--json"])).stdout).pid, backgroundStatus.pid);
  assert.equal(JSON.parse((await runInstalledCli(["viewer", "stop", "--json"])).stdout).state, "stopped");

  const restartedPublish = await runInstalledCli(
    ["publish", sourcePath, "--title", "Published after stop", "--type", "report"],
  );
  assert.equal((await fetch(restartedPublish.stdout.trim())).status, 200);
  const restartedId = new URL(restartedPublish.stdout.trim()).pathname.split("/").at(-1);
  const deleted = JSON.parse((await runInstalledCli(["delete", restartedId, "--force", "--json"])).stdout);
  assert.equal(deleted.metadata.id, restartedId);
  assert(deleted.reclaimedBytes > 0);
  assert.equal(JSON.parse((await runInstalledCli(["viewer", "stop", "--json"])).stdout).state, "stopped");

  await runInstalledCli(["viewer", "--lan", "--host", "127.0.0.1", "--port", String(viewerPort)]);
  assert.equal(JSON.parse((await runInstalledCli(["viewer", "status", "--json"])).stdout).exposure, "lan");
  const lanPublish = await runInstalledCli(["publish", sourcePath, "--title", "LAN report", "--type", "report"]);
  assert.equal(new URL(lanPublish.stdout.trim()).origin, viewer.origin);
  assert.equal((await fetch(lanPublish.stdout.trim())).status, 200);
  assert.deepEqual(await (await fetch(`${viewer.origin}/health`)).json(), { ok: true });
  await deleteThroughViewer(viewer.origin, new URL(lanPublish.stdout.trim()));
  assert.equal(JSON.parse((await runInstalledCli(["viewer", "stop", "--json"])).stdout).state, "stopped");

  await runInstalledCli(["viewer", "--loopback"]);
  assert.equal(JSON.parse((await runInstalledCli(["viewer", "status", "--json"])).stdout).exposure, "loopback");
  await runInstalledCli(["viewer", "stop", "--json"]);

  if (process.platform !== "win32") {
    const fixture = await createPackageTailscaleFixture(path.join(temporaryRoot, "recording-tailscale"));
    tailscaleEnvironment = { ...fixture.environment, HTML_INBOX_TAILSCALE_COMMAND: fixture.executable };
    const runTailscaleCli = (args) => run(process.execPath, [executable, ...args], consumerRoot, {
      ...cliEnvironment,
      ...tailscaleEnvironment,
    });
    const tailnetOrigin = `https://${fixture.hostname}`;
    assert.equal((await runTailscaleCli(["viewer", "--tailscale"])).stdout.trim(), tailnetOrigin);
    const tailscaleStatus = JSON.parse((await runTailscaleCli(["viewer", "status", "--json"])).stdout);
    assert.equal(tailscaleStatus.state, "running");
    assert.equal(tailscaleStatus.exposure, "tailscale");
    assert.equal("controlUrl" in tailscaleStatus, false);
    assert.equal((await runTailscaleCli(["viewer"])).stdout.trim(), tailnetOrigin);
    assert.equal(JSON.parse((await runTailscaleCli(["viewer", "status", "--json"])).stdout).pid, tailscaleStatus.pid);

    const tailnetPublish = await runTailscaleCli(["publish", sourcePath, "--title", "Tailnet report", "--type", "report"]);
    const tailnetDocument = new URL(tailnetPublish.stdout.trim());
    assert.equal(tailnetDocument.origin, tailnetOrigin);
    const proxiedContent = await readWithHost(new URL(`${tailnetDocument.pathname}/content`, viewer.origin), fixture.hostname);
    assert.equal(proxiedContent.statusCode, 200);
    assert.deepEqual(proxiedContent.body, originalHtml);
    assert.match(proxiedContent.headers["content-security-policy"], /sandbox allow-scripts/);

    assert.equal(JSON.parse((await runTailscaleCli(["viewer", "stop", "--json"])).stdout).state, "stopped");
    assert.deepEqual(JSON.parse(await readFile(fixture.configPath, "utf8")), fixture.originalConfig);
    await assert.rejects(readFile(path.join(isolatedHome, "tailscale-serve.json")), { code: "ENOENT" });
    const commands = (await readFile(fixture.commandsPath, "utf8")).trim().split("\n").map((line) => JSON.parse(line));
    assert.deepEqual(commands.filter((args) => args[0] === "serve" && args[1] !== "status"), [
      ["serve", "--bg", "--yes", "--https=443", "--set-path=/", `http://127.0.0.1:${viewerPort}`],
      ["serve", "--bg", "--yes", "--https=443", "--set-path=/", "off"],
    ]);
    console.log("Installed package Tailscale startup, publishing, reuse, and scoped cleanup passed with a recording executable.");
  }

  if ((process.platform === "linux" || process.platform === "darwin") && process.getuid?.() !== 0) {
    await assert.rejects(runInstalledCli(["viewer", "service", "install", "--user", userInfo().username]), /administrator privileges/);
  }

  if (process.platform !== "win32") {
    const managedHome = path.join(temporaryRoot, "managed");
    const runManaged = (args) => runInstalledCli([...args, "--home", managedHome, "--json"]);
    await runInstalledCli(["inbox", "create", "managed", "--home", managedHome, "--json"]);
    const workerPids = [];
    let managedFailure;
    let isOwnerPreflightRun = false;
    let isEnrolled = false;
    try {
      assert.equal(JSON.parse((await runManaged(["sync", "enroll", "--yes"])).stdout).enrolled, true);
      isEnrolled = true;
      assert.equal(JSON.parse((await runManaged(["sync", "worker", "startup"])).stdout).skipped, true);

      const enabled = JSON.parse((await runManaged(["sync", "worker", "enable"])).stdout);
      assert.equal(enabled.worker.running, true);
      workerPids.push(JSON.parse(await readFile(path.join(managedHome, "sync", "worker", "runtime.json"), "utf8")).pid);
      const status = JSON.parse((await runManaged(["sync", "worker", "status"])).stdout);
      assert.equal(status.worker.running, true);

      await runManaged(["sync", "worker", "stop"]);
      assert.equal(await waitForProcessExit(workerPids[0], 3000), true, `Managed worker ${workerPids[0]} survived stop`);
      assert.equal(JSON.parse((await runManaged(["sync", "worker", "status"])).stdout).worker.running, false);

      await runManaged(["sync", "worker", "start"]);
      workerPids.push(JSON.parse(await readFile(path.join(managedHome, "sync", "worker", "runtime.json"), "utf8")).pid);
      assert.equal(JSON.parse((await runManaged(["sync", "worker", "status"])).stdout).worker.running, true);

      const user = userInfo();
      if (user.uid > 0) {
        const preflight = await runInstalledCli(["--internal-viewer-owner-preflight", JSON.stringify({
          home: managedHome, user: { name: user.username, uid: user.uid, gid: user.gid, home: temporaryRoot },
        })]);
        const inspection = JSON.parse(preflight.stdout);
        assert.equal(inspection.home, managedHome);
        assert.equal(inspection.managed, true);
        assert.equal(typeof inspection.instanceId, "string");
        isOwnerPreflightRun = true;
      }
    } catch (error) {
      managedFailure = error;
    }

    // Every step runs even when disable fails, so a detached worker is never stranded silently.
    // A live recorded PID cannot be proven to be the worker, so it is reported, never signalled.
    const cleanupFailures = [];
    // A worker started by a command that then failed may be recorded only in runtime.json, which shutdown
    // removes before the process exits; capture it now so it is probed too.
    try {
      const recordedPid = JSON.parse(await readFile(path.join(managedHome, "sync", "worker", "runtime.json"), "utf8")).pid;
      assert(Number.isSafeInteger(recordedPid) && recordedPid > 0, `Invalid worker runtime record PID: ${recordedPid}`);
      if (!workerPids.includes(recordedPid)) {
        workerPids.push(recordedPid);
      }
    } catch (error) {
      // Only a missing record means no worker; any other read or validation failure leaves its exit unconfirmed.
      if (error.code !== "ENOENT") {
        cleanupFailures.push(error);
      }
    }

    // Worker commands require an enrolled inbox, and no worker can start before enrollment succeeds.
    if (isEnrolled) {
      try {
        await runManaged(["sync", "worker", "disable"]);
      } catch (error) {
        cleanupFailures.push(error);
      }
    }

    for (const pid of workerPids) {
      try {
        if (!await waitForProcessExit(pid, 3000)) {
          cleanupFailures.push(new Error(`Managed worker ${pid} is still running after disable, or its PID was reused; it was not signalled`));
        }
      } catch (error) {
        cleanupFailures.push(error);
      }
    }

    if (isEnrolled) {
      try {
        assert.equal(JSON.parse((await runManaged(["sync", "worker", "status"])).stdout).worker.running, false);
      } catch (error) {
        cleanupFailures.push(error);
      }
    }

    try {
      await assert.rejects(readFile(path.join(managedHome, "sync", "worker", "runtime.json")), { code: "ENOENT" });
    } catch (error) {
      cleanupFailures.push(error);
    }

    if (managedFailure || cleanupFailures.length > 0) {
      shouldRetainFixture ||= cleanupFailures.length > 0;
      throw new AggregateError([managedFailure, ...cleanupFailures].filter(Boolean),
        `Installed managed worker qualification failed${shouldRetainFixture ? `; fixture retained at ${temporaryRoot}` : ""}`);
    }
    console.log(isOwnerPreflightRun
      ? "Installed package owner preflight and detached managed worker enable/status/stop/start/disable passed."
      : "Installed package detached managed worker enable/status/stop/start/disable passed; owner preflight skipped under root.");
  }

  console.log("Installed package foreground, detached concurrency, LAN, exposure reset, publish restart, content, export, CLI/UI deletion, and shutdown passed.");
} catch (error) {
  primaryFailure = error;
} finally {
  // Cleanup failures are appended to, never substituted for, the smoke's own failure.
  const cleanupFailures = [];
  try {
    await viewer?.close();
  } catch (error) {
    // A second close joins the original promise and can return the same failure.
    if (error !== primaryFailure) {
      cleanupFailures.push(error);
    }
    shouldRetainFixture = true;
  }

  // Once a viewer may have started, an unconfirmed stop could leave it running against this fixture.
  if (viewerOwner) {
    try {
      const stopped = await run(process.execPath, [viewerOwner.executable, "viewer", "stop", "--json"], temporaryRoot, {
        ...viewerOwner.env,
        ...tailscaleEnvironment,
      });
      // Conflict and incompatible also exit 0, but leave the viewer unsignalled.
      const { state } = JSON.parse(stopped.stdout);
      if (state !== "stopped") {
        throw new Error(`Fallback viewer stop was not confirmed: ${state}`);
      }
    } catch (error) {
      cleanupFailures.push(error);
      shouldRetainFixture = true;
    }
  }

  // One decision for both removal and reporting, whether the fixture is kept on request or for evidence.
  const isFixtureKept = process.env.HTML_INBOX_KEEP_PACKAGE_SMOKE === "1" || shouldRetainFixture;
  if (!isFixtureKept) {
    try {
      await rm(temporaryRoot, { recursive: true, force: true });
    } catch (error) {
      cleanupFailures.push(error);
    }
  }

  if (cleanupFailures.length > 0) {
    const failures = primaryFailure ? [primaryFailure, ...cleanupFailures] : cleanupFailures;
    throw new AggregateError(failures,
      `Installed package smoke cleanup failed${isFixtureKept ? `; fixture retained at ${temporaryRoot}` : ""}`);
  }

  if (primaryFailure && isFixtureKept) {
    throw new AggregateError([primaryFailure], `Installed package smoke failed; fixture retained at ${temporaryRoot}`);
  }

  if (primaryFailure) throw primaryFailure;
}

async function installArchive(tarballPath, consumerRoot) {
  assert.equal(path.extname(tarballPath), ".tgz", "Package artifact must be a .tgz file");
  assert.equal((await stat(tarballPath)).isFile(), true);

  await mkdir(consumerRoot);
  await writeFile(
    path.join(consumerRoot, "package.json"),
    `${JSON.stringify({ name: "html-inbox-package-smoke", private: true }, null, 2)}\n`,
  );
  await runNpm(
    [
      "install",
      // Explicit, so inherited global, location or workspace settings cannot install outside the consumer.
      "--global=false",
      "--location=project",
      `--prefix=${consumerRoot}`,
      "--workspaces=false",
      "--ignore-scripts",
      "--no-audit",
      "--no-fund",
      "--package-lock=false",
      "--offline",
      tarballPath,
    ],
    consumerRoot,
    { npm_config_cache: path.join(temporaryRoot, "npm-cache") },
  );

  return path.join(consumerRoot, "node_modules", "html-inbox");
}

async function checkInstalledUpgrade(previous, candidate, name, version) {
  const root = path.join(temporaryRoot, `upgrade-${name}`);
  const home = path.join(root, "library");
  const output = path.join(root, "export");
  const env = {
    HTML_INBOX_CATALOG_HOME: path.join(root, "catalog"),
    HTML_INBOX_HOME: home,
    HTML_INBOX_PORT: String(await findAvailablePort()),
  };
  await mkdir(root);

  const cli = async (executable, ...args) => {
    const result = await run(process.execPath, [executable, ...args, "--json"], root, env);
    return JSON.parse(result.stdout);
  };

  async function publish(executable, title) {
    // The outer cleanup must use the version that started this viewer, even on failure.
    viewerOwner = { executable, env };
    viewer = await startInstalledViewer(executable, root, env);

    const source = path.join(root, `${title}.html`);
    const bytes = Buffer.from(`<!doctype html><html><title>${title}</title><body>${title} π</body></html>`);
    await writeFile(source, bytes);
    const result = await cli(executable, "publish", source, "--title", title, "--type", "report");

    if (name === "managed") {
      assert.equal(result.local.durable, true);
      assert.equal(result.delivery.state, "local-only");
    }

    assert.equal((await cli(executable, "viewer", "stop")).state, "stopped");
    await viewer.close({ stopRequested: true });
    assert.equal((await cli(executable, "viewer", "status")).state, "stopped");
    viewerOwner = undefined;

    return bytes;
  }

  await cli(previous, "inbox", "create", name, "--home", home);
  env.HTML_INBOX_NAME = name;

  if (name === "managed") {
    assert.equal((await cli(previous, "sync", "enroll", "--inbox", name, "--yes")).enrolled, true);
  }

  await cli(previous, "preferences", "--appearance", "dark");
  const original = await publish(previous, "Before");
  const before = await cli(previous, "list");
  assert.equal(before.length, 1);
  assert.equal(before[0].title, "Before");

  // A generated base64url token can start with a dash. Exercise it on every upgrade.
  const capability = Buffer.alloc(16, 0xfb).toString("base64url");
  const snapshot = await cli(previous, "export", "--out", output, `--capability=${capability}`);
  assert.equal(snapshot.capability, capability);
  assert.equal(snapshot.manifest.documentCount, 1);
  assert.equal(snapshot.inboxPath, `/i/${snapshot.capability}`);
  assert.ok(snapshot.ownerId);

  const statusArgs = ["sync", "status", "--document", before[0].id];
  const status = name === "managed" ? await cli(previous, ...statusArgs) : undefined;

  for (const skill of ["html-inbox", "html-inbox-remote"]) {
    const preflight = path.join(repositoryRoot, "skills", skill, "scripts", "check-library.cjs");
    await run(process.execPath, [preflight, version, home], root, env);
  }

  assert.deepEqual(await cli(candidate, "list"), before);
  assert.equal((await cli(candidate, "preferences")).appearance, "dark");
  const added = await publish(candidate, "After");
  const after = await cli(candidate, "list");
  assert.equal(after.length, 2);
  assert.deepEqual(after.find((doc) => doc.id === before[0].id), before[0]);

  if (name === "managed") {
    assert.equal(status.document.localId, before[0].id);
    const updated = await cli(candidate, ...statusArgs);
    assert.equal(updated.inbox.id, status.inbox.id);
    assert.deepEqual(updated.document, status.document);
  }

  const exported = await cli(candidate, "export", "--out", output, `--capability=${snapshot.capability}`);
  assert.equal(exported.ownerId, snapshot.ownerId);
  assert.equal(exported.inboxPath, snapshot.inboxPath);
  assert.equal(exported.manifest.documentCount, 2);

  for (const [title, bytes] of [["Before", original], ["After", added]]) {
    const document = after.find((doc) => doc.title === title);
    assert(document);
    const content = path.join(output, exported.inboxPath.slice(1), "documents", document.id, "content", "index.html");
    assert.deepEqual(await readFile(content), bytes);
  }

  // 1.0 retains the 0.7 format. A previous client must see the post-upgrade write.
  assert.deepEqual(await cli(previous, "list"), after);

  if (name === "managed") {
    const reopened = await cli(previous, ...statusArgs);
    assert.equal(reopened.inbox.id, status.inbox.id);
    assert.deepEqual(reopened.document, status.document);
  }

  console.log(`Installed upgrade passed for the ${name} library and its existing static export.`);
}

// ncc writes into bundle/ without clearing it, so a pack that skips the clean bundle script can carry
// chunks from an earlier build. Shipped JavaScript anywhere under bundle/ must be exactly what index.js
// can reach through chunk requests; stale chunks that only reference each other are still unreachable.
// ncc emits only top-level JavaScript files for this package.
async function assertNoStaleChunks(bundleDirectory) {
  const entries = await readdir(bundleDirectory, { withFileTypes: true });
  assert(entries.every((entry) => entry.isFile()), "The bundle must contain only emitted top-level files");
  const shipped = entries.map((entry) => entry.name).sort();
  const reachable = new Set(["index.js"]);
  const pending = ["index.js"];
  while (pending.length > 0) {
    const source = await readFile(path.join(bundleDirectory, pending.pop()), "utf8");
    for (const match of source.matchAll(/__nccwpck_require__\.e\((\d+)\)/g)) {
      const chunk = `${match[1]}.index.js`;
      if (!reachable.has(chunk)) {
        reachable.add(chunk);
        pending.push(chunk);
      }
    }
  }

  assert.deepEqual(shipped, [...reachable].sort(), "Installed bundle JavaScript must be exactly what index.js can reach");
}

async function deleteThroughViewer(origin, documentUrl) {
  const html = await (await fetch(origin, { signal: AbortSignal.timeout(3000) })).text();
  const token = /data-delete-token="([a-zA-Z0-9_-]{43})"/.exec(html)?.[1];
  assert(token, "Installed live viewer must render its deletion token");
  const result = await fetch(`${origin}/api${documentUrl.pathname}`, {
    method: "DELETE",
    headers: { Origin: origin, "X-HTML-Inbox-CSRF": token },
    signal: AbortSignal.timeout(10_000),
  });
  assert.equal(result.status, 204, await result.text());
  assert.equal((await fetch(documentUrl, { signal: AbortSignal.timeout(3000) })).status, 404);
}

async function waitForProcessExit(pid, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (true) {
    try {
      process.kill(pid, 0);
    } catch (error) {
      if (error.code === "ESRCH") return true;
      throw new Error(`Cannot probe managed worker ${pid}`, { cause: error });
    }

    // Signal 0 also succeeds for an exited worker that a non-reaping init has not collected yet.
    if (await isZombie(pid)) return true;

    if (Date.now() >= deadline) return false;
    await delay(20);
  }
}

async function isZombie(pid) {
  if (process.platform !== "linux") return false;

  const stat = await readFile(`/proc/${pid}/stat`, "utf8").catch(() => "");
  return stat.slice(stat.lastIndexOf(")") + 2).startsWith("Z");
}

// Children see only this fixture's html-inbox and Node settings, never the developer shell's
// (for example a saved Tailscale configuration that could reach a real daemon). npm copies its
// node-options setting into NODE_OPTIONS for lifecycle scripts and ignores empty overrides, so npm
// reads empty fixture-owned user and global config files instead of the developer's.
function fixtureEnvironment(overrides) {
  const inherited = Object.entries(process.env)
    .filter(([key]) => !/^(HTML_INBOX_|NODE_|npm_config_(node_options|userconfig|globalconfig|logs_dir)$)/i.test(key));

  return {
    ...Object.fromEntries(inherited),
    npm_config_userconfig: npmUserConfig,
    npm_config_globalconfig: npmGlobalConfig,
    npm_config_logs_dir: path.join(temporaryRoot, "npm-logs"),
    ...overrides,
  };
}

function runNpm(args, cwd, env) {
  if (process.platform === "win32") {
    const npmCli = path.join(path.dirname(process.execPath), "node_modules", "npm", "bin", "npm-cli.js");

    return run(process.execPath, [npmCli, ...args], cwd, env);
  }

  return run("npm", args, cwd, env);
}

async function run(command, args, cwd, env = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd,
      env: fixtureEnvironment(env),
      stdio: ["ignore", "pipe", "pipe"],
      timeout: 120_000,
      killSignal: "SIGKILL",
    });
    let stdout = "";
    let stderr = "";

    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString();
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
    });
    child.once("error", reject);
    // A descendant holding an output pipe can delay close indefinitely after the command exits.
    let closeTimer;
    child.once("exit", () => {
      closeTimer = setTimeout(() => {
        shouldRetainFixture = true;
        child.stdout.destroy();
        child.stderr.destroy();
        child.unref();
        reject(new Error(`${command} exited but is unjoined: its output pipes stayed open for 5 s; ` +
          `fixture retained at ${temporaryRoot}.\n${(stdout + stderr).slice(-4000)}`));
      }, 5000);
    });
    child.once("close", (code, signal) => {
      clearTimeout(closeTimer);
      const output = stdout + stderr;
      if (code === 0) {
        resolve({ output, stdout, stderr });
        return;
      }

      reject(new Error(`${command} failed (${signal ?? code}).\n${output}`));
    });
  });
}

async function findAvailablePort() {
  const probe = http.createServer();
  await new Promise((resolve, reject) => {
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", resolve);
  });
  const address = probe.address();
  assert(address && typeof address !== "string");

  await new Promise((resolve, reject) => {
    probe.close((error) => (error ? reject(error) : resolve()));
  });
  return address.port;
}

async function readWithHost(url, host) {
  return new Promise((resolve, reject) => {
    const request = http.get(url, { headers: { Host: host }, timeout: 3000 }, (response) => {
      const chunks = [];
      response.on("data", (chunk) => chunks.push(chunk));
      response.once("error", reject);
      response.once("end", () => resolve({ statusCode: response.statusCode, headers: response.headers, body: Buffer.concat(chunks) }));
    });
    request.once("timeout", () => request.destroy(new Error("Recorded proxy request timed out")));
    request.once("error", reject);
  });
}

async function startInstalledViewer(executable, cwd, env) {
  const child = spawn(process.execPath, [executable, "viewer", "--foreground"], {
    cwd,
    env: fixtureEnvironment(env),
    stdio: ["ignore", "ignore", "pipe"],
  });
  const processHandle = superviseFixtureChild(child);
  let closing;
  const close = ({ stopRequested = false } = {}) => closing ??= (async () => {
    const { nativeExit, nativeClose, errors, forced, stderr } = await processHandle.close({ stopRequested });
    if (nativeClose === "unjoined") {
      errors.push(new Error(`Installed foreground viewer ${child.pid} is unjoined: no close within 6 s, including forced cleanup`));
    }
    if (forced) {
      errors.push(new Error("Installed foreground viewer required forced shutdown"));
    }

    // Windows terminates the process directly. POSIX runs the viewer's graceful shutdown handler.
    const exitedNormally = [nativeExit, nativeClose].every((event) => event?.code === 0 && event.signal === null);
    if (stopRequested && process.platform !== "win32" && !exitedNormally) {
      errors.push(new Error(`Abnormal foreground viewer shutdown: ${JSON.stringify({ nativeExit, nativeClose })}`));
    }

    if (errors.length) {
      shouldRetainFixture = true;
      throw new AggregateError(errors, `Installed foreground viewer cleanup failed (PID ${child.pid}).\n${stderr}`);
    }
  })();

  const origin = `http://127.0.0.1:${env.HTML_INBOX_PORT}`;
  try {
    const deadline = Date.now() + 10_000;
    while (Date.now() < deadline) {
      if (processHandle.failure || child.exitCode !== null || child.signalCode !== null) {
        throw new Error(`Installed viewer exited before readiness.\n${processHandle.failure ?? processHandle.stderr}`);
      }

      const record = await readFile(path.join(env.HTML_INBOX_HOME, "viewer.json"), "utf8")
        .then((value) => JSON.parse(value)).catch(() => null);
      const response = record && await fetch(record.controlUrl, {
        signal: AbortSignal.timeout(500),
      }).catch(() => null);
      if (response?.ok) {
        const health = await response.json();
        assert.equal(health.ok, true);
        assert.equal(health.pid, child.pid);

        return { origin, close };
      }

      await delay(50);
    }

    throw new Error(`Installed viewer did not become ready at ${origin}.\n${processHandle.stderr}`);
  } catch (error) {
    try {
      await close();
    } catch (cleanupError) {
      throw new AggregateError([error, cleanupError], "Installed viewer startup and cleanup failed");
    }

    throw error;
  }
}
