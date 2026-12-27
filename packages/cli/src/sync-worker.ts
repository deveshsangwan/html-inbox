import type { SyncLedger } from "./sync-ledger";
import { isRouteDue } from "./sync-ledger-policy";
import { randomBytes } from "node:crypto";
import http from "node:http";
import { rm } from "node:fs/promises";
import { performance } from "node:perf_hooks";
import { createStorageCounters, DurableFiles, acquireSyncOwnership, readSyncOwnership, processStart } from "./sync-files";
import { assertManagedLifecycle } from "./sync-lifecycle";
import { createSyncIngestionServer } from "./sync-http-server";
import { reconcileSyncRoutes, routeAuthorization, type RouteReconciliation } from "./sync-reconciliation";
import { assertExactKeys, parseArray, parseInteger, parseObject, parseUuid, SYNC_DEFAULTS } from "./sync-model";
import { defaultRuntimeConfig, readRuntimeFile, resolveRuntimeCredentials, type SyncRuntimeConfig } from "./sync-runtime-config";
import { ManagedSyncStore } from "./sync-store";
import { isWorkerRetryDue, retryWorkKey } from "./sync-worker-schedule";
import { acquireWorkerExclusion, inspectWorkerOwner, matchesWorkerToken, readWorkerRecordOffline, workerPaths, type WorkerRecord } from "./sync-worker-records";

export interface WorkerRunRequest {
  ticketId: string;
  routeIds?: string[];
  deadlineAt: number;
  requestMs: number;
}

interface BackgroundRequest {
  kind: "full" | "retry";
  workByRoute?: Map<string, string>;
}

interface RunTicket extends WorkerRunRequest {
  controller: AbortController;
  state: "queued" | "running" | "complete" | "cancelled";
  routes: RouteReconciliation[];
  error: string | null;
}

export interface WorkerTestHooks {
  wallNow?: () => number;
  monotonicNow?: () => number;
  onEvent?: (event: { type: "ready" | "pass" | "gap" | "closed"; processId: string }) => void;
}

export function parseWorkerRun(value: unknown): WorkerRunRequest {
  const run = parseObject(value, "worker run request");
  assertExactKeys(run, Object.hasOwn(run, "routeIds") ? ["ticketId", "routeIds", "deadlineAt", "requestMs"] : ["ticketId", "deadlineAt", "requestMs"]);
  const routeIds = run.routeIds === undefined ? undefined : parseArray(run.routeIds, parseUuid, 128);
  if (routeIds && (!routeIds.length || new Set(routeIds).size !== routeIds.length)) {
    throw new Error("Worker run requires distinct explicit route IDs");
  }

  return { ticketId: parseUuid(run.ticketId), ...(routeIds ? { routeIds } : {}), deadlineAt: parseInteger(run.deadlineAt, 1), requestMs: parseInteger(run.requestMs, 100, 30_000) };
}

/** The lifetime lock owns every locally initiated sync request, including explicit one-shot runs. */
export async function startOwnedSyncWorker(home: string, options: { temporary?: boolean; testHooks?: WorkerTestHooks; onFatalStop?: () => void } = {}) {
  let fatalStopped = false;
  function notifyFatalStop() {
    if (fatalStopped) {
      return;
    }

    fatalStopped = true;
    try {
      void Promise.resolve(options.onFatalStop?.()).catch(() => {});
    } catch {
      // The observer cannot prevent startup cleanup or runtime shutdown.
    }
  }

  const initial = await assertManagedLifecycle(home);
  if (!initial || !options.temporary && !initial.worker.enabled) {
    throw new Error("Worker start requires an enrolled, explicitly enabled inbox");
  }

  const paths = workerPaths(home);
  const files = new DurableFiles(createStorageCounters(), {}, home);
  await files.directory(paths.directory);
  let startupExclusion: Awaited<ReturnType<typeof acquireWorkerExclusion>> | undefined;
  const inheritedToken = process.env.HTML_INBOX_SYNC_START_LOCK;
  delete process.env.HTML_INBOX_SYNC_START_LOCK;
  if (inheritedToken) {
    const owner = await readSyncOwnership(paths.startup);
    if (!process.send || !owner || owner.token !== inheritedToken || owner.pid !== process.ppid || owner.start !== await processStart(process.ppid)) {
      throw new Error("Worker inherited startup ownership is invalid");
    }
  } else {
    startupExclusion = await acquireWorkerExclusion(home);
  }

  let ownership: Awaited<ReturnType<typeof acquireSyncOwnership>>;
  try {
    const previous = await inspectWorkerOwner(home);

    if (previous.state === "owned") {
      throw new Error("An owned worker is already running");
    }

    ownership = await acquireSyncOwnership(paths.lifetime, Date.now() + 1000);
  } catch (error) {
    try {
      await releaseStartupExclusion();
    } catch (cleanupError) {
      throw new AggregateError([error, cleanupError], "Worker acquisition and startup cleanup failed");
    }

    throw error;
  }
  const store = new ManagedSyncStore(home);
  const tickets = new Map<string, RunTicket>();
  const stopController = new AbortController();
  let record: WorkerRecord | undefined;
  let ingestion: ReturnType<typeof createSyncIngestionServer> | undefined;
  let timer: ReturnType<typeof setInterval> | undefined;
  let current: { routeId: string; controller: AbortController; done: Promise<void> } | undefined;
  let draining: Promise<void> | undefined;
  let closing: Promise<void> | undefined;
  let backgroundRequested: BackgroundRequest | undefined = options.temporary ? undefined : { kind: "full" };
  let nextBackgroundRoute: string | undefined;
  const interruptedRoutes = new Set<string>();
  let observationRequested = false;
  let servingTicket = false;
  let controlOrigin = "";
  const wallNow = options.testHooks?.wallNow ?? Date.now;
  const monotonicNow = options.testHooks?.monotonicNow ?? (() => performance.now());
  let lastWall = wallNow();
  let lastMonotonic = monotonicNow();
  let lastBackgroundPass = lastMonotonic;
  const failedAttempts = new Map<string, { work: string; until: number }>();
  const attemptedRevisions = new Map<string, number>();
  const controlToken = randomBytes(32).toString("base64url");
  const control = http.createServer({ maxHeaderSize: 8192, requestTimeout: 5000, headersTimeout: 5000, keepAliveTimeout: 1 }, (request, response) => {
    void handleControl(request, response);
  });
  control.maxConnections = 16;
  control.on("clientError", (_error, socket) => socket.destroy());
  const onSignal = () => { requestClose(); };

  try {
    await store.recover();
    const ledger = await store.snapshot();
    const config = ledger.runtime?.config ?? defaultRuntimeConfig();
    const credentials = await resolveRuntimeCredentials(config, Object.values(ledger.routes));
    if (config.listener) {
      const tls = config.tls[config.listener.tlsRef];
      if (!tls) {
        throw new Error("Missing configured listener TLS files");
      }

      const key = await readRuntimeFile(tls.key, 128 * 1024, true);
      const cert = await readRuntimeFile(tls.cert, 128 * 1024, false);
      ingestion = createSyncIngestionServer({ store, peerId: ledger.inboxId, credentials, key, cert,
        host: config.listener.host, port: config.listener.port, requestMs: config.timings.requestMs, runtimeRevision: ledger.runtime?.revision ?? 0 });
      await ingestion.start();
    }

    await new Promise<void>((resolve, reject) => {
      control.once("error", reject);
      control.listen(0, "127.0.0.1", () => { control.off("error", reject); resolve(); });
    });
    const address = control.address();
    if (!address || typeof address === "string") {
      throw new Error("Worker control listener has no address");
    }

    controlOrigin = `http://127.0.0.1:${address.port}`;
    record = { schemaVersion: 1, inboxId: ledger.inboxId, storageIncarnation: ledger.storageIncarnation, ownerAnchor: ledger.ownerAnchor,
      processId: ownership.owner.token, pid: process.pid, start: ownership.owner.start, controlOrigin, controlToken,
      startedAt: Date.now(), configRevision: ledger.runtime?.revision ?? 0 };
    await files.replaceLedger(paths.record, record);
    process.on("SIGTERM", onSignal);
    process.on("SIGINT", onSignal);
    timer = setInterval(tick, 250);
    options.testHooks?.onEvent?.({ type: "ready", processId: record.processId });
    kick();
    await releaseStartupExclusion();
    startupExclusion = undefined;

    return { record, requestRun, cancel, requestWake, quiesce, status, close, tick };
  } catch (error) {
    const cleanup = await Promise.allSettled([close(), releaseStartupExclusion()]);
    const failures = cleanup.flatMap((result) => result.status === "rejected" ? [result.reason] : []);
    if (failures.length) {
      throw new AggregateError([error, ...failures], "Worker startup and cleanup failed");
    }

    throw error;
  }

  async function releaseStartupExclusion() {
    const failures: unknown[] = [];
    try { await startupExclusion?.release(); } catch (error) { failures.push(error); notifyFatalStop(); }
    try { await startupExclusion?.closeHandles(); } catch (error) {
      if (!failures.includes(error)) failures.push(error);
      notifyFatalStop();
    }

    if (failures.length > 1) throw new AggregateError(failures, "Worker startup ownership cleanup failed");
    if (failures.length === 1) throw failures[0];
  }

  function requestClose() {
    void close().catch(fatalStop);
  }

  function fatalStop() {
    if (fatalStopped) {
      return;
    }

    requestClose();
    notifyFatalStop();
  }

  function status() {
    expireTickets(Date.now());
    return { processId: record?.processId, inboxId: record?.inboxId, storageIncarnation: record?.storageIncarnation, pid: process.pid,
      configRevision: record?.configRevision, processState: closing ? "stopping" : current ? "running-pass" : "idle",
      ingestion: ingestion ? { state: "listening", ...ingestion.status() } : { state: "disabled" },
      tickets: [...tickets.values()].map((ticket) => ({ ticketId: ticket.ticketId, state: ticket.state, routes: ticket.routes, error: ticket.error })) };
  }

  function requestRun(value: WorkerRunRequest) {
    const run = parseWorkerRun(value);
    const now = Date.now();
    expireTickets(now);

    const previous = tickets.get(run.ticketId);
    if (closing || run.deadlineAt <= now || run.deadlineAt > now + 300_000 || (!previous && tickets.size >= 32)) {
      throw new Error("Worker is stopping, ticket deadline expired, or ticket capacity reached");
    }

    if (previous) {
      return { ticketId: previous.ticketId, state: previous.state };
    }

    tickets.set(run.ticketId, { ...run, controller: new AbortController(), state: "queued", routes: [], error: null });
    kick();
    return { ticketId: run.ticketId, state: "queued" };
  }

  function expireTickets(now: number) {
    for (const [id, ticket] of tickets) {
      if (ticket.state === "queued" && ticket.deadlineAt <= now) {
        ticket.state = "complete";
        ticket.error = "deadline-expired";
      }

      if ((ticket.state === "complete" || ticket.state === "cancelled") && ticket.deadlineAt + 60_000 < now) {
        tickets.delete(id);
      }
    }
  }

  function cancelTicket(ticket: RunTicket) {
    if (ticket.state !== "queued" && ticket.state !== "running") {
      return;
    }

    ticket.state = "cancelled";
    ticket.controller.abort(new Error("Foreground ticket cancelled; durable retries remain enabled"));
  }

  function cancel(ticketId: string) {
    const id = parseUuid(ticketId);
    expireTickets(Date.now());

    const ticket = tickets.get(id);
    if (ticket) cancelTicket(ticket);

    return { ticketId, cancelled: ticket?.state === "cancelled" };
  }

  function requestWake() {
    if (closing) {
      return { coalesced: true };
    }

    backgroundRequested = { ...backgroundRequested, kind: "full" };
    kick();
    return { coalesced: true };
  }

  function kick() {
    if (!draining && !closing) {
      // Observe rejection once per flight, even if many interval callbacks join it.
      draining = Promise.resolve().then(drain).catch(fatalStop).finally(() => {
        draining = undefined;
        if (!closing && ([...tickets.values()].some((entry) => entry.state === "queued") || backgroundRequested || observationRequested)) {
          kick();
        }
      });
    }
  }

  async function drain() {
    let preferTicket = true;
    while (!closing) {
      if (observationRequested) {
        observationRequested = false;
        await observeSchedule();

        if (closing) return;
      }

      // Alternate when both kinds of work stay ready.
      const ticket: RunTicket | undefined = !backgroundRequested || preferTicket
        ? [...tickets.values()].find((entry) => entry.state === "queued")
        : undefined;
      if (!ticket && !backgroundRequested) {
        return;
      }

      // Consume this wake before admission. Wakes received during the pass coalesce.
      preferTicket = !ticket;
      const background = ticket ? undefined : backgroundRequested;
      if (!ticket) backgroundRequested = undefined;

      // Ticket status can become terminal before cancellation or failure
      // bookkeeping settles. Ticks must still observe that foreground flight.
      servingTicket = !!ticket;
      try {
        await runPass(ticket, background);
      } catch {
        // A status poll during a held admission must not decide its outcome.
        const failedAt = Date.now();
        expireTickets(failedAt);
        if (ticket && (ticket.state === "queued" || ticket.state === "running")) {
          ticket.state = "complete";
          ticket.error ??= "worker-pass-failed";
        }

        // Failure persistence belongs to the drain. If it fails too, stop the worker.
        await store.recordWorkerRun(failedAt, "worker-pass-failed");
        if (!ticket) lastBackgroundPass = monotonicNow();
      } finally {
        servingTicket = false;
      }

      expireTickets(Date.now());
    }
  }

  function deferRetry(routeId: string, work: string) {
    // A local admission failure cannot establish a durable peer outcome.
    failedAttempts.set(routeId, { work, until: monotonicNow() + SYNC_DEFAULTS.retryMinMs });
  }

  function passOrder(ledger: SyncLedger, ticket: RunTicket | undefined, background: BackgroundRequest | undefined) {
    if (ticket?.routeIds) return ticket.routeIds;

    const ids = Object.values(ledger.routes)
      .filter(route => route.state === "active" || route.state === "reconnecting")
      .map(route => route.id);

    if (!background) return ids;

    // A peer's retry can fall inside an interrupted route's delay. Keep
    // that route's turn until a scan can actually start its read.
    const now = Date.now();
    const resume = [...interruptedRoutes].find(id => background.kind === "full" || !isDeferred(ledger, id, now));
    const first = resume ?? nextBackgroundRoute;
    const start = first ? ids.indexOf(first) : 0;
    return start > 0 ? ids.slice(start).concat(ids.slice(0, start)) : ids;
  }

  async function runPass(ticket: RunTicket | undefined, background: BackgroundRequest | undefined) {
    const ledger = await assertManagedLifecycle(home).catch(error => {
      for (const [id, work] of background?.workByRoute ?? []) deferRetry(id, work);

      throw error;
    });

    if (closing || (ticket && ticket.state !== "queued")) {
      return;
    }

    if (!ledger || ledger.storageIncarnation !== record?.storageIncarnation || (ledger.runtime?.revision ?? 0) !== record?.configRevision) {
      requestClose();
      return;
    }

    if (ticket && ticket.deadlineAt <= Date.now()) {
      ticket.state = "complete";
      ticket.error = "deadline-expired";
      return;
    }

    const config = ledger.runtime?.config ?? defaultRuntimeConfig();
    if (ledger.worker.retryPaused || !ticket && !ledger.worker.enabled) {
      if (ticket) {
        ticket.state = "complete";
        ticket.error = ledger.worker.retryPaused ? "retries-paused" : "worker-disabled";
      }

      return;
    }

    if (ticket) {
      ticket.state = "running";
    } else {
      pruneSchedulingHints(ledger);
    }

    const deadlineAt = Math.min(ticket?.deadlineAt ?? Date.now() + config.timings.passMs, Date.now() + config.timings.passMs);
    let backgroundError: string | null = null;
    let routeReads = 0;

    function recordFailure(routeId: string, observed: SyncLedger, observedAt: number, readStartedAt = observedAt) {
      if (closing || ticket?.controller.signal.aborted) return;

      const failedAt = Date.now();
      const reason = failedAt >= deadlineAt ? "deadline-expired" : "worker-pass-failed";
      if (ticket) {
        ticket.error ??= reason;
        return;
      }

      backgroundError ??= reason;
      deferRetry(routeId, retryWorkKey(observed, routeId, observedAt));

      // Even a blocked peer's read can leave too little time to finish this
      // route. Give it a full first turn unless it used a whole pass itself.
      if (routeReads > 1 && failedAt >= deadlineAt && failedAt - readStartedAt < config.timings.passMs) {
        interruptedRoutes.add(routeId);
      }
    }

    const routeIds = passOrder(ledger, ticket, background);
    options.testHooks?.onEvent?.({ type: "pass", processId: ownership.owner.token });
    for (const [index, routeId] of routeIds.entries()) {
      if (closing || ticket?.controller.signal.aborted) break;

      const beforeRead = Date.now();
      if (beforeRead >= deadlineAt) {
        if (index === 0) recordFailure(routeId, ledger, beforeRead);
        else if (ticket) ticket.error ??= "deadline-expired";
        else backgroundError ??= "deadline-expired";

        break;
      }

      // Skip unchanged failures before repeating a potentially slow read.
      // This hint can only defer work. Admission still needs a fresh snapshot.
      if (background?.kind === "retry" && isDeferred(ledger, routeId, beforeRead)) continue;

      if (background) {
        interruptedRoutes.delete(routeId);
        // A slow last route wraps to the start of the rotated scan.
        nextBackgroundRoute = routeIds[(index + 1) % routeIds.length];
      }

      routeReads++;
      const latest = await store.snapshot().catch(error => {
        recordFailure(routeId, ledger, beforeRead);
        throw error;
      });

      if (closing || ticket?.controller.signal.aborted) break;

      if (latest.storageIncarnation !== record?.storageIncarnation || (latest.runtime?.revision ?? 0) !== record?.configRevision) {
        requestClose();
        return;
      }

      const attemptedAt = Date.now();
      if (attemptedAt >= deadlineAt) {
        // Defer only the work seen before the read, never a concurrent change.
        recordFailure(routeId, ledger, beforeRead);
        break;
      }

      const route = latest.routes[routeId];
      if (!route || latest.worker.retryPaused || !ticket && !latest.worker.enabled || route.state !== "active" && route.state !== "reconnecting") {
        continue;
      }

      if (!isRouteDue(latest, route, attemptedAt)) continue;

      if (background?.kind === "retry" && isDeferred(latest, routeId, attemptedAt)) continue;

      // A scan can stop before it reaches a new route. Consume discovery
      // only when that revision actually gets a background attempt.
      if (!ticket && !latest.routeRetries[routeId]) attemptedRevisions.set(routeId, route.revision);

      try {
        const outcome = await runRoute(latest, routeId, ticket, deadlineAt, config.timings);
        if (outcome === "failed") recordFailure(routeId, latest, attemptedAt, beforeRead);
      } catch (error) {
        recordFailure(routeId, latest, attemptedAt, beforeRead);
        throw error;
      }
    }

    await store.recordWorkerRun(Date.now(), backgroundError ?? ticket?.error ?? null);
    if (!ticket) {
      // No foreground ticket can postpone periodic custody checks.
      lastBackgroundPass = monotonicNow();
    }

    if (ticket && ticket.state === "running") {
      ticket.state = "complete";
    }
  }

  async function runRoute(ledger: SyncLedger, routeId: string, ticket: RunTicket | undefined, deadlineAt: number,
    timings: SyncRuntimeConfig["timings"]) {
    const route = ledger.routes[routeId];
    const credentials = await resolveRuntimeCredentials(ledger.runtime?.config ?? defaultRuntimeConfig(), [route]);

    if (closing || ticket?.controller.signal.aborted) return "cancelled";
    if (Date.now() >= deadlineAt) return "failed";

    if (credentials.unavailableRouteIds.includes(routeId)) {
      await store.recordRouteRun(routeAuthorization(route), "runtime-credential-unavailable", true);
      attemptedRevisions.delete(routeId);
      failedAttempts.delete(routeId);
      if (ticket) ticket.error ??= "runtime-credential-unavailable";

      return "recorded";
    }

    const controller = new AbortController();
    const abortRoute = () => controller.abort(new Error("Worker route attempt cancelled"));
    stopController.signal.addEventListener("abort", abortRoute, { once: true });
    ticket?.controller.signal.addEventListener("abort", abortRoute, { once: true });
    if (stopController.signal.aborted || ticket?.controller.signal.aborted) {
      abortRoute();
    }

    let recorded = false;
    const signal = controller.signal;
    const done = reconcileSyncRoutes({ store, peerId: ledger.inboxId, credentials, routeIds: [routeId], signal, deadlineAt,
      deadlineMs: timings.passMs, requestMs: Math.min(ticket?.requestMs ?? timings.requestMs, Math.max(1, deadlineAt - Date.now())),
      retryMinMs: 1000, retryMaxMs: 300_000, maxAttempts: 20 }).then(async (result) => {
      ticket?.routes.push(...result.routes);
      const routeResult = result.routes[0];
      if (routeResult && routeResult.status !== "aborted" && !signal.aborted) {
        await store.recordRouteRun(routeAuthorization(route), routeResult.lastError, routeResult.status === "blocked");
        attemptedRevisions.delete(routeId);
        failedAttempts.delete(routeId);
        recorded = true;
      }
    });

    current = { routeId, controller, done };
    try {
      await done;
    } catch {
      if (signal.aborted && ticket) ticket.error ??= "cancelled";
    } finally {
      stopController.signal.removeEventListener("abort", abortRoute);
      ticket?.controller.signal.removeEventListener("abort", abortRoute);
      current = undefined;
    }

    if (signal.aborted) return "cancelled";

    return recorded ? "recorded" : "failed";
  }

  function pruneSchedulingHints(ledger: SyncLedger) {
    for (const id of interruptedRoutes) {
      const route = ledger.routes[id];
      if (!route || (route.state !== "active" && route.state !== "reconnecting")) interruptedRoutes.delete(id);
    }

    const now = monotonicNow();
    for (const [id, failure] of failedAttempts) {
      if (now >= failure.until || !ledger.routes[id]) failedAttempts.delete(id);
    }

    for (const [id, revision] of attemptedRevisions) {
      const route = ledger.routes[id];
      if (!route || route.revision !== revision || ledger.routeRetries[id] || (route.state !== "active" && route.state !== "reconnecting")) {
        attemptedRevisions.delete(id);
      }
    }
  }

  function isDeferred(ledger: SyncLedger, routeId: string, now: number) {
    const failure = failedAttempts.get(routeId);
    return !!failure && monotonicNow() < failure.until && failure.work === retryWorkKey(ledger, routeId, now);
  }

  async function observeSchedule() {
    try {
      const ledger = await store.snapshot("schedule");
      if (closing) {
        return;
      }

      if (ledger.storageIncarnation !== record?.storageIncarnation || (ledger.runtime?.revision ?? 0) !== record?.configRevision) {
        requestClose();
        return;
      }

      if (options.temporary || !ledger.worker.enabled || ledger.worker.retryPaused) {
        return;
      }

      const reconcileMs = ledger.runtime?.config.timings.reconcileMs ?? defaultRuntimeConfig().timings.reconcileMs;
      const now = Date.now();
      pruneSchedulingHints(ledger);
      const workByRoute = new Map<string, string>();
      for (const route of Object.values(ledger.routes)) {
        if (route.state !== "active" && route.state !== "reconnecting") continue;

        const id = route.id;
        const discovered = !ledger.routeRetries[id] && attemptedRevisions.get(id) !== route.revision;
        if (!discovered && !isWorkerRetryDue(ledger, id, now)) continue;

        const work = retryWorkKey(ledger, id, now);
        if (failedAttempts.get(id)?.work !== work) workByRoute.set(id, work);
      }

      const periodic = monotonicNow() - lastBackgroundPass >= reconcileMs;
      if (periodic || backgroundRequested || workByRoute.size) {
        backgroundRequested = { kind: periodic || backgroundRequested?.kind === "full" ? "full" : "retry", workByRoute };
      }
    } catch {
      // An unsafe snapshot must close the worker without writing failure bookkeeping.
      fatalStop();
    }
  }

  function observeClocks() {
    const wall = wallNow();
    const monotonic = monotonicNow();
    const gap = wall - lastWall > 2000 || monotonic - lastMonotonic > 2000 || Math.abs(wall - lastWall - (monotonic - lastMonotonic)) > 1000;
    lastWall = wall;
    lastMonotonic = monotonic;
    if (gap && !options.temporary) {
      options.testHooks?.onEvent?.({ type: "gap", processId: ownership.owner.token });
      backgroundRequested = { ...backgroundRequested, kind: "full" };
    }
  }

  function tick() {
    if (closing) {
      return Promise.resolve();
    }

    try {
      observeClocks();
    } catch {
      fatalStop();
      return draining ?? Promise.resolve();
    }

    // Even successive single-ticket drains can occupy every tick. Retain one
    // observation after foreground work without chaining reads on an idle flight.
    if (!draining || servingTicket || [...tickets.values()].some(ticket => ticket.state === "queued")) {
      observationRequested = true;
    }

    if (backgroundRequested || observationRequested) {
      kick();
    }

    return draining ?? Promise.resolve();
  }

  async function quiesce(routeId?: string) {
    const active = current;
    if (active && (routeId === undefined || active.routeId === routeId)) {
      active.controller.abort(new Error("Local route admission was fenced"));
      let timeout: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([active.done.catch(() => {}), new Promise<never>((_, reject) => {
          timeout = setTimeout(() => reject(new Error("Route did not quiesce within request bound")), 6000);
        })]);
      } finally {
        if (timeout) clearTimeout(timeout);
      }
    }

    if (routeId) {
      await store.quiesceRoute(routeId);
      ingestion?.invalidateRoute(routeId);
    }

    return { quiesced: true };
  }

  function close(): Promise<void> {
    return closing ??= (async () => {
      if (timer) {
        clearInterval(timer);
      }

      expireTickets(Date.now());
      stopController.abort(new Error("Worker stopping"));
      for (const ticket of tickets.values()) {
        cancelTicket(ticket);
      }

      const failures: unknown[] = [];
      const listeners = await Promise.allSettled([
        (async () => { await ingestion?.close(); })().catch((error: unknown) => { fatalStop(); throw error; }),
        (async () => { control.closeAllConnections(); })().catch((error: unknown) => { fatalStop(); throw error; }),
        (async () => {
          if (control.listening) {
            await new Promise<void>((resolve, reject) => control.close((error) => error ? reject(error) : resolve()));
          }
        })().catch((error: unknown) => { fatalStop(); throw error; }),
      ]);
      for (const result of listeners) {
        if (result.status === "rejected") failures.push(result.reason);
      }

      try {
        await draining;
      } catch (error) {
        failures.push(error);
        fatalStop();
      }

      store.clearScheduleSnapshot();

      // Failed listener/drain cleanup cannot prove that replication has stopped.
      // Retain ownership evidence rather than allowing another worker to act.
      let releaseAttempted = false;
      if (!failures.length) {
        try {
          if (record && (await readWorkerRecordOffline(home))?.processId === record.processId) {
            await rm(paths.record);
          }

          releaseAttempted = true;
          await ownership.release();
        } catch (error) {
          failures.push(error);
          fatalStop();
        }
      }

      if (!releaseAttempted) {
        try {
          await ownership.closeHandles();
        } catch (error) {
          failures.push(error);
          fatalStop();
        }
      }

      process.off("SIGTERM", onSignal);
      process.off("SIGINT", onSignal);
      try {
        options.testHooks?.onEvent?.({ type: "closed", processId: ownership.owner.token });
      } catch (error) {
        failures.push(error);
        fatalStop();
      }

      if (failures.length === 1) {
        throw failures[0];
      }

      if (failures.length) {
        throw new AggregateError(failures, "Worker cleanup failed");
      }
    })();
  }

  async function handleControl(request: http.IncomingMessage, response: http.ServerResponse) {
    try {
      if (request.method !== "POST" || request.url !== "/control" || request.headers.host !== new URL(controlOrigin).host || request.headers.origin ||
          !matchesWorkerToken(typeof request.headers["x-html-inbox-worker"] === "string" ? request.headers["x-html-inbox-worker"] : undefined, controlToken) ||
          request.headers["transfer-encoding"] || request.headers["content-encoding"] || Number(request.headers["content-length"]) > 8192) {
        response.writeHead(403).end();
        return;
      }

      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of request) {
        const bytes = Buffer.from(chunk);
        size += bytes.length;
        if (size > 8192) {
          throw new Error("Control body exceeds limit");
        }

        chunks.push(bytes);
      }

      const command = parseObject(JSON.parse(Buffer.concat(chunks).toString("utf8")), "worker control command");
      assertExactKeys(command, ["processId", "inboxId", "storageIncarnation", "operation", "argument"]);
      if (!record || command.processId !== record.processId || command.inboxId !== record.inboxId || command.storageIncarnation !== record.storageIncarnation) {
        response.writeHead(409).end();
        return;
      }

      await assertManagedLifecycle(home);
      let result: unknown;
      switch (command.operation) {
        case "status": result = status(); break;
        case "run": result = requestRun(parseWorkerRun(command.argument)); break;
        case "wake": result = requestWake(); break;
        case "cancel": result = cancel(parseUuid(command.argument)); break;
        case "quiesce": result = await quiesce(command.argument === null ? undefined : parseUuid(command.argument)); break;
        case "stop": result = { stopping: true }; break;
        default: throw new Error("Unsupported worker control operation");
      }

      if (command.operation === "stop") {
        response.once("finish", requestClose);
      }

      response.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" }).end(JSON.stringify(result));
    } catch {
      response.writeHead(409).end(JSON.stringify({ error: "worker-control-rejected" }));
    }
  }
}
