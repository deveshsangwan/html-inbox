import type { SyncLedger } from "./sync-ledger";
import { isRouteDue } from "./sync-ledger-policy";

/** A healthy caught-up route waits for its periodic custody check. */
export function hasDueWorkerRetry(ledger: SyncLedger, now: number): boolean {
  return Object.values(ledger.routes).some(route => {
    if ((route.state !== "active" && route.state !== "reconnecting") || !isRouteDue(ledger, route, now)) {
      return false;
    }

    const retry = ledger.routeRetries[route.id];
    return !retry || retry.nextAttemptAt !== 0 || Object.values(ledger.outbox).some(entry =>
      entry.routeId === route.id && entry.revision === route.revision && entry.disposition === "pending" && entry.nextAttemptAt <= now);
  });
}
