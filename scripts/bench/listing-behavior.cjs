// Compare exact diagnostics/security outcomes on an owned synthetic fixture.
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');

async function verifyBuilds(directories) {
  assert.equal(directories.length, 3, 'expected three build directories: base, 8 and 32');

  const builds = directories.map(directory => path.resolve(directory));
  const inventories = [];
  for (const dist of builds) {
    const files = {};
    const names = await fs.readdir(dist, { recursive: true });
    for (const name of names.filter(name => name.endsWith('.js'))) {
      const bytes = await fs.readFile(path.join(dist, name));
      files[name] = createHash('sha256').update(bytes).digest('hex');
    }

    assert.ok(files['backend.js'], `missing backend.js in ${dist}`);
    inventories.push(files);
  }

  const hashes = new Set(inventories.map(files => files['backend.js']));
  assert.equal(hashes.size, 3, 'expected three distinct compiled backends');

  const output = path.dirname(builds[0]);
  const manifest = JSON.parse(await fs.readFile(path.join(output, 'environment.json'), 'utf8'));
  for (const [index, variant] of ['base', '8', '32'].entries()) {
    assert.equal(builds[index], path.join(output, `dist-${variant}`), 'expected base, 8 and 32 from one run');
    assert.deepEqual(inventories[index], manifest.builds[variant].files, `compiled files differ for ${variant}`);

    const expected = { ...inventories[0], 'backend.js': inventories[index]['backend.js'] };
    assert.deepEqual(inventories[index], expected, `unexpected supporting files for ${variant}`);
  }

  return builds;
}

async function checkDeniedReads(Backend, home, warnings) {
  // The unbounded parent can reject before other records finish. Give it only
  // one record and fail directory hardening before either sibling starts.
  const deniedHome = await fs.mkdtemp(path.join(home, 'denied-'));
  const record = path.join(deniedHome, 'documents', 'good');
  await fs.cp(path.join(home, 'documents', 'good'), record, { recursive: true });

  const backend = new Backend(deniedHome, warning => warnings.push(warning));
  const chmod = fs.chmod;
  const denied = Object.assign(new Error('synthetic denial'), { code: 'EACCES' });
  let interceptions = 0;

  fs.chmod = async (...args) => {
    if (String(args[0]) === record) {
      interceptions += 1;
      throw denied;
    }

    return chmod(...args);
  };

  try {
    await assert.rejects(backend.getDocumentMetadata('good'), error => error === denied);
    await assert.rejects(backend.getDocument('good'), error => error === denied);
    await assert.rejects(backend.listDocuments(), error => error === denied);
    assert.equal(interceptions, 3);
    return denied.code;
  } finally {
    fs.chmod = chmod;
  }
}

async function recordModes(paths) {
  return Promise.all(paths.map(async file => (await fs.stat(file)).mode & 0o777));
}

async function linkExistingTarget(target, link) {
  await fs.symlink(target, link);
  assert.equal(await fs.realpath(link), await fs.realpath(target));
}

async function main() {
  const [fixture, ...directories] = process.argv.slice(2);
  const home = path.resolve(fixture);
  const builds = await verifyBuilds(directories);
  await fs.mkdir(home, { mode: 0o700 }); // Refuse an existing path, including real libraries.
  const results = [];

  try {
    for (const dist of builds) {
      const warnings = [];
      const Backend = require(path.join(dist, 'backend.js')).LocalDocumentBackend;
      const documents = path.join(home, 'documents');
      await fs.rm(documents, { recursive: true, force: true });
      const backend = new Backend(home, warning => warnings.push(warning));
      for (const id of ['good', 'json', 'missing', 'directory-link', 'metadata-link', 'html-link', 'identity']) {
        const directory = path.join(documents, id);
        await fs.mkdir(directory, { recursive: true, mode: 0o755 });
        await fs.writeFile(path.join(directory, 'metadata.json'), JSON.stringify({ schemaVersion: 1, id,
          title: id, type: 'report', sourceFileName: 'fixture.html', createdAt: '2026-11-07T00:00:00.000Z' }), { mode: 0o644 });
        await fs.writeFile(path.join(directory, 'index.html'), '<html>fixture</html>', { mode: 0o644 });
      }
      await fs.mkdir(path.join(documents, 'unsafe name'));
      await fs.writeFile(path.join(documents, 'json/metadata.json'), '{');
      await fs.rm(path.join(documents, 'missing/index.html'));
      await fs.rm(path.join(documents, 'directory-link'), { recursive: true });
      await linkExistingTarget(path.join(documents, 'good'), path.join(documents, 'directory-link'));
      for (const [id, file] of [['metadata-link', 'metadata.json'], ['html-link', 'index.html']]) {
        await fs.rm(path.join(documents, id, file));
        await linkExistingTarget(path.join(documents, 'good', file), path.join(documents, id, file));
      }
      const identityPath = path.join(documents, 'identity/metadata.json');
      const identity = JSON.parse(await fs.readFile(identityPath, 'utf8'));
      await fs.writeFile(identityPath, JSON.stringify({ ...identity, id: 'different' }));

      // Creation modes are masked by umask. Prove that listing actually repairs all three paths.
      const good = path.join(documents, 'good');
      const metadata = path.join(good, 'metadata.json');
      const html = path.join(good, 'index.html');
      const paths = [good, metadata, html];
      await fs.chmod(good, 0o755);
      await fs.chmod(metadata, 0o644);
      await fs.chmod(html, 0o644);
      const initialModes = await recordModes(paths);
      assert.deepEqual(initialModes, [0o755, 0o644, 0o644]);

      const records = await backend.listDocuments();
      assert.deepEqual(records.map(record => record.id), ['good']);
      assert.equal(warnings.length, 6);
      const modes = await recordModes(paths);
      assert.deepEqual(modes, [0o700, 0o600, 0o600]);

      assert.equal(await backend.getDocumentMetadata('absent'), null);
      assert.equal(await backend.getDocumentMetadata('../escape'), null);

      const deniedCode = await checkDeniedReads(Backend, home, warnings);
      assert.equal(warnings.length, 6, 'missing, unsafe and permission probes must add no warnings');
      results.push({ records, warnings: warnings.sort(), initialModes, modes, deniedCode });
    }
    for (const result of results) assert.deepEqual(result, results[0]);
    console.log(JSON.stringify({ node: process.version, builds, results, equivalent: true }));
  } finally {
    await fs.rm(home, { recursive: true, force: true });
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
