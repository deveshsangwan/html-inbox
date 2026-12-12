import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after } from "node:test";
import { chromium } from "playwright";
import { startHub } from "../packages/cli/dist/hub.js";
import { writeHubConfig } from "../packages/cli/dist/hub-config.js";
import { availablePort } from "../packages/cli/dist/test-fixtures.js";
import { superviseFixtureChild } from "./fixture-child.mjs";

// Installed hub children that missed their close deadline. Every entry stays through suite teardown: a close
// observed after this fixture destroyed its own pipe ends proves nothing about descendants still holding them.
const unjoinedHubChildren = new Map();
after(() => {
  if (unjoinedHubChildren.size > 0) {
    throw new Error(`Installed hub children missed their close deadline: ${JSON.stringify([...unjoinedHubChildren.values()])}`);
  }
});

export function createHubBrowserFixture(t, prefix, name, createSources, {
  start = startFixtureHub,
  browserType = chromium,
} = {}) {
  let root;
  let browser;
  let hub;
  let isClosing = false;

  t.after(async () => {
    isClosing = true;
    // A timed-out test body can still acquire its pending root, hub or browser.
    // Its caller sees the startup error. Teardown joins setup and closes what it acquired.
    const setupFailure = await setup.then(() => undefined, (error) => error);

    if (root) {
      await closeHubFixture(t, browser, hub, root, setupFailure);
    }
  });

  const setup = initialize();
  return setup;

  async function initialize() {
    root = await mkdtemp(path.join(tmpdir(), prefix));
    root = await realpath(root);
    ensureActive();
    const sources = await createSources(root);
    ensureActive();
    hub = await start(root, { schemaVersion: 1, name, sources }, (started) => { hub = started; }, ensureActive);

    ensureActive();
    browser = await browserType.launch({ executablePath: process.env.HTML_INBOX_BROWSER_EXECUTABLE || undefined, timeout: 15_000 });
    ensureActive();

    return { root, sources, origin: hub.urls[0], browser };
  }

  function ensureActive() {
    t.signal.throwIfAborted();

    if (isClosing) {
      throw new Error("Hub fixture is closing");
    }
  }
}

async function startFixtureHub(root, configuration, onStarted, ensureActive) {
  if (!process.env.HTML_INBOX_HUB_TEST_CLI) {
    return startHub(configuration, 0);
  }

  // Teardown asserts a graceful SIGTERM exit, which Windows cannot deliver.
  if (process.platform === "win32") {
    throw new Error("HTML_INBOX_HUB_TEST_CLI requires POSIX signals; unset it to use the in-process hub on Windows");
  }

  const executable = await resolveInstalledExecutable(process.env.HTML_INBOX_HUB_TEST_CLI);
  const config = path.join(root, "hub.json");
  await writeHubConfig(config, configuration);

  const origin = `http://127.0.0.1:${await availablePort()}`;
  // A test that timed out or was cancelled while preparing must not start a child its teardown cannot see.
  ensureActive();
  const child = spawn(process.execPath, [executable, "hub", "--config", config,
    "--loopback", "--host", "127.0.0.1", "--port", new URL(origin).port], {
    cwd: root,
    env: isolatedChildEnvironment(root),
    stdio: ["ignore", "pipe", "pipe"],
  });
  const processHandle = superviseFixtureChild(child);
  let readinessPublished = false;
  let closeOutcome;
  let closing;
  const close = () => closing ??= (async () => {
    const outcome = await processHandle.close();
    const { nativeExit, nativeClose, hadExited, forced, errors } = outcome;

    const failures = [...errors];
    if (nativeClose === "unjoined") {
      const record = { pid: child.pid, root, lateCloseAfterLocalPipeDestroy: null };
      unjoinedHubChildren.set(child.pid, record);
      processHandle.closed.then((late) => {
        record.lateCloseAfterLocalPipeDestroy = late;
      });
      failures.push(new Error(`Installed hub child ${child.pid} is unjoined: no close within 6 s, including forced cleanup`));
    }
    if (hadExited || nativeExit?.beforeTeardown || (nativeClose !== "unjoined" && nativeClose.beforeTeardown)) {
      failures.push(new Error("Installed hub terminated before intentional fixture teardown"));
    }
    if (nativeClose !== "unjoined" && (nativeClose.code !== 0 || nativeClose.signal !== null)) {
      failures.push(new Error(`Installed hub shutdown was not code0/signalnull: ${nativeClose.code}/${nativeClose.signal}`));
    }
    if (readinessPublished && (!nativeExit || nativeExit.code !== 0 || nativeExit.signal !== null)) {
      failures.push(new Error("Ready installed hub did not emit a normal code0/signalnull exit"));
    }
    if (forced) {
      failures.push(new Error("Installed hub required forced shutdown"));
    }

    // Node's reporter omits a t.after error once the test body has failed, so the diagnostic carries the reasons.
    closeOutcome = {
      ...outcome, root, readinessPublished,
      errors: errors.map((error) => ({ name: error.name, message: error.message, stack: error.stack })),
      failures: failures.map((failure) => failure.message),
    };

    if (failures.length) {
      const error = new AggregateError(failures, closeOutcome.failures.join("; "));
      error.outcome = closeOutcome;

      throw error;
    }
  })();
  // Publish the close handle before readiness, so the fixture also owns a failed initializer.
  const handle = { urls: [origin], close, get nativeOutcome() { return closeOutcome; } };
  onStarted(handle);

  let timer;
  try {
    await new Promise((resolve, reject) => {
      let stdout = "";
      let readinessSettled = false;
      const failReadiness = (error) => {
        if (readinessSettled) return;

        readinessSettled = true;
        reject(error);
      };
      child.once("error", failReadiness);
      child.once("close", (code, signal) => failReadiness(new Error(`Installed hub exited before readiness (${signal ?? code}).\n${processHandle.stderr}`)));
      child.stdout.on("data", (chunk) => {
        if (readinessSettled) return;

        stdout = (stdout + chunk.toString()).slice(0, 8193);
        if (stdout.length > 8192) {
          failReadiness(new Error("Installed hub readiness output exceeded its fixture bound"));
        } else if (stdout.includes("\n")) {
          if (stdout.trim() === origin) {
            readinessSettled = true;
            readinessPublished = true;
            resolve();
          } else {
            failReadiness(new Error(`Unexpected installed hub readiness URL: ${stdout.trim()}`));
          }
        }
      });
      timer = setTimeout(() => failReadiness(new Error(`Installed hub did not announce readiness.\n${processHandle.stderr}`)), 5000);
    });
    return handle;
  } catch (error) {
    handle.isStartupFailed = true;
    try {
      await close();
    } catch (cleanupError) {
      throw new AggregateError([error, cleanupError], `Installed hub startup/cleanup failed; fixture retained at ${root}`);
    }

    throw error;
  } finally {
    clearTimeout(timer);
  }
}

async function resolveInstalledExecutable(configuredPath) {
  assert.equal(path.isAbsolute(configuredPath), true);
  const executable = await realpath(configuredPath);
  const installedRoot = path.dirname(path.dirname(executable));
  const installedPackage = JSON.parse(await readFile(path.join(installedRoot, "package.json"), "utf8"));
  const sourcePackage = JSON.parse(await readFile(new URL("../packages/cli/package.json", import.meta.url), "utf8"));

  assert.equal(path.basename(installedRoot), "html-inbox");
  assert.equal(path.basename(path.dirname(installedRoot)), "node_modules");
  assert.equal(installedPackage.name, "html-inbox");
  assert.equal(installedPackage.bin["html-inbox"], "bundle/index.js");
  assert.equal(executable, path.join(installedRoot, "bundle", "index.js"));
  assert.equal(installedPackage.version, sourcePackage.version);

  return executable;
}

// Developer-shell library, limit and Node runtime settings must not reach the fixture child.
function isolatedChildEnvironment(root) {
  const inherited = Object.fromEntries(Object.entries(process.env)
    .filter(([key]) => !key.startsWith("HTML_INBOX_") && !key.startsWith("NODE_")));

  return { ...inherited, HOME: root, USERPROFILE: root,
    HTML_INBOX_HOME: path.join(root, "unused-home"), HTML_INBOX_CATALOG_HOME: path.join(root, "catalog"),
    XDG_CONFIG_HOME: path.join(root, "config"), XDG_DATA_HOME: path.join(root, "data"),
    XDG_STATE_HOME: path.join(root, "state"), XDG_CACHE_HOME: path.join(root, "cache"),
    TMPDIR: root, TMP: root, TEMP: root };
}

async function closeHubFixture(t, browser, hub, root, setupFailure) {
  const outcomes = await Promise.allSettled([
    Promise.resolve().then(() => browser?.close()),
    Promise.resolve().then(() => hub?.close()),
  ]);
  const failures = outcomes.flatMap((outcome) => outcome.status === "rejected" ? [outcome.reason] : []);
  if (hub?.nativeOutcome) {
    t.diagnostic(JSON.stringify(hub.nativeOutcome));
  }

  if (failures.length) {
    const message = `Hub fixture shutdown failed; evidence retained at ${root}`;
    // Printed as well as thrown: the reporter drops this hook's error when the test body already failed.
    t.diagnostic(`${message}: ${failures.map((failure) => failure?.message ?? String(failure)).join("; ")}`);

    throw new AggregateError(failures, message);
  }

  // A failed startup already fails its test; keep the inputs that reproduce it.
  if (setupFailure) {
    const stage = hub?.isStartupFailed ? "Installed hub startup" : "Hub fixture setup";
    t.diagnostic(`${stage} failed; evidence retained at ${root}: ${setupFailure.message ?? setupFailure}`);
    return;
  }

  await rm(root, { recursive: true, force: true });
}
