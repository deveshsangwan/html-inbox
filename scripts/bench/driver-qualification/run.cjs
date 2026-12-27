const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { isAbsolute, join } = require('node:path');

const runtimes = process.argv.slice(2);
assert(runtimes.length && runtimes.every(isAbsolute), 'Supply absolute paths to trusted Node binaries');
assert.notEqual(process.platform, 'win32', 'Process interruption checks require POSIX');
const packageName = 'html-inbox-driver-probe';
const root = mkdtempSync(join(realpathSync(tmpdir()), 'html-inbox-driver-'));

function run(cwd, binary, args, { interrupted = false, build = false } = {}) {
  const child = spawnSync(binary, args, {
    cwd,
    encoding: 'utf8',
    env: { PATH: process.env.PATH, HOME: root, TMPDIR: root, npm_config_globalconfig: '/dev/null' },
    timeout: build ? 60000 : 10000,
    killSignal: 'SIGKILL',
    maxBuffer: 1024 * 1024,
  });

  // A timeout also sends SIGKILL. Never count it as the deliberate crash.
  if (child.error) throw child.error;
  assert.equal(child.signal, interrupted ? 'SIGKILL' : null, child.stderr);
  assert.equal(child.status, interrupted ? null : 0, child.stderr);
  if (!build) assert.equal(child.stderr, '', 'Unexpected runtime diagnostics: ' + child.stderr);

  return child.stdout.trim();
}

function sha512(path) {
  return createHash('sha512').update(readFileSync(path)).digest('hex');
}

function pack() {
  const output = join(root, 'package');
  run(root, process.execPath, [
    require.resolve('@vercel/ncc/dist/ncc/cli.js'), 'build', join(__dirname, 'driver.js'),
    '--no-cache', '--out', output,
  ], { build: true });
  writeFileSync(join(output, 'package.json'), JSON.stringify({
    name: packageName, version: '0.0.0', private: true, main: 'index.js', files: ['index.js'],
  }));

  run(output, 'npm', ['pack', '--offline', '--ignore-scripts', '--pack-destination', root], { build: true });
  return join(root, packageName + '-0.0.0.tgz');
}

function qualify(node, archive) {
  const consumer = mkdtempSync(join(root, 'consumer-'));
  writeFileSync(join(consumer, 'package.json'), '{"private":true}');
  run(consumer, 'npm', [
    'install', '--offline', '--ignore-scripts', '--no-audit', '--no-fund', '--package-lock=false',
    '--global=false', '--location=project', '--prefix', consumer, '--workspaces=false', archive,
  ], { build: true });

  const installed = join(consumer, 'node_modules', packageName, 'index.js');
  assert.equal(sha512(installed), sha512(join(root, 'package', 'index.js')));
  const version = run(consumer, node, ['--version']);
  const journals = {};

  for (const mode of ['delete', 'wal']) {
    const directory = mkdtempSync(join(consumer, mode + '-'));
    const concurrency = JSON.parse(run(directory, node, ['-e', `
      require('${packageName}').exercise(process.argv[1]).then(result => console.log(JSON.stringify(result)))
    `, mode]));
    const recovery = [];

    for (const boundary of ['before', 'after']) {
      const home = mkdtempSync(join(consumer, mode + '-' + boundary + '-'));
      const crash = JSON.parse(run(home, node, ['-e', `
        require('${packageName}').interrupt(process.argv[1], process.argv[2] === 'after')
      `, mode, boundary], { interrupted: true }));
      assert.equal(crash.committed, boundary === 'after');

      if (mode === 'wal' || !crash.committed) {
        const journal = mode === 'wal' ? 'probe.db-wal' : 'probe.db-journal';
        assert(crash.files[journal] > 0, 'Missing nonempty journal at interruption');
      }

      const recovered = JSON.parse(run(home, node, ['-e', `
        console.log(JSON.stringify(require('${packageName}').recover(process.argv[1])))
      `, mode]));
      assert.deepEqual(recovered.before, crash.files);
      assert.deepEqual(recovered.state, crash.committed ? [2, 1] : [1, 0]);
      recovery.push({ boundary, ...recovered });
    }

    journals[mode] = { ...concurrency, recovery };
  }

  return { version, journals };
}

try {
  const archive = pack();
  const archiveSha512 = sha512(archive);

  for (const node of runtimes) {
    const result = qualify(node, archive);
    assert.equal(sha512(archive), archiveSha512);
    console.log(JSON.stringify({ archiveSha512, ncc: require('@vercel/ncc/package.json').version, ...result }));
  }
} finally {
  rmSync(root, { recursive: true, force: true });
}
