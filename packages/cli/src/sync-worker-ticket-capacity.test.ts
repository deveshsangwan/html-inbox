import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { realpath } from "node:fs/promises";
import { test as platformTest } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { assertLoopbackClosed } from "./sync-protocol-fixture";
import { ManagedSyncStore } from "./sync-store";
import { startOwnedSyncWorker } from "./sync-worker";
import { temporaryHome } from "./test-fixtures";

const test = process.platform === "win32" ? platformTest.skip : platformTest;

test("a full ticket table accepts duplicates and reclaims only expired terminal tickets on admission", async (t) => {
  const home = await realpath(await temporaryHome(t));
  await new ManagedSyncStore(home).enroll();
  const worker = await startOwnedSyncWorker(home, { temporary: true });

  try {
    const deadlineAt = Date.now() + 30_000;
    const ticket = (deadline = deadlineAt) => ({ ticketId: randomUUID(), deadlineAt: deadline, requestMs: 100 });
    const completed = ticket();
    worker.requestRun(completed);

    const waitUntil = performance.now() + 5000;
    while (worker.status().tickets.find(entry => entry.ticketId === completed.ticketId)?.state !== "complete") {
      assert.ok(performance.now() < waitUntil, "first ticket must complete");
      await delay(5);
    }

    // These synchronous submissions keep the queued ticket pending while we advance admission time.
    let now = Date.now();
    const clock = t.mock.method(Date, "now", () => now);
    try {
      const queued = ticket(deadlineAt + 90_000);
      worker.requestRun(queued);
      const expiring = ticket();
      worker.requestRun(expiring);
      const retained = ticket(deadlineAt + 1000);
      worker.requestRun(retained);
      worker.cancel(retained.ticketId);

      for (let i = 0; i < 28; i++) {
        const cancelled = ticket();
        worker.requestRun(cancelled);
        worker.cancel(cancelled.ticketId);
      }

      assert.equal(worker.status().tickets.length, 32);
      for (const [request, state] of [[completed, "complete"], [queued, "queued"], [retained, "cancelled"]] as const) {
        assert.deepEqual(worker.requestRun(request), { ticketId: request.ticketId, state });
      }
      assert.throws(() => worker.requestRun({ ...queued, deadlineAt: now }), /deadline expired/);

      now = deadlineAt;
      const expired = worker.status().tickets.find(entry => entry.ticketId === expiring.ticketId);
      assert.equal(expired?.state, "complete");
      assert.equal(expired?.error, "deadline-expired");
      assert.throws(() => worker.requestRun(expiring), /deadline expired/);

      now = deadlineAt + 60_000;
      const next = ticket(now + 5000);
      assert.throws(() => worker.requestRun(next), /capacity reached/);
      assert.equal(worker.status().tickets.length, 32);

      now += 1;
      assert.deepEqual(worker.requestRun(next), { ticketId: next.ticketId, state: "queued" });
      assert.deepEqual(worker.status().tickets.map(entry => [entry.ticketId, entry.state]), [
        [queued.ticketId, "queued"], [retained.ticketId, "cancelled"], [next.ticketId, "queued"],
      ]);
    } finally {
      clock.mock.restore();
    }
  } finally {
    await worker.close();
    await assertLoopbackClosed(worker.record.controlOrigin);
  }
});
