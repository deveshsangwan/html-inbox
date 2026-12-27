import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fs, { lstat, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import platformTest, { type TestContext } from "node:test";
import { setImmediate as turn, setTimeout as delay } from "node:timers/promises";
import * as ledgerCodec from "./sync-ledger";
import * as lifecycle from "./sync-lifecycle";
import * as reconciliation from "./sync-reconciliation";
import { maintainSyncIdentity } from "./sync-maintenance";
import * as runtimeConfig from "./sync-runtime-config";
import { parseAuthorization, SYNC_HISTORY_UNAVAILABLE, type SyncRoute } from "./sync-model";
import { assertLoopbackClosed } from "./sync-protocol-fixture";
import { routeAuthorization } from "./sync-reconciliation";
import { ManagedSyncStore } from "./sync-store";
import { startOwnedSyncWorker } from "./sync-worker";
import { readWorkerRecordOffline, workerPaths } from "./sync-worker-records";
import { isWorkerRetryDue, retryWorkKey } from "./sync-worker-schedule";

const test = process.platform === "win32" ? platformTest.skip : platformTest;

function gate() {
  let release = () => {};
  const promise = new Promise<void>((resolve) => { release = resolve; });
  return { promise, release };
}

async function fixture(t: TestContext, temporary = false, options: { realWallClock?: boolean; passMs?: number; onGap?: () => void } = {}) {
  const home = await realpath(await mkdtemp(path.join(tmpdir(), "html-inbox-scheduler-")));
  const releases: (() => void)[] = [];
  let close = async () => {};
  t.after(async () => {
    for (const release of releases) release();
    await close();
    await rm(home, { recursive: true, force: true });
  });
  const store = new ManagedSyncStore(home);
  await store.enroll();
  if (options.passMs) {
    const config = runtimeConfig.defaultRuntimeConfig();
    config.timings.passMs = options.passMs;
    await store.configureRuntime(config);
  }

  await store.setWorkerEnabled(true);
  const clock = { wall: Date.now(), monotonic: 0 };
  if (!options.realWallClock) {
    t.mock.method(Date, "now", () => clock.wall);
  }
  t.mock.timers.enable({ apis: ["setInterval"] });
  const events: string[] = [];
  const worker = await startOwnedSyncWorker(home, { temporary, testHooks: {
    wallNow: () => clock.wall, monotonicNow: () => clock.monotonic,
    onEvent(event) {
      events.push(event.type);
      if (event.type === "gap") options.onGap?.();
    },
  } });
  close = async () => {
    await worker.close();
    await assertLoopbackClosed(worker.record.controlOrigin);
    assert.equal(await readWorkerRecordOffline(home), null);
  };
  await worker.tick();

  async function advance(milliseconds: number) {
    for (let elapsed = 0; elapsed < milliseconds; elapsed += 250) {
      clock.wall += 250;
      clock.monotonic += 250;
      await worker.tick();
    }
  }

  async function route() {
    const ledger = await store.snapshot();
    const destination = randomUUID();
    const value: SyncRoute = { id: randomUUID(), revision: 1, direction: "outbound", peerId: destination,
      peerUrl: "https://127.0.0.1:1", sourceInboxId: ledger.inboxId, destinationInboxId: destination,
      localInboxName: "scheduler", readerAudience: "synthetic", allowedOrigins: [ledger.originKeys[0]],
      credentialRef: "missing", tlsTrustRef: "missing", state: "reconnecting", lastError: null };
    return store.configureRoute(value);
  }

  function hold() {
    const held = gate();
    releases.push(held.release);
    return held;
  }

  return { home, store, worker, clock, events, advance, route, hold, passes: () => events.filter((event) => event === "pass").length };
}

test("worker observations reuse verification only for identical private bytes", async (t) => {
  const f = await fixture(t);
  const file = path.join(f.home, "sync", "ledger.json");
  const original = await readFile(file);
  const parse = t.mock.method(ledgerCodec, "parseLedger");

  await f.advance(250);
  const reads = parse.mock.callCount();
  await f.advance(1000);
  assert.equal(parse.mock.callCount(), reads, "unchanged ticks reuse the last verified parse");

  const cut = await f.store.snapshot("schedule");
  const enabled = cut.worker.enabled;
  assert.throws(() => { cut.worker.enabled = !enabled; }, TypeError);
  assert.equal((await f.store.snapshot("schedule")).worker.enabled, enabled);

  const before = parse.mock.callCount();
  const independent = await f.store.snapshot();
  independent.worker.enabled = !enabled;
  assert.equal((await f.store.snapshot("schedule")).worker.enabled, enabled);
  assert.equal(parse.mock.callCount(), before + 1, "normal snapshots still verify independently");

  const changed = original.toString().replace('"schemaVersion":1', '"schemaVersion":9');
  assert.notEqual(changed, original.toString());
  assert.equal(Buffer.byteLength(changed), original.length);
  await writeFile(file, changed);
  await assert.rejects(f.store.snapshot("schedule"), /Unsupported managed store schema/);

  await writeFile(file, original);
  const afterFailure = parse.mock.callCount();
  await f.store.snapshot("schedule");
  assert.equal(parse.mock.callCount(), afterFailure + 1, "failure discards the old cut");
});

test("a warm scheduling read rechecks the barrier and sees external commits", async (t) => {
  const f = await fixture(t);
  const external = new ManagedSyncStore(f.home);
  const barrier = path.join(f.home, "documents");
  const original = await readFile(barrier);

  const first = await f.store.snapshot("schedule");
  await writeFile(barrier, "invalid");
  await assert.rejects(f.store.snapshot("schedule"), /barrier/);
  await writeFile(barrier, original);

  const restored = await f.store.snapshot("schedule");
  assert.notEqual(restored, first);
  assert.equal(restored.worker.enabled, true);
  await external.setWorkerEnabled(false);
  assert.equal((await f.store.snapshot("schedule")).worker.enabled, false);
});

test("same-length signature corruption cannot reuse a scheduling observation", async (t) => {
  const f = await fixture(t);
  const input = {
    originalBytes: Buffer.from("<!doctype html><title>Proof</title>"),
    title: "Proof", type: "report", sourceFileName: "proof.html",
  };
  await f.store.publish(input, "proof");

  const file = path.join(f.home, "sync", "ledger.json");
  const original = await readFile(file, "utf8");
  const first = await f.store.snapshot("schedule");
  const [record] = Object.values(first.records);
  const invalid = (record.signature.startsWith("A") ? "B" : "A") + record.signature.slice(1);
  const changed = original.replace(record.signature, invalid);
  assert.notEqual(original, changed);
  assert.equal(Buffer.byteLength(original), Buffer.byteLength(changed));

  await writeFile(file, changed);
  await assert.rejects(f.store.snapshot("schedule"), /Origin signature verification failed/);
});

test("large ledger observations bypass reuse", async (t) => {
  const f = await fixture(t);
  const file = path.join(f.home, "sync", "ledger.json");
  const original = await readFile(file);
  const parse = t.mock.method(ledgerCodec, "parseLedger");

  await writeFile(file, Buffer.concat([original, Buffer.alloc(2 * 1024 * 1024, 32)]));
  await f.store.snapshot("schedule");
  await f.store.snapshot("schedule");
  assert.equal(parse.mock.callCount(), 2);
});

test("idle observations validate current state and empty outboxes retain periodic passes", async (t) => {
  const f = await fixture(t);
  const snapshot = ManagedSyncStore.prototype.snapshot;
  let reads = 0;
  t.mock.method(ManagedSyncStore.prototype, "snapshot", function(this: ManagedSyncStore, ...args: Parameters<typeof snapshot>) {
    reads += 1;
    return snapshot.apply(this, args);
  });
  const initialPasses = f.passes();
  await f.advance(5000);
  assert.equal(reads, 20, "each idle tick reads validated state");
  assert.equal(f.passes(), initialPasses);
  await f.advance(25_000);
  assert.equal(f.passes(), initialPasses + 1, "periodic reconciliation is independent of outbox contents");
});

for (const change of ["reader-identity", "directory"] as const) {
  for (const trigger of ["full-refresh", "explicit-run"] as const) {
    test(`${change} cannot bypass ${trigger} or ordinary communication with an unchanged ledger stamp`, { timeout: 15_000 }, async (t) => {
      const f = await fixture(t, false, { realWallClock: true });
      const route = await f.route();
      await f.worker.tick();
      let callbacks = 0;
      await f.store.startCommunication(routeAuthorization(route), () => { callbacks += 1; });
      assert.equal(callbacks, 1, "the same authority reaches the healthy communication callback");

      const ledgerPath = path.join(f.home, "sync", "ledger.json");
      const before = await readFile(ledgerPath);
      const stampFields = ["dev", "ino", "size", "mtimeNs", "ctimeNs", "mode", "uid", "gid", "nlink"] as const;
      const stamp = await lstat(ledgerPath, { bigint: true });
      const identityPath = path.join(f.home, "instance-id");
      const identity = await readFile(identityPath, "utf8");
      const replacement = change === "reader-identity" ? randomUUID() : identity;
      if (change === "reader-identity") {
        await writeFile(identityPath, replacement);
      } else {
        const originalLstat = fs.lstat;
        t.mock.method(fs, "lstat", async (...args: Parameters<typeof fs.lstat>) => {
          const info = await originalLstat(...args);
          if (args[0] === f.home) {
            const inode = info.ino;
            Object.defineProperty(info, "ino", { value: typeof inode === "bigint" ? inode + 1n : inode + 1 });
          }

          return info;
        });
      }

      const error = change === "reader-identity" ? /Reader identity differs from managed store identity/ :
        /Managed ownership anchor changed \(ino\); original ownership is unproven/;
      let credentials = 0;
      t.mock.method(runtimeConfig, "resolveRuntimeCredentials", async () => {
        credentials += 1;
        throw new Error("Invalid identity reached credential resolution");
      });
      const failures: unknown[] = [];
      const snapshot = ManagedSyncStore.prototype.snapshot;
      t.mock.method(ManagedSyncStore.prototype, "snapshot", async function(this: ManagedSyncStore, ...args: Parameters<typeof snapshot>) {
        try {
          return await snapshot.apply(this, args);
        } catch (failure) {
          failures.push(failure);
          throw failure;
        }
      });
      const passes = f.passes();
      const ticketId = randomUUID();
      let originalFailure: unknown;
      let hasOriginalFailure = false;

      try {
        await assert.rejects(f.store.startCommunication(routeAuthorization(route), () => { callbacks += 1; }), error);
        assert.equal(callbacks, 1);
        const currentStamp = await lstat(ledgerPath, { bigint: true });
        assert.deepEqual(stampFields.map(field => currentStamp[field]), stampFields.map(field => stamp[field]));
        assert.deepEqual(await readFile(ledgerPath), before);

        const admission = t.mock.method(lifecycle, "assertManagedLifecycle");
        if (trigger === "full-refresh") {
          await f.advance(250);
        } else {
          // A tick here would validate the observation before explicit admission.
          f.worker.requestRun({ ticketId, routeIds: [route.id], deadlineAt: Date.now() + 1000, requestMs: 100 });
        }

        const deadline = performance.now() + 5000;
        while (!f.events.includes("closed")) {
          assert.ok(performance.now() < deadline, "identity failure must join fatal worker shutdown");
          await turn();
        }

        assert.equal(admission.mock.callCount(), trigger === "explicit-run" ? 1 : 0);
        assert.equal(failures.length, 1, "the selected scheduling path must actually validate identity");
        assert.ok(failures[0] instanceof Error);
        assert.match(failures[0].message, error);
        await assert.rejects(lstat(workerPaths(f.home).lifetime), { code: "ENOENT" });
        assert.equal(await readWorkerRecordOffline(f.home), null);
        assert.equal(f.passes(), passes);
        assert.equal(credentials, 0);
        assert.equal(callbacks, 1);
        assert.equal(f.events.includes("gap"), false);
        assert.deepEqual(await readFile(ledgerPath), before);
        const finalStamp = await lstat(ledgerPath, { bigint: true });
        assert.deepEqual(stampFields.map(field => finalStamp[field]), stampFields.map(field => stamp[field]));
        assert.equal(await readFile(identityPath, "utf8"), replacement);
        if (trigger === "explicit-run") {
          assert.deepEqual(f.worker.status().tickets.find(ticket => ticket.ticketId === ticketId)?.routes, []);
        }
      } catch (error) {
        originalFailure = error;
        hasOriginalFailure = true;
        throw error;
      } finally {
        const [closed] = await Promise.allSettled([f.worker.close()]);
        if (closed.status === "rejected") {
          throw new AggregateError([...(hasOriginalFailure ? [originalFailure] : []), closed.reason], "Identity observation and cleanup failed");
        }
      }
    });
  }
}

test("identity maintenance waits for the owned scheduling observation and shutdown join", { timeout: 15_000 }, async (t) => {
  const f = await fixture(t, false, { realWallClock: true });
  const input = { originalBytes: Buffer.from("<!doctype html><title>Retained</title>"), title: "Retained", type: "report", sourceFileName: "retained.html" };
  await f.store.publish(input, "retained");
  await f.worker.tick();
  const before = await f.store.snapshot();
  const ledgerPath = path.join(f.home, "sync", "ledger.json");
  const ledgerBytes = await readFile(ledgerPath);
  for (const name of ["viewer-config.json", "tailscale-serve.json"]) {
    await writeFile(path.join(f.home, name), "synthetic saved exposure", { mode: 0o600 });
  }

  const entered = gate();
  const held = f.hold();
  const snapshot = ManagedSyncStore.prototype.snapshot;
  let selected = false;
  let active = false;
  t.mock.method(ManagedSyncStore.prototype, "snapshot", async function(this: ManagedSyncStore, ...args: Parameters<typeof snapshot>) {
    // Setup reads are joined, and maintenance starts after the explicit tick enters.
    if (selected) return snapshot.apply(this, args);

    selected = true;
    active = true;
    entered.release();
    try {
      await held.promise;
      return await snapshot.apply(this, args);
    } finally {
      active = false;
    }
  });
  const passes = f.passes();
  f.clock.wall += 250;
  f.clock.monotonic += 250;
  const observation = f.worker.tick();
  let maintenance: ReturnType<typeof maintainSyncIdentity> | undefined;
  let originalFailure: unknown;
  let hasOriginalFailure = false;

  try {
    const entryDeadline = performance.now() + 5000;
    while (!active) {
      assert.ok(performance.now() < entryDeadline, "the worker observation must enter its gate");
      await turn();
    }
    await entered.promise;
    maintenance = maintainSyncIdentity(f.home, before.inboxId, "quarantine");
    let maintenanceSettled = false;
    void maintenance.then(() => { maintenanceSettled = true; }, () => { maintenanceSettled = true; });
    const stopDeadline = performance.now() + 5000;
    while (f.worker.status().processState !== "stopping") {
      if (maintenanceSettled) {
        await maintenance;
        assert.fail("maintenance completed before the held worker entered shutdown");
      }

      assert.ok(performance.now() < stopDeadline, "real maintenance must reach the worker stop path");
      await turn();
    }

    const observationWindow = new AbortController();
    try {
      assert.equal(await Promise.race([maintenance.then(() => true), delay(1000, false, { signal: observationWindow.signal })]), false,
        "maintenance cannot commit while the owned read is held");
    } finally {
      observationWindow.abort();
    }
    assert.equal(active, true);
    assert.equal(maintenanceSettled, false);
    assert.equal(f.events.includes("closed"), false);
    assert.ok(await lstat(workerPaths(f.home).lifetime));
    assert.equal((await readWorkerRecordOffline(f.home))?.processId, f.worker.record.processId);
    assert.deepEqual(await readFile(ledgerPath), ledgerBytes);

    held.release();
    const result = await maintenance;
    await Promise.all([observation, f.worker.close()]);
    assert.equal(active, false);
    assert.equal(result.inboxId, before.inboxId);
    assert.equal(result.quarantined, true);
    const after = await f.store.snapshot();
    assert.notEqual(after.storageIncarnation, before.storageIncarnation);
    assert.equal(after.worker.ownerQuarantined, true);
    assert.equal(after.worker.enabled, false);
    assert.equal(after.runtime, null);
    assert.deepEqual((await f.store.getDocument("retained"))?.originalBytes, input.originalBytes);
    await assert.rejects(f.store.publish(input, "blocked"), /Owner mutation blocked by incomplete migration or restore quarantine/);
    for (const name of ["viewer.json", "viewer-config.json", "tailscale-serve.json", "viewer-start.lock"]) {
      await assert.rejects(lstat(path.join(f.home, name)), { code: "ENOENT" });
    }
    for (const file of [workerPaths(f.home).record, workerPaths(f.home).lifetime, workerPaths(f.home).startup,
      path.join(workerPaths(f.home).directory, "maintenance-claim.json")]) {
      await assert.rejects(lstat(file), { code: "ENOENT" });
    }
    assert.equal(f.passes(), passes);
    assert.equal(f.events.includes("gap"), false);
    assert.equal(f.events.filter(event => event === "closed").length, 1);
  } catch (error) {
    originalFailure = error;
    hasOriginalFailure = true;
    throw error;
  } finally {
    held.release();
    const joined = await Promise.allSettled([observation, maintenance]);
    const closed = await Promise.allSettled([f.worker.close()]);
    const failures = [...joined, ...closed].flatMap(result => result.status === "rejected" ? [result.reason] : []);
    if (failures.length) {
      throw new AggregateError([...(hasOriginalFailure ? [originalFailure] : []), ...failures], "Maintenance observation and cleanup failed");
    }
  }
});

test("slow ticks share one read and coalesce pending wakes into one pass", { timeout: 10_000 }, async (t) => {
  const f = await fixture(t);
  const entered = gate();
  const held = f.hold();
  const snapshot = ManagedSyncStore.prototype.snapshot;
  let reads = 0;
  let active = 0;
  let maximumActive = 0;
  t.mock.method(ManagedSyncStore.prototype, "snapshot", async function(this: ManagedSyncStore, ...args: Parameters<typeof snapshot>) {
    reads += 1;
    active += 1;
    maximumActive = Math.max(maximumActive, active);
    try {
      if (reads === 1) {
        entered.release();
        await held.promise;
      }

      return await snapshot.apply(this, args);
    } finally {
      active -= 1;
    }
  });
  f.clock.wall += 250;
  f.clock.monotonic += 250;
  const first = f.worker.tick();
  await entered.promise;
  const before = f.passes();
  const reactions = [t.mock.method(first, "catch"), t.mock.method(first, "then"), t.mock.method(first, "finally")];
  for (let i = 0; i < 30; i++) t.mock.timers.tick(250);
  for (const reaction of reactions) {
    assert.equal(reaction.mock.callCount(), 0, "the interval must not accumulate handlers on a pending flight");
    reaction.mock.restore();
  }
  const ticks = Array.from({ length: 30 }, () => f.worker.tick());
  assert.ok(ticks.every((tick) => tick === first));
  for (let wake = 0; wake < 30; wake += 1) f.worker.requestWake();
  await turn();
  assert.equal(reads, 1);
  assert.equal(f.passes(), before);
  held.release();
  await Promise.all([first, ...ticks]);
  assert.equal(maximumActive, 1);
  assert.equal(f.passes(), before + 1);
});

for (const failFirst of [false, true]) {
  test(`wakes during ${failFirst ? "failed" : "successful"} admission retain one follow-up pass`, { timeout: 10_000 }, async (t) => {
    const f = await fixture(t);
    const held = f.hold();
    const entered = gate();
    const check = lifecycle.assertManagedLifecycle;
    let admissions = 0;
    t.mock.method(lifecycle, "assertManagedLifecycle", async (home: string) => {
      admissions += 1;
      if (admissions === 1) {
        entered.release();
        await held.promise;
        if (failFirst) throw new Error("synthetic failed admission");
      }

      return check(home);
    });
    const before = f.passes();
    f.worker.requestWake();
    await entered.promise;
    for (let wake = 0; wake < 30; wake += 1) f.worker.requestWake();
    const pending = f.worker.tick();
    held.release();
    await pending;
    await f.worker.tick();
    assert.equal(f.passes(), before + (failFirst ? 1 : 2));
    assert.equal(admissions, 2);
  });
}

test("failed periodic admissions are paced, and a wake during error persistence is retained", { timeout: 10_000 }, async (t) => {
  const f = await fixture(t);
  const before = f.passes();
  const admission = lifecycle.assertManagedLifecycle;
  let attempts = 0;
  t.mock.method(lifecycle, "assertManagedLifecycle", async (home: string) => {
    if (++attempts <= 2) throw new Error("synthetic failed admission");

    return admission(home);
  });
  const record = ManagedSyncStore.prototype.recordWorkerRun;
  let failures = 0;
  t.mock.method(ManagedSyncStore.prototype, "recordWorkerRun", async function(this: ManagedSyncStore, ...args: Parameters<typeof record>) {
    if (args[1] === "worker-pass-failed" && ++failures === 2) f.worker.requestWake();

    return record.apply(this, args);
  });

  await f.advance(30_000);
  assert.equal(failures, 1);
  await f.advance(29_750);
  assert.equal(attempts, 1);
  await f.advance(250);
  assert.equal(failures, 2);
  assert.equal(attempts, 3);
  assert.equal(f.passes(), before + 1);
  assert.equal((await f.store.snapshot()).worker.lastError, null);
});

test("a ticket wins an initial tie with a wake and the wake still runs", async (t) => {
  const f = await fixture(t);
  const states: string[] = [];
  const record = ManagedSyncStore.prototype.recordWorkerRun;
  t.mock.method(ManagedSyncStore.prototype, "recordWorkerRun", function(this: ManagedSyncStore, ...args: Parameters<typeof record>) {
    states.push(f.worker.status().tickets[0].state);
    return record.apply(this, args);
  });

  f.worker.requestWake();
  f.worker.requestRun({ ticketId: randomUUID(), deadlineAt: Date.now() + 1000, requestMs: 100 });
  await f.worker.tick();
  assert.deepEqual(states, ["running", "complete"]);
});

test("shutdown joins a pending observation and refuses all later admission", { timeout: 10_000 }, async (t) => {
  const f = await fixture(t);
  const entered = gate();
  const held = f.hold();
  const snapshot = ManagedSyncStore.prototype.snapshot;
  let reads = 0;
  t.mock.method(ManagedSyncStore.prototype, "snapshot", async function(this: ManagedSyncStore, ...args: Parameters<typeof snapshot>) {
    const cut = await snapshot.apply(this, args);
    reads += 1;
    if (reads === 1) {
      entered.release();
      await held.promise;
    }

    return cut;
  });
  f.clock.wall += 250;
  f.clock.monotonic += 250;
  const observation = f.worker.tick();
  await entered.promise;
  const passes = f.passes();
  const closing = f.worker.close();
  assert.equal(f.worker.close(), closing);
  f.worker.requestWake();
  assert.throws(() => f.worker.requestRun({ ticketId: randomUUID(), deadlineAt: Date.now() + 1000, requestMs: 100 }), /stopping/);
  await f.worker.tick();
  assert.ok(await lstat(workerPaths(f.home).lifetime));
  assert.ok(await readWorkerRecordOffline(f.home));
  assert.equal(f.events.includes("closed"), false);
  held.release();
  await Promise.all([observation, closing]);
  assert.equal(f.passes(), passes);
  assert.equal(reads, 1);
  assert.equal(f.events.filter((event) => event === "closed").length, 1);
});

test("an actual interval callback retains lifetime ownership until its read joins shutdown", { timeout: 15_000 }, async (t) => {
  const f = await fixture(t);
  const entered = gate();
  const finished = gate();
  const held = f.hold();
  const snapshot = ManagedSyncStore.prototype.snapshot;
  let active = 0;
  let shouldHold = false;
  let hasHeldRead = false;
  let isHeldReadActive = false;
  t.mock.method(ManagedSyncStore.prototype, "snapshot", async function(this: ManagedSyncStore, ...args: Parameters<typeof snapshot>) {
    active += 1;
    const isSelected = shouldHold;
    if (isSelected) shouldHold = false;
    try {
      if (isSelected) {
        hasHeldRead = true;
        isHeldReadActive = true;
        entered.release();
        await held.promise;
      }

      return await snapshot.apply(this, args);
    } finally {
      active -= 1;
      if (isSelected) {
        isHeldReadActive = false;
        finished.release();
      }
    }
  });

  try {
    const ticketId = randomUUID();
    f.worker.requestRun({ ticketId, deadlineAt: Date.now() + 10_000, requestMs: 5000 });
    const deadline = performance.now() + 5000;
    while (!f.worker.status().tickets.some(ticket => ticket.ticketId === ticketId && ticket.state === "complete") || active !== 0) {
      assert.ok(performance.now() < deadline, "completed-ticket and no-active-read barrier must settle");
      await turn();
    }
    assert.equal(f.worker.status().tickets.find(ticket => ticket.ticketId === ticketId)?.error, null);
    await turn();

    const passes = f.passes();
    shouldHold = true;
    f.clock.wall += 250;
    f.clock.monotonic += 250;
    t.mock.timers.tick(250);
    await entered.promise;

    const closing = f.worker.close();
    const observationWindow = new AbortController();
    try {
      assert.equal(await Promise.race([closing.then(() => true), delay(1000, false, { signal: observationWindow.signal })]), false,
        "worker-owned timer read must keep shutdown pending until release");
    } finally {
      observationWindow.abort();
    }
    assert.equal(isHeldReadActive, true);
    assert.ok(await lstat(workerPaths(f.home).lifetime));
    assert.ok(await readWorkerRecordOffline(f.home));
    assert.equal(f.events.includes("closed"), false);
    held.release();
    await Promise.all([finished.promise, closing]);
    assert.equal(isHeldReadActive, false);
    assert.equal(active, 0);
    assert.equal(f.passes(), passes);
    assert.equal(f.events.includes("gap"), false);
    assert.equal(f.events.filter(event => event === "closed").length, 1);
  } finally {
    held.release();
    if (hasHeldRead) await finished.promise;
    await f.worker.close();
  }
});

test("cancellation and ticket expiry during pending admission cannot start a pass", { timeout: 10_000 }, async (t) => {
  const f = await fixture(t, true);
  const held = f.hold();
  const entered = gate();
  const check = lifecycle.assertManagedLifecycle;
  t.mock.method(lifecycle, "assertManagedLifecycle", async (home: string) => {
    entered.release();
    await held.promise;
    return check(home);
  });
  const cancelled = randomUUID();
  const expired = randomUUID();
  f.worker.requestRun({ ticketId: cancelled, deadlineAt: Date.now() + 1000, requestMs: 100 });
  await entered.promise;
  f.worker.requestRun({ ticketId: expired, deadlineAt: Date.now() + 1000, requestMs: 100 });
  f.worker.cancel(cancelled);
  f.clock.wall += 2000;
  const pending = f.worker.tick();
  held.release();
  await pending;
  assert.equal(f.passes(), 0);
  assert.equal(f.worker.status().tickets.find((ticket) => ticket.ticketId === cancelled)?.state, "cancelled");
  assert.equal(f.worker.status().tickets.find((ticket) => ticket.ticketId === expired)?.state, "complete");
  assert.equal(f.worker.status().tickets.find((ticket) => ticket.ticketId === expired)?.error, "deadline-expired");
});

for (const action of ["unpolled", "polled", "cancelled", "late cancel", "polled late cancel", "late close"] as const) {
  test(`late rejected admission keeps the ${action} ticket outcome and records the failure`, { timeout: 10_000 }, async (t) => {
    const f = await fixture(t, true);
    const route = await f.route();
    const attempts = t.mock.method(ManagedSyncStore.prototype, "openRouteAttempt");
    const held = f.hold();
    const entered = gate();
    t.mock.method(lifecycle, "assertManagedLifecycle", async () => {
      entered.release();
      await held.promise;
      throw new Error("synthetic admission failure");
    });

    const ticketId = randomUUID();
    const deadlineAt = Date.now() + 1000;
    f.worker.requestRun({ ticketId, routeIds: [route.id], deadlineAt, requestMs: 100 });
    await entered.promise;
    const flight = f.worker.tick();
    if (action === "cancelled") assert.equal(f.worker.cancel(ticketId).cancelled, true);

    f.clock.wall = deadlineAt;
    if (action === "polled" || action === "polled late cancel") {
      assert.equal(f.worker.status().tickets[0].error, "deadline-expired");
    }

    if (action === "late cancel" || action === "polled late cancel") {
      assert.equal(f.worker.cancel(ticketId).cancelled, false, "a queued ticket expires before cancellation at its deadline");
    }

    const closing = action === "late close" ? f.worker.close() : undefined;
    held.release();
    await flight;
    await closing;

    const [ticket] = f.worker.status().tickets;
    assert.equal(ticket.state, action === "cancelled" ? "cancelled" : "complete");
    assert.equal(ticket.error, action === "cancelled" ? null : "deadline-expired");
    assert.deepEqual(ticket.routes, []);
    assert.equal(f.passes(), 0);
    assert.equal(attempts.mock.callCount(), 0);
    const ledger = await f.store.snapshot();
    assert.equal(ledger.worker.lastError, "worker-pass-failed");
    assert.deepEqual(ledger.routeRetries, {});
  });
}

for (const boundary of ["snapshot", "credentials", "cancel"] as const) {
  test(`ticket expiry during ${boundary} preserves cancellation and starts no request`, { timeout: 10_000 }, async (t) => {
    const f = await fixture(t, true);
    const route = await f.route();
    const held = f.hold();
    const entered = gate();
    const snapshot = ManagedSyncStore.prototype.snapshot;
    const credentials = runtimeConfig.resolveRuntimeCredentials;
    const attempts = t.mock.method(ManagedSyncStore.prototype, "openRouteAttempt");

    t.mock.method(ManagedSyncStore.prototype, "snapshot", async function(this: ManagedSyncStore, ...args: Parameters<typeof snapshot>) {
      if (boundary === "snapshot" && f.worker.status().tickets[0]?.state === "running") {
        entered.release();
        await held.promise;
      }

      return snapshot.apply(this, args);
    });
    const resolution = t.mock.method(runtimeConfig, "resolveRuntimeCredentials", async (...args: Parameters<typeof credentials>) => {
      entered.release();
      await held.promise;
      return credentials(...args);
    });

    const ticketId = randomUUID();
    const deadlineAt = Date.now() + 1000;
    f.worker.requestRun({ ticketId, routeIds: [route.id], deadlineAt, requestMs: 100 });
    await entered.promise;
    assert.equal(f.worker.status().tickets[0].state, "running");
    const pending = f.worker.tick();
    f.clock.wall = deadlineAt;
    if (boundary === "cancel") assert.equal(f.worker.cancel(ticketId).cancelled, true);
    held.release();
    await pending;

    const ticket = f.worker.status().tickets[0];
    assert.equal(ticket.state, boundary === "cancel" ? "cancelled" : "complete");
    assert.equal(ticket.error, boundary === "cancel" ? null : "deadline-expired");
    assert.deepEqual(ticket.routes, []);
    assert.equal(resolution.mock.callCount(), boundary === "snapshot" ? 0 : 1);
    assert.equal(attempts.mock.callCount(), 0);
    const ledger = await f.store.snapshot();
    assert.equal(ledger.worker.lastError, ticket.error);
    assert.deepEqual(ledger.routeRetries, {});
  });
}

for (const boundary of ["lifecycle", "snapshot expiry", "snapshot rejection"] as const) {
  test(`early ${boundary} failure paces only the unchanged due retry`, { timeout: 10_000 }, async (t) => {
    const f = await fixture(t, false, { passMs: 100 });
    await f.route();
    await f.route();
    const [first, second] = Object.values((await f.store.snapshot()).routes);
    await f.store.recordRouteRun(routeAuthorization(first), "transient", false, 0);
    await f.store.recordRouteRun(routeAuthorization(second), "transient", false, 1);
    const original = (await f.store.snapshot()).routeRetries;
    const before = f.passes();
    const admission = lifecycle.assertManagedLifecycle;
    let admissions = 0;
    t.mock.method(lifecycle, "assertManagedLifecycle", async (home: string) => {
      if (++admissions === 1 && boundary === "lifecycle") throw new Error("synthetic lifecycle failure");

      return admission(home);
    });

    const snapshot = ManagedSyncStore.prototype.snapshot;
    let injected = false;
    const attempts: string[] = [];
    let replayed = false;
    const reads = t.mock.method(ManagedSyncStore.prototype, "snapshot", async function(this: ManagedSyncStore, ...args: Parameters<typeof snapshot>) {
      if (this === f.store) return snapshot.apply(this, args);

      // The second pass starts at B. Its openRouteAttempt rejects, so
      // another read in this pass could only be the deferred route A.
      const pass = f.passes() - before;
      if (pass === 2 && attempts.length === 1) replayed = true;
      if (boundary !== "lifecycle" && ((!injected && pass === 1) || replayed)) {
        injected = true;
        if (boundary === "snapshot rejection") throw new Error("synthetic route read failure");

        f.clock.wall += 100;
        f.clock.monotonic += 100;
      }

      return snapshot.apply(this, args);
    });
    t.mock.method(runtimeConfig, "resolveRuntimeCredentials", async () =>
      Object.assign(() => ({ token: "unused" }), { unavailableRouteIds: [] }));
    t.mock.method(ManagedSyncStore.prototype, "openRouteAttempt", async (authorization: unknown) => {
      attempts.push(parseAuthorization(authorization).routeId);
      throw new Error("synthetic route failure");
    });

    await f.advance(500);
    assert.equal(injected, boundary !== "lifecycle");
    assert.equal((await f.store.snapshot()).worker.lastError, boundary === "snapshot expiry" ? "deadline-expired" : "worker-pass-failed");
    await f.advance(250);
    assert.equal(admissions, 1, "an unchanged deadline must not readmit the pass on the next tick");
    assert.deepEqual(attempts, []);

    await f.advance(250);
    reads.mock.restore();
    assert.deepEqual(attempts, [second.id], "an independently due route must get through without replaying the failure");
    assert.equal(replayed, false, "skip the deferred route read before admission");
    assert.deepEqual((await f.store.snapshot()).routeRetries, original);

    await f.store.retry(routeAuthorization(first));
    await f.advance(250);
    assert.deepEqual(attempts, [second.id, first.id], "changed work bypasses the early failure delay");
    f.worker.requestWake();
    await f.worker.tick();
    assert.deepEqual(attempts.slice(2).sort(), [first.id, second.id].sort());
    assert.equal(f.events.includes("gap"), false);
  });
}

test("an intervening peer retry preserves a deferred partial turn", { timeout: 10_000 }, async (t) => {
  const f = await fixture(t, false, { passMs: 100 });
  await f.route();
  await f.route();
  await f.route();
  const [healthy, interrupted, peer] = Object.values((await f.store.snapshot()).routes);
  await f.store.recordRouteRun(routeAuthorization(healthy), null);
  await f.store.recordRouteRun(routeAuthorization(interrupted), "transient", false, 0);
  await f.store.recordRouteRun(routeAuthorization(peer), "transient", false, 1);
  const original = (await f.store.snapshot()).routeRetries;

  const visits: string[] = [];
  const resolve = runtimeConfig.resolveRuntimeCredentials;
  t.mock.method(runtimeConfig, "resolveRuntimeCredentials", async (...args: Parameters<typeof resolve>) => {
    const id = args[1][0].id;
    visits.push(id);
    const cost = id === peer.id ? 100 : 55;
    f.clock.wall += cost;
    f.clock.monotonic += cost;
    return resolve(...args);
  });

  await f.advance(500);
  assert.deepEqual(visits, [healthy.id, interrupted.id]);
  await f.advance(500);
  assert.deepEqual(visits, [healthy.id, interrupted.id, peer.id]);
  assert.deepEqual((await f.store.snapshot()).routeRetries[interrupted.id], original[interrupted.id]);

  // The first peer is eligible again. The interrupted retry now fits only
  // if it retained its turn across the second peer's full-budget pass.
  await f.store.recordRouteRun(routeAuthorization(healthy), null);
  await f.advance(500);
  assert.deepEqual(visits.slice(3), [interrupted.id, healthy.id], "resume the interrupted route after the peer retry");
  const ledger = await f.store.snapshot();
  assert.equal(ledger.routeRetries[interrupted.id].lastError, "runtime-credential-unavailable");
  assert.deepEqual(ledger.routeRetries[peer.id], original[peer.id]);
  assert.equal(f.events.includes("gap"), false);
});

test("unvisited discovery survives an earlier route exhausting the pass", { timeout: 10_000 }, async (t) => {
  const f = await fixture(t, false, { passMs: 100 });
  await f.route();
  await f.route();
  const [slow, fresh] = Object.values((await f.store.snapshot()).routes);
  await f.store.recordRouteRun(routeAuthorization(slow), null);

  const visits: string[] = [];
  const credentials = runtimeConfig.resolveRuntimeCredentials;
  t.mock.method(runtimeConfig, "resolveRuntimeCredentials", async (...args: Parameters<typeof credentials>) => {
    const id = args[1][0].id;
    visits.push(id);
    if (id === slow.id) {
      f.clock.wall += 100;
      f.clock.monotonic += 100;
    }

    return credentials(...args);
  });

  await f.advance(250);
  assert.deepEqual(visits, [slow.id]);
  assert.equal((await f.store.snapshot()).routeRetries[fresh.id], undefined);
  await f.advance(250);
  assert.deepEqual(visits, [slow.id, fresh.id]);
  assert.equal((await f.store.snapshot()).routeRetries[fresh.id].lastError, "runtime-credential-unavailable");
});

test("unvisited discovery survives failed lifecycle admission with a bounded delay", async (t) => {
  const f = await fixture(t);
  const fresh = await f.route();
  const admission = t.mock.method(lifecycle, "assertManagedLifecycle");
  admission.mock.mockImplementationOnce(async () => { throw new Error("synthetic lifecycle failure"); });

  await f.advance(250);
  assert.equal((await f.store.snapshot()).worker.lastError, "worker-pass-failed");
  await f.advance(750);
  assert.equal(admission.mock.callCount(), 1);
  await f.advance(250);
  assert.equal(admission.mock.callCount(), 2);
  assert.equal((await f.store.snapshot()).routeRetries[fresh.id].lastError, "runtime-credential-unavailable");
});

for (const source of ["ticket", "background", "next route read"] as const) {
  test(`budget exhausted between healthy routes reports deadline expiry for ${source}`, async (t) => {
    const f = await fixture(t, false, { passMs: 100 });
    await f.route();
    await f.route();
    const [first, second] = Object.values((await f.store.snapshot()).routes);
    for (const route of [first, second]) {
      await f.store.recordRouteRun(routeAuthorization(route), null);
    }

    const visits: string[] = [];
    const snapshot = ManagedSyncStore.prototype.snapshot;
    let spentLastMs = false;
    if (source === "next route read") {
      t.mock.method(ManagedSyncStore.prototype, "snapshot", async function(this: ManagedSyncStore, ...args: Parameters<typeof snapshot>) {
        const ledger = await snapshot.apply(this, args);
        if (this !== f.store && visits.length === 1 && !spentLastMs) {
          spentLastMs = true;
          f.clock.wall++;
          f.clock.monotonic++;
        }

        return ledger;
      });
    }

    t.mock.method(runtimeConfig, "resolveRuntimeCredentials", async () =>
      Object.assign(() => ({ token: "unused" }), { unavailableRouteIds: [] }));
    t.mock.method(reconciliation, "reconcileSyncRoutes", async ({ routeIds }: reconciliation.ReconcileOptions) => {
      visits.push(...routeIds);
      const cost = source === "next route read" && !spentLastMs ? 99 : 100;
      f.clock.wall += cost;
      f.clock.monotonic += cost;
      const route: reconciliation.RouteReconciliation = { routeId: routeIds[0], direction: "outbound", status: "confirmed",
        historyReady: true, fullyReconciled: true, transferred: 0, confirmed: 0, pending: 0, blocked: 0, lastError: null };

      return { routes: [route], counters: { requests: 0, requestBytes: 0, responseBytes: 0 } };
    });

    if (source === "ticket") {
      f.worker.requestRun({ ticketId: randomUUID(), deadlineAt: Date.now() + 5000, requestMs: 100 });
    } else {
      f.worker.requestWake();
    }

    await f.worker.tick();
    assert.deepEqual(visits, [first.id]);
    const afterFirst = await f.store.snapshot();
    if (source === "next route read") {
      assert.ok(spentLastMs);
      await f.advance(30_000);
      assert.deepEqual(visits, [first.id, second.id], "resume the route that only received a partial read budget");
    }

    assert.equal(afterFirst.worker.lastError, "deadline-expired");
    if (source === "ticket") {
      const [ticket] = f.worker.status().tickets;
      assert.equal(ticket.state, "complete");
      assert.equal(ticket.error, "deadline-expired");
      assert.deepEqual(ticket.routes.map(route => route.status), ["confirmed"]);
    }
  });
}

test("cancelling a later attempt retains the first ticket error", { timeout: 10_000 }, async (t) => {
  const f = await fixture(t, true);
  const first = await f.route();
  const second = await f.route();
  const entered = gate();
  const held = f.hold();
  const resolve = runtimeConfig.resolveRuntimeCredentials;
  t.mock.method(runtimeConfig, "resolveRuntimeCredentials", async (...args: Parameters<typeof resolve>) => {
    if (args[1][0].id === first.id) return resolve(...args);

    return Object.assign(() => ({ token: "unused" }), { unavailableRouteIds: [] });
  });
  let aborted = false;
  t.mock.method(reconciliation, "reconcileSyncRoutes", async ({ signal }: reconciliation.ReconcileOptions) => {
    entered.release();
    await held.promise;
    aborted = signal?.aborted === true;
    throw new Error("synthetic interrupted reconciliation");
  });

  const ticketId = randomUUID();
  f.worker.requestRun({ ticketId, routeIds: [first.id, second.id], deadlineAt: Date.now() + 5000, requestMs: 100 });
  await entered.promise;
  const pending = f.worker.tick();
  assert.equal(f.worker.cancel(ticketId).cancelled, true);
  held.release();
  await pending;

  const [ticket] = f.worker.status().tickets;
  assert.ok(aborted);
  assert.equal(ticket.state, "cancelled");
  assert.equal(ticket.error, "runtime-credential-unavailable");
  assert.equal((await f.store.snapshot()).routeRetries[second.id], undefined);
});

test("a ticket preserves its earlier credential error when the next route runs out of time", async (t) => {
  const f = await fixture(t, true, { passMs: 100 });
  const first = await f.route();
  const second = await f.route();
  const record = ManagedSyncStore.prototype.recordRouteRun;
  t.mock.method(ManagedSyncStore.prototype, "recordRouteRun", async function(this: ManagedSyncStore, ...args: Parameters<typeof record>) {
    await record.apply(this, args);
    f.clock.wall += 100;
    f.clock.monotonic += 100;
  });

  f.worker.requestRun({ ticketId: randomUUID(), routeIds: [first.id, second.id], deadlineAt: Date.now() + 5000, requestMs: 100 });
  await f.worker.tick();
  const [ticket] = f.worker.status().tickets;
  const ledger = await f.store.snapshot();
  assert.equal(ticket.state, "complete");
  assert.equal(ticket.error, "runtime-credential-unavailable");
  assert.equal(ledger.worker.lastError, ticket.error);
  assert.equal(ledger.routeRetries[first.id].lastError, ticket.error);
  assert.equal(ledger.routeRetries[second.id], undefined);
});

for (const { readMs, credentialMs } of [
  { readMs: 55, credentialMs: 0 },
  { readMs: 100, credentialMs: 0 },
  { readMs: 40, credentialMs: 25 },
]) {
  test(`a blocked peer's ${readMs} ms read cannot starve periodic repair with ${credentialMs} ms lookup`, { timeout: 10_000 }, async (t) => {
    const f = await fixture(t, false, { passMs: 100 });
    await f.route();
    await f.route();
    const [blocked, healthy] = Object.values((await f.store.snapshot()).routes);
    await f.store.recordRouteRun(routeAuthorization(blocked), "unauthorized", true);
    await f.store.recordRouteRun(routeAuthorization(healthy), null);
    const original = (await f.store.snapshot()).routeRetries;
    assert.equal(original[blocked.id].blocked, true);
    assert.equal(original[healthy.id].nextAttemptAt, 0);

    const resolve = runtimeConfig.resolveRuntimeCredentials;
    const credentials = t.mock.method(runtimeConfig, "resolveRuntimeCredentials", async (...args: Parameters<typeof resolve>) => {
      f.clock.wall += credentialMs;
      f.clock.monotonic += credentialMs;
      return resolve(...args);
    });

    const snapshot = ManagedSyncStore.prototype.snapshot;
    for (const period of [1, 2]) {
      const before = f.passes();
      let reads = 0;
      // Charge only route reads after the pass event, excluding the timer's
      // observation and the lifecycle admission that precedes each pass.
      const read = t.mock.method(ManagedSyncStore.prototype, "snapshot", async function(this: ManagedSyncStore, ...args: Parameters<typeof snapshot>) {
        const ledger = await snapshot.apply(this, args);
        if (f.passes() > before) {
          reads++;
          const cost = readMs === 100 && period === 2 ? 55 : readMs;
          f.clock.wall += cost;
          f.clock.monotonic += cost;
        }

        return ledger;
      });

      await f.advance(30_000);
      read.mock.restore();
      assert.equal(f.passes(), before + 1);
      assert.equal(reads, period === 1 && readMs === 100 ? 1 : 2);
      const ledger = await f.store.snapshot();
      assert.equal(ledger.worker.lastError, "deadline-expired");
      assert.deepEqual(ledger.routeRetries[blocked.id], original[blocked.id]);
      if (period === 1) {
        assert.equal(credentials.mock.callCount(), credentialMs ? 1 : 0);
        assert.deepEqual(ledger.routeRetries[healthy.id], original[healthy.id]);
      } else {
        assert.equal(credentials.mock.callCount(), credentialMs ? 2 : 1);
        assert.ok(credentials.mock.calls.every(call => call.arguments[1][0].id === healthy.id));
        assert.equal(ledger.routeRetries[healthy.id].lastError, "runtime-credential-unavailable",
          "the healthy peer must record a disposition in the second period");
        assert.equal(ledger.routeRetries[healthy.id].attempts, 1);
      }
    }

    assert.equal(f.events.includes("gap"), false);
  });
}

test("periodic repair continues past a route that consumes the whole pass budget", { timeout: 15_000 }, async (t) => {
  const f = await fixture(t, false, { passMs: 100 });
  await f.route();
  await f.route();
  const [slow, other] = Object.values((await f.store.snapshot()).routes);
  for (const route of [slow, other]) {
    await f.store.recordRouteRun(routeAuthorization(route), null);
  }

  const visits: string[] = [];
  const credentials = runtimeConfig.resolveRuntimeCredentials;
  t.mock.method(runtimeConfig, "resolveRuntimeCredentials", async (...args: Parameters<typeof credentials>) => {
    const route = args[1][0];
    visits.push(route.id);
    if (route.id === slow.id) {
      f.clock.wall += 100;
      f.clock.monotonic += 100;
    }

    return credentials(...args);
  });

  await f.advance(30_000);
  assert.deepEqual(visits, [slow.id]);
  await f.advance(30_000);
  assert.deepEqual(visits, [slow.id, other.id, slow.id]);
  assert.equal((await f.store.snapshot()).routeRetries[other.id].lastError, "runtime-credential-unavailable");

  // Clear the fixture's credential failure so both routes are eligible again.
  await f.store.recordRouteRun(routeAuthorization(other), null);
  const { routeRetries } = await f.store.snapshot();
  for (const retry of Object.values(routeRetries)) {
    assert.equal(retry.blocked, false);
    assert.equal(retry.nextAttemptAt, 0);
  }

  await f.advance(30_000);
  assert.deepEqual(visits.slice(3), [other.id, slow.id], "resume after the last slow route in the rotated scan");
  assert.equal(f.events.includes("gap"), false);
});

test("a failed due retry is paced independently of another route, external resets and wakes", { timeout: 10_000 }, async (t) => {
  const f = await fixture(t);
  const first = await f.route();
  const second = await f.route();
  await f.store.recordRouteRun(routeAuthorization(first), "transient", false, 0);
  await f.store.recordRouteRun(routeAuthorization(second), "transient", false, 1);
  const original = (await f.store.snapshot()).routeRetries;
  const attempts: string[] = [];
  t.mock.method(runtimeConfig, "resolveRuntimeCredentials", async () =>
    Object.assign(() => ({ token: "unused" }), { unavailableRouteIds: [] }));
  t.mock.method(ManagedSyncStore.prototype, "openRouteAttempt", async (authorization: unknown) => {
    attempts.push(parseAuthorization(authorization).routeId);
    throw new Error("synthetic admission failure");
  });

  const before = f.passes();
  await f.advance(750);
  assert.deepEqual(attempts, [first.id]);
  assert.equal(f.passes(), before + 1);
  assert.equal((await f.store.snapshot()).worker.lastError, "worker-pass-failed");
  await f.advance(500);
  assert.deepEqual(attempts, [first.id, second.id], "a new deadline cannot replay the first failure early");
  assert.equal(f.passes(), before + 2);
  await f.advance(250);
  assert.deepEqual(attempts, [first.id, second.id, first.id]);
  assert.deepEqual((await f.store.snapshot()).routeRetries, original, "failed admissions cannot invent durable results");

  await f.store.retry(routeAuthorization(first));
  await f.advance(250);
  assert.deepEqual(attempts.slice(3), [first.id]);
  f.worker.requestWake();
  await f.worker.tick();
  assert.deepEqual(attempts.slice(4).sort(), [first.id, second.id].sort());
  assert.equal(f.events.includes("gap"), false);
});

test("a second pending deletion bypasses failed outbox pacing during a history wait", { timeout: 10_000 }, async (t) => {
  const f = await fixture(t);
  const route = await f.route();
  const input = { originalBytes: Buffer.from("<!doctype html><title>Pending</title>"), title: "Pending", type: "report", sourceFileName: "pending.html" };
  const first = await f.store.publish(input);
  const second = await f.store.publish(input);
  await f.store.recordRouteRun(routeAuthorization(route), SYNC_HISTORY_UNAVAILABLE);
  // A reconnecting route holds live work for history, but can send deletions.
  assert.ok(await f.store.deleteDocument(first.id));
  const ledger = await f.store.snapshot();
  assert.deepEqual(Object.values(ledger.outbox).map(entry => entry.disposition).sort(), ["blocked", "pending"]);
  assert.ok(ledger.routeRetries[route.id].nextAttemptAt > f.clock.wall + 750);
  const before = f.passes();
  t.mock.method(runtimeConfig, "resolveRuntimeCredentials", async () =>
    Object.assign(() => ({ token: "unused" }), { unavailableRouteIds: [] }));
  const admission = t.mock.method(ManagedSyncStore.prototype, "openRouteAttempt", async () => {
    throw new Error("synthetic admission failure");
  });

  await f.advance(500);
  assert.equal(admission.mock.callCount(), 1);
  assert.equal(f.passes(), before + 1);
  assert.ok(await f.store.deleteDocument(second.id));
  await f.advance(250);
  assert.equal(admission.mock.callCount(), 2);
  assert.equal(f.passes(), before + 2);
});

test("unchanged frozen observations admit pending work on the first due tick", async t => {
  const f = await fixture(t);
  const route = await f.route();
  const document = await f.store.publish({
    originalBytes: Buffer.from("<!doctype html><title>Test</title>"),
    title: "Test", type: "report", sourceFileName: "test.html",
  });
  await f.store.deleteDocument(document.id);
  await f.store.recordRouteRun(routeAuthorization(route), "temporary failure", false, 0);

  const snapshot = ManagedSyncStore.prototype.snapshot;
  const observations: Awaited<ReturnType<typeof snapshot>>[] = [];
  t.mock.method(ManagedSyncStore.prototype, "snapshot", async function(this: ManagedSyncStore, ...args: Parameters<typeof snapshot>) {
    const ledger = await snapshot.apply(this, args);
    if (args[0] === "schedule") observations.push(ledger);

    return ledger;
  });

  const before = f.passes();
  await f.advance(250);
  assert.equal(f.passes(), before);
  await f.advance(250);

  assert.equal(observations.length, 2);
  assert.strictEqual(observations[0], observations[1]);
  assert.ok(Object.isFrozen(observations[0].outbox));
  assert.ok(Object.values(observations[0].outbox).some(entry => entry.disposition === "pending"));
  assert.equal(f.passes(), before + 1);
});

test("external retry state is observed on the next tick and durable backoff is respected", async (t) => {
  const f = await fixture(t);
  const route = await f.route();
  // Another store instance commits without using the worker wake/control path.
  const writer = new ManagedSyncStore(f.home);
  await writer.recordRouteRun(routeAuthorization(route), "temporary failure", false, 0);
  const before = f.passes();
  await f.advance(250);
  assert.equal(f.passes(), before);
  await f.advance(250);
  assert.equal(f.passes(), before + 1);
  assert.equal((await writer.snapshot()).routeRetries[route.id].lastError, "runtime-credential-unavailable");

  await writer.retry(routeAuthorization(route));
  await writer.recordRouteRun(routeAuthorization(route), "temporary failure", false, 0);
  f.worker.requestWake();
  await f.worker.tick();
  const waiting = f.passes();
  await f.advance(250);
  assert.equal(f.passes(), waiting);
  await f.advance(250);
  assert.equal(f.passes(), waiting + 1, "the 500ms retry is eligible on its first due tick");
});

for (const boundary of ["cancellation", "failure persistence"] as const) {
  test(`foreground cleanup retains a periodic observation during ${boundary}`, { timeout: 15_000 }, async (t) => {
    const f = await fixture(t);
    const selected = await f.route();
    const unrelated = await f.route();
    for (const route of [selected, unrelated]) {
      await f.store.recordRouteRun(routeAuthorization(route), null);
    }

    await f.advance(29_750);
    const held = f.hold();
    const entered = gate();
    if (boundary === "cancellation") {
      const credentials = runtimeConfig.resolveRuntimeCredentials;
      t.mock.method(runtimeConfig, "resolveRuntimeCredentials", async (...args: Parameters<typeof credentials>) => {
        entered.release();
        await held.promise;
        return credentials(...args);
      });
    } else {
      const admission = t.mock.method(lifecycle, "assertManagedLifecycle");
      admission.mock.mockImplementationOnce(async () => { throw new Error("synthetic lifecycle failure"); });
      const record = ManagedSyncStore.prototype.recordWorkerRun;
      t.mock.method(ManagedSyncStore.prototype, "recordWorkerRun", async function(this: ManagedSyncStore, ...args: Parameters<typeof record>) {
        if (args[1] === "worker-pass-failed") {
          entered.release();
          await held.promise;
        }

        return record.apply(this, args);
      });
    }

    const ticketId = randomUUID();
    f.worker.requestRun({ ticketId, routeIds: [selected.id], deadlineAt: Date.now() + 5000, requestMs: 100 });
    await entered.promise;
    if (boundary === "cancellation") f.worker.cancel(ticketId);

    const [terminal] = f.worker.status().tickets;
    assert.equal(terminal.state, boundary === "cancellation" ? "cancelled" : "complete");
    assert.equal(terminal.error, boundary === "cancellation" ? null : "worker-pass-failed");
    const observation = f.advance(250);
    held.release();
    await observation;

    assert.deepEqual(f.worker.status().tickets, [terminal]);
    assert.equal(f.events.includes("gap"), false);
    assert.equal((await f.store.snapshot()).routeRetries[unrelated.id].lastError, "runtime-credential-unavailable");
  });
}

test("one running ticket retains periodic repair without a queued sibling or another tick", { timeout: 15_000 }, async (t) => {
  const f = await fixture(t);
  const selected = await f.route();
  const unrelated = await f.route();
  for (const route of [selected, unrelated]) {
    await f.store.recordRouteRun(routeAuthorization(route), null, false);
  }

  await f.advance(29_500);
  const before = f.passes();
  const held = f.hold();
  const entered = gate();
  const credentials = runtimeConfig.resolveRuntimeCredentials;
  const visits: string[] = [];
  t.mock.method(runtimeConfig, "resolveRuntimeCredentials", async (...args: Parameters<typeof credentials>) => {
    visits.push(args[1][0].id);
    entered.release();
    await held.promise;
    return credentials(...args);
  });

  f.worker.requestRun({ ticketId: randomUUID(), routeIds: [selected.id], deadlineAt: Date.now() + 5000, requestMs: 100 });
  await entered.promise;
  assert.deepEqual(f.worker.status().tickets.map(ticket => ticket.state), ["running"]);
  const observations = [1, 2].map(() => {
    f.clock.wall += 250;
    f.clock.monotonic += 250;
    return f.worker.tick();
  });
  held.release();
  await Promise.all(observations);

  assert.deepEqual(visits, [selected.id, unrelated.id]);
  assert.equal(f.passes() - before, 2);
  assert.equal(f.events.includes("gap"), false);
});

test("periodic repair reaches an unrelated caught-up route while foreground tickets are still queued", { timeout: 15_000 }, async (t) => {
  const f = await fixture(t);
  const selected = await f.route();
  const unrelated = await f.route();
  for (const route of [selected, unrelated]) {
    await f.store.recordRouteRun(routeAuthorization(route), null, false);
  }

  await f.advance(29_500);
  const start = f.passes();
  const entered = gate();
  const held = f.hold();
  const admission = lifecycle.assertManagedLifecycle;
  let admissions = 0;
  t.mock.method(lifecycle, "assertManagedLifecycle", async (home: string) => {
    if (++admissions === 2) {
      entered.release();
      await held.promise;
    }

    return admission(home);
  });

  const credentials = runtimeConfig.resolveRuntimeCredentials;
  let queuedDuringRepair: string[] | undefined;
  t.mock.method(runtimeConfig, "resolveRuntimeCredentials", (...args: Parameters<typeof credentials>) => {
    if (args[1].some(route => route.id === unrelated.id)) {
      queuedDuringRepair = f.worker.status().tickets.filter(ticket => ticket.state === "queued").map(ticket => ticket.ticketId);
    }

    return credentials(...args);
  });

  const ids = Array.from({ length: 4 }, () => randomUUID());
  for (const ticketId of ids) {
    f.worker.requestRun({ ticketId, routeIds: [selected.id], deadlineAt: Date.now() + 5000, requestMs: 100 });
  }

  await entered.promise;
  assert.equal(f.worker.status().tickets[0].state, "complete");
  assert.equal(queuedDuringRepair, undefined);
  for (let tick = 0; tick < 2; tick++) {
    f.clock.wall += 250;
    f.clock.monotonic += 250;
    void f.worker.tick();
  }
  held.release();
  await f.worker.tick();

  assert.deepEqual(queuedDuringRepair, ids.slice(2), "the periodic pass must precede the last two selected-route tickets");
  assert.equal(f.passes() - start, ids.length + 1);
  assert.equal(f.events.includes("gap"), false);
  assert.ok(f.worker.status().tickets.every(ticket => ticket.state === "complete"));
});

test("route removal during queued admission prevents stale route work", { timeout: 10_000 }, async (t) => {
  const f = await fixture(t, true);
  const route = await f.route();
  const held = f.hold();
  const entered = gate();
  const check = lifecycle.assertManagedLifecycle;
  t.mock.method(lifecycle, "assertManagedLifecycle", async (home: string) => {
    const stale = await check(home);
    entered.release();
    await held.promise;
    return stale;
  });
  f.worker.requestRun({ ticketId: randomUUID(), routeIds: [route.id], deadlineAt: Date.now() + 1000, requestMs: 100 });
  await entered.promise;
  await new ManagedSyncStore(f.home).revokeRoute(route.id, route.revision);
  const pending = f.worker.tick();
  held.release();
  await pending;
  const ledger = await f.store.snapshot();
  assert.equal(ledger.routes[route.id].state, "detached");
  assert.equal(ledger.routeRetries[route.id], undefined, "even unavailable-credential bookkeeping must not admit a stale route");
  assert.deepEqual(f.worker.status().tickets[0].routes, []);
});

for (const event of ["wall-forward", "wall-backward", "monotonic-gap", "suspend-both"] as const) {
  test(`${event} coalesces catch-up on the first observation`, async (t) => {
    const f = await fixture(t);
    const before = f.passes();
    f.clock.wall += event === "wall-backward" ? -5000 : event === "monotonic-gap" ? 0 : 5000;
    f.clock.monotonic += event === "wall-forward" || event === "wall-backward" ? 0 : 5000;
    await f.worker.tick();
    assert.equal(f.passes(), before + 1);
    assert.equal(f.events.filter((entry) => entry === "gap").length, 1);
    await f.worker.tick();
    assert.equal(f.passes(), before + 1);
  });
}

test("a throwing gap observer stops the worker within the interval callback", { timeout: 10_000 }, async (t) => {
  const f = await fixture(t, false, { onGap() { throw new Error("synthetic gap hook failure"); } });
  const before = f.passes();
  f.clock.wall += 3000;
  t.mock.timers.tick(250);
  assert.equal(f.worker.status().processState, "stopping");
  await f.worker.close();
  assert.equal(f.passes(), before);
  assert.ok(f.events.includes("closed"));
});

test("retry hints preserve route backoff, blocked revisions and terminal history bypass", async (t) => {
  const f = await fixture(t, true);
  const route = await f.route();
  await f.store.publish({ originalBytes: Buffer.from("<!doctype html><title>Schedule</title>"), title: "Schedule", type: "report", sourceFileName: "schedule.html" }, "schedule");
  const ledger = await f.store.snapshot();
  const entry = Object.values(ledger.outbox)[0];
  assert.ok(entry);
  entry.disposition = "pending";
  ledger.routeRetries[route.id] = { revision: route.revision, attempts: 1, nextAttemptAt: 4000, lastError: "temporary", blocked: false };
  entry.nextAttemptAt = 1000;
  assert.equal(isWorkerRetryDue(ledger, route.id, 3999), false);
  assert.equal(isWorkerRetryDue(ledger, route.id, 4000), true);
  ledger.routeRetries[route.id].lastError = SYNC_HISTORY_UNAVAILABLE;
  assert.equal(isWorkerRetryDue(ledger, route.id, 1000), false, "live work cannot bypass a history wait");
  const live = retryWorkKey(ledger, route.id, 1000);
  ledger.records[entry.canonicalKey].state = "deleted";
  assert.equal(isWorkerRetryDue(ledger, route.id, 1000), true);
  const deletion = retryWorkKey(ledger, route.id, 1000);
  assert.notEqual(deletion, live, "a deletion is new work even during a history wait");
  assert.notEqual(retryWorkKey(ledger, route.id, 4000), deletion, "the history deadline is independently observable");
  ledger.routeRetries[route.id].blocked = true;
  assert.equal(isWorkerRetryDue(ledger, route.id, 10_000), false);
  ledger.routeRetries[route.id].blocked = false;
  ledger.routeRetries[route.id].nextAttemptAt = 0;
  entry.revision += 1;
  assert.equal(isWorkerRetryDue(ledger, route.id, 10_000), false);
  entry.revision = route.revision;
  entry.disposition = "confirmed";
  assert.equal(isWorkerRetryDue(ledger, route.id, 10_000), false, "healthy caught-up routes wait for periodic repair");
  delete ledger.routeRetries[route.id];
  assert.equal(isWorkerRetryDue(ledger, route.id, 0), false, "a missing retry record is not a recurring deadline");
  ledger.routes[route.id].state = "detached";
  assert.equal(isWorkerRetryDue(ledger, route.id, 10_000), false);
});
