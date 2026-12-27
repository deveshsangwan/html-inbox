const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const { tmpdir } = require("node:os");
const path = require("node:path");
const { performance } = require("node:perf_hooks");
const { runSync } = require("../sync.cjs");
const { ManagedSyncStore } = require("../../../packages/cli/dist/sync-store");
const reader = require("../../../packages/cli/dist/sync-ledger-reader");
const model = require("../../../packages/cli/dist/sync-model");

async function observe(label, run) {
  const [prefix, phase, size] = label.split("/");
  if (prefix !== "peer" || !["initial", "noop", "repair"].includes(phase)) return run();

  const stats = { inventories: 0, projected: 0, pointReads: 0, ledgerReads: 0, ledgerBytes: 0, signatureChecks: 0 };
  const inventory = ManagedSyncStore.prototype.inventory;
  const point = ManagedSyncStore.prototype.pendingOffer;
  const read = reader.readManagedLedgerBytes;
  const verify = model.verifyOriginState;
  ManagedSyncStore.prototype.inventory = async function (...args) {
    const cut = await inventory.apply(this, args);
    stats.inventories++;
    stats.projected += cut.states.length;
    return cut;
  };
  if (point) {
    ManagedSyncStore.prototype.pendingOffer = async function (...args) {
      stats.pointReads++;
      const selected = await point.apply(this, args);
      if (selected) stats.projected++;
      return selected;
    };
  }

  reader.readManagedLedgerBytes = async function (...args) {
    const bytes = await read(...args);
    stats.ledgerReads++;
    stats.ledgerBytes += bytes.length;
    return bytes;
  };
  model.verifyOriginState = function (...args) {
    stats.signatureChecks++;
    return verify(...args);
  };

  try {
    const started = performance.now();
    const cpu = process.cpuUsage();
    const result = await run();
    const usage = process.cpuUsage(cpu);
    const elapsedMs = performance.now() - started;
    assert.ok(stats.ledgerReads > 0 && stats.signatureChecks > 0 && stats.inventories >= 2);
    assert.equal(result.wire.rejected, 0);
    const pending = phase === "initial" ? Number(size) : phase === "repair" ? 1 : 0;
    assert.equal(stats.inventories, point ? 2 : 2 + pending);
    assert.equal(stats.pointReads, point ? pending : 0);
    assert.equal(stats.projected, Number(size) * stats.inventories + stats.pointReads);
    console.log(JSON.stringify({ node: process.version, count: Number(size), phase, ...stats,
      elapsedMs, cpuMs: (usage.user + usage.system) / 1000, ...result }));
    return result;
  } finally {
    ManagedSyncStore.prototype.inventory = inventory;
    if (point) ManagedSyncStore.prototype.pendingOffer = point;
    reader.readManagedLedgerBytes = read;
    model.verifyOriginState = verify;
  }
}

async function main() {
  for (const count of [1, 12]) {
    const root = await fs.mkdtemp(path.join(tmpdir(), "peer-transfer-"));
    try {
      await runSync({ root, count, samples: 1, record: observe });
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
