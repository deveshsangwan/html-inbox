const assert = require('node:assert/strict');
const { test } = require('node:test');
const { canonicalKey, stateFingerprint } = require('../../packages/cli/dist/sync-model.js');
const { assertReceived } = require('./sync.cjs');

test('peer verification rejects a different receiver incarnation, fingerprint or document body', async () => {
  const inputs = ['first', 'second'].map(title => ({ title, originalBytes: Buffer.from(title) }));
  const route = { id: 'route', revision: 1, destinationInboxId: 'receiver' };
  const records = {};
  const receipts = {};
  for (const { title } of inputs) {
    const key = canonicalKey('sender', title);
    const state = {
      originInboxId: 'sender', originDocumentId: title, historyEpoch: 'epoch', version: 1,
      state: 'live', metadata: { id: title, title }, sha256: title, byteLength: title.length, metadataSha256: title,
    };
    records[key] = state;
    receipts[title] = {
      originState: state, fingerprint: stateFingerprint(state), receiverInboxId: 'receiver',
      destinationInboxId: 'receiver', storageIncarnation: 'current', disposition: 'committed',
      routeId: route.id, revision: route.revision,
    };
  }

  const source = { snapshot: async () => ({ records }) };
  const destination = {
    listDocuments: async () => inputs.map(({ title }, id) => ({ title, id })),
    getDocument: async id => inputs[id],
    snapshot: async () => ({ records, receipts, inboxId: 'receiver', storageIncarnation: 'current' }),
  };

  await assertReceived(source, destination, route, inputs);
  for (const property of ['storageIncarnation', 'fingerprint']) {
    const original = receipts.first[property];
    receipts.first[property] = 'wrong';
    await assert.rejects(assertReceived(source, destination, route, inputs), assert.AssertionError);
    receipts.first[property] = original;
  }

  destination.getDocument = async id => inputs[1 - id];
  await assert.rejects(assertReceived(source, destination, route, inputs), assert.AssertionError);
});
