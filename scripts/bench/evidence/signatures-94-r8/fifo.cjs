// Isolate real Ed25519 verification under a repeating scan just beyond the success-cache byte budget.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const modulePath = path.resolve(process.argv[2]);
const { OriginSignatureVerifier, ORIGIN_SIGNATURE_CACHE_LIMITS } = require(modulePath);

const owner = crypto.generateKeyPairSync('ed25519');
const publicKey = owner.publicKey.export({ format: 'pem', type: 'spki' });
const records = Array.from({ length: 300 }, (_, index) => {
  const bytes = Buffer.alloc(32768, 255);
  bytes.writeUInt32LE(index);
  return { bytes, signature: crypto.sign(null, bytes, owner.privateKey).toString('base64url') };
});

// Both variants verify the same pre-signed records. The counter includes native calls only.
const original = crypto.verify;
let calls = 0;
crypto.verify = function (...args) {
  calls++;
  return original(...args);
};

function scan(cache, variant) {
  for (const { signature, bytes } of records) {
    if (variant === 'full') {
      cache.verify(publicKey, signature, bytes);
    } else {
      const key = cache.parsePublicKey(publicKey);
      assert.ok(key.asymmetricKeyType === 'ed25519' && crypto.verify(null, bytes, key, Buffer.from(signature, 'base64url')));
    }
  }
}

for (let block = 0; block < 5; block++) {
  for (const variant of block % 2 === 0 ? ['keys', 'full'] : ['full', 'keys']) {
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
    console.log(JSON.stringify({ node: process.version, module_sha256: crypto.createHash('sha256').update(fs.readFileSync(modulePath)).digest('hex'),
      block, variant, records: records.length, body_bytes: records[0].bytes.length, native_calls: calls - before,
      cpu_ms: (used.user + used.system) / 1000, usage }));
  }
}
