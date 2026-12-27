// Only the disposable package built by run.cjs imports node:sqlite.
const { DatabaseSync } = require('node:sqlite');
const assert = require('node:assert/strict');
const { readdirSync, statSync, writeSync } = require('node:fs');
const { setTimeout: delay } = require('node:timers/promises');

const file = 'probe.db';
const busyMs = 75;

function files() {
  return Object.fromEntries(readdirSync(process.cwd()).filter(name => name.startsWith(file))
    .map(name => [name, statSync(name).size]));
}

function open(mode, readOnly = false) {
  const db = new DatabaseSync(file, { readOnly });
  db.exec('PRAGMA busy_timeout = ' + busyMs);
  assert.equal(db.prepare('PRAGMA busy_timeout').get().timeout, busyMs);

  if (!readOnly) {
    db.exec('PRAGMA synchronous = FULL; PRAGMA wal_autocheckpoint = 0');
    assert.equal(db.prepare('PRAGMA synchronous').get().synchronous, 2);
  }

  assert.equal(db.prepare('PRAGMA journal_mode').get().journal_mode, mode);
  return db;
}

function seed(mode) {
  assert(['delete', 'wal'].includes(mode));
  assert.deepEqual(files(), {});

  const db = new DatabaseSync(file);
  try {
    assert.equal(db.prepare('PRAGMA journal_mode = ' + mode).get().journal_mode, mode);
    db.exec(`
      PRAGMA synchronous = FULL;
      CREATE TABLE documents (id INTEGER PRIMARY KEY, revision INTEGER NOT NULL);
      CREATE TABLE outbox (id INTEGER PRIMARY KEY, payload BLOB NOT NULL);
      INSERT INTO documents VALUES (1, 1);
    `);
  } finally {
    db.close();
  }
}

function snapshot(db) {
  const row = db.prepare(`
    SELECT revision, (SELECT count(*) FROM outbox) AS pending
    FROM documents WHERE id = 1
  `).get();
  return [row.revision, row.pending];
}

function change(db) {
  // Force dirty pages beyond the tiny cache so an interrupted writer has real disk work.
  db.exec(`
    PRAGMA cache_size = 8;
    PRAGMA cache_spill = ON;
    BEGIN IMMEDIATE;
    UPDATE documents SET revision = 2 WHERE id = 1;
    INSERT INTO outbox VALUES (1, zeroblob(524288));
  `);
  assert.deepEqual(snapshot(db), [2, 1]);
}

async function exercise(mode) {
  seed(mode);
  const writer = open(mode);
  const reader = open(mode, true);
  const contender = open(mode);

  try {
    const runtime = writer.prepare(`
      SELECT sqlite_version() AS sqlite, sqlite_compileoption_used('ENABLE_FTS5') AS fts5
    `).get();
    assert.throws(() => reader.exec('DELETE FROM documents'), { errcode: 8 });
    reader.exec('BEGIN');
    assert.deepEqual(snapshot(reader), [1, 0]);
    writer.exec('BEGIN IMMEDIATE; UPDATE documents SET revision = 2 WHERE id = 1');
    assert.deepEqual(snapshot(reader), [1, 0]);

    const started = performance.now();
    const timer = delay(1).then(() => performance.now() - started);
    assert.throws(() => contender.exec('BEGIN IMMEDIATE'), { errcode: 5 });
    const blockedMs = performance.now() - started;
    const timerMs = await timer;

    // A WAL reader can retain its old snapshot after commit. DELETE needs the reader to leave.
    if (mode === 'wal') {
      writer.exec('COMMIT');
    } else {
      assert.throws(() => writer.exec('COMMIT'), { errcode: 5 });
    }

    assert.deepEqual(snapshot(reader), [1, 0]);
    reader.exec('COMMIT');
    if (mode === 'delete') writer.exec('COMMIT');

    assert.deepEqual(snapshot(reader), [2, 0]);
    contender.exec('BEGIN IMMEDIATE; ROLLBACK');
    return { ...runtime, busyMs, blockedMs, timerMs, openFiles: files() };
  } finally {
    contender.close();
    reader.close();
    writer.close();
  }
}

function interrupt(mode, committed) {
  seed(mode);
  const writer = open(mode);
  change(writer);
  if (committed) writer.exec('COMMIT');

  // Write the exact boundary synchronously before dying without closing SQLite.
  writeSync(1, JSON.stringify({ committed, files: files() }));
  process.kill(process.pid, 'SIGKILL');
}

function recover(mode) {
  const before = files();
  assert(before[file] > 0);
  const db = open(mode);

  try {
    assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
    const state = snapshot(db);
    db.exec('BEGIN IMMEDIATE; ROLLBACK');
    return { before, state };
  } finally {
    db.close();
  }
}

module.exports = { exercise, interrupt, recover };
