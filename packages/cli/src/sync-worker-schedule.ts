import { createHash } from "node:crypto";
import type { SyncLedger } from "./sync-ledger";
import { isRouteDue } from "./sync-ledger-policy";

/** A healthy, caught-up route is eligible for periodic repair but cannot trigger it. */
export function isWorkerRetryDue(ledger: SyncLedger, routeId: string, now: number): boolean {
  const route = ledger.routes[routeId];
  if ((route.state !== "active" && route.state !== "reconnecting") || !isRouteDue(ledger, route, now)) {
    return false;
  }

  const retry = ledger.routeRetries[routeId];
  return !!retry?.nextAttemptAt || Object.values(ledger.outbox).some(entry =>
    entry.routeId === routeId && entry.revision === route.revision && entry.disposition === "pending" && entry.nextAttemptAt <= now);
}

// Keep only the identity of due work across admission. Bookkeeping changes
// the ledger generation, so a generation comparison would never pace a failure.
export function retryWorkKey(ledger: SyncLedger, routeId: string, now: number) {
  const route = ledger.routes[routeId];
  const retry = ledger.routeRetries[routeId];
  const key = createHash("sha256").update(JSON.stringify([route.revision, retry, retry && retry.nextAttemptAt <= now]));

  for (const entry of Object.values(ledger.outbox)) {
    if (entry.routeId === routeId && entry.revision === route.revision && entry.disposition === "pending" && entry.nextAttemptAt <= now) {
      key.update(JSON.stringify([entry.canonicalKey, entry.fingerprint, ledger.records[entry.canonicalKey]?.state, entry.attempts, entry.nextAttemptAt]));
    }
  }

  return key.digest("hex");
}
