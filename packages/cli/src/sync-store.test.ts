import assert from "node:assert/strict";
import { randomUUID, generateKeyPairSync } from "node:crypto";
import { chmod, cp, lstat, mkdir, mkdtemp, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import platformTest, { type TestContext } from "node:test";
import { LocalDocumentBackend } from "./backend";
import { formatDocumentTable } from "./cli-display";
import { parseDocumentMetadata, type PublishInput } from "./documents";
import { inspectInboxHome } from "./inbox-home";
import * as validation from "./html-validation";
import { LocalDocumentSource } from "./local-document-source";
import { exportStaticSnapshot } from "./static-export";
import { createOneShotStorageFault, type StorageEvent } from "./sync-files";
import { outboxKey, parseLedger, receiptKey, type DurableReceipt } from "./sync-ledger";
import { isOvertakenReceipt } from "./sync-ledger-policy";
import { MANIFEST_DOMAIN, SYNC_LIMITS, canonicalKey, inventoryDigest, metadataEncoding, parseOriginState, parseRoute, sha256, signOriginState, stateEncoding, stateFingerprint, verifyOriginState,
  type CompleteInventory, type OriginState, type RouteAuthorization, type SyncRoute } from "./sync-model";
import { MANAGED_FORMAT_BARRIER, ManagedSyncStore, toOriginState } from "./sync-store";
import { renderDocumentShell, renderIndex } from "./viewer-render";

// Managed durability requires POSIX directory fsync; Windows opt-in rejection has its own active regression.
const test = process.platform === "win32" ? platformTest.skip : platformTest;

const input: PublishInput = { originalBytes: Buffer.from("\ufeff<!doctype html>\r\n<html><body>owned π</body></html>\r\n"), title: "  Exact title  ", type: "report", sourceFileName: "original.html" };

async function temporaryHome(t: TestContext) {
  const parent = await mkdtemp(path.join(tmpdir(), "html-inbox-storage-"));
  t.after(() => rm(parent, { recursive: true, force: true }));
  return path.join(parent, "inbox");
}

async function enrolled(t: TestContext) {
  const home = await temporaryHome(t);
  const store = new ManagedSyncStore(home);
  await store.enroll();
  return { home, store };
}

async function routeBetween(source: ManagedSyncStore, destination: ManagedSyncStore, options: Partial<SyncRoute> = {}) {
  const a = await source.snapshot();
  const b = await destination.snapshot();
  const owner = a.originKeys.find((grant) => grant.inboxId === a.inboxId);
  assert.ok(owner);
  const route: SyncRoute = { id: randomUUID(), revision: 1, direction: "inbound", peerId: randomUUID(), peerUrl: "https://peer.test/", sourceInboxId: a.inboxId, destinationInboxId: b.inboxId,
    localInboxName: "synthetic", readerAudience: "synthetic local reader", allowedOrigins: [{ ...owner }], credentialRef: "synthetic_credential", tlsTrustRef: "synthetic_ca", state: "active", lastError: null, ...options };
  await destination.configureRoute(route);
  if (route.direction === "inbound" && route.allowedOrigins.every((grant) => grant.inboxId === route.sourceInboxId || grant.completeHistory)) {
    const states = Object.values(a.records).filter((state) => route.allowedOrigins.some((grant) => grant.inboxId === state.originInboxId)).map(toOriginState);
    const evidence = { ...completion(route, states), generation: 0 };
    await destination.completeInventory(authorization(route), evidence, states, evidence.nonce);
  }

  return { route, auth: authorization(route) };
}

function authorization(route: SyncRoute): RouteAuthorization {
  return { routeId: route.id, revision: route.revision, peerId: route.peerId, sourceInboxId: route.sourceInboxId, destinationInboxId: route.destinationInboxId };
}

async function stateFor(store: ManagedSyncStore, documentId: string): Promise<OriginState> {
  const ledger = await store.snapshot();
  const record = ledger.records[canonicalKey(ledger.inboxId, documentId)];
  assert.ok(record);
  return parseOriginState({ originInboxId: record.originInboxId, originDocumentId: record.originDocumentId, historyEpoch: record.historyEpoch, version: record.version,
    state: record.state, metadata: record.metadata, sha256: record.sha256, byteLength: record.byteLength, metadataSha256: record.metadataSha256, signature: record.signature });
}

function completion(route: SyncRoute, states: OriginState[], nonce = "fresh_nonce"): CompleteInventory {
  return { protocolVersion: 1, domain: MANIFEST_DOMAIN, peerId: route.peerId, routeId: route.id, revision: route.revision,
    scope: route.allowedOrigins.map((grant) => ({ inboxId: grant.inboxId, historyEpoch: grant.historyEpoch })), generation: 20, count: states.length, descriptorDigest: inventoryDigest(states), nonce };
}

test("enrollment evacuates before enumeration, preserves legacy case and exact original bytes, and blocks prepared old writers", async (t) => {
  const home = await temporaryHome(t);
  const first = new LocalDocumentBackend(home, () => {}, () => "Case_ID");
  const firstMetadata = await first.publish(input);
  const firstEntry = await lstat(path.join(home, "documents", "Case_ID"));
  const caseAlias = await lstat(path.join(home, "documents", "case_ID")).catch((error: unknown) => {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return undefined;

    throw error;
  });
  if (caseAlias) {
    assert.equal(caseAlias.dev, firstEntry.dev);
    assert.equal(caseAlias.ino, firstEntry.ino);
  }

  // Legacy directory names can alias by case; managed canonical identities must remain distinct.
  const secondId = caseAlias ? "Other_ID" : "case_ID";
  const second = new LocalDocumentBackend(home, () => {}, () => secondId);
  await second.publish(input);
  const oldStaging = path.join(home, "documents", ".staging", "late");
  await mkdir(oldStaging);
  await writeFile(path.join(oldStaging, "index.html"), input.originalBytes);
  const store = new ManagedSyncStore(home, { testHooks: { async onEvent(event) {
    if (event === "migration-enumeration") {
      assert.equal((await lstat(path.join(home, "documents"))).isFile(), true);
      assert.equal(await readFile(path.join(home, "documents"), "utf8"), MANAGED_FORMAT_BARRIER);
    }
  } } });
  await store.enroll();
  await assert.rejects(rename(oldStaging, path.join(home, "documents", "late")), /ENOTDIR|ENOENT/);
  const ledger = await store.snapshot();
  assert.equal(Object.keys(ledger.records).length, 2);
  assert.equal(store.counters.hashPasses, 2);
  assert.deepEqual(ledger.records[canonicalKey(ledger.inboxId, "Case_ID")].metadata, firstMetadata);
  assert.equal(ledger.records[canonicalKey(ledger.inboxId, "Case_ID")].sha256, sha256(input.originalBytes));
  assert.deepEqual((await first.getDocument("Case_ID"))?.originalBytes, input.originalBytes);
  assert.deepEqual((await inspectInboxHome(home)).instanceId, ledger.inboxId);
  await store.enroll();
  assert.equal(Object.keys((await store.snapshot()).records).length, 2);
});

test("managed canonical identities preserve case-only document IDs on every supported filesystem", async (t) => {
  const { store } = await enrolled(t);
  const secondBytes = Buffer.from("<!doctype html><html><body>different case identity</body></html>");
  const first = await store.publish(input, "Case_ID");
  const second = await store.publish({ ...input, originalBytes: secondBytes }, "case_ID");
  const ledger = await store.snapshot();

  assert.equal(Object.keys(ledger.records).length, 2);
  assert.notEqual(canonicalKey(ledger.inboxId, "Case_ID"), canonicalKey(ledger.inboxId, "case_ID"));
  assert.equal(ledger.records[canonicalKey(ledger.inboxId, "Case_ID")].sha256, sha256(input.originalBytes));
  assert.equal(ledger.records[canonicalKey(ledger.inboxId, "case_ID")].sha256, sha256(secondBytes));
  assert.deepEqual((await store.getDocument(first.id))?.originalBytes, input.originalBytes);
  assert.deepEqual((await store.getDocument(second.id))?.originalBytes, secondBytes);
});

test("a pending offer rechecks the selected fingerprint and route against the current store", async (t) => {
  const a = await enrolled(t);
  const b = await enrolled(t);
  const link = await routeBetween(a.store, b.store);
  await configureReadyOutbound(a.store, { ...link.route, direction: "outbound" });
  for (const id of ["last", "first", "middle"]) {
    await a.store.publish(input, id);
  }

  const cut = await a.store.inventory(link.auth);
  assert.deepEqual(cut.states.map(state => state.originDocumentId), ["first", "last", "middle"]);
  for (const state of cut.states) {
    const key = canonicalKey(state.originInboxId, state.originDocumentId);
    assert.deepEqual(await a.store.pendingOffer(link.auth, key, stateFingerprint(state)), state);
  }

  const original = cut.states[0];
  const key = canonicalKey(original.originInboxId, original.originDocumentId);
  const writer = new ManagedSyncStore(a.home);
  await writer.deleteDocument(original.originDocumentId);
  assert.equal(await a.store.pendingOffer(link.auth, key, stateFingerprint(original)), null);

  const deleted = await stateFor(writer, original.originDocumentId);
  assert.equal(deleted.state, "deleted");
  assert.deepEqual(await a.store.pendingOffer(link.auth, key, stateFingerprint(deleted)), deleted);
  await writer.revokeRoute(link.route.id, link.route.revision);
  await assert.rejects(a.store.pendingOffer(link.auth, key, stateFingerprint(deleted)), /Revoked/);
});

test("managed publication owns caller bytes before its first await and queues creation/deletion atomically", async (t) => {
  const a = await enrolled(t);
  const b = await enrolled(t);
  const link = await routeBetween(a.store, b.store);
  await configureReadyOutbound(a.store, { ...link.route, direction: "outbound" });
  const mutable = Buffer.from(input.originalBytes);
  const publication = a.store.publish({ ...input, originalBytes: mutable }, "owned");
  mutable.fill(120);
  const metadata = await publication;
  assert.deepEqual((await a.store.getDocument(metadata.id))?.originalBytes, input.originalBytes);
  let ledger = await a.store.snapshot();
  const key = canonicalKey(ledger.inboxId, "owned");
  assert.equal(ledger.records[key].sha256, sha256(input.originalBytes));
  assert.equal(ledger.outbox[outboxKey(link.route.id, 1, key)].fingerprint, stateFingerprint(ledger.records[key]));
  assert.equal(a.store.counters.hashPasses, 1);
  const deletion = await a.store.deleteDocument(metadata.id);
  assert.equal(deletion?.reclaimedBytes, 0);
  ledger = await a.store.snapshot();
  assert.equal(ledger.records[key].state, "deleted");
  assert.equal(ledger.outbox[outboxKey(link.route.id, 1, key)].fingerprint, stateFingerprint(ledger.records[key]));
  assert.ok(ledger.records[key].bodyFile);
  await assert.rejects(a.store.publish(input, "owned"), /identity already exists/);
});

test("ledger checks history and full completion independently when they share an inventory key", async (t) => {
  const source = await enrolled(t);
  const destination = await enrolled(t);
  const { route, auth } = await routeBetween(source.store, destination.store);
  const key = outboxKey(route.id, route.revision, "inventory");
  const initial = (await destination.store.snapshot()).historyCheckpoints[key];
  assert.equal(await destination.store.completeReconciliation(auth, initial, []), true);

  const newer = completion(route, []);
  await destination.store.completeInventory(auth, newer, [], newer.nonce);
  const ledger = await destination.store.snapshot();
  assert.deepEqual(ledger.checkpoints[key], initial);
  assert.deepEqual(ledger.historyCheckpoints[key], newer);

  const wrongRoute = { ...newer, routeId: randomUUID() };
  const wrongRevision = { ...initial, revision: route.revision + 1 };
  assert.throws(() => parseLedger({ ...ledger, historyCheckpoints: { [key]: wrongRoute } }), /checkpoint binding conflict/);
  assert.throws(() => parseLedger({ ...ledger, checkpoints: { [key]: wrongRevision } }), /checkpoint binding conflict/);
});

test("ledger requires runtime and publication intents together even when runtime is null", async (t) => {
  const { store } = await enrolled(t);
  const target = { peerId: randomUUID(), destinationInboxId: randomUUID() };
  await store.publishWithIntent(input, target, "targeted");
  const { runtime, publicationIntents, ...rest } = await store.snapshot();
  const key = canonicalKey(rest.inboxId, "targeted");
  assert.equal(runtime, null);
  assert.deepEqual(publicationIntents[key], target);

  const invalidIntents = { [key]: "invalid" };
  assert.throws(() => parseLedger({ ...rest, runtime, publicationIntents: invalidIntents }), /Invalid intended target/);
  assert.throws(() => parseLedger({ ...rest, publicationIntents: invalidIntents }), /missing schema fields/);
  assert.throws(() => parseLedger({ ...rest, publicationIntents }), /missing schema fields/);
  assert.throws(() => parseLedger({ ...rest, runtime }), /missing schema fields/);
});

test("legacy ledger checkpoints migrate to history only and absent worker fields receive defaults", async (t) => {
  const source = await enrolled(t);
  const destination = await enrolled(t);
  await routeBetween(source.store, destination.store);
  const ledger = await destination.store.snapshot();
  const { routeRetries, runtime, publicationIntents, historyCheckpoints, ...legacy } = ledger;

  assert.deepEqual(parseLedger({ ...legacy, checkpoints: historyCheckpoints }), ledger);
  assert.deepEqual(parseLedger({ ...legacy, historyCheckpoints }), ledger);
  assert.deepEqual(parseLedger({ ...legacy, historyCheckpoints, runtime, publicationIntents }), ledger);
});

test("strict descriptors bind exact metadata, epoch, byte length and domain-separated Ed25519 state", async (t) => {
  const a = await enrolled(t);
  await a.store.publish(input, "Report");
  const state = await stateFor(a.store, "Report");
  const ledger = await a.store.snapshot();
  verifyOriginState(state, ledger.originKeys[0].publicKey);
  assert.equal(metadataEncoding(state.metadata), JSON.stringify([1, "Report", input.title, input.type, state.metadata.createdAt, input.sourceFileName]));
  assert.ok(stateEncoding(state).toString().startsWith('["html-inbox/sync/v1/origin-state",1,'));
  assert.throws(() => parseOriginState({ ...state, metadata: { ...state.metadata, extra: true } }), /fields/);
  assert.throws(() => parseOriginState({ ...state, metadata: { ...state.metadata, title: "changed" } }), /fingerprint/);
  assert.throws(() => verifyOriginState({ ...state, version: state.version + 1 }, ledger.originKeys[0].publicKey), /signature/);
  assert.throws(() => parseOriginState({ ...state, bodyFile: "../../secret" }), /fields/);
  assert.throws(() => parseOriginState({ ...state, byteLength: SYNC_LIMITS.htmlBytes + 1 }), /integer/);
  const reversedMetadata = { sourceFileName: state.metadata.sourceFileName, createdAt: state.metadata.createdAt, type: state.metadata.type, title: state.metadata.title, id: state.metadata.id, schemaVersion: 1 };
  assert.deepEqual(parseOriginState({ ...state, metadata: reversedMetadata }), state);
});

test("same bare ID and hash from three origins stay distinct; duplicate memberships share one row", async (t) => {
  const a = await enrolled(t);
  const b = await enrolled(t);
  const c = await enrolled(t);
  await a.store.publish(input, "same");
  await b.store.publish(input, "same");
  await c.store.publish(input, "same");
  const ab = await routeBetween(a.store, b.store);
  const ab2 = await routeBetween(a.store, b.store);
  const cb = await routeBetween(c.store, b.store);
  const state = await stateFor(a.store, "same");
  const first = await b.store.apply(ab.auth, state, input.originalBytes);
  assert.equal(first.status, "committed");
  await b.store.apply(ab2.auth, state);
  await b.store.apply(cb.auth, await stateFor(c.store, "same"), input.originalBytes);
  const documents = await b.store.listDocuments();
  assert.equal(documents.length, 3);
  assert.equal(new Set(documents.map((metadata) => metadata.id)).size, 3);
  const imported = documents.find((metadata) => metadata.origin?.inboxId === state.originInboxId);
  assert.ok(imported?.origin);
  assert.equal(imported.origin.originalMetadata.id, "same");
  assert.notEqual(imported.id, "same");
  assert.deepEqual(parseDocumentMetadata(imported), imported);
  assert.equal((await b.store.snapshot()).records[canonicalKey(state.originInboxId, "same")].contributions.length, 2);
  await b.store.revokeRoute(ab.route.id, 1);
  assert.equal((await b.store.getDocumentMetadata(imported.id))?.origin?.detached, false);
  await b.store.revokeRoute(ab2.route.id, 1);
  assert.equal((await b.store.getDocumentMetadata(imported.id))?.origin?.detached, true);
});

test("five unchanged scans after restart open/hash/transfer zero HTML bytes; missing body never becomes a tombstone or loses historical receipt", async (t) => {
  const a = await enrolled(t);
  const b = await enrolled(t);
  await a.store.publish(input, "noop");
  const ab = await routeBetween(a.store, b.store);
  const state = await stateFor(a.store, "noop");
  await b.store.apply(ab.auth, state, input.originalBytes);
  const reader = new ManagedSyncStore(b.home);
  await reader.recover();
  for (let scan = 0; scan < 5; scan += 1) {
    await reader.listDocuments();
    const result = await reader.apply(ab.auth, state);
    assert.equal(result.status, "committed");
    assert.equal((await reader.holdings(ab.auth, [{ originInboxId: state.originInboxId, originDocumentId: "noop" }]))[0].available, true);
  }

  assert.equal(reader.counters.htmlOpens, 0);
  assert.equal(reader.counters.htmlBytes, 0);
  assert.equal(reader.counters.hashPasses, 0);
  assert.equal(reader.counters.bodyTransfers, 0);
  const ledger = await reader.snapshot();
  const filename = ledger.records[canonicalKey(state.originInboxId, "noop")].bodyFile;
  assert.ok(filename);
  await rm(path.join(b.home, "sync", "bodies", filename));
  const holding = (await reader.holdings(ab.auth, [{ originInboxId: state.originInboxId, originDocumentId: "noop" }]))[0];
  assert.equal(holding.available, false);
  assert.equal(holding.receipts.length, 1);
  assert.equal(holding.state?.state, "live");
  assert.equal((await reader.apply(ab.auth, state)).status, "needs-body");
  assert.equal((await reader.apply(ab.auth, state, input.originalBytes)).status, "committed");
});

test("suppression survives retries, detachment and authoritative deletion dominates every stale live contribution", async (t) => {
  const a = await enrolled(t);
  const b = await enrolled(t);
  await a.store.publish(input, "hidden");
  const ab = await routeBetween(a.store, b.store);
  const second = await routeBetween(a.store, b.store);
  const live = await stateFor(a.store, "hidden");
  await b.store.apply(ab.auth, live, input.originalBytes);
  await b.store.apply(second.auth, live);
  const localId = (await b.store.listDocuments())[0].id;
  assert.equal((await b.store.deleteDocument(localId))?.reclaimedBytes, 0);
  assert.equal((await b.store.apply(ab.auth, live)).status, "suppressed");
  assert.equal((await b.store.listDocuments()).length, 0);
  await b.store.revokeRoute(ab.route.id, 1);
  await a.store.deleteDocument("hidden");
  const tombstone = await stateFor(a.store, "hidden");
  assert.equal((await b.store.apply(second.auth, tombstone)).status, "deleted");
  assert.equal((await b.store.apply(second.auth, live, input.originalBytes)).status, "superseded");
  await b.store.setSuppressed(localId, false);
  assert.equal((await b.store.listDocuments()).length, 0);
  assert.equal((await b.store.snapshot()).records[canonicalKey(live.originInboxId, "hidden")].state, "deleted");
});

test("route revision revocation during private staging fences the final body/ledger commit", async (t) => {
  const a = await enrolled(t);
  const b = await enrolled(t);
  await a.store.publish(input, "late");
  const ab = await routeBetween(a.store, b.store);
  const state = await stateFor(a.store, "late");
  const receiver = new ManagedSyncStore(b.home, { testHooks: { async onEvent(event) {
    if (event === "body-flushed") {
      await b.store.revokeRoute(ab.route.id, 1);
    }
  } } });
  await assert.rejects(receiver.apply(ab.auth, state, input.originalBytes), /Revoked|stale/);
  assert.equal(Object.keys((await b.store.snapshot()).records).length, 0);
  assert.equal((await readdir(path.join(b.home, "sync", "bodies"))).length, 0);
});

test("fresh outbound revisions expose terminal inventory while reconnecting; inbound activation applies tombstones first", async (t) => {
  const a = await enrolled(t);
  const b = await enrolled(t);
  await a.store.publish(input, "deleted_offline");
  await a.store.publish(input, "retained");
  const ab = await routeBetween(a.store, b.store);
  await configureReadyOutbound(a.store, { ...ab.route, direction: "outbound" });
  const stale = await stateFor(a.store, "deleted_offline");
  await b.store.apply(ab.auth, stale, input.originalBytes);
  await b.store.apply(ab.auth, await stateFor(a.store, "retained"), input.originalBytes);
  await a.store.revokeRoute(ab.route.id, 1);
  await b.store.revokeRoute(ab.route.id, 1);
  await a.store.deleteDocument("deleted_offline");
  const outbound = await a.store.configureRoute({ ...ab.route, direction: "outbound", revision: 3 });
  const inbound = await b.store.configureRoute({ ...ab.route, revision: 3 });
  assert.equal(outbound.state, "reconnecting");
  assert.equal(inbound.state, "reconnecting");
  const cut = await a.store.inventory(authorization(outbound));
  assert.equal(cut.states.length, 2);
  assert.equal(cut.states.find((state) => state.originDocumentId === "deleted_offline")?.state, "deleted");
  await assert.rejects(a.store.pinOutgoing(authorization(outbound), stale.originInboxId, "retained"), /scope/);
  await assert.rejects(b.store.apply(authorization(inbound), stale), /terminal inventory/);
  const evidence = { ...completion(inbound, cut.states), generation: cut.generation };
  await assert.rejects(b.store.completeInventory(authorization(inbound), { ...evidence, count: 1 }, cut.states, evidence.nonce), /Incomplete/);
  await b.store.completeInventory(authorization(inbound), evidence, cut.states, evidence.nonce);
  const visible = await b.store.listDocuments();
  assert.equal(visible.length, 1);
  assert.equal(visible[0].origin?.documentId, "retained");
  assert.equal(visible[0].origin?.detached, false);
  assert.equal((await b.store.apply(authorization(inbound), stale)).status, "superseded");
});

test("relay signature trust and complete-history delegation are separate", async (t) => {
  const a = await enrolled(t);
  const b = await enrolled(t);
  const c = await enrolled(t);
  await a.store.publish(input, "relay");
  const ab = await routeBetween(a.store, b.store);
  const state = await stateFor(a.store, "relay");
  await b.store.apply(ab.auth, state, input.originalBytes);
  const bc = await routeBetween(b.store, c.store, { allowedOrigins: [{ ...(await a.store.snapshot()).originKeys[0], redistribute: true, completeHistory: false }] });
  await assert.rejects(c.store.apply(bc.auth, state, input.originalBytes), /terminal inventory/);
  await assert.rejects(c.store.completeInventory(bc.auth, completion(bc.route, [state]), [state], "fresh_nonce"), /delegation/);
  const forgedPair = generateKeyPairSync("ed25519");
  const forged = signOriginState({ ...state, state: "deleted", version: state.version + 1 }, forgedPair.privateKey.export({ type: "pkcs8", format: "pem" }).toString());
  await assert.rejects(c.store.apply(bc.auth, forged), /signature/);
});

test("stream installation verifies actual bounded chunks and retries never reread body", async (t) => {
  const a = await enrolled(t);
  const b = await enrolled(t);
  await a.store.publish(input, "stream");
  const ab = await routeBetween(a.store, b.store);
  const state = await stateFor(a.store, "stream");
  async function* chunks(bytes: Buffer) { yield bytes.subarray(0, 9); yield bytes.subarray(9); }
  const corrupt = Buffer.from(input.originalBytes);
  corrupt[corrupt.length - 1] ^= 1;
  await assert.rejects(b.store.applyStream(ab.auth, state, chunks(corrupt)), /digest/);
  assert.equal(Object.keys((await b.store.snapshot()).records).length, 0);
  assert.equal((await b.store.applyStream(ab.auth, state, chunks(input.originalBytes))).status, "committed");
  assert.equal(b.store.counters.hashPasses, 2);
  assert.equal(b.store.counters.bodyTransfers, 2);
  assert.equal(b.store.counters.htmlOpens, 0);
});

test("receipt persistence and sender retirement are atomic and repair recreates confirmed obligation", async (t) => {
  const a = await enrolled(t);
  const b = await enrolled(t);
  await a.store.publish(input, "ack");
  const ab = await routeBetween(a.store, b.store);
  await configureReadyOutbound(a.store, { ...ab.route, direction: "outbound" });
  const state = await stateFor(a.store, "ack");
  const received = await b.store.apply(ab.auth, state, input.originalBytes);
  assert.notEqual(received.status, "needs-body");
  if (received.status === "needs-body") return;
  const fault = createOneShotStorageFault("acknowledgements-committed");
  const sender = new ManagedSyncStore(a.home, { testHooks: fault.hooks });
  await assert.rejects(sender.acknowledge(ab.auth, received.receipt), /Injected/);
  const key = canonicalKey(state.originInboxId, "ack");
  let ledger = await a.store.snapshot();
  assert.equal(Object.values(ledger.receipts).length, 1);
  assert.equal(ledger.outbox[outboxKey(ab.route.id, 1, key)].disposition, "confirmed");
  await sender.acknowledge(ab.auth, received.receipt);
  ledger = await a.store.snapshot();
  assert.equal(ledger.outbox[outboxKey(ab.route.id, 1, key)].disposition, "confirmed");
  await sender.reconcileHoldings(ab.auth, [{ originInboxId: state.originInboxId, originDocumentId: "ack", fingerprint: stateFingerprint(state), available: false, storageIncarnation: received.receipt.storageIncarnation }]);
  assert.equal((await sender.snapshot()).outbox[outboxKey(ab.route.id, 1, key)].disposition, "pending");
  assert.deepEqual(fault.proof(), { event: "acknowledgements-committed", armed: false, hits: 1 });
});

async function acknowledgementFixture(t: TestContext, count = 2) {
  const source = await enrolled(t);
  const receiver = await enrolled(t);
  for (let index = 0; index < count; index += 1) {
    await source.store.publish({ ...input, title: `Receipt π ${index}` }, `ack-${index}`);
  }

  const link = await routeBetween(source.store, receiver.store);
  await configureReadyOutbound(source.store, { ...link.route, direction: "outbound" });
  const states = Object.values((await source.store.snapshot()).records).map(toOriginState);
  const receipts: DurableReceipt[] = [];
  for (const state of states) {
    const applied = await receiver.store.apply(link.auth, state, input.originalBytes);
    assert.ok("receipt" in applied);
    receipts.push(applied.receipt);
  }

  return { source, receiver, ...link, states, receipts };
}

test("acknowledgement batches replace once and exact retries preserve ledger bytes after restart", async (t) => {
  const f = await acknowledgementFixture(t);
  const before = f.source.store.counters.events["ledger-renamed"] ?? 0;
  const beforeBytes = f.source.store.counters.ledgerReplacementBytes;
  await f.source.store.acknowledgeBatch(f.auth, [...f.receipts, f.receipts[0]]);
  assert.equal((f.source.store.counters.events["ledger-renamed"] ?? 0) - before, 1);

  const ledgerPath = path.join(f.source.home, "sync", "ledger.json");
  const bytes = await readFile(ledgerPath);
  assert.match(bytes.toString("utf8"), /π.*\n$/);
  assert.equal(f.source.store.counters.ledgerReplacementBytes - beforeBytes, bytes.length);
  for (const state of f.states) {
    const status = await f.source.store.deliveryStatus(f.route.id, state.originInboxId, state.originDocumentId);
    assert.equal(status.status, "committed");
    assert.equal(status.isCommitted, true);
  }

  const restarted = new ManagedSyncStore(f.source.home);
  await restarted.acknowledgeBatch(f.auth, f.receipts);
  await restarted.acknowledge(f.auth, f.receipts[0]);
  await restarted.acknowledgeBatch(f.auth, Array(SYNC_LIMITS.manifestPage).fill(f.receipts[0]));
  assert.equal(restarted.counters.events["ledger-renamed"] ?? 0, 0);
  assert.equal(restarted.counters.ledgerReplacementBytes, 0);
  assert.deepEqual(await readFile(ledgerPath), bytes);

  const state = f.states[1];
  await restarted.reconcileHoldings(f.auth, [{ originInboxId: state.originInboxId, originDocumentId: state.originDocumentId,
    fingerprint: stateFingerprint(state), available: false, storageIncarnation: f.receipts[1].storageIncarnation }]);
  const repairsBefore = restarted.counters.events["ledger-renamed"] ?? 0;
  await restarted.acknowledgeBatch(f.auth, f.receipts);
  assert.equal((restarted.counters.events["ledger-renamed"] ?? 0) - repairsBefore, 1);
});

test("a receipt left pending by the old two-commit writer still needs one confirmation after restart", async (t) => {
  const f = await acknowledgementFixture(t, 1);
  const [receipt] = f.receipts;
  const { originInboxId, originDocumentId } = receipt.originState;
  const ledger = await f.source.store.snapshot();
  const key = outboxKey(f.route.id, f.route.revision, canonicalKey(originInboxId, originDocumentId));

  // Recreate the first durable cut of the old writer, before it retired the obligation.
  ledger.outbox[key].receiverStorageIncarnation = receipt.storageIncarnation;
  ledger.receipts[receiptKey(receipt)] = receipt;
  ledger.generation += 1;
  await writeFile(path.join(f.source.home, "sync", "ledger.json"), JSON.stringify(ledger));

  const restarted = new ManagedSyncStore(f.source.home);
  const status = () => restarted.deliveryStatus(f.route.id, originInboxId, originDocumentId);
  assert.equal((await status()).status, "pending");

  const before = restarted.counters.events["ledger-renamed"] ?? 0;
  await restarted.acknowledge(f.auth, receipt);
  assert.equal((await status()).isCommitted, true);
  assert.equal((restarted.counters.events["ledger-renamed"] ?? 0) - before, 1);

  await restarted.acknowledge(f.auth, receipt);
  assert.equal((restarted.counters.events["ledger-renamed"] ?? 0) - before, 1);
});

test("acknowledgement batches reject invalid bindings without partially retiring valid siblings", async (t) => {
  const f = await acknowledgementFixture(t);
  const receipt = f.receipts[1];
  const ledgerPath = path.join(f.source.home, "sync", "ledger.json");
  const bytes = await readFile(ledgerPath);
  async function rejectLast(value: unknown, reason: RegExp) {
    await assert.rejects(f.source.store.acknowledgeBatch(f.auth, [f.receipts[0], value]), reason);
    assert.deepEqual(await readFile(ledgerPath), bytes);
  }

  // These malformed receipts fail during parsing, before any sibling can be applied.
  await rejectLast({ ...receipt, fingerprint: "0".repeat(64) }, /Receipt state fingerprint conflict/);
  await rejectLast({ ...receipt, disposition: "deleted" }, /Receipt disposition conflicts/);
  await rejectLast({ ...receipt, disposition: "unknown" }, /Unsupported enum value/);

  // These parse successfully and fail under the lock after the first valid receipt.
  for (const binding of [{ routeId: randomUUID() }, { revision: receipt.revision + 1 },
    { receiverInboxId: randomUUID() }, { destinationInboxId: randomUUID() }]) {
    await rejectLast({ ...receipt, ...binding }, /Receipt receiver or route binding conflict/);
  }

  await rejectLast({ ...receipt, disposition: "superseded" }, /Superseded live state/);
  const state = receipt.originState;
  const forged = { ...state, signature: Buffer.alloc(64).toString("base64url") };
  await rejectLast({ ...receipt, originState: forged }, /Origin signature verification failed/);

  const privateKey = await readFile(path.join(f.source.home, "sync", `owner-${state.originInboxId}.pem`), "utf8");
  const deleted = signOriginState({ ...state, state: "deleted", version: state.version + 1 }, privateKey);
  await rejectLast({ ...receipt, originState: deleted, fingerprint: stateFingerprint(deleted), disposition: "deleted" },
    /does not acknowledge the current queued state/);

  for (const auth of [{ ...f.auth, routeId: randomUUID() }, { ...f.auth, revision: 2 }, { ...f.auth, peerId: randomUUID() },
    { ...f.auth, sourceInboxId: randomUUID() }, { ...f.auth, destinationInboxId: randomUUID() }]) {
    await assert.rejects(f.source.store.acknowledgeBatch(auth, f.receipts), /authorization/);
    assert.deepEqual(await readFile(ledgerPath), bytes);
  }

  // The malformed first member must not be parsed before the size check.
  const fullPage = Array.from({ length: SYNC_LIMITS.manifestPage }, () => receipt);
  for (const values of [null, [], [receipt, ...fullPage], [null, ...fullPage]]) {
    await assert.rejects(f.source.store.acknowledgeBatch(f.auth, values), /batch requires/);
    await assert.rejects(f.source.store.acknowledgeHoldings(f.auth, receipt.storageIncarnation, values), /batch requires/);
    assert.deepEqual(await readFile(ledgerPath), bytes);
  }

  await assert.rejects(f.source.store.acknowledgeBatch(f.auth, [receipt, { ...receipt, storageIncarnation: randomUUID() }]), /mixes receiver storage incarnations/);
  await assert.rejects(f.source.store.acknowledgeBatch(f.auth, [f.receipts[0], { ...receipt, storageIncarnation: randomUUID() }]), /mixes receiver storage incarnations/);
  await assert.rejects(f.source.store.acknowledgeBatch(f.auth, [receipt, { ...receipt, disposition: "suppressed" }]), /Conflicting receipts/);
  assert.deepEqual(await readFile(ledgerPath), bytes);
});

test("already-applied acknowledgements still reject stale authority, fingerprints and receiver incarnations", async (t) => {
  const f = await acknowledgementFixture(t);
  await f.source.store.acknowledgeBatch(f.auth, f.receipts);
  await f.source.store.deleteDocument(f.states[0].originDocumentId);
  await assert.rejects(f.source.store.acknowledge(f.auth, f.receipts[0]), /current queued state/);
  await f.source.store.reconcileHoldings(f.auth, [{ originInboxId: f.states[1].originInboxId, originDocumentId: f.states[1].originDocumentId,
    fingerprint: stateFingerprint(f.states[1]), available: false, storageIncarnation: randomUUID() }]);
  await assert.rejects(f.source.store.acknowledge(f.auth, f.receipts[1]), /replaced receiver/);
  await f.source.store.revokeRoute(f.route.id, 1);
  await assert.rejects(f.source.store.acknowledgeBatch(f.auth, f.receipts), /authorization/);
});

test("exact acknowledgement replays revalidate the ownership anchor and reader identity before skipping replacement", async (t) => {
  const f = await acknowledgementFixture(t);
  await f.source.store.acknowledgeBatch(f.auth, f.receipts);

  const copyHome = path.join(path.dirname(f.source.home), "acknowledged-copy");
  await cp(f.source.home, copyHome, { recursive: true });
  const copiedLedgerPath = path.join(copyHome, "sync", "ledger.json");
  const copiedBytes = await readFile(copiedLedgerPath);
  await assert.rejects(new ManagedSyncStore(copyHome).acknowledgeBatch(f.auth, f.receipts), /ownership anchor changed \(home,/);
  assert.deepEqual(await readFile(copiedLedgerPath), copiedBytes);

  const ledgerPath = path.join(f.source.home, "sync", "ledger.json");
  const bytes = await readFile(ledgerPath);
  await writeFile(path.join(f.source.home, "instance-id"), randomUUID());
  await assert.rejects(f.source.store.acknowledgeBatch(f.auth, f.receipts), /Reader identity/);
  assert.deepEqual(await readFile(ledgerPath), bytes);
});

test("holdings acknowledgements skip receipts overtaken by a newer local deletion without hiding invalid members", async (t) => {
  const f = await acknowledgementFixture(t, 3);
  const members = f.states.map((requested, index) => ({ requested, receipt: f.receipts[index] }));
  const [current, overtaken, invalid] = members;
  const incarnation = current.receipt.storageIncarnation;
  const overtakenKey = canonicalKey(overtaken.requested.originInboxId, overtaken.requested.originDocumentId);
  await f.source.store.deleteDocument((await f.source.store.snapshot()).records[overtakenKey].localId);
  const ledgerPath = path.join(f.source.home, "sync", "ledger.json");
  const bytes = await readFile(ledgerPath);

  await assert.rejects(f.source.store.acknowledge(f.auth, overtaken.receipt), /current queued state/);
  await assert.rejects(f.source.store.acknowledgeBatch(f.auth, [current.receipt, overtaken.receipt]), /current queued state/);
  await assert.rejects(f.source.store.acknowledgeHoldings(f.auth, incarnation, [current, overtaken, { ...invalid, receipt: { ...invalid.receipt, routeId: randomUUID() } }]), /binding conflict/);
  await assert.rejects(f.source.store.acknowledgeHoldings(f.auth, incarnation, [overtaken, { ...overtaken, receipt: { ...overtaken.receipt, disposition: "suppressed" } }]), /Conflicting receipts/);
  await assert.rejects(f.source.store.acknowledgeHoldings(f.auth, incarnation, [current, { ...overtaken, receipt: { ...overtaken.receipt, storageIncarnation: randomUUID() } }]), /mixes receiver storage incarnations/);
  await assert.rejects(f.source.store.acknowledgeHoldings(f.auth, randomUUID(), [current, overtaken]), /requested state and receiver incarnation/);
  await assert.rejects(f.source.store.acknowledgeHoldings(f.auth, incarnation, [{ requested: current.requested, receipt: overtaken.receipt }]), /requested state and receiver incarnation/);

  // The signature is outside the fingerprint, so this still answers the requested state.
  const forgedState = { ...overtaken.receipt.originState, signature: Buffer.alloc(64).toString("base64url") };
  const forged = { ...overtaken, receipt: { ...overtaken.receipt, originState: forgedState } };
  await assert.rejects(f.source.store.acknowledgeHoldings(f.auth, incarnation, [current, forged]), /Origin signature verification failed/);
  assert.deepEqual(await readFile(ledgerPath), bytes);

  await f.source.store.acknowledgeHoldings(f.auth, incarnation, [overtaken]);
  assert.deepEqual(await readFile(ledgerPath), bytes);

  const before = f.source.store.counters.events["ledger-renamed"] ?? 0;
  await f.source.store.acknowledgeHoldings(f.auth, incarnation, [current, overtaken]);
  assert.equal((f.source.store.counters.events["ledger-renamed"] ?? 0) - before, 1);
  const ledger = await f.source.store.snapshot();
  assert.deepEqual(Object.values(ledger.receipts).map((receipt) => receipt.fingerprint), [current.receipt.fingerprint]);
  const entry = ledger.outbox[outboxKey(f.route.id, 1, overtakenKey)];
  assert.equal(entry.disposition, "pending");
  assert.equal(entry.fingerprint, stateFingerprint(ledger.records[overtakenKey]));
  assert.equal((await f.source.store.deliveryStatus(f.route.id, current.requested.originInboxId, current.requested.originDocumentId)).isCommitted, true);
  assert.equal((await f.source.store.deliveryStatus(f.route.id, overtaken.requested.originInboxId, overtaken.requested.originDocumentId)).isCommitted, false);

  const repeated = f.source.store.counters.events["ledger-renamed"] ?? 0;
  await f.source.store.acknowledgeHoldings(f.auth, incarnation, [current, overtaken]);
  assert.equal((f.source.store.counters.events["ledger-renamed"] ?? 0) - repeated, 0);
});

test("only a live receipt overtaken by a newer local tombstone of the same document counts as overtaken", async (t) => {
  const f = await acknowledgementFixture(t, 1);
  const ledger = await f.source.store.snapshot();
  const key = canonicalKey(f.states[0].originInboxId, f.states[0].originDocumentId);
  const record = ledger.records[key];
  const entry = ledger.outbox[outboxKey(f.route.id, 1, key)];
  const live = f.receipts[0];
  const deleted = { ...live, originState: { ...live.originState, state: "deleted" as const } };
  const newer = (state: "live" | "deleted", change: Partial<typeof record> = {}) => {
    const next = { ...record, version: record.version + 1, state, ...change };
    return { record: next, entry: { ...entry, disposition: "pending" as const, fingerprint: stateFingerprint(next) } };
  };

  const tombstone = newer("deleted");
  assert.equal(isOvertakenReceipt(live, tombstone.entry, tombstone.record), true);
  const revived = newer("live");
  assert.equal(isOvertakenReceipt(deleted, revived.entry, revived.record), false, "deletion is terminal");
  assert.equal(isOvertakenReceipt(live, revived.entry, revived.record), false);
  assert.equal(isOvertakenReceipt(deleted, tombstone.entry, tombstone.record), false);
  const sameVersion = newer("deleted", { version: record.version });
  assert.equal(isOvertakenReceipt(live, sameVersion.entry, sameVersion.record), false);
  const otherDescriptor = newer("deleted", { sha256: "0".repeat(64) });
  assert.equal(isOvertakenReceipt(live, otherDescriptor.entry, otherDescriptor.record), false);
  assert.equal(isOvertakenReceipt(live, { ...tombstone.entry, disposition: "retired" }, tombstone.record), false);
  assert.equal(isOvertakenReceipt(live, { ...tombstone.entry, fingerprint: live.fingerprint }, tombstone.record), false);
  assert.equal(isOvertakenReceipt(live, { ...tombstone.entry, receiverStorageIncarnation: randomUUID() }, tombstone.record), false);
  assert.equal(isOvertakenReceipt(live, undefined, tombstone.record), false);
});

test("a retired obligation cannot be revived by a receipt even with current route authority", async (t) => {
  const f = await acknowledgementFixture(t, 1);
  const ledger = await f.source.store.snapshot();
  const key = outboxKey(f.route.id, 1, canonicalKey(f.states[0].originInboxId, f.states[0].originDocumentId));
  ledger.outbox[key].disposition = "retired";
  const ledgerPath = path.join(f.source.home, "sync", "ledger.json");
  await writeFile(ledgerPath, JSON.stringify(ledger));
  const bytes = await readFile(ledgerPath);
  await assert.rejects(f.source.store.acknowledge(f.auth, f.receipts[0]), /current queued state/);
  assert.deepEqual(await readFile(ledgerPath), bytes);
});

for (const event of ["ledger-temp-written", "ledger-temp-fsynced", "ledger-renamed", "ledger-dir-fsynced"] satisfies StorageEvent[]) {
  test(`acknowledgement batch EIO at ${event} retains pending work or receipt-backed confirmation`, async (t) => {
    const f = await acknowledgementFixture(t);
    const injected = Object.assign(new Error(`Synthetic acknowledgement EIO`), { code: "EIO" });
    const fault = createOneShotStorageFault(event, () => { throw injected; });
    const writer = new ManagedSyncStore(f.source.home, { testHooks: fault.hooks });
    await writer.recover();
    const beforeBytes = writer.counters.ledgerReplacementBytes;
    await assert.rejects(writer.acknowledgeBatch(f.auth, f.receipts), (error: unknown) => error === injected);
    assert.deepEqual(fault.proof(), { event, armed: false, hits: 1 });

    const isCommitted = event === "ledger-renamed" || event === "ledger-dir-fsynced";
    const ledgerPath = path.join(f.source.home, "sync", "ledger.json");
    assert.equal(writer.counters.ledgerReplacementBytes - beforeBytes, isCommitted ? (await stat(ledgerPath)).size : 0);
    if (isCommitted) {
      await assert.rejects(f.source.store.acknowledgeBatch(f.auth, f.receipts), /uncertain/);
    }

    await writer.recover();
    const ledger = await writer.snapshot();
    assert.equal(Object.keys(ledger.receipts).length, isCommitted ? 2 : 0);
    for (const state of f.states) {
      const status = await writer.deliveryStatus(f.route.id, state.originInboxId, state.originDocumentId);
      assert.equal(status.status, isCommitted ? "committed" : "pending");
      assert.equal(status.isCommitted, isCommitted);
    }

    const before = writer.counters.events["ledger-renamed"] ?? 0;
    await writer.acknowledgeBatch(f.auth, f.receipts);
    assert.equal((writer.counters.events["ledger-renamed"] ?? 0) - before, isCommitted ? 0 : 1);
    assert.equal(writer.counters.ledgerReplacementBytes - beforeBytes, (await stat(ledgerPath)).size);
  });
}

for (const event of ["migration-intent", "migration-evacuated", "migration-barrier"] satisfies StorageEvent[]) {
  test(`migration fault at ${event} recovers repeatedly without enumerating a writable old path`, async (t) => {
    const home = await temporaryHome(t);
    await new LocalDocumentBackend(home, () => {}, () => "legacy").publish(input);
    const fault = createOneShotStorageFault(event);
    const store = new ManagedSyncStore(home, { testHooks: fault.hooks });
    await assert.rejects(store.enroll(), /Injected/);
    assert.equal(fault.proof().hits, 1);
    const recovered = new ManagedSyncStore(home);
    await recovered.recover();
    await recovered.recover();
    assert.equal((await recovered.listDocuments()).length, 1);
    assert.deepEqual((await recovered.getDocument("legacy"))?.originalBytes, input.originalBytes);
    assert.equal((await lstat(path.join(home, "documents"))).isFile(), true);
  });
}

test("unknown/corrupt legacy candidates block enrollment rather than disappearing from inventory", async (t) => {
  const home = await temporaryHome(t);
  await new LocalDocumentBackend(home, () => {}, () => "good").publish(input);
  await mkdir(path.join(home, "documents", "corrupt"));
  const store = new ManagedSyncStore(home);
  await assert.rejects(store.enroll(), /ENOENT/);
  assert.equal((await lstat(path.join(home, "documents"))).isFile(), true);
  await assert.rejects(store.snapshot(), /incomplete/);
  await assert.rejects(new LocalDocumentBackend(home).publish(input), /ENOENT/);
});

test("copy/move anchor mismatches fail closed; restore quarantines owner and communication, fresh fork retains detached origin identity", async (t) => {
  const a = await enrolled(t);
  await a.store.publish(input, "inherited");
  const original = await a.store.snapshot();
  const copyHome = path.join(path.dirname(a.home), "copy");
  await cp(a.home, copyHome, { recursive: true });
  const copied = new ManagedSyncStore(copyHome);
  await assert.rejects(copied.listDocuments(), /ownership anchor changed/);
  await assert.rejects(copied.publish(input), /ownership anchor changed/);
  await copied.quarantineRestore();
  let ledger = await copied.snapshot();
  assert.notEqual(ledger.storageIncarnation, original.storageIncarnation);
  assert.equal(ledger.worker.ownerQuarantined, true);
  await assert.rejects(copied.publish(input), /quarantine/);
  assert.equal(Object.keys(ledger.receipts).length, 0);
  const fork = await copied.fork();
  assert.notEqual(fork.inboxId, original.inboxId);
  const inherited = (await copied.listDocuments())[0];
  assert.equal(inherited.origin?.inboxId, original.inboxId);
  assert.equal(inherited.origin?.detached, true);
  await assert.rejects(stat(path.join(copyHome, "sync", `owner-${original.inboxId}.pem`)), /ENOENT/);
  await copied.publish(input, "future");
  ledger = await copied.snapshot();
  assert.equal(ledger.records[canonicalKey(fork.inboxId, "future")].originInboxId, fork.inboxId);
  assert.equal((await a.store.snapshot()).inboxId, original.inboxId);
});

test("managed source remains read-only, obeys its selected byte bound, and exports exclude imported members", async (t) => {
  const a = await enrolled(t);
  const b = await enrolled(t);
  await a.store.publish(input, "imported");
  await b.store.publish(input, "native");
  const ab = await routeBetween(a.store, b.store);
  await b.store.apply(ab.auth, await stateFor(a.store, "imported"), input.originalBytes);
  const ledger = await b.store.snapshot();
  const paths = [path.join(b.home, "sync"), path.join(b.home, "sync", "ledger.json"), path.join(b.home, "documents")];
  const before = await Promise.all(paths.map((file) => stat(file)));
  const source = new LocalDocumentSource({ home: b.home, instanceId: ledger.inboxId });
  const documents = await source.listDocuments();
  assert.equal(documents.length, 2);
  assert.match(formatDocumentTable(documents), /\[origin /);
  for (const metadata of documents) assert.ok(await source.getDocument(metadata.id));
  const limited = new LocalDocumentSource({ home: b.home, instanceId: ledger.inboxId }, 10);
  await assert.rejects(limited.listDocuments(), /byte limit/);
  await assert.rejects(limited.getDocumentMetadata(documents[0].id), /byte limit/);
  await assert.rejects(limited.getDocument(documents[0].id), /byte limit/);
  const after = await Promise.all(paths.map((file) => stat(file)));
  assert.deepEqual(after.map((info) => [info.mode, info.mtimeMs, info.ctimeMs]), before.map((info) => [info.mode, info.mtimeMs, info.ctimeMs]));
  const outputDir = path.join(path.dirname(b.home), "snapshot");
  const snapshot = await exportStaticSnapshot(source, { outputDir });
  assert.equal(snapshot.manifest.documentCount, 1);
  const imported = documents.find((metadata) => metadata.origin);
  assert.ok(imported);
  assert.match(renderIndex(documents, "imported"), /1 of 2 documents/);
  assert.match(renderDocumentShell(imported), /Origin/);
  assert.equal(parseDocumentMetadata(imported).origin?.documentId, "imported");
});

test("managed preparation hardens a permissive precreated directory and explicit audit quarantines same-length drift", async (t) => {
  const home = await temporaryHome(t);
  await mkdir(path.join(home, "sync"), { recursive: true, mode: 0o755 });
  await chmod(path.join(home, "sync"), 0o755);
  const store = new ManagedSyncStore(home);
  await store.enroll();
  assert.equal((await stat(path.join(home, "sync"))).mode & 0o077, 0);
  await store.publish(input, "drift");
  const ledger = await store.snapshot();
  const record = ledger.records[canonicalKey(ledger.inboxId, "drift")];
  assert.ok(record.bodyFile);
  const bytes = Buffer.from(input.originalBytes);
  bytes[bytes.length - 1] ^= 1;
  await writeFile(path.join(home, "sync", "bodies", record.bodyFile), bytes);
  const audit = await store.audit();
  assert.deepEqual(audit.conflicts, [canonicalKey(ledger.inboxId, "drift")]);
  assert.equal((await store.snapshot()).records[canonicalKey(ledger.inboxId, "drift")].sha256, record.sha256);
  await assert.rejects(store.publish(input, "blocked"), /quarantine/);
});

test("malformed routes reject plaintext, URL credentials, arbitrary paths, duplicate scope and target replacement", async (t) => {
  const a = await enrolled(t);
  const b = await enrolled(t);
  const { route } = await routeBetween(a.store, b.store);
  assert.throws(() => parseRoute({}), /fields/);
  for (const peerUrl of ["http://peer.test/", "https://user:password@peer.test/", "https://peer.test/inbound-path", "https://peer.test/?path=secret", "https://peer.test/#fragment"]) {
    assert.throws(() => parseRoute({ ...route, peerUrl }), /HTTPS origin/);
  }

  assert.throws(() => parseRoute({ ...route, inboundPath: "/arbitrary/path" }), /fields/);
  assert.throws(() => parseRoute({ ...route, allowedOrigins: [...route.allowedOrigins, ...route.allowedOrigins] }), /Duplicate/);
  await assert.rejects(b.store.configureRoute({ ...route, id: randomUUID(), destinationInboxId: randomUUID() }), /different local inbox/);
  assert.notEqual(canonicalKey(route.sourceInboxId, "Case"), canonicalKey(route.sourceInboxId, "case"));
  assert.throws(() => parseDocumentMetadata({ schemaVersion: 1, id: "safe", title: "x", type: "x", createdAt: new Date().toISOString(), sourceFileName: "x", origin: { inboxId: "fake" } }), /origin/);
});

test("legacy unknown metadata is never silently projected into a signed managed descriptor", async (t) => {
  const home = await temporaryHome(t);
  const metadata = await new LocalDocumentBackend(home, () => {}, () => "extras").publish(input);
  await writeFile(path.join(home, "documents", "extras", "metadata.json"), JSON.stringify({ ...metadata, arbitraryOrigin: "must not disappear" }));
  assert.deepEqual(await new LocalDocumentBackend(home).getDocumentMetadata("extras"), metadata);
  const store = new ManagedSyncStore(home);
  await assert.rejects(store.enroll(), /unsupported fields/);
  assert.equal((await lstat(path.join(home, "documents"))).isFile(), true);
  await assert.rejects(store.snapshot(), /incomplete/);
});

test("a valid owner signature cannot overwrite immutable metadata/body or conflict at the same state version", async (t) => {
  const a = await enrolled(t);
  const b = await enrolled(t);
  await a.store.publish(input, "immutable");
  const ab = await routeBetween(a.store, b.store);
  const state = await stateFor(a.store, "immutable");
  await b.store.apply(ab.auth, state, input.originalBytes);
  const privateKey = await readFile(path.join(a.home, "sync", `owner-${state.originInboxId}.pem`), "utf8");
  const changedMetadata = { ...state.metadata, title: "conflicting title" };
  const changed = signOriginState({ ...state, metadata: changedMetadata, metadataSha256: sha256(metadataEncoding(changedMetadata)) }, privateKey);
  await assert.rejects(b.store.apply(ab.auth, changed), /Immutable/);
  const conflictingState = signOriginState({ ...state, state: "deleted" }, privateKey);
  await assert.rejects(b.store.apply(ab.auth, conflictingState), /same version/);
  const tombstone = signOriginState({ ...state, state: "deleted", version: state.version + 1 }, privateKey);
  await b.store.apply(ab.auth, tombstone);
  const invalidResurrection = signOriginState({ ...state, version: state.version + 2 }, privateKey);
  assert.equal((await b.store.apply(ab.auth, invalidResurrection)).status, "superseded");
  assert.equal((await b.store.listDocuments()).length, 0);
});

test("independent local store instances serialize concurrent publications without losing obligations", async (t) => {
  const a = await enrolled(t);
  const b = await enrolled(t);
  const ab = await routeBetween(a.store, b.store);
  await configureReadyOutbound(a.store, { ...ab.route, direction: "outbound" });
  await Promise.all(Array.from({ length: 12 }, (_, index) => new ManagedSyncStore(a.home).publish(input, `concurrent_${index}`)));
  const ledger = await a.store.snapshot();
  assert.equal(Object.keys(ledger.records).length, 12);
  assert.equal(Object.keys(ledger.outbox).length, 12);
  assert.equal(new Set(Object.values(ledger.records).map((record) => record.version)).size, 12);
});

test("unexpected reader identity replacement is never silently repaired or followed by a mutation", async (t) => {
  const a = await enrolled(t);
  await a.store.publish(input, "before_replacement");
  const replacement = randomUUID();
  await writeFile(path.join(a.home, "instance-id"), replacement);
  await assert.rejects(a.store.listDocuments(), /Reader identity/);
  await assert.rejects(a.store.publish(input, "after_replacement"), /Reader identity/);
  await assert.rejects(new ManagedSyncStore(a.home).recover(), /Reader identity/);
  assert.equal(await readFile(path.join(a.home, "instance-id"), "utf8"), replacement);
});

test("onward intent is atomic with relay installation and stays blocked until complete history, then receipts terminate repeats", async (t) => {
  const a = await enrolled(t);
  const b = await enrolled(t);
  const c = await enrolled(t);
  await a.store.publish(input, "onward");
  const ab = await routeBetween(a.store, b.store);
  const state = await stateFor(a.store, "onward");
  const bc = await routeBetween(b.store, c.store, { allowedOrigins: [{ ...(await a.store.snapshot()).originKeys[0], redistribute: true, completeHistory: true }] });
  await configureReadyOutbound(b.store, { ...bc.route, direction: "outbound" }, false);
  await b.store.apply(ab.auth, state, input.originalBytes);
  const key = outboxKey(bc.route.id, 1, canonicalKey(state.originInboxId, state.originDocumentId));
  assert.equal((await b.store.snapshot()).outbox[key].disposition, "blocked");
  await b.store.retry(bc.auth);
  assert.equal((await b.store.snapshot()).outbox[key].disposition, "blocked");
  await b.store.completeInventory(ab.auth, completion(ab.route, [state]), [state], "fresh_nonce");
  await activateOutbound(b.store, { ...bc.route, direction: "outbound" });
  assert.equal((await b.store.snapshot()).outbox[key].disposition, "pending");
  const bytes = (await b.store.pinOutgoing(bc.auth, state.originInboxId, state.originDocumentId))?.originalBytes;
  assert.ok(bytes);
  const result = await c.store.apply(bc.auth, state, bytes);
  assert.notEqual(result.status, "needs-body");
  if (result.status === "needs-body") return;
  await b.store.acknowledge(bc.auth, result.receipt);
  await b.store.apply(ab.auth, state);
  assert.equal((await b.store.snapshot()).outbox[key].disposition, "confirmed");
  assert.equal((await c.store.listDocuments()).length, 1);
});

test("a relay cannot attest an empty origin scope without a trusted complete-history checkpoint", async (t) => {
  const a = await enrolled(t);
  const b = await enrolled(t);
  const c = await enrolled(t);
  const bc = await routeBetween(b.store, c.store, { allowedOrigins: [{ ...(await a.store.snapshot()).originKeys[0], redistribute: true, completeHistory: true }] });
  await configureReadyOutbound(b.store, { ...bc.route, direction: "outbound" }, false);
  await assert.rejects(b.store.inventory(bc.auth), /trusted origin history/);
  await assert.rejects(b.store.pendingOffer(bc.auth, canonicalKey(bc.route.sourceInboxId, "absent"), "unused"), /trusted origin history/);
  const ab = await routeBetween(a.store, b.store);
  await b.store.completeInventory(ab.auth, completion(ab.route, []), [], "fresh_nonce");
  assert.deepEqual((await b.store.inventory(bc.auth)).states, []);
});

test("older terminal offers never roll a stored terminal version backward", async (t) => {
  const a = await enrolled(t);
  const b = await enrolled(t);
  await a.store.publish(input, "terminal_order");
  const ab = await routeBetween(a.store, b.store);
  const state = await stateFor(a.store, "terminal_order");
  const privateKey = await readFile(path.join(a.home, "sync", `owner-${state.originInboxId}.pem`), "utf8");
  const newer = signOriginState({ ...state, state: "deleted", version: 4 }, privateKey);
  const older = signOriginState({ ...state, state: "deleted", version: 3 }, privateKey);
  await b.store.apply(ab.auth, newer);
  assert.equal((await b.store.apply(ab.auth, older)).status, "superseded");
  assert.equal((await b.store.snapshot()).records[canonicalKey(state.originInboxId, state.originDocumentId)].version, 4);
});

test("the ledger reserves terminal space at its metadata quota so owner deletion remains possible", async (t) => {
  const a = await enrolled(t);
  const b = await enrolled(t);
  await a.store.publish(input, "at_quota");
  const ab = await routeBetween(a.store, b.store);
  await configureReadyOutbound(a.store, { ...ab.route, direction: "outbound" });
  await a.store.revokeRoute(ab.route.id, 1);
  const ledger = await a.store.snapshot();
  const route = ledger.routes[ab.route.id];
  route.revision = 40_000;
  ledger.generation = 100;
  ledger.outbox = {};
  const key = canonicalKey(ledger.inboxId, "at_quota");
  const fingerprint = stateFingerprint(ledger.records[key]);
  const targetBytes = SYNC_LIMITS.ledgerBytes - 128;
  let serializedBytes = Buffer.byteLength(JSON.stringify(ledger));
  let entries = 0;
  let previousKey = "";
  for (let revision = 1; revision < route.revision; revision += 1) {
    const entryKey = outboxKey(route.id, revision, key);
    const entry: import("./sync-ledger").OutboxEntry = { routeId: route.id, revision, canonicalKey: key, fingerprint, receiverStorageIncarnation: null, attempts: 0, nextAttemptAt: 0,
      lastError: "x".repeat(2048), disposition: "retired" };
    const overhead = Buffer.byteLength(JSON.stringify(entryKey)) + 1 + Buffer.byteLength(JSON.stringify({ ...entry, lastError: "" })) + (entries ? 1 : 0);
    let remaining = targetBytes - serializedBytes;
    if (remaining < overhead + 1) {
      const previous = ledger.outbox[previousKey];
      assert.ok(previous?.lastError);
      previous.lastError = previous.lastError.slice(0, -512);
      serializedBytes -= 512;
      remaining += 512;
    }

    const errorBytes = Math.min(2048, remaining - overhead);
    entry.lastError = "x".repeat(errorBytes);
    ledger.outbox[entryKey] = entry;
    serializedBytes += overhead + errorBytes;
    entries += 1;
    previousKey = entryKey;
    if (serializedBytes === targetBytes) break;
  }

  assert.equal(Buffer.byteLength(JSON.stringify(ledger)), targetBytes);
  await writeFile(path.join(a.home, "sync", "ledger.json"), JSON.stringify(ledger));
  await a.store.recover();
  await assert.rejects(a.store.setWorkerState({ ...ledger.worker, lastError: "x".repeat(100) }), /reserved terminal-state space/);
  assert.equal((await a.store.deleteDocument("at_quota"))?.reclaimedBytes, 0);
  assert.equal((await a.store.snapshot()).records[key].state, "deleted");
});

async function configureReadyOutbound(store: ManagedSyncStore, route: SyncRoute, activate = true) {
  const configured = await store.configureRoute(route);
  if (activate) await activateOutbound(store, configured);
  return configured;
}

async function activateOutbound(store: ManagedSyncStore, route: SyncRoute) {
  const cut = await store.inventory(authorization(route));
  const evidence = { ...completion(route, cut.states), generation: cut.generation };
  await store.activateOutbound(authorization(route), { kind: "terminal-inventory-ready", evidence, ackNonce: "local_pending_nonce",
    receiverPeerId: route.peerId, destinationInboxId: route.destinationInboxId, storageIncarnation: randomUUID() }, evidence, "local_pending_nonce", route.peerId);
}

test("managed file publication owns one validated snapshot and permits one commit", async (t) => {
  const { home, store } = await enrolled(t);
  const filePath = path.join(home, "..", "snapshot.html");
  const original = Buffer.from("\ufeff<!doctype html>\r\n<html><body onclick='x()'>π</body></html>\r\n");
  await writeFile(filePath, original);

  const target = { peerId: randomUUID(), destinationInboxId: randomUUID() };
  const request = { filePath, title: "Original", type: "report", target: { ...target } };
  const validate = t.mock.method(validation, "validateHtml");
  const preparing = store.prepareFilePublication(request);
  request.title = "Changed";
  request.type = "note";
  request.target.peerId = randomUUID();
  request.filePath = "missing.html";

  const prepared = await preparing;
  assert.equal(validate.mock.callCount(), 1);
  assert.equal(prepared.warnings.length, 1);
  assert.match(prepared.warnings[0], /inline event handlers/);
  prepared.warnings.length = 0;
  await writeFile(filePath, "<html>changed</html>");

  const saving = prepared.publish();
  await assert.rejects(prepared.publish(), /already consumed/);
  const result = await saving;
  assert.equal(validate.mock.callCount(), 1);
  assert.equal(result.metadata.title, "Original");
  assert.equal(result.metadata.type, "report");
  assert.equal(result.metadata.sourceFileName, "snapshot.html");
  assert.deepEqual(result.target, target);
  assert.equal(result.origin.sha256, sha256(original));
  assert.deepEqual((await store.getDocument(result.metadata.id))?.originalBytes, original);
  assert.equal(Object.keys((await store.snapshot()).records).length, 1);
});

test("file preparation and untrusted byte publication both enforce HTML policy", async (t) => {
  const { home, store } = await enrolled(t);
  const filePath = path.join(home, "..", "unsafe.html");
  const request = { filePath, title: "Unsafe", type: "report" };
  const originalBytes = Buffer.from('<html><meta http-equiv="refresh" content="0"></html>');
  await writeFile(filePath, originalBytes);

  await assert.rejects(store.prepareFilePublication(request), /HTML validation failed: .*refresh/);
  await assert.rejects(store.publishWithIntent({ ...input, originalBytes }), /HTML validation failed: .*refresh/);
  await writeFile(filePath, Buffer.from([0xff]));
  await assert.rejects(store.prepareFilePublication(request), /valid UTF-8/);
  assert.deepEqual(Object.keys((await store.snapshot()).records), []);
});

test("raising the file limit cannot raise the managed publication limit", async (t) => {
  const { home, store } = await enrolled(t);
  const filePath = path.join(home, "..", "large.html");
  const bytes = Buffer.alloc(SYNC_LIMITS.htmlBytes + 1, 32);
  bytes.write("<!doctype html>");
  await writeFile(filePath, bytes);

  const previous = process.env.HTML_INBOX_MAX_BYTES;
  process.env.HTML_INBOX_MAX_BYTES = String(bytes.length);
  t.after(() => {
    if (previous === undefined) delete process.env.HTML_INBOX_MAX_BYTES;
    else process.env.HTML_INBOX_MAX_BYTES = previous;
  });

  const validate = t.mock.method(validation, "validateHtml");
  await assert.rejects(store.prepareFilePublication({ filePath, title: "Large", type: "report" }), /exceeds 10 MiB/);
  assert.equal(validate.mock.callCount(), 0);
  assert.deepEqual(Object.keys((await store.snapshot()).records), []);
});
