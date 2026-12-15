// Isolate the cost of scanning a legal working set that exceeds the shared byte budget.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const parent = path.resolve(process.argv[2]);
const candidate = path.resolve(process.argv[3]);
const baseline = require(path.join(parent, 'sync-model.js'));
const model = require(path.join(candidate, 'sync-model.js'));
const { OriginSignatureVerifier, ORIGIN_SIGNATURE_CACHE_LIMITS } = require(path.join(candidate, 'sync-signatures.js'));

const owner = crypto.generateKeyPairSync('ed25519');
const publicKey = owner.publicKey.export({ format: 'pem', type: 'spki' }).toString();
const originInboxId = crypto.randomUUID();
const historyEpoch = crypto.randomUUID();
const body = Buffer.alloc(10240, 'x');
const sha256 = model.sha256(body);
const records = Array.from({ length: 8500 }, (_, index) => {
  const id = 'report-' + String(index).padStart(5, '0');
  const metadata = { schemaVersion: 1, id, title: '配送状況の確認と履歴'.repeat(16), type: 'report',
    createdAt: '2026-11-07T00:00:00.000Z', sourceFileName: id + '-delivery-status-and-history.html' };
  const state = { originInboxId, originDocumentId: id, historyEpoch, version: index + 1, state: 'live',
    metadata, sha256, byteLength: body.length, metadataSha256: model.sha256(model.metadataEncoding(metadata)) };
  const bytes = model.stateEncoding(state);
  assert.deepEqual(bytes, baseline.stateEncoding(state));
  return model.parseOriginState({ ...state, signature: crypto.sign(null, bytes, owner.privateKey).toString('base64url') });
});
assert.ok(records.length <= model.SYNC_LIMITS.records);

const original = crypto.verify;
let calls = 0;
crypto.verify = function (...args) {
  calls++;
  return original(...args);
};

function scan(cache, variant) {
  for (const state of records) {
    if (variant === 'parent') {
      baseline.verifyOriginState(state, publicKey);
    } else if (variant === 'keys') {
      const bytes = model.stateEncoding(state);
      const key = cache.parsePublicKey(publicKey);
      assert.ok(key.asymmetricKeyType === 'ed25519' && crypto.verify(null, bytes, key, Buffer.from(state.signature, 'base64url')));
    } else {
      cache.verify(publicKey, state.signature, model.stateEncoding(state));
    }
  }
}

const fingerprints = {
  parent_model: model.sha256(fs.readFileSync(path.join(parent, 'sync-model.js'))),
  candidate_model: model.sha256(fs.readFileSync(path.join(candidate, 'sync-model.js'))),
  verifier: model.sha256(fs.readFileSync(path.join(candidate, 'sync-signatures.js'))),
};
const variants = ['parent', 'keys', 'full'];
for (let block = 0; block < 6; block++) {
  // Each variant occupies each position twice, once in each direction.
  const offset = block % 3;
  const order = [...variants.slice(offset), ...variants.slice(0, offset)];
  if (block >= 3) order.reverse();

  for (const variant of order) {
    const cache = new OriginSignatureVerifier();
    scan(cache, variant);
    global.gc();

    const before = calls;
    const cpu = process.cpuUsage();
    scan(cache, variant);
    const used = process.cpuUsage(cpu);

    const usage = cache.usage();
    assert.equal(calls - before, records.length);
    assert.ok(usage.verificationBytes <= ORIGIN_SIGNATURE_CACHE_LIMITS.verificationBytes);
    if (variant === 'full') assert.ok(usage.verifications > 0 && usage.verifications < records.length);
    console.log(JSON.stringify({ node: process.version, fingerprints, block, variant, records: records.length,
      first_signed_bytes: model.stateEncoding(records[0]).length, last_signed_bytes: model.stateEncoding(records.at(-1)).length,
      native_calls: calls - before, cpu_ms: (used.user + used.system) / 1000, usage }));
  }
}
