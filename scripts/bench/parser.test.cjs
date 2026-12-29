const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');

test('parser comparison refuses marker and advisory drift before emitting measurements', { skip: process.platform !== 'linux' }, async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'parser-oracle-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));

  const baseline = require.resolve('../../packages/cli/dist/html-validation.js');
  const run = candidate => spawnSync(process.execPath,
    [path.join(__dirname, 'workload.cjs'), 'parser', root, '0', '10240', '1', 'text', candidate],
    { encoding: 'utf8', timeout: 15000 });

  const control = run(baseline);
  assert.equal(control.status, 0, control.stderr);
  assert.equal(JSON.parse(control.stdout).bytes, 10240);

  for (const marker of ['Implied root', 'warning only']) {
    const candidate = path.join(root, 'candidate.cjs');
    await fs.writeFile(candidate, `
      const { validateHtml } = require(${JSON.stringify(baseline)});
      exports.validateHtml = html => html.includes(${JSON.stringify(marker)})
        ? { ok: true, errors: [], warnings: [] }
        : validateHtml(html);
    `);

    const result = run(candidate);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /AssertionError/);
    assert.equal(result.stdout, '');
  }
});
