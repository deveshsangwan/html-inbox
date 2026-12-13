const assert = require('node:assert/strict');
const { test } = require('node:test');
const { outboxKey, receiptKey } = require('../../packages/cli/dist/sync-ledger.js');
const { canonicalKey, stateFingerprint } = require('../../packages/cli/dist/sync-model.js');
const { assertConfirmedNoop } = require('./signatures.cjs');

test('signature worker requires a successful exchange and matching custody on both peers', () => {
  const route = { id: 'route', revision: 1, sourceInboxId: 'sender', destinationInboxId: 'receiver' };
  const state = { originInboxId: 'sender', originDocumentId: 'document', historyEpoch: 'epoch', version: 1, state: 'live',
    metadata: { schemaVersion: 1, id: 'document', title: 'Report', type: 'report', createdAt: '2026-11-07T00:00:00.000Z',
      sourceFileName: 'fixture.html' }, signature: 'signature', sha256: 'body', metadataSha256: 'metadata', byteLength: 10 };
  const key = canonicalKey('sender', 'document');
  const receipt = { schemaVersion: 1, receiverInboxId: 'receiver', destinationInboxId: 'receiver',
    storageIncarnation: 'current', routeId: route.id, revision: route.revision, originState: state,
    fingerprint: stateFingerprint(state), disposition: 'committed' };
  const obligation = { fingerprint: receipt.fingerprint, receiverStorageIncarnation: 'current',
    receiptDisposition: 'committed', disposition: 'confirmed' };
  const received = { inboxId: 'receiver', storageIncarnation: 'current', records: { [key]: structuredClone(state) },
    receipts: { [receiptKey(receipt)]: structuredClone(receipt) } };
  const sent = { inboxId: 'sender', records: { [key]: structuredClone(state) },
    receipts: { [receiptKey(receipt)]: structuredClone(receipt) },
    outbox: { [outboxKey(route.id, route.revision, key)]: obligation } };
  const wire = { requests: 1, rejected: 0, requestBytes: 10, responseBytes: 20 };

  const check = () => assertConfirmedNoop(wire, route, [state], sent, received);
  check();
  for (const [target, field, invalid] of [
    [wire, 'requests', 0], [wire, 'rejected', 1], [wire, 'responseBytes', 0],
    [received, 'storageIncarnation', 'restored'], [received.records[key], 'signature', 'changed'],
    [received.receipts[receiptKey(receipt)], 'revision', 2], [sent.receipts[receiptKey(receipt)], 'fingerprint', 'wrong'],
    [obligation, 'disposition', 'pending'], [obligation, 'receiverStorageIncarnation', 'stale'],
  ]) {
    const original = target[field];
    target[field] = invalid;
    assert.throws(check, assert.AssertionError, field);
    target[field] = original;
  }

  check();
});
