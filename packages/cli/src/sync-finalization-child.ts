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
let confirmDelivery = () => {};
const confirmed = new Promise<void>((resolve) => { confirmDelivery = resolve; });
let viewerDeadline: number | undefined;

function recordPhase(phase: string) {
  if ((boundary === "viewer" || boundary === "status") && viewerDeadline !== undefined) {
    console.error(`finalization-phase ${phase} ${Date.now()} ${viewerDeadline}`);
  }
}

async function holdFinalization() {
  stats.holds += 1;
  const channel = process.channel;
  assert.ok(process.send && channel);

  // A signal listener alone does not keep Node alive. Keep the IPC handle
  // referenced until the parent releases the hold with SIGINT or a message.
  channel.ref();
  try {
    const released = once(process, shouldSignal ? "SIGINT" : "message");
    recordPhase("held");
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
    const deadline = parameters[3] ?? 0;
    cancellation.requests.push({ ticketId: parseString(parameters[2]), budgetMs: deadline - Date.now() });
    if (action === "signal-cancel-fails") {
      cancellation.failures += 1;
      throw new Error("Controlled best-effort cancellation unavailable");
    }

    // Production deliberately tolerates cancellation failures. Keep the outcome
    // observable without printing the control response or any ticket IDs.
    recordPhase("cancelling");
    try {
      const result = await contact(...parameters);
      const accepted = typeof result === "object" && result !== null && "cancelled" in result && result.cancelled === true;
      recordPhase(accepted ? "cancelled" : "cancel-inactive");
      return result;
    } catch (error) {
      recordPhase(Date.now() >= deadline ? "cancel-expired" : "cancel-failed");
      throw error;
    }
  }

  const result = await contact(...parameters);
  if (parameters[1] === "run") {
    cancellation.submitted.push(parseString(parseObject(parameters[2], "submitted run").ticketId));
    recordPhase("submitted");
    if (boundary === "early") await holdFinalization();
  }
  return result;
});
const ensureViewer = viewerServer.ensureViewer;
mock.method(viewerServer, "ensureViewer", async (...parameters: Parameters<typeof ensureViewer>) => {
  viewerDeadline = parameters[3]?.deadlineAt;
  recordPhase("starting");
  const ready = await ensureViewer(...parameters).catch((error: unknown) => {
    recordPhase("rejected");
    throw error;
  });
  recordPhase("ready");

  if (boundary === "viewer") {
    // Keep the hold inside the actual viewer await. A rejected startup has no polling task to drain.
    await confirmed;
    await holdFinalization();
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
    recordPhase("confirmed");
    if (boundary === "viewer") {
      // Let inspectDelivery return before making the viewer hold observable.
      setImmediate(confirmDelivery);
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
