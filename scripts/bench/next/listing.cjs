const assert = require('node:assert/strict');
const http = require('node:http');
const { performance } = require('node:perf_hooks');
const { startHubHttpServer, startViewerHttpServer } = require('../../../packages/cli/dist/viewer-http-server');
const { resolveViewerNetworkConfig } = require('../../../packages/cli/dist/viewer-network');

async function main() {
  const [kind, build] = process.argv.slice(2);
  assert.ok(['hub', 'viewer'].includes(kind));
  assert.ok(['original', 'limited'].includes(build));
  const rows = 1000;
  const batchSize = 8;
  const names = kind === 'hub' ? ['first', 'second'] : [''];
  const expected = [];
  const inputs = names.map(() => []);
  for (let index = 0; index < rows; index++) {
    const id = 'doc-' + index;
    const group = index % names.length;
    expected.push(names[group] ? names[group] + '/' + id : id);
    inputs[group].push({ schemaVersion: 1, id, title: 'Record ' + index, type: 'report',
      sourceFileName: 'example.html', createdAt: new Date(Date.UTC(2026, 1, 1) - index * 1000).toISOString() });
  }

  let release;
  const hold = new Promise(resolve => { release = resolve; });
  let starts = 0;
  const mounts = names.map((name, index) => ({ name, source: {
    async listDocuments() {
      starts++;
      const copy = structuredClone(inputs[index]);
      await hold;
      return copy;
    },
  } }));
  const config = resolveViewerNetworkConfig(0);
  const viewer = kind === 'hub' ? await startHubHttpServer(mounts, config)
    : await startViewerHttpServer(mounts[0].source, config,
      { instanceId: 'test', processId: 'test', protocolVersion: 1, pid: process.pid });

  let arrived = 0;
  viewer.server.on('request', () => {
    if (++arrived === batchSize) setImmediate(release);
  });

  const start = performance.now();
  const cpu = process.cpuUsage();
  const read = () => new Promise((resolve, reject) => {
    const request = http.get(viewer.urls[0], { agent: false }, response => {
      let body = '';
      response.setEncoding('utf8');
      response.on('data', chunk => { body += chunk; });
      response.on('error', reject);
      response.on('end', () => {
        const elapsedMs = performance.now() - start;
        if (response.statusCode === 200) {
          const keys = Array.from(body.matchAll(/data-document-key="([^"]+)"/g), match => match[1]);
          if (keys.length !== rows || keys.some((key, i) => key !== expected[i])) {
            reject(new Error('Listing omitted or reordered documents'));
            return;
          }
        }

        resolve({ status: response.statusCode, bytes: Buffer.byteLength(body), elapsedMs });
      });
    });
    request.on('error', reject);
    request.setTimeout(15000, () => request.destroy(new Error('Loopback listing timeout')));
  });

  try {
    const replies = await Promise.all(Array.from({ length: batchSize }, read));
    const usage = process.cpuUsage(cpu);
    const accepted = replies.filter(reply => reply.status === 200);
    const refused = replies.filter(reply => reply.status === 503);
    assert.equal(accepted.length, build === 'original' ? batchSize : 4);
    assert.equal(refused.length + accepted.length, batchSize);
    assert.equal(starts, names.length * accepted.length);
    const sample = { node: process.version, kind, build, rows, starts, cpuMs: (usage.user + usage.system) / 1000,
      peakRssKiB: process.resourceUsage().maxRSS, replies };
    assert.equal((await read()).status, 200);
    console.log(JSON.stringify(sample));
  } finally {
    release();
    await viewer.close();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
