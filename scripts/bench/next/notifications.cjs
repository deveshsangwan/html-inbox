"use strict";

const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { mkdtemp, realpath, rm } = require("node:fs/promises");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { ManagedSyncStore } = require("../../../packages/cli/dist/sync-store.js");
const { routeAuthorization } = require("../../../packages/cli/dist/sync-reconciliation.js");
const { createEvidence, opaqueToken } = require("../../../packages/cli/dist/sync-wire.js");
const { parseWorkerControlStatus } = require("../../../packages/cli/dist/sync-worker-client.js");

// Count full validations, including recovery reads on a fresh store instance.
class ObservedStore extends ManagedSyncStore {
  ledgerReads = 0;

  readLedger() {
    this.ledgerReads++;

    return super.readLedger();
  }
}

async function prepareDelivery(root) {
  const home = join(root, "sender");
  const sender = new ObservedStore(home);
  const receiver = new ManagedSyncStore(join(root, "receiver"));
  await sender.enroll();
  await receiver.enroll();

  const source = await sender.snapshot();
  const destination = await receiver.snapshot();
  const route = await sender.configureRoute({
    id: randomUUID(), revision: 1, direction: "outbound", peerId: randomUUID(), peerUrl: "https://peer.test/",
    sourceInboxId: source.inboxId, destinationInboxId: destination.inboxId, allowedOrigins: source.originKeys,
    localInboxName: "fixture", readerAudience: "local", credentialRef: "fixture", tlsTrustRef: "fixture",
    state: "active", lastError: null,
  });
  await receiver.configureRoute({ ...route, direction: "inbound" });

  const auth = routeAuthorization(route);
  const cut = await sender.inventory(auth);
  const evidence = createEvidence(route, route.peerId, opaqueToken(), cut);
  await receiver.completeInventory(auth, evidence, cut.states, evidence.nonce);
  const readiness = { kind: "terminal-inventory-ready", evidence, ackNonce: opaqueToken(), receiverPeerId: route.peerId,
    destinationInboxId: destination.inboxId, storageIncarnation: destination.storageIncarnation };
  await sender.activateOutbound(auth, readiness, evidence, readiness.ackNonce, route.peerId);

  const originalBytes = Buffer.from("<!doctype html><title>Delivery</title>");
  const { id } = await sender.publish({ originalBytes, title: "Delivery", type: "report", sourceFileName: "delivery.html" });
  const [state] = (await sender.inventory(auth)).states;
  const { receipt } = await receiver.apply(auth, state, originalBytes);
  assert.equal(receipt.disposition, "committed");

  return async function startDelivery() {
    // Reopen the same obligation without publishing a second document.
    await sender.reconcileHoldings(auth, [{ originInboxId: source.inboxId, originDocumentId: id,
      fingerprint: receipt.fingerprint, available: false, storageIncarnation: destination.storageIncarnation }]);
    let reader = sender;

    return {
      get ledgerReads() {
        return reader.ledgerReads;
      },
      async change(scenario) {
        if (scenario === "cancel") {
          return;
        }

        let received = receipt;
        if (scenario === "lost-reply") {
          const replay = await receiver.apply(auth, state, originalBytes);
          assert.deepEqual(replay.receipt, receipt);
          assert.equal(Object.keys((await receiver.snapshot()).records).length, 1);
          received = replay.receipt;
        }

        await sender.acknowledge(auth, received);

        if (scenario === "restart") reader = new ObservedStore(home);
      },
      async inspect() {
        const snapshot = await reader.snapshot();
        assert.equal(snapshot.routes[route.id].state, "active");
        const status = await reader.deliveryStatus(route.id, source.inboxId, id);

        return status.isCommitted ? "confirmed" : "pending";
      },
    };
  };
}

function startTicket() {
  const ticket = { ticketId: randomUUID(), state: "running", routes: [], error: null };
  const status = { processId: randomUUID(), inboxId: randomUUID(), storageIncarnation: randomUUID(),
    pid: process.pid, configRevision: 1, processState: "running-pass", ingestion: { state: "disabled", url: null },
    tickets: [ticket] };
  let replyLost = false;

  return {
    ledgerReads: 0,
    change(scenario) {
      if (scenario === "restart") {
        status.processId = randomUUID();
        status.tickets = [];
      }

      ticket.state = scenario === "cancel" ? "cancelled" : "complete";
      replyLost = scenario === "lost-reply";
    },
    async inspect() {
      if (replyLost) return "control-error";

      const response = parseWorkerControlStatus(JSON.parse(JSON.stringify(status)));
      const found = response.tickets.find((entry) => entry.ticketId === ticket.ticketId);

      return found?.state === "complete" || found?.state === "cancelled" ? found.state : "pending";
    },
  };
}

function notificationSlot() {
  let pending = false;
  let closed = false;

  return {
    offer() {
      if (closed || pending) return false;

      pending = true;
      return true;
    },
    take() {
      const ready = pending;
      pending = false;

      return ready;
    },
    close() {
      closed = true;
      pending = false;
    },
  };
}

async function observe(path, subject, mode, scenario) {
  const slot = notificationSlot();
  const hints = mode !== "poll";
  const changeAt = scenario === "late" ? 273 : 131;
  const finishAt = 300;
  let nextRead = 0;
  let reads = 0;
  let ledgerReads = 0;
  let cpuUs = 0;
  let workMs = 0;

  for (let now = 0; now <= finishAt; now++) {
    if (hints && scenario === "slow" && now === 17) assert.ok(slot.offer());

    if (now === changeAt && scenario !== "timeout") {
      await subject.change(scenario);

      if (hints && !["missed", "late", "restart"].includes(scenario)) {
        assert.ok(slot.offer());

        if (scenario === "slow") {
          for (let i = 0; i < 1024; i++) assert.equal(slot.offer(), false);
        }
      }
    }

    if (scenario === "slow" && now >= changeAt && now < 175) continue;
    if (!slot.take() && now < nextRead && now < finishAt) continue;

    const interrupted = path === "delivery" && scenario === "cancel" && now >= changeAt;
    const expired = path === "ticket" && now === finishAt;
    let result = interrupted ? "cancelled" : "deadline";

    if (!interrupted && !expired) {
      const priorReads = subject.ledgerReads;
      const started = performance.now();
      const before = process.cpuUsage();
      result = await subject.inspect();
      const used = process.cpuUsage(before);
      workMs += performance.now() - started;
      cpuUs += used.user + used.system;
      reads++;
      ledgerReads += subject.ledgerReads - priorReads;

      if (now < changeAt) assert.equal(result, "pending");

      if (result === "pending" && now < finishAt) {
        nextRead = now + (mode === "hints" ? 120 : 40);
        continue;
      }
    }

    slot.close();
    assert.equal(slot.offer(), false);

    if (path === "delivery") assert.ok(ledgerReads >= 2 * reads);

    return { path, mode, scenario, result, reads, ledgerReads, cpuUs, workMs, virtualEndMs: now };
  }

  assert.fail("Wait escaped the deadline");
}

async function shutdown(subject) {
  const slot = notificationSlot();
  const active = subject.inspect();
  assert.ok(slot.offer());

  const start = performance.now();
  slot.close();
  assert.equal(slot.offer(), false);
  assert.equal(slot.take(), false);
  assert.equal(await active, "pending");

  return performance.now() - start;
}

async function main() {
  const root = await mkdtemp(join(await realpath(tmpdir()), "inbox-notifications-"));

  try {
    const startDelivery = await prepareDelivery(root);
    const rows = [];
    const shutdownMs = {};

    for (const [path, start] of [["delivery", startDelivery], ["ticket", startTicket]]) {
      shutdownMs[path] = await shutdown(await start());

      const success = path === "delivery" ? "confirmed" : "complete";
      const timeout = path === "delivery" ? "pending" : "deadline";
      const expected = {
        normal: success, missed: success, slow: success, cancel: "cancelled", timeout,
        restart: path === "delivery" ? success : timeout,
        "lost-reply": path === "delivery" ? success : "control-error",
        late: success,
      };

      for (const [scenario, outcome] of Object.entries(expected)) {
        for (const mode of ["poll", "hints", "hints-40"]) {
          const row = await observe(path, await start(), mode, scenario);
          const missedDeadline = path === "ticket" && mode === "hints" && scenario === "late";
          assert.equal(row.result, missedDeadline ? "deadline" : outcome);
          if (scenario === "normal") assert.equal(row.virtualEndMs, mode === "poll" ? 160 : 131);
          if (scenario === "missed") assert.equal(row.virtualEndMs, mode === "hints" ? 240 : 160);

          rows.push(row);
        }
      }
    }

    console.log(JSON.stringify({ node: process.version, platform: process.platform, shutdownMs, rows }));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
