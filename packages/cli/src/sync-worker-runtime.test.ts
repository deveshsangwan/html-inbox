import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { realpath } from "node:fs/promises";
import { test } from "node:test";
import { assertPortReleased, temporaryHome } from "./test-fixtures";

test("owned workers catch up and cancel without AbortSignal.any", { skip: process.platform === "win32" }, async (t) => {
  // Node 20.0–20.2 lack this API even when the worker module first loads.
  const descriptor = Object.getOwnPropertyDescriptor(AbortSignal, "any");
  if (descriptor) {
    assert.ok(Reflect.deleteProperty(AbortSignal, "any"));
    t.after(() => { Object.defineProperty(AbortSignal, "any", descriptor); });
  }

  const { startOwnedSyncWorker } = await import("./sync-worker.js");
  const { ManagedSyncStore } = await import("./sync-store.js");
  const home = await realpath(await temporaryHome(t));
  const store = new ManagedSyncStore(home);
  await store.enroll();
  await store.setWorkerEnabled(true);

  let wall = 0;
  const events: string[] = [];
  const worker = await startOwnedSyncWorker(home, { testHooks: {
    wallNow: () => wall, monotonicNow: () => 0, onEvent: event => events.push(event.type),
  } });

  try {
    await worker.tick();
    wall += 5000;
    await worker.tick();
    assert.deepEqual(events, ["ready", "pass", "gap", "pass"]);

    const ticketId = randomUUID();
    worker.requestRun({ ticketId, deadlineAt: Date.now() + 5000, requestMs: 100 });
    assert.equal(worker.cancel(ticketId).cancelled, true);
    assert.equal(worker.status().tickets[0].state, "cancelled");
  } finally {
    await worker.close();
  }

  await assertPortReleased(Number(new URL(worker.record.controlOrigin).port));
  assert.equal((await store.snapshot()).worker.retryPaused, false);
});
