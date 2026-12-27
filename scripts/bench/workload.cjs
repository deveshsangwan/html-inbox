const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { performance } = require('node:perf_hooks');
const { setTimeout: delay } = require('node:timers/promises');
let dist = path.resolve(__dirname, '../../packages/cli/dist');
const load = name => require(path.join(dist, name));

// A per-document label keeps equal-size bodies distinct, so byte checks also verify identity.
function html(size, shape = 'text', label = '') {
  const head = `<!doctype html><html><head><title>Benchmark</title></head><body>${label}`;
  const tail = '</body></html>';
  const unit = shape === 'dense' ? '<p>Benchmark</p>' : 'Benchmark text. ';
  const remaining = size - head.length - tail.length;

  return head + unit.repeat(Math.floor(remaining / unit.length)) + ' '.repeat(remaining % unit.length) + tail;
}

async function seed(root, count, size, sharedBody) {
  const { parseDocumentMetadata } = load('documents.js');
  await fs.mkdir(root, { recursive: true, mode: 0o700 });
  for (let i = 0; i < count; i++) {
    const id = `bench-${String(i).padStart(5, '0')}`;
    const directory = path.join(root, 'documents', id);
    const metadata = parseDocumentMetadata({ schemaVersion: 1, id, title: `Benchmark ${i}`, type: 'report',
      createdAt: '2026-11-07T00:00:00.000Z', sourceFileName: 'fixture.html' });
    await fs.mkdir(directory, { recursive: true, mode: 0o700 });
    await fs.writeFile(path.join(directory, 'metadata.json'), JSON.stringify(metadata), { mode: 0o600 });
    await fs.writeFile(path.join(directory, 'index.html'), sharedBody ?? html(size, 'text', id), { mode: 0o600 });
  }
}

// Runs `operation`, then `close`; a close failure never replaces the operation's own error.
async function closeAfter(operation, close) {
  try {
    await operation();
  } catch (error) {
    await Promise.resolve().then(close).catch(() => {});
    throw error;
  }
  await close();
}

// The zero-route worker reports idle throughout its startup pass. Observe the committed
// worker run under the same mutation lock so the writer has finished and released it.
async function waitForWorkerRun(readWorker, previousRunAt, timeoutMs = 10000) {
  const deadline = performance.now() + timeoutMs;
  do {
    const { lastRunAt, lastError } = await readWorker();
    assert.equal(lastError, null, 'zero-route worker pass failed');
    if (Number.isSafeInteger(lastRunAt) && lastRunAt !== previousRunAt) return lastRunAt;
    await delay(10);
  } while (performance.now() < deadline);

  throw new Error('worker did not finish its zero-route bookkeeping before the deadline');
}

async function recordWorkerWindows({ worker, readWorker, passCount, samples, record, intervalMs = 1000 }) {
  let completedRun = await waitForWorkerRun(readWorker, null);
  let completedPasses = passCount();
  assert.equal(completedPasses, 1, 'expected exactly one startup pass');

  for (let i = 0; i < samples; i++) {
    const result = await record(sample => sample.state === 'idle' ? 'worker/idle' : 'worker/maintenance', async () => {
      await delay(intervalMs);
      assert.equal(worker.status().processState, 'idle', 'zero-route worker stopped or acquired a route');
      const passes = passCount() - completedPasses;
      return { interval_ms: intervalMs, state: passes ? 'maintenance' : 'idle', passes, completed_run_at: completedRun };
    });

    if (result.passes) {
      assert.equal(result.passes, 1, 'overlapping passes prevent isolating the next idle window');
      completedRun = await waitForWorkerRun(readWorker, completedRun);
      completedPasses++;
      assert.equal(passCount(), completedPasses, 'another pass started while observing completion');
    }
  }
}

const ioFields = ['rchar', 'wchar', 'read_bytes', 'write_bytes', 'cancelled_write_bytes'];

async function readIo() {
  const snapshot = await fs.readFile('/proc/self/io', 'utf8');
  const counters = Object.fromEntries(snapshot.trim().split('\n').map(line => line.split(': ')));

  for (const field of ioFields) {
    counters[field] = Number(counters[field]);
    assert.ok(Number.isSafeInteger(counters[field]), `missing or invalid /proc/self/io counter: ${field}`);
  }
  return counters;
}

function ioDifference(before, after) {
  return Object.fromEntries(ioFields.map(field => [field, after[field] - before[field]]));
}

function assertViewerIndex(body, count) {
  const pending = [require('parse5').parse(body)];
  const links = [];
  let emptyTitles = 0;
  while (pending.length) {
    const node = pending.pop();
    if (node.childNodes) pending.push(...node.childNodes);

    if (node.tagName === 'a') {
      const href = node.attrs.find(attr => attr.name === 'href')?.value;
      if (href?.startsWith('/documents/')) links.push(href.slice('/documents/'.length));
    }
    if (node.tagName === 'h2' && node.attrs.some(attr => attr.name === 'id' && attr.value === 'empty-title')) {
      assert.deepEqual(node.childNodes.map(child => child.value), ['No documents yet']);
      emptyTitles++;
    }
  }

  const expected = Array.from({ length: count }, (_, i) => `bench-${String(i).padStart(5, '0')}`);
  assert.deepEqual(links.sort(), expected, 'viewer document links differ from fixture');
  assert.equal(emptyTitles, count === 0 ? 1 : 0);
}

async function main() {
  const [mode, root, countValue, sizeValue, samplesValue, shape = 'text', candidate, implementationDist] = process.argv.slice(2);
  const count = Number(countValue), size = Number(sizeValue), samples = Number(samplesValue);
  const record = async (label, operation, inspect) => {
    const ioBefore = await readIo();
    const cpu = process.cpuUsage();
    const start = performance.now();

    const result = await operation();

    const elapsed = performance.now() - start;
    const used = process.cpuUsage(cpu);
    const ioAfter = await readIo();

    const inspection = inspect ? await inspect() : {};
    const name = typeof label === 'function' ? label(result) : label;
    console.log(JSON.stringify({
      label: ['viewer', 'worker'].includes(mode) ? `${name}/${count}` : name,
      io: ioDifference(ioBefore, ioAfter),
      wall_ms: elapsed,
      cpu_ms: (used.user + used.system) / 1000,
      rss_bytes: process.memoryUsage().rss,
      ...result,
      ...inspection,
    }));
    return result;
  };

  if (mode === 'seed') return seed(root, count, size);
  if (mode === 'signature-setup' || mode === 'signatures' || mode === 'signature-history') {
    if (implementationDist) dist = path.resolve(implementationDist);

    return require('./signatures.cjs').runSignatures({ root, count, size, record, seed, html, setup: mode === 'signature-setup', historyOnly: mode === 'signature-history', signatureMode: shape, implementationDist: dist });
  }
  if (mode === 'sync' || mode === 'managed') {
    return require('./sync.cjs').runSync({ root, count, size, samples, record, mode });
  }
  if (mode === 'parser') {
    const baseline = load('html-validation.js').validateHtml;
    const validate = candidate ? require(path.resolve(candidate)).validateHtml : baseline;
    assert.equal(typeof validate, 'function');
    const fixtures = [html(size, shape), '<html><a href="javascript:alert(1)">x</a></html>',
      '<html><template><img src="remote.png"></template></html>', '<select><html></select>',
      '<html><title>Explicit root</title>', '<title>Implied root</title>',
      '<!doctype html><p>π\u0000end', '<html><body onclick="x()">warning only',
      '<html><!---><a title=">" href="&#106;avascript:x">x</a>',
      '<html><meta http-equiv="re&#x66;resh" content="0"><base href="/">',
      '<html><svg><style><a href="javascript:x">x</a></style></svg></html>'];
    const bytes = Buffer.byteLength(fixtures[0]);
    assert.equal(bytes, size, 'Parser fixture has the wrong byte length');

    // The measured validator gets exactly one warm-up call per fixture with or without a candidate.
    for (const fixture of fixtures) {
      const expected = candidate ? baseline(fixture) : null;
      const actual = validate(fixture);
      if (candidate) assert.deepEqual(actual, expected);
    }

    for (let i = 0; i < samples; i++) {
      await record(`parser/${shape}/${size}`, () => {
        assert.deepEqual(validate(fixtures[0]), { ok: true, errors: [], warnings: [] });
        return { bytes, behavior: 'exact validation result', scope: 'in-process validator, prebuilt input; warm after behavior checks' };
      });
    }
    return;
  }
  if (mode === 'viewer') {
    const backend = new (load('backend.js').LocalDocumentBackend)(root);
    assert.equal((await backend.listDocuments()).length, count);
    const server = await load('viewer-http-server.js').startViewerHttpServer(backend,
      load('viewer-network.js').resolveViewerNetworkConfig(0),
      { instanceId: 'benchmark', processId: 'benchmark', protocolVersion: 1, pid: process.pid });
    await closeAfter(async () => {
      await record('viewer/idle', async () => { await delay(1000); return { interval_ms: 1000 }; });

      // Keep each endpoint's first use separate from the requested subsequent samples.
      for (let i = 0; i <= samples; i++) {
        let indexBody;
        await record(i === 0 ? 'viewer/first-index' : 'viewer/index', async () => {
          const response = await fetch(server.urls[0] + '/');
          assert.equal(response.status, 200);
          indexBody = await response.text();
          return { response_bytes: Buffer.byteLength(indexBody), scope: 'loopback client and server in one process' };
        });
        assertViewerIndex(indexBody, count);
        if (!count) continue;

        // Rotate documents across samples; expected bytes are built before timing starts.
        const id = `bench-${String(i % count).padStart(5, '0')}`;
        const expected = Buffer.from(html(size, 'text', id));
        let content;
        await record(i === 0 ? 'viewer/first-content' : 'viewer/content', async () => {
          const response = await fetch(`${server.urls[0]}/documents/${id}/content`);
          assert.equal(response.status, 200);
          content = Buffer.from(await response.arrayBuffer());
          return { response_bytes: content.length, document: id, behavior: 'exact source bytes' };
        });
        assert.deepEqual(content, expected);
      }
    }, () => server.close());
    return;
  }
  if (mode === 'worker') {
    const store = new (load('sync-store.js').ManagedSyncStore)(root);
    await store.enroll();
    for (let i = 0; i < count; i++) {
      await store.publish({ originalBytes: Buffer.from(html(size, 'text', `bench-${i}`)), title: `Benchmark ${i}`, type: 'report', sourceFileName: 'fixture.html' }, `bench-${i}`);
    }
    await store.setWorkerEnabled(true);
    const { withStoreLock } = load('sync-files.js');
    const readWorker = () => withStoreLock(path.join(root, 'sync'), 10000, async () => (await store.snapshot()).worker);
    assert.equal((await readWorker()).lastRunAt, null, 'worker fixture must have no previous pass');

    let passes = 0;
    const worker = await load('sync-worker.js').startOwnedSyncWorker(root, { testHooks: {
      onEvent(event) { if (event.type === 'pass') passes++; },
    } });
    await closeAfter(() => recordWorkerWindows({ worker, readWorker, passCount: () => passes, samples, record }),
      () => worker.close());
    return;
  }
  throw new Error(`Unknown workload ${mode}`);
}

if (require.main === module) main().catch(error => { console.error(error); process.exitCode = 1; });
module.exports = { assertViewerIndex, recordWorkerWindows };
