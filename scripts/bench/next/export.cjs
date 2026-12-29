// Run in a dedicated process. The counters wrap the compiled CommonJS imports.
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const fs = require('node:fs/promises');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { body } = require('../managed-read.cjs');
const { LocalDocumentBackend } = require('../../../packages/cli/dist/backend.js');
const { LocalDocumentSource } = require('../../../packages/cli/dist/local-document-source.js');
const { ManagedSyncStore } = require('../../../packages/cli/dist/sync-store.js');
const { exportStaticSnapshot, hashManifestFiles } = require('../../../packages/cli/dist/static-export.js');
const copy = require('../../../packages/cli/dist/document-copy.js');
const render = require('../../../packages/cli/dist/viewer-render.js');

const bodyBytes = 1024;
const original = (id) => body(id, 'owned', bodyBytes);
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

async function measure(home, source, options) {
  const ledger = path.join(home, 'sync', 'ledger.json');
  const bodies = path.join(home, 'sync', 'bodies');
  const ledgerBytes = (await fs.stat(ledger)).size;
  const reads = { ledgerOpens: 0, ledgerBytes: 0, bodyOpens: 0, bodyBytes: 0 };
  const writes = { files: 0, bytes: 0 };
  const elapsedMs = { list: 0, fetch: 0, render: 0, extract: 0, write: 0 };
  const { open, writeFile } = fs;
  const { renderIndex, renderDocumentShell } = render;
  const { extractDocumentCopyContent } = copy;

  async function timeAsync(step, operation) {
    const start = performance.now();
    const result = await operation();
    elapsedMs[step] += performance.now() - start;

    return result;
  }

  function timeSync(step, operation) {
    return (...args) => {
      const start = performance.now();
      const result = operation(...args);
      elapsedMs[step] += performance.now() - start;

      return result;
    };
  }

  fs.open = async (file, ...args) => {
    const handle = await open(file, ...args);
    const kind = file === ledger ? 'ledger' : path.dirname(file) === bodies ? 'body' : null;

    if (kind) {
      reads[kind + 'Opens']++;
      const read = handle.read.bind(handle);
      handle.read = async (...params) => {
        const result = await read(...params);
        reads[kind + 'Bytes'] += result.bytesRead;

        return result;
      };
    }

    return handle;
  };

  fs.writeFile = (file, data, ...args) => {
    assert(file.startsWith(options.outputDir + '.staging-'));
    writes.files++;
    writes.bytes += Buffer.byteLength(data);

    return timeAsync('write', () => writeFile(file, data, ...args));
  };
  render.renderIndex = timeSync('render', renderIndex);
  render.renderDocumentShell = timeSync('render', renderDocumentShell);
  copy.extractDocumentCopyContent = timeSync('extract', extractDocumentCopyContent);

  try {
    const before = process.cpuUsage();
    const start = performance.now();
    const result = await exportStaticSnapshot((write) => source.withReadView((view) => write({
      listDocuments: () => timeAsync('list', () => view.listDocuments()),
      getDocument: (id) => timeAsync('fetch', () => view.getDocument(id)),
    })), options);
    elapsedMs.total = performance.now() - start;
    const cpu = process.cpuUsage(before);
    const cpuMs = (cpu.user + cpu.system) / 1000;
    const processPeakKiB = process.resourceUsage().maxRSS;

    assert(reads.ledgerOpens > 0 && elapsedMs.render > 0 && elapsedMs.extract > 0);
    assert.equal(reads.ledgerBytes, ledgerBytes * reads.ledgerOpens);
    assert.equal(reads.bodyOpens, result.manifest.documentCount);
    assert.equal(reads.bodyBytes, bodyBytes * reads.bodyOpens);

    return { result, costs: { ledgerBytes, reads, writes, elapsedMs, cpuMs, processPeakKiB } };
  } finally {
    Object.assign(fs, { open, writeFile });
    Object.assign(render, { renderIndex, renderDocumentShell });
    copy.extractDocumentCopyContent = extractDocumentCopyContent;
  }
}

async function inventory(outputDir) {
  const files = new Map();
  let allocated = 0;

  for (const name of await fs.readdir(outputDir, { recursive: true })) {
    const file = path.join(outputDir, name);
    const stat = await fs.lstat(file);
    allocated += stat.blocks * 512;

    if (stat.isDirectory()) continue;

    assert(stat.isFile());
    files.set(name, { size: stat.size, sha256: sha256(await fs.readFile(file)) });
  }

  return { files, allocated };
}

async function verify(result, ids, files) {
  const { outputDir, manifest, capability } = result;
  const prefix = 'i/' + capability;
  const read = (file) => fs.readFile(path.join(outputDir, prefix, file), 'utf8');
  assert.deepEqual(JSON.parse(await read('snapshot-manifest.json')), manifest);
  assert.equal(manifest.snapshotHash, hashManifestFiles(manifest.files));
  assert.equal(manifest.documentCount, ids.size);
  assert.equal(files.size, manifest.files.length + 1);

  for (const { path: name, ...expected } of manifest.files) {
    assert.deepEqual(files.get(name), expected);
  }

  const index = await read('index.html');
  assert(index.includes('data-client-search'));
  const rows = [...index.matchAll(/data-document-key="([^"]+)" data-search-text="([^"]+)"/g)];
  assert.equal(rows.length, ids.size);
  assert.deepEqual(new Set(rows.map((row) => row[1])), ids);

  for (const [, id, search] of rows) {
    assert.equal(search, `owned ${id} report ${id}.html`);
    const directory = `${prefix}/documents/${id}`;
    assert.equal(files.get(directory + '/content/index.html').sha256, sha256(original(id)));
    assert(files.has(directory + '/copy.json') && files.has(directory + '/index.html'));
  }
}

function compare(previous, current) {
  const equal = { files: 0, bytes: 0, shells: 0, copies: 0, originals: 0 };

  for (const [name, file] of current.files) {
    if (previous.files.get(name)?.sha256 !== file.sha256) continue;

    equal.files++;
    equal.bytes += file.size;

    if (name.endsWith('/copy.json')) equal.copies++;
    if (name.endsWith('/content/index.html')) equal.originals++;
    if (/\/documents\/[^/]+\/index\.html$/.test(name)) equal.shells++;
  }

  return equal;
}

async function checkFailures(store, sources, options, previous) {
  const { outputDir } = options;
  const checkPrevious = async () => {
    assert.deepEqual((await inventory(outputDir)).files, previous.files);
    assert.deepEqual((await fs.readdir(path.dirname(outputDir))).sort(), ['library', 'snapshot']);
  };

  const rename = fs.rename;
  fs.rename = async (from, to) => {
    if (from.startsWith(outputDir + '.staging-') && to === outputDir) {
      throw new Error('injected install failure');
    }

    return rename(from, to);
  };

  try {
    await assert.rejects(exportStaticSnapshot((write) => sources[0].withReadView(write), options),
      /injected install failure.*Moved output restored/);
  } finally {
    fs.rename = rename;
  }

  await checkPrevious();

  // A read made ahead of the next fetch can still supply bytes after a committed deletion.
  for (const source of sources) {
    let deleted;
    await assert.rejects(exportStaticSnapshot((write) => source.withReadView((view) => write({
      listDocuments: () => view.listDocuments(),
      async getDocument(id) {
        if (!deleted) {
          const prefetched = await view.getDocument(id);
          assert(await store.deleteDocument(id));
          assert.deepEqual(prefetched.originalBytes, original(id));
          deleted = id;
        }

        return view.getDocument(id);
      },
    })), options), (error) => !!deleted && error.message === 'Document changed while exporting: ' + deleted);

    await checkPrevious();
  }
}

async function experiment(root) {
  const home = path.join(root, 'library');
  const store = new ManagedSyncStore(home);
  await store.enroll();

  const backend = new LocalDocumentBackend(home);
  const mounted = new LocalDocumentSource({ home, instanceId: (await store.snapshot()).inboxId });
  const options = {
    outputDir: path.join(root, 'snapshot'),
    capability: Buffer.alloc(16).toString('base64url'),
    ownerId: '11111111-1111-4111-8111-111111111111',
    generatedAt: '2026-12-27T00:00:00.000Z',
    appearance: 'system',
  };
  const ids = new Set();
  const samples = [];
  let previous = { files: new Map(), allocated: 0 };

  async function sample(change, source = backend) {
    const { result, costs } = await measure(home, source, options);
    const current = await inventory(options.outputDir);
    await verify(result, ids, current.files);

    const equal = compare(previous, current);
    const allocatedBytes = current.allocated;
    const coexistBytes = allocatedBytes + previous.allocated;
    assert.equal(costs.writes.files, current.files.size);
    assert.equal(costs.writes.bytes, [...current.files.values()].reduce((sum, file) => sum + file.size, 0));
    samples.push({ change, documents: ids.size, ...costs, equal, allocatedBytes, coexistBytes });
    previous = current;

    return equal;
  }

  for (const count of [1, 8, 23, 24]) {
    while (ids.size < count) {
      const id = 'doc-' + ids.size;
      await store.publish({ originalBytes: original(id), title: 'owned ' + id, type: 'report', sourceFileName: id + '.html' }, id);
      ids.add(id);
    }

    await sample(count === 24 ? 'add one' : 'grow');

    if (count === 23) {
      assert.equal((await sample('unchanged')).files, previous.files.size);
    }
  }

  assert(await store.deleteDocument('doc-0'));
  ids.delete('doc-0');
  await sample('delete one');
  assert(![...previous.files.keys()].some((name) => name.includes('/documents/doc-0/')));
  assert.equal((await sample('mounted', mounted)).files, previous.files.size);

  options.appearance = 'dark';
  const changed = await sample('appearance');
  assert.equal(changed.shells, 0);
  assert.equal(changed.copies, ids.size);
  assert.equal(changed.originals, ids.size);

  const oldPrefix = 'i/' + options.capability + '/';
  options.capability = Buffer.alloc(16, 1).toString('base64url');
  await sample('capability');
  assert(![...previous.files.keys()].some((name) => name.startsWith(oldPrefix)));

  await checkFailures(store, [backend, mounted], options, previous);

  return { node: process.version, platform: process.platform, bodyBytes, samples, rollback: true, rejectedStaleReads: ['backend', 'mounted'] };
}

async function main() {
  const root = await fs.mkdtemp(path.join(await fs.realpath(tmpdir()), 'inbox-export-'));
  let report;

  try {
    report = await experiment(root);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }

  console.log(JSON.stringify(report));
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
