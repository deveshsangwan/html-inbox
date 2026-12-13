import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import { syncBuiltinESMExports, createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";
import { closeFixtureResources, createBrowserFixture, prepareBrowserFixture } from "./browser-fixtures.mjs";

const require = createRequire(import.meta.url);
const records = require("../packages/cli/dist/viewer-records.js");
const browserType = {
  launch: async () => ({
    close: async () => {},
    newContext: async () => ({ newPage: async () => ({ setDefaultTimeout() {} }) }),
  }),
};

test("fixture handoff rejects an abort at the end of preparation", async () => {
  const controller = new AbortController();
  let teardown;
  let root;
  const startup = prepareBrowserFixture({ signal: controller.signal, after(hook) { teardown = hook; } }, "html-inbox-handoff-", async (directory) => {
    root = directory;
    controller.abort();
    return {};
  });

  try {
    await assert.rejects(startup, (error) => error === controller.signal.reason);
  } finally {
    await teardown();
  }

  await assert.rejects(fs.stat(root), { code: "ENOENT" });
});

test("local fixture joins owned record cleanup before removing its root", async (t) => {
  let teardown;
  const fixture = await createBrowserFixture({ after: (callback) => { teardown = callback; } }, "local", async () => [], { browserType });
  const root = path.dirname(fixture.home);
  const entered = gate();
  const release = gate();
  const remove = records.removeViewerRecord;
  const rm = fs.rm;
  let hasCompletedCleanup = false;
  let hasStartedRootRemoval = false;
  t.mock.method(records, "removeViewerRecord", async (...args) => {
    entered.release();
    await release.promise;
    await remove(...args);
    hasCompletedCleanup = true;
  });
  t.mock.method(fs, "rm", async (target, options) => {
    if (target === root) {
      hasStartedRootRemoval = true;
      assert.equal(hasCompletedCleanup, true, "fixture root removal started before owned record cleanup completed");
    }

    return rm(target, options);
  });
  syncBuiltinESMExports();
  const closing = teardown();
  // Observe rejection immediately, including on the unfixed parent.
  const outcome = closing.then(() => undefined, (error) => error);

  try {
    await Promise.race([
      entered.promise,
      closing.then(() => assert.fail("fixture teardown settled before owned record cleanup started")),
    ]);
    // Drain callbacks from native listener close while record cleanup is gated.
    await setImmediate();
    assert.equal(hasStartedRootRemoval, false, "fixture root removal started while owned cleanup was gated");
    assert(await records.readViewerRecord(fixture.home));
    release.release();
    await closing;
    assert.equal(hasCompletedCleanup, true);
    assert.equal(hasStartedRootRemoval, true);
    await assert.rejects(fs.stat(root), { code: "ENOENT" });
  } finally {
    release.release();
    await outcome;
    t.mock.restoreAll();
    syncBuiltinESMExports();
    await rm(root, { recursive: true, force: true });
  }
});

function gate() {
  let release;
  const promise = new Promise((resolve) => { release = resolve; });
  return { promise, release };
}

for (const hasBrowserFailure of [false, true]) {
  test(`fixture retains shutdown evidence and propagates failures with browser failure ${hasBrowserFailure}`, async (t) => {
    let teardown;
    const browserError = new Error("browser close failed");
    const failingBrowser = {
      launch: async () => ({
        ...await browserType.launch(),
        close: async () => { if (hasBrowserFailure) throw browserError; },
      }),
    };
    const fixture = await createBrowserFixture({ after: (callback) => { teardown = callback; } }, "local", async () => [], { browserType: failingBrowser });
    const root = path.dirname(fixture.home);
    const cleanupError = new Error("owned record cleanup failed");
    const previousExitCode = process.exitCode;
    t.mock.method(records, "removeViewerRecord", async () => { throw cleanupError; });

    try {
      await assert.rejects(teardown(), (error) => {
        assert(error instanceof AggregateError);
        assert(error.message.includes(root));
        assert.deepEqual(error.errors, hasBrowserFailure ? [browserError, cleanupError] : [cleanupError]);
        return true;
      });
      assert((await fs.stat(root)).isDirectory());
      assert.equal((await records.readViewerRecord(fixture.home)).shutdownError, cleanupError.message);
      assert.equal(process.exitCode, 1);
    } finally {
      process.exitCode = previousExitCode;
      t.mock.restoreAll();
      await fs.rm(root, { recursive: true, force: true });
    }
  });
}

for (const mode of ["local", "static"]) {
  test(`${mode} fixture still cleans up after browser close rejects`, async () => {
    let teardown;
    const browserError = new Error("browser close failed");
    const fixture = await createBrowserFixture({ after: (callback) => { teardown = callback; } }, mode, async () => [], {
      browserType: { launch: async () => ({ ...await browserType.launch(), close: async () => { throw browserError; } }) },
    });
    await assert.rejects(teardown(), (error) => error === browserError);
    await assert.rejects(fs.stat(path.dirname(fixture.home)), { code: "ENOENT" });
  });
}

test("failed viewer startup joins rollback reporting and retains fixture evidence", { timeout: 5000 }, async (t) => {
  let teardown;
  let home;
  let hasFailedRollback = false;
  let hasStartedReporting = false;
  let hasSettledStartup = false;
  let hasFinishedReporting = false;
  const startupError = new Error("viewer configuration failed");
  const rollbackError = new Error("startup record rollback failed");
  const reportingEntered = gate();
  const releaseReporting = gate();
  const reportingFinished = gate();
  const readRecord = records.readViewerRecord;
  const previousExitCode = process.exitCode;
  t.mock.method(records, "saveViewerConfiguration", async (selectedHome) => {
    home = selectedHome;
    throw startupError;
  });
  t.mock.method(records, "removeViewerRecord", async () => {
    hasFailedRollback = true;
    throw rollbackError;
  });
  const reporting = t.mock.method(records, "readViewerRecord", async (...args) => {
    if (hasFailedRollback) {
      hasStartedReporting = true;
      reportingEntered.release();
      await releaseReporting.promise;
    }

    try {
      return await readRecord(...args);
    } finally {
      if (hasFailedRollback) {
        hasFinishedReporting = true;
        reportingFinished.release();
      }
    }
  });
  const startup = createBrowserFixture({ after: (callback) => { teardown = callback; } }, "local", async () => [], { browserType })
    .then(() => {
      hasSettledStartup = true;
      return undefined;
    }, (error) => {
      hasSettledStartup = true;
      return error;
    });

  try {
    await Promise.race([
      reportingEntered.promise,
      startup.then((error) => {
        throw error ?? new Error("startup returned before rollback reporting started");
      }),
    ]);
    await setImmediate();
    assert.equal(hasSettledStartup, false, "startup rejection escaped before rollback reporting settled");
    const root = path.dirname(home);
    assert((await fs.stat(root)).isDirectory());
    releaseReporting.release();
    const failure = await startup;
    assert(failure instanceof AggregateError);
    assert.match(failure.message, /cleanup could not be verified/);
    assert.equal(await readRecord(home), null);
    assert.deepEqual(failure.errors, [startupError, rollbackError]);
    assert.equal(hasFinishedReporting, true);
    const reportingCalls = reporting.mock.callCount();
    await assert.rejects(teardown(), (error) => {
      assert(error instanceof AggregateError);
      assert(error.message.includes(root));
      assert.deepEqual(error.errors, [failure]);
      return true;
    });
    assert((await fs.stat(root)).isDirectory());
    await setImmediate();
    assert.equal(reporting.mock.callCount(), reportingCalls);
  } finally {
    releaseReporting.release();
    await startup;
    if (hasStartedReporting) {
      await reportingFinished.promise;
    }

    process.exitCode = previousExitCode;
    t.mock.restoreAll();
    if (home) await fs.rm(path.dirname(home), { recursive: true, force: true });
  }
});

for (const mode of ["local", "static"]) {
  test(`${mode} fixture preserves browser and root-removal failures`, async (t) => {
    let teardown;
    const browserError = new Error("browser close failed");
    const removalError = new Error("fixture root removal failed");
    const fixture = await createBrowserFixture({ after: (callback) => { teardown = callback; } }, mode, async () => [], {
      browserType: { launch: async () => ({ ...await browserType.launch(), close: async () => { throw browserError; } }) },
    });
    const root = path.dirname(fixture.home);
    const rm = fs.rm;
    t.mock.method(fs, "rm", async (target, options) => {
      if (target === root) throw removalError;
      return rm(target, options);
    });
    syncBuiltinESMExports();

    try {
      await assert.rejects(teardown(), (error) => {
        assert(error instanceof AggregateError);
        assert(error.message.includes(root));
        assert.deepEqual(error.errors, [browserError, removalError]);
        return true;
      });
      assert((await fs.stat(root)).isDirectory());
    } finally {
      t.mock.restoreAll();
      syncBuiltinESMExports();
      await rm(root, { recursive: true, force: true });
    }
  });
}

test("fixture teardown releases browser and servers before the owned viewer and root", async (t) => {
  const root = await fs.mkdtemp(path.join(tmpdir(), "html-inbox-teardown-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const order = [];
  const server = http.createServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  server.once("close", () => order.push("server"));

  await closeFixtureResources(root, {
    browser: { close: async () => { order.push("browser"); } },
    servers: [server],
    viewer: {
      close: async () => {
        assert((await fs.stat(root)).isDirectory(), "fixture root removed before owned viewer cleanup");
        order.push("viewer");
      },
    },
  });

  assert.deepEqual(order, ["browser", "server", "viewer"]);
  assert.equal(server.listening, false);
  await assert.rejects(fs.stat(root), { code: "ENOENT" });
});

test("fixture teardown retains its root when a plain server cannot close", async (t) => {
  const root = await fs.mkdtemp(path.join(tmpdir(), "html-inbox-teardown-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  let hasClosedViewer = false;

  await assert.rejects(closeFixtureResources(root, {
    servers: [http.createServer()],
    viewer: { close: async () => { hasClosedViewer = true; } },
  }), (error) => {
    assert(error instanceof AggregateError);
    assert(error.message.includes(root));
    assert.equal(error.errors.length, 1);
    assert.equal(error.errors[0].code, "ERR_SERVER_NOT_RUNNING");
    return true;
  });
  assert.equal(hasClosedViewer, true);
  assert((await fs.stat(root)).isDirectory());
});

test("fixture teardown keeps a viewer startup cause when a plain server also fails to close", async (t) => {
  const root = await fs.mkdtemp(path.join(tmpdir(), "html-inbox-teardown-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const startupError = new Error("viewer startup failed");

  await assert.rejects(closeFixtureResources(root, {
    servers: [http.createServer()],
    failedStartup: { error: startupError },
  }), (error) => {
    assert(error instanceof AggregateError);
    assert(error.message.includes(root));
    assert.equal(error.errors.length, 2);
    assert.equal(error.errors[0].code, "ERR_SERVER_NOT_RUNNING");
    assert.equal(error.errors[1], startupError);
    return true;
  });
  assert((await fs.stat(root)).isDirectory());
});

for (const acquisition of ["viewer", "static server", "browser"]) {
  for (const shouldReject of [false, true]) {
    const outcome = shouldReject ? "rejects" : "resolves";
    test(`teardown joins a pending ${acquisition} that ${outcome} after abort`, async (t) => {
      const controller = new AbortController();
      const entered = gate();
      const release = gate();
      const acquisitionError = new Error(`${acquisition} acquisition failed`);
      const servers = [];
      const removals = [];
      let root;
      let teardown;
      let launches = 0;
      let contexts = 0;
      let browserCloses = 0;

      const mkdtemp = fs.mkdtemp;
      t.mock.method(fs, "mkdtemp", async (...args) => {
        const directory = await mkdtemp(...args);
        if (args[0] === path.join(tmpdir(), "html-inbox-browser-")) {
          root = directory;
        }

        return directory;
      });
      const rm = fs.rm;
      t.mock.method(fs, "rm", (...args) => {
        if (args[0] === root) {
          removals.push({ listeners: servers.filter((server) => server.listening).length, browserCloses });
        }

        return rm(...args);
      });
      syncBuiltinESMExports();

      async function finishAcquisition() {
        entered.release();
        await release.promise;

        if (shouldReject) {
          throw acquisitionError;
        }
      }

      const createServer = http.createServer;
      t.mock.method(http, "createServer", (...args) => {
        const server = createServer(...args);
        servers.push(server);

        if (acquisition === "static server") {
          const listen = server.listen.bind(server);
          t.mock.method(server, "listen", (...listenArgs) => {
            void finishAcquisition().then(() => listen(...listenArgs)).catch((error) => server.emit("error", error));

            return server;
          });
        }

        return server;
      });

      if (acquisition === "viewer") {
        const save = records.saveViewerConfiguration;
        t.mock.method(records, "saveViewerConfiguration", async (...args) => {
          await finishAcquisition();
          return save(...args);
        });
      }

      const controlledBrowser = {
        async launch() {
          launches++;
          if (acquisition === "browser") {
            await finishAcquisition();
          }

          return {
            async close() { browserCloses++; },
            async newContext() {
              contexts++;
              return (await browserType.launch()).newContext();
            },
          };
        },
      };
      const fixtureContext = { signal: controller.signal, after(callback) { teardown = callback; } };
      const mode = acquisition === "static server" ? "static" : "local";
      const startup = createBrowserFixture(fixtureContext, mode, async () => [], { browserType: controlledBrowser });
      const startupFailure = startup.then(() => undefined, (error) => error);
      let closing;

      try {
        await Promise.race([entered.promise, startup.then(() => assert.fail("acquisition gate was bypassed"))]);
        controller.abort();
        let hasFinishedTeardown = false;
        closing = teardown().then(() => undefined, (error) => error).finally(() => { hasFinishedTeardown = true; });

        // Drain ready teardown callbacks while the acquisition is still held.
        await setImmediate();
        assert.equal(hasFinishedTeardown, false);
        assert.deepEqual(removals, []);
        assert((await fs.stat(root)).isDirectory());
        release.release();

        const failure = await startupFailure;
        const cleanupFailure = await closing;
        assert.equal(launches, acquisition === "browser" ? 1 : 0);
        assert.equal(contexts, 0, "startup advanced after abort");
        assert.equal(servers.length, mode === "local" ? 2 : 1);
        assert(servers.every((server) => !server.listening));

        if (shouldReject) {
          assert.equal(failure, acquisitionError);
          assert(cleanupFailure instanceof AggregateError);
          assert(cleanupFailure.errors.includes(acquisitionError));
          assert(cleanupFailure.message.includes(root));
          assert.deepEqual(removals, []);
          assert((await fs.stat(root)).isDirectory());
        } else {
          assert(failure instanceof Error, "aborted startup handed out a fixture");
          assert.equal(cleanupFailure, undefined);
          assert.deepEqual(removals, [{ listeners: 0, browserCloses: acquisition === "browser" ? 1 : 0 }]);
          await assert.rejects(fs.stat(root), { code: "ENOENT" });
        }
      } finally {
        release.release();
        await startupFailure;
        await closing;
        // A failed assertion may precede the normal cleanup call or a late handoff.
        await teardown?.().catch(() => {});
        t.mock.restoreAll();
        syncBuiltinESMExports();

        if (root) {
          await rm(root, { recursive: true, force: true });
        }
      }
    });
  }
}
