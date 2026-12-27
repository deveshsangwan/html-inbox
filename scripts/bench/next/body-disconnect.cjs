const assert = require('node:assert/strict');
const { once } = require('node:events');
const fs = require('node:fs/promises');
const http = require('node:http');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { LocalDocumentBackend } = require('../../../packages/cli/dist/backend');
const { createDocumentPreview, PREVIEW_CSP } = require('../../../packages/cli/dist/document-preview');
const { DOCUMENT_CSP } = require('../../../packages/cli/dist/viewer-assets');
const { startViewerHttpServer } = require('../../../packages/cli/dist/viewer-http-server');
const { resolveViewerNetworkConfig } = require('../../../packages/cli/dist/viewer-network');

const routes = ['content', 'preview', 'copy.json'];

async function checkResponses(url, original, signal) {
  const [content, preview, copy] = await Promise.all(routes.map(name => fetch(url + '/' + name, { signal })));
  assert.deepEqual([content.status, preview.status, copy.status], [200, 200, 200]);
  assert.equal(content.headers.get('content-security-policy'), DOCUMENT_CSP);
  assert.equal(preview.headers.get('content-security-policy'), PREVIEW_CSP);
  assert.deepEqual(Buffer.from(await content.arrayBuffer()), original);
  assert.deepEqual(Buffer.from(await preview.arrayBuffer()), createDocumentPreview(original));
  assert.deepEqual(await copy.json(), { schemaVersion: 1, status: 'ready', text: 'Report', codeBlocks: [] });
}

async function disconnect(backend, origin, home, selected, other, original, resource) {
  const target = path.join(home, 'documents', selected, 'index.html');
  const deadline = AbortSignal.timeout(10000);
  const reader = backend.getDocument;
  const open = fs.open;
  let request;
  let body;
  let bytes = 0;
  let reads = 0;
  let abort;
  let finish;
  const finished = new Promise(resolve => { finish = resolve; });

  backend.getDocument = async function (id, signal) {
    if (id !== selected) {
      return reader.call(this, id, signal);
    }

    try {
      abort = signal;
      return await reader.call(this, id, signal);
    } catch (error) {
      finish(error);
      throw error;
    } finally {
      finish();
    }
  };

  // Hold only the first real chunk of the selected report. Keep the other
  // requests on the original filesystem path, without a simulated response.
  fs.open = async function (file, ...args) {
    const handle = await open(file, ...args);
    if (file !== target) return handle;

    body = handle;
    const read = handle.read.bind(handle);
    handle.read = async (...params) => {
      const result = await read(...params);
      bytes += result.bytesRead;
      if (++reads === 1) {
        const disconnected = once(abort, 'abort', { signal: deadline });
        request.destroy(new Error('probe disconnected'));
        await disconnected;
      }

      return result;
    };

    return handle;
  };

  try {
    const started = performance.now();
    request = http.get(origin + selected + '/' + resource, { signal: deadline });
    const [[error], , failure] = await Promise.all([
      once(request, 'error', { signal: deadline }),
      checkResponses(origin + other, original, deadline),
      Promise.race([finished, once(deadline, 'abort').then(() => deadline.throwIfAborted())]),
    ]);

    assert.equal(error.message, 'probe disconnected');
    assert.equal(abort.aborted, true);
    assert.equal(failure, abort.reason);
    assert.equal(reads, 1);
    assert(bytes > 0 && bytes <= 65536);
    assert.equal(body.fd, -1);

    return { resource, reads, bytes, closed: true, wallMs: performance.now() - started };
  } finally {
    fs.open = open;
    backend.getDocument = reader;
    request?.destroy();
  }
}

async function main() {
  const header = '<!doctype html><body><p>Report</p><!--';
  const footer = '--></body>';
  const original = Buffer.from(header + 'x'.repeat(1024 * 1024 - header.length - footer.length) + footer);
  process.env.HTML_INBOX_MAX_BYTES = String(original.length);
  const home = await fs.mkdtemp(path.join(await fs.realpath(tmpdir()), 'inbox-disconnect-'));

  try {
    const backend = new LocalDocumentBackend(home);
    const input = { originalBytes: original, title: 'Report', type: 'report', sourceFileName: 'report.html' };
    const selected = await backend.publish(input);
    const other = await backend.publish(input);
    const server = await startViewerHttpServer(backend, resolveViewerNetworkConfig(0), {
      instanceId: 'probe', processId: 'probe', protocolVersion: 1, pid: process.pid,
    });

    try {
      const origin = server.urls[0] + '/documents/';
      const samples = [];
      for (const resource of routes) {
        samples.push(await disconnect(backend, origin, home, selected.id, other.id, original, resource));
      }

      console.log(JSON.stringify({ node: process.version, size: original.length, samples, peakKiB: process.resourceUsage().maxRSS }));
    } finally {
      await server.close();
    }
  } finally {
    await fs.rm(home, { recursive: true, force: true });
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
