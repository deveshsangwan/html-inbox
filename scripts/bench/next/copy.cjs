const assert = require('node:assert/strict');
const { fork } = require('node:child_process');
const { createHash, randomUUID } = require('node:crypto');
const { once } = require('node:events');
const { lstat, mkdtemp, realpath, rm, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { monitorEventLoopDelay } = require('node:perf_hooks');
const { setTimeout: sleep } = require('node:timers/promises');
const { LocalDocumentBackend } = require('../../../packages/cli/dist/backend');
const { LocalDocumentSource } = require('../../../packages/cli/dist/local-document-source');
const { startHubHttpServer } = require('../../../packages/cli/dist/viewer-http-server');
const { DOCUMENT_CSP } = require('../../../packages/cli/dist/viewer-assets');
const { getMaxDocumentBytes } = require('../../../packages/cli/dist/publish-input');
const copy = require('../../../packages/cli/dist/document-copy');
const preview = require('../../../packages/cli/dist/document-preview');

const size = 256 * 1024;
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const round = value => Number(value.toFixed(3));
const extract = copy.extractDocumentCopyContent;
const render = preview.createDocumentPreview;

async function serve(home, instanceId, mode) {
  const source = new LocalDocumentSource({ home, instanceId });
  const viewer = await startHubHttpServer([{ name: 'bench', source }], { port: 0, exposure: 'loopback' });
  const delay = monitorEventLoopDelay({ resolution: 1 });
  const version = digest(extract.toString());
  let entry;
  let sample;
  let cpu;

  // Wrap only the compiled transforms. The viewer still performs every source read.
  copy.extractDocumentCopyContent = bytes => {
    if (bytes.length !== size) return extract(bytes);

    const limit = getMaxDocumentBytes();
    const key = mode === 'reuse' && [version, limit, copy.MAX_DOCUMENT_COPY_JSON_BYTES, digest(bytes)].join('/');
    if (key && entry?.key === key) {
      sample.hits++;

      return JSON.parse(entry.body.toString());
    }

    const start = performance.now();
    const result = extract(bytes, limit);
    sample.extractMs.push(round(performance.now() - start));

    if (key) {
      const body = Buffer.from(JSON.stringify(result));
      entry = body.length <= size ? { key, body } : undefined;
    }

    return result;
  };

  preview.createDocumentPreview = bytes => {
    const start = performance.now();
    const result = render(bytes);
    sample.previewMs.push(round(performance.now() - start));

    return result;
  };

  process.once('disconnect', () => viewer.close());
  process.on('message', command => {
    if (command === 'begin') {
      entry = undefined;
      global.gc();
      sample = { hits: 0, extractMs: [], previewMs: [], before: process.memoryUsage() };
      delay.enable();
      delay.reset();
      cpu = process.cpuUsage();

      return process.send(true);
    }

    if (command === 'end') {
      const { user, system } = process.cpuUsage(cpu);
      delay.disable();
      const peakRssKiB = process.resourceUsage().maxRSS;
      const after = process.memoryUsage();
      global.gc();

      return process.send({
        ...sample, cpuMs: (user + system) / 1000, maxDelayMs: round(delay.max / 1e6),
        cachedBytes: entry?.body.length ?? 0, peakRssKiB, after, afterGC: process.memoryUsage(),
      });
    }

    process.env.HTML_INBOX_MAX_BYTES = String(command.limit);
    process.send(true);
  });

  process.send(viewer.urls[0]);
}

function fixture(id) {
  const start = '\ufeff<!doctype html><body><pre><code>\t' + id + ' &lt;x&gt;  \r\n</code></pre>';
  const row = '<p>Current <b>report</b> row with text &amp; values.</p>';
  const bytes = Buffer.alloc(id === 'small' ? 128 : size, ' ');
  bytes.write(start + row.repeat(Math.floor((bytes.length - Buffer.byteLength(start)) / row.length)));

  return bytes;
}

function expected(bytes) {
  const payload = extract(bytes);
  assert.equal(payload.status, 'ready');

  return { 'copy.json': digest(JSON.stringify(payload)), preview: digest(render(bytes)), content: digest(bytes) };
}

async function runMode(home, instanceId, mode, expectedById) {
  const child = fork(__filename, [home, instanceId, mode], { timeout: 60_000 });
  const exited = once(child, 'exit');
  const controller = new AbortController();
  child.once('exit', () => controller.abort());

  async function exchange(command) {
    const reply = once(child, 'message', { signal: controller.signal });
    if (command) child.send(command);

    return (await reply)[0];
  }

  try {
    const base = await exchange();
    async function read(id, route, hash = expectedById[id]?.[route]) {
      const url = id ? `${base}/sources/bench/documents/${id}/${route}` : base + '/health';
      const start = performance.now();
      const response = await fetch(url, { signal: AbortSignal.timeout(10_000) });
      const bytes = Buffer.from(await response.arrayBuffer());
      const elapsed = round(performance.now() - start);

      assert.equal(response.status, 200);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      assert.equal(response.headers.get('content-security-policy'),
        route === 'preview' ? preview.PREVIEW_CSP : route === 'content' ? DOCUMENT_CSP : null);
      assert.equal(digest(bytes), id ? hash : digest('{"ok":true}'));

      return elapsed;
    }

    await Promise.all([read(), read('small', 'copy.json'), read('d0', 'content')]);
    for (const scenario of ['idle', 'repeat', 'same-pair', 'distinct', 'preview-repeat', 'preview-scan', 'mixed']) {
      const health = [];
      const small = [];
      const large = [];
      await exchange('begin');
      await sleep(4);

      for (const i of [0, 2, 4]) {
        const copyOf = id => read(id, 'copy.json');
        const requests = {
          idle: () => [],
          repeat: () => [copyOf('d0')],
          'same-pair': () => [copyOf('d' + i), copyOf('d' + i)],
          distinct: () => [copyOf('d' + i), copyOf('d' + (i + 1))],
          'preview-repeat': () => [read('d0', 'preview')],
          'preview-scan': () => [read('d' + i, 'preview'), read('d' + (i + 1), 'preview')],
          mixed: () => [copyOf('d' + i), read('d' + (i + 1), 'preview')],
        }[scenario]();

        // The independent client clock keeps ticking during synchronous extraction.
        const probes = sleep(1 + i).then(() => Promise.all([read(), read('small', 'copy.json')]));
        const [times, [healthMs, smallMs]] = await Promise.all([Promise.all(requests), probes]);
        large.push(times);
        health.push(healthMs);
        small.push(smallMs);
      }

      await sleep(4);
      const stats = await exchange('end');
      const copies = { repeat: 3, 'same-pair': 6, distinct: 6, mixed: 3 }[scenario] ?? 0;
      assert.equal(stats.extractMs.length + stats.hits, copies);
      assert.equal(stats.hits, mode === 'reuse' ? ({ repeat: 2, 'same-pair': 3 }[scenario] ?? 0) : 0);
      assert.equal(stats.previewMs.length, large.flat().length - copies);

      console.log(JSON.stringify({
        mode, scenario, large, health, small, maxHealthMs: Math.max(...health), maxSmallMs: Math.max(...small), ...stats,
      }));
    }

    await exchange('begin');
    await read('d0', 'copy.json');
    const file = join(home, 'documents', 'd0', 'index.html');
    await writeFile(file, fixture('d1'));
    await read('d0', 'copy.json', expectedById.d1['copy.json']);
    await exchange({ limit: size - 1 });
    await read('d0', 'copy.json', digest(JSON.stringify(extract(fixture('d1'), size - 1))));
    await rm(join(home, 'documents', 'd0'), { recursive: true });
    const missing = await fetch(base + '/sources/bench/documents/d0/copy.json', { signal: AbortSignal.timeout(10_000) });
    assert.equal(missing.status, 404);
    await missing.arrayBuffer();
  } finally {
    if (child.connected) child.disconnect();
    assert.deepEqual(await exited, [0, null]);
  }
}

async function main() {
  assert(global.gc, 'Run with --expose-gc');
  delete process.env.HTML_INBOX_MAX_BYTES;
  const ids = ['small', 'd0', 'd1', 'd2', 'd3', 'd4', 'd5'];
  const expectedById = Object.fromEntries(ids.map(id => [id, expected(fixture(id))]));
  global.gc();

  for (const mode of ['baseline', 'reuse']) {
    const home = await mkdtemp(join(await realpath(tmpdir()), 'viewer-copy-'));

    try {
      const instanceId = randomUUID();
      await writeFile(join(home, 'instance-id'), instanceId, { mode: 0o600 });
      for (const id of ids) {
        const backend = new LocalDocumentBackend(home, undefined, () => id);
        await backend.publish({ originalBytes: fixture(id), title: id, type: 'report', sourceFileName: id + '.html' });
      }

      await runMode(home, instanceId, mode, expectedById);
    } finally {
      await rm(home, { recursive: true, force: true });
      await assert.rejects(lstat(home), { code: 'ENOENT' });
    }
  }

  console.log(JSON.stringify({ node: process.version, platform: process.platform, size, cleanup: true }));
}

if (process.send) serve(...process.argv.slice(2));
else main();
