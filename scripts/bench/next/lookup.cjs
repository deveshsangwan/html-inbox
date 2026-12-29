const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const { tmpdir } = require("node:os");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const { ManagedSyncStore } = require("../../../packages/cli/dist/sync-store");

function measure(run) {
  const cpu = process.cpuUsage();
  const start = performance.now();
  const value = run();
  const wallMs = performance.now() - start;
  const delta = process.cpuUsage(cpu);

  return { value, wallMs, cpuMs: (delta.user + delta.system) / 1000 };
}

function compare(ledger) {
  const rows = Object.values(ledger.records);
  const ids = rows.map(row => row.localId).reverse();
  const db = new DatabaseSync(":memory:");
  try {
    const map = measure(() => new Map(rows.map(row => [row.localId, row])));
    const sql = measure(() => {
      db.exec("CREATE TABLE records (id TEXT PRIMARY KEY, pos INTEGER NOT NULL) WITHOUT ROWID");
      const insert = db.prepare("INSERT INTO records VALUES (?, ?)");
      db.exec("BEGIN");
      rows.forEach((row, pos) => insert.run(row.localId, pos));
      db.exec("COMMIT");

      return db.prepare("SELECT pos FROM records WHERE id=?");
    });

    const results = [];
    for (const [method, build, lookup] of [
      ["linear", 0, id => rows.find(row => row.localId === id)],
      ["map", map.wallMs, id => map.value.get(id)],
      ["sqlite", sql.wallMs, id => rows[sql.value.get(id)?.pos]],
    ]) {
      const times = [];
      for (let run = 0; run < 4; run++) {
        const { value, wallMs, cpuMs } = measure(() => ids.map(lookup));
        assert.deepEqual(value, [...rows].reverse());
        assert.equal(lookup("missing"), undefined);
        if (run) times.push({ wallMs, cpuMs });
      }

      results.push({ method, buildMs: build, times });
    }

    return results;
  } finally {
    db.close();
  }
}

async function probe(home) {
  const store = new ManagedSyncStore(home);
  await store.enroll();
  const body = Buffer.from("<!doctype html><title>Report</title>");
  for (let i = 0; i < 100; i++) {
    await store.publish({ title: "Report " + i, type: "report", sourceFileName: "test.html", originalBytes: body }, "item-" + i);
  }

  const ledger = await store.snapshot();
  const lookups = compare(ledger);
  const file = path.join(home, "sync", "ledger.json");
  const original = await fs.readFile(file);
  const writer = new ManagedSyncStore(home);
  await store.withReadView(async view => {
    const batch = [];
    for (let i = 0; i < 8; i++) {
      const report = await view.getDocument("item-" + i);
      assert.deepEqual(report.originalBytes, body);
      batch.push(report);
    }

    // The selected body is unchanged, but the rest of the ledger is no longer trustworthy.
    const damaged = JSON.parse(original.toString("utf8"));
    const unrelated = Object.values(damaged.records).find(row => row.localId === "item-99");
    unrelated.signature = (unrelated.signature.startsWith("A") ? "B" : "A") + unrelated.signature.slice(1);
    const changed = Buffer.from(JSON.stringify(damaged) + "\n");
    assert.equal(changed.length, original.length);
    try {
      await fs.writeFile(file, changed);
      await assert.rejects(view.getDocument("item-0"), /signature/i);
    } finally {
      await fs.writeFile(file, original);
    }

    assert.deepEqual((await view.getDocument("item-0")).originalBytes, body);
    await writer.deleteDocument("item-7");
    assert.deepEqual(batch[7].originalBytes, body);
    assert.equal(await view.getDocument("item-7"), null);
  });

  const controller = new AbortController();
  await assert.rejects(store.withReadView(async view => {
    const pending = view.getDocument("item-0");
    controller.abort();

    await assert.rejects(pending, { name: "AbortError" });
    await assert.rejects(view.getDocument("item-1"), { name: "AbortError" });
  }, controller.signal), { name: "AbortError" });

  return { cancellationChecked: true, node: process.version, count: 100, ledgerBytes: original.length, batch: 8,
    unrelatedCorruptionRefused: true, deletedRowExcluded: true, lookups };
}

async function main() {
  const root = await fs.mkdtemp(path.join(await fs.realpath(tmpdir()), "inbox-lookup-"));
  try {
    console.log(JSON.stringify(await probe(path.join(root, "data"))));
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
