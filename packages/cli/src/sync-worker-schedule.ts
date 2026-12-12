import { createHash } from "node:crypto";
import type { SyncLedger } from "./sync-ledger";
import { isRouteDue } from "./sync-ledger-policy";

/** Only an eligible durable deadline or pending outbox entry can trigger a retry. */
export function hasDueWorkerRetry(ledger: SyncLedger, now: number, isDeferred?: (id: string) => boolean): boolean {
  return Object.values(ledger.routes).some(route => {
    if ((route.state !== "active" && route.state !== "reconnecting") || !isRouteDue(ledger, route, now) || isDeferred?.(route.id)) {
      return false;
    }

    const retry = ledger.routeRetries[route.id];
    return !!retry?.nextAttemptAt || Object.values(ledger.outbox).some(entry =>
      entry.routeId === route.id && entry.revision === route.revision && entry.disposition === "pending" && entry.nextAttemptAt <= now);
  });
}

// Compare only failed attempts during their short cooldown. Bookkeeping changes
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
