import assert from "node:assert/strict";
import { once } from "node:events";
import { ManagedSyncStore } from "./sync-store";
import * as workerClient from "./sync-worker-client";
import * as viewerServer from "./viewer-server";
import { main } from "./index";
import { mock } from "node:test";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { parseObject, parseString } from "./sync-model";

const [boundary, action, ...args] = process.argv.slice(2);
process.argv[1] = path.join(__dirname, "index.js");
assert.ok(boundary === "viewer" || boundary === "status" || boundary === "early" || boundary === "no-ticket" || boundary === "ack");
assert.ok(action === "signal" || action === "continue" || action === "signal-cancel-fails");
const shouldSignal = action !== "continue";
const stats = { lookupFaults: 0, staleObservations: 0, confirmations: 0, redundantLookups: 0, holds: 0, signals: 0, finalStatus: 0 };
const cancellation: { submitted: string[]; requests: { ticketId: string; budgetMs: number }[]; failures: number } = { submitted: [], requests: [], failures: 0 };
const attemptedTickets: string[] = [];
let releaseViewer = () => {};
const viewerGate = new Promise<void>((resolve) => { releaseViewer = resolve; });
let markViewerHeld = () => {};
const viewerHeld = new Promise<void>((resolve) => { markViewerHeld = resolve; });

async function holdFinalization() {
  stats.holds += 1;
  const channel = process.channel;
  assert.ok(process.send && channel);

  // A signal listener alone does not keep Node alive. Keep the IPC handle
  // referenced until the parent releases the hold with SIGINT or a message.
  channel.ref();
  try {
    const released = once(process, shouldSignal ? "SIGINT" : "message");
    process.send({ boundary, stats });

    const [command] = await released;
    if (!shouldSignal) assert.equal(command, "continue");
    assert.equal(stats.signals, shouldSignal ? 1 : 0);
  } finally {
    channel.unref();
  }
}

process.on("SIGINT", () => { stats.signals += 1; });
const contact = workerClient.contactWorker;
mock.method(workerClient, "contactWorker", async (...parameters: Parameters<typeof contact>) => {
  if (parameters[1] === "run") {
    attemptedTickets.push(parseString(parseObject(parameters[2], "attempted run").ticketId));
  }

  if (parameters[1] === "cancel") {
    cancellation.requests.push({ ticketId: parseString(parameters[2]), budgetMs: (parameters[3] ?? 0) - Date.now() });
    if (action === "signal-cancel-fails") {
      cancellation.failures += 1;
      throw new Error("Controlled best-effort cancellation unavailable");
    }
  }
  const result = await contact(...parameters);
  if (parameters[1] === "run") {
    cancellation.submitted.push(parseString(parseObject(parameters[2], "submitted run").ticketId));
    if (boundary === "early") await holdFinalization();
  }
  return result;
});
const ensureViewer = viewerServer.ensureViewer;
mock.method(viewerServer, "ensureViewer", async (...parameters: Parameters<typeof ensureViewer>) => {
  const ready = await ensureViewer(...parameters);
  if (boundary === "viewer") {
    markViewerHeld();
    await viewerGate;
  }
  return ready;
});

const deliveryStatus = ManagedSyncStore.prototype.deliveryStatus;
ManagedSyncStore.prototype.deliveryStatus = async function (...parameters: Parameters<typeof deliveryStatus>) {
  if (stats.confirmations) {
    stats.redundantLookups += 1;
    throw new Error("Controlled redundant final lookup deadline");
  }
  if (stats.lookupFaults < 2) {
    stats.lookupFaults += 1;
    throw new Error("Managed ownership deadline exceeded");
  }

  const result = await deliveryStatus.apply(this, parameters);
  if (!stats.staleObservations) {
    stats.staleObservations += 1;
    return { ...result, status: "pending", isCommitted: false, receipt: null };
  }
  if (result.isCommitted) {
    stats.confirmations += 1;
    if (boundary === "viewer") {
      // Run only after inspectDelivery has returned and publication awaits viewer.
      setImmediate(() => {
        void (async () => {
          await viewerHeld;
          await holdFinalization();
          releaseViewer();
        })().catch((error: unknown) => { console.error(error); process.exitCode = 1; releaseViewer(); });
      });
    }
  }
  return result;
};

const getStatus = workerClient.getOwnedWorkerStatus;
mock.method(workerClient, "getOwnedWorkerStatus", async (...parameters: Parameters<typeof getStatus>) => {
  const result = await getStatus(...parameters);
  stats.finalStatus += 1;
  if (boundary === "viewer" || boundary === "status") assert.equal(stats.confirmations, 1);
  if (boundary === "status" || boundary === "no-ticket") await holdFinalization();
  return result;
});

void main(args).then(async () => {
  await writeFile(path.join(process.cwd(), "finalization-complete.json"), JSON.stringify(stats), { mode: 0o600 });
  await writeFile(path.join(process.cwd(), "finalization-cancellation.json"), JSON.stringify(cancellation), { mode: 0o600 });
  await writeFile(path.join(process.cwd(), "finalization-attempts.json"), JSON.stringify(attemptedTickets), { mode: 0o600 });
}, (error: unknown) => { console.error(error); process.exitCode = 1; });
