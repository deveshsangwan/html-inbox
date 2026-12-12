const assert = require('node:assert/strict');
const { test } = require('node:test');
const { outboxKey, receiptKey } = require('../../packages/cli/dist/sync-ledger.js');
const { canonicalKey, stateFingerprint } = require('../../packages/cli/dist/sync-model.js');
const { assertReceived } = require('./sync.cjs');

test('peer verification rejects mismatched receipts, pending obligations and incorrect document bodies', async () => {
  const inputs = ['first', 'second'].map(title => ({ title, originalBytes: Buffer.from(title) }));
  const route = { id: 'route', revision: 1, destinationInboxId: 'receiver' };
  const records = {};
  const receipts = {};
  const sender = { records: {}, receipts: {}, outbox: {} };
  for (const { title } of inputs) {
    const key = canonicalKey('sender', title);
    const state = {
      originInboxId: 'sender', originDocumentId: title, historyEpoch: 'epoch', version: 1,
      state: 'live', signature: `signature-${title}`, metadata: { id: title, title }, sha256: title, byteLength: title.length, metadataSha256: title,
    };
    records[key] = state;
    receipts[title] = {
      originState: state, fingerprint: stateFingerprint(state), receiverInboxId: 'receiver',
      destinationInboxId: 'receiver', storageIncarnation: 'current', disposition: 'committed',
      routeId: route.id, revision: route.revision,
    };

    const receipt = receipts[title];
    sender.records[key] = structuredClone(state);
    sender.receipts[receiptKey(receipt)] = structuredClone(receipt);
    sender.outbox[outboxKey(route.id, route.revision, key)] = {
      disposition: 'confirmed', fingerprint: receipt.fingerprint,
      receiverStorageIncarnation: receipt.storageIncarnation, receiptDisposition: receipt.disposition,
    };
  }

  const source = { snapshot: async () => sender };
  const destination = {
    listDocuments: async () => inputs.map(({ title }, id) => ({ title, id })),
    getDocument: async id => inputs[id],
    snapshot: async () => ({ records, receipts, inboxId: 'receiver', storageIncarnation: 'current' }),
  };

  await assertReceived(source, destination, route, inputs);
  for (const property of ['receiverInboxId', 'destinationInboxId', 'storageIncarnation', 'fingerprint', 'routeId', 'revision']) {
    const original = receipts.first[property];
    receipts.first[property] = 'wrong';
    await assert.rejects(assertReceived(source, destination, route, inputs), {
      code: 'ERR_ASSERTION', actual: 'wrong', expected: original,
    });
    receipts.first[property] = original;
  }

  const saved = sender.receipts[receiptKey(receipts.first)];
  saved.originState.signature = 'wrong';
  await assert.rejects(assertReceived(source, destination, route, inputs), {
    code: 'ERR_ASSERTION', operator: 'deepStrictEqual', actual: saved, expected: receipts.first,
  });
  saved.originState.signature = receipts.first.originState.signature;

  delete sender.receipts[receiptKey(receipts.first)];
  await assert.rejects(assertReceived(source, destination, route, inputs), {
    code: 'ERR_ASSERTION', actual: 1, expected: 2,
  });
  sender.receipts[receiptKey(receipts.first)] = saved;

  const obligation = sender.outbox[outboxKey(route.id, route.revision, canonicalKey('sender', 'first'))];
  obligation.disposition = 'pending';
  await assert.rejects(assertReceived(source, destination, route, inputs), {
    code: 'ERR_ASSERTION', actual: 'pending', expected: 'confirmed',
  });
  obligation.disposition = 'confirmed';

  obligation.receiverStorageIncarnation = 'stale';
  await assert.rejects(assertReceived(source, destination, route, inputs), {
    code: 'ERR_ASSERTION', actual: 'stale', expected: 'current',
  });
  obligation.receiverStorageIncarnation = 'current';
  await assertReceived(source, destination, route, inputs);

  destination.getDocument = async id => inputs[1 - id];
  await assert.rejects(assertReceived(source, destination, route, inputs), assert.AssertionError);
});
