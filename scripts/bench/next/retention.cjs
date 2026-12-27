const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs/promises');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { LocalDocumentBackend } = require('../../../packages/cli/dist/backend.js');
const { createOneShotStorageFault } = require('../../../packages/cli/dist/sync-files.js');
const { MANIFEST_DOMAIN, inventoryDigest, sha256, stateFingerprint } = require('../../../packages/cli/dist/sync-model.js');
const { ManagedSyncStore } = require('../../../packages/cli/dist/sync-store.js');

function report(title, length) {
  const html = '<!doctype html><html><body>' + title + '</body></html>';

  return { title, originalBytes: Buffer.from(html.padEnd(length)), type: 'report', sourceFileName: 'report.html' };
}

// Supply local inventory evidence only. No worker or network connection is started.
async function queueDelivery(store) {
  const { inboxId, historyEpoch, originKeys } = await store.snapshot();
  const routeId = randomUUID();
  const peerId = randomUUID();
  const destinationInboxId = randomUUID();
  const auth = { routeId, revision: 1, peerId, sourceInboxId: inboxId, destinationInboxId };

  await store.configureRoute({
    id: routeId, revision: 1, direction: 'outbound', peerId, peerUrl: 'https://peer.test/',
    sourceInboxId: inboxId, destinationInboxId, localInboxName: 'synthetic', readerAudience: 'synthetic',
    allowedOrigins: originKeys, credentialRef: 'fixture', tlsTrustRef: 'fixture', state: 'reconnecting', lastError: null,
  });

  const { states, generation } = await store.inventory(auth);
  const evidence = {
    protocolVersion: 1, domain: MANIFEST_DOMAIN, peerId, routeId, revision: 1, scope: [{ inboxId, historyEpoch }],
    generation, count: states.length, descriptorDigest: inventoryDigest(states), nonce: 'fixture',
  };
  await store.activateOutbound(auth, {
    kind: 'terminal-inventory-ready', evidence, ackNonce: 'ack', receiverPeerId: peerId,
    destinationInboxId, storageIncarnation: randomUUID(),
  }, evidence, 'ack', peerId);

  return auth;
}

async function checkDeletion(home, store, auth, expected) {
  const { records } = await store.snapshot();
  const record = Object.values(records).find(item => item.localId === 'remove');
  const outgoing = await store.pinOutgoing(auth, auth.sourceInboxId, 'remove');
  const handle = await fs.open(path.join(home, 'sync', 'bodies', record.bodyFile), 'r');

  try {
    const deletion = await store.deleteDocument('remove');
    assert.equal(deletion.reclaimedBytes, 0);
    assert.equal(await store.getDocument('remove'), null);
    assert.equal(await store.pinOutgoing(auth, auth.sourceInboxId, 'remove'), null);

    const reader = await handle.readFile();
    assert.deepEqual(reader, expected);
    assert.deepEqual(outgoing.originalBytes, expected);

    return { reclaimedBytes: deletion.reclaimedBytes, openReaderBytes: reader.length, outgoingBytes: outgoing.originalBytes.length };
  } finally {
    await handle.close();
  }
}

async function inventory(home, ledger) {
  const bodies = path.join(home, 'sync', 'bodies');
  const legacy = path.join(home, 'sync', 'legacy-documents', 'first');
  const legacyHtml = await fs.readFile(path.join(legacy, 'index.html'));
  const legacyMetadata = await fs.readFile(path.join(legacy, 'metadata.json'));
  const records = Object.values(ledger.records);
  const filenames = records.map(record => record.bodyFile);
  assert.deepEqual((await fs.readdir(bodies)).sort(), filenames.sort());
  assert.equal(new Set(filenames).size, 3);

  const totals = { live: { files: 0, bytes: 0 }, deleted: { files: 0, bytes: 0 } };
  const index = new Map();
  let duplicateBytes = 0;

  for (const record of records) {
    const bytes = await fs.readFile(path.join(bodies, record.bodyFile));
    const digest = sha256(bytes);
    assert.equal(digest, record.sha256);
    assert.equal(bytes.length, record.byteLength);

    if (record.localId === 'first') {
      assert.deepEqual(bytes, legacyHtml);
    }

    totals[record.state].files++;
    totals[record.state].bytes += bytes.length;

    if (index.has(digest)) {
      duplicateBytes += bytes.length;
    } else {
      index.set(digest, record.bodyFile);
    }
  }

  assert.deepEqual(totals, { live: { files: 2, bytes: 8192 }, deleted: { files: 1, bytes: 2048 } });
  assert.equal(duplicateBytes, 4096);

  return {
    ...totals, legacyHtmlBytes: legacyHtml.length, legacyMetadataBytes: legacyMetadata.length,
    duplicateBytes, scanBytes: totals.live.bytes + totals.deleted.bytes,
    digestIndexBytes: Buffer.byteLength(JSON.stringify([...index])),
  };
}

async function probe(root) {
  const home = path.join(root, 'source');
  const duplicate = report('Equal', 4096);
  const removed = report('Unique', 2048);
  await new LocalDocumentBackend(home, assert.fail, () => 'first').publish(duplicate);

  const fault = createOneShotStorageFault('migration-evacuated');
  const interrupted = new ManagedSyncStore(home, { testHooks: fault.hooks });
  await assert.rejects(interrupted.enroll(), /migration-evacuated/);
  const store = new ManagedSyncStore(home);
  await store.recover();
  await store.publish(duplicate, 'second');
  await store.publish(removed, 'remove');

  const auth = await queueDelivery(store);
  await assert.rejects(store.pinOutgoing({ ...auth, peerId: randomUUID() }, auth.sourceInboxId, 'second'), /authorization/);
  const deletion = await checkDeletion(home, store, auth, removed.originalBytes);

  const reopened = new ManagedSyncStore(home);
  await reopened.recover();
  assert.deepEqual(await reopened.audit(), { missing: [], conflicts: [] });
  const ledger = await reopened.snapshot();
  const pending = Object.values(ledger.outbox);
  assert.deepEqual(new Set(pending.map(entry => entry.canonicalKey)), new Set(Object.keys(ledger.records)));

  for (const entry of pending) {
    assert.equal(entry.disposition, 'pending');
    assert.equal(entry.fingerprint, stateFingerprint(ledger.records[entry.canonicalKey]));
  }

  const retained = await inventory(home, ledger);
  const copy = path.join(root, 'offline');
  await fs.cp(home, copy, { recursive: true });
  const restored = new ManagedSyncStore(copy);
  await assert.rejects(restored.listDocuments(), /ownership anchor changed/);
  await restored.quarantineRestore(undefined, ledger.inboxId);

  const snapshot = await restored.snapshot();
  assert.notEqual(snapshot.storageIncarnation, ledger.storageIncarnation);
  assert.deepEqual(snapshot.records, ledger.records);
  assert.deepEqual(await inventory(copy, snapshot), retained);
  await assert.rejects(restored.publish(duplicate, 'blocked'), /quarantine/);
  await assert.rejects(restored.pinOutgoing(auth, ledger.inboxId, 'first'), /quarantine/);

  return { retained, pendingStates: pending.length, ...deletion };
}

async function main() {
  const root = await fs.mkdtemp(path.join(await fs.realpath(tmpdir()), 'inbox-retention-'));

  try {
    return await probe(root);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
}

main().then(result => console.log(JSON.stringify(result, null, 2)));
