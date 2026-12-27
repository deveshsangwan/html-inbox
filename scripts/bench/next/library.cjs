const assert = require('node:assert/strict');
const { renderIndex, renderHubIndex } = require('../../../packages/cli/dist/viewer-render.js');

const pageSize = 50;
const options = { timeZone: 'UTC' };
const liveOptions = { ...options, deletion: { token: Buffer.alloc(32).toString('base64url') } };

function fixture(count, view) {
  const names = view === 'hub' ? ['zulu', 'alpha'] : [''];
  const sources = names.map(name => ({ name, available: true, documents: [] }));

  for (let index = 0; index < count; index++) {
    const id = String(index).padStart(5, '0');
    const source = sources[index % names.length];

    source.documents.push({
      schemaVersion: 1,
      id: 'doc-' + id,
      title: 'Report ' + id,
      type: 'report',
      sourceFileName: 'summary-' + id + '.html',
      createdAt: new Date(Date.UTC(2026, 11, 1) - Math.floor(index / 4) * 1000).toISOString(),
    });
  }

  const documents = sources[0].documents;
  documents.at(-1).title = documents[0].title;
  documents.at(-1).sourceFileName = 'needle.html';

  return sources;
}

function render(sources, query = '', inbox = '', page, settingsBase = options) {
  const settings = page ? { ...settingsBase, listingPage: { number: page } } : settingsBase;

  if (sources[0].name) {
    return renderHubIndex(sources, query, inbox, settings);
  }

  return renderIndex(sources[0].documents, query, settings);
}

function keys(html) {
  return Array.from(html.matchAll(/data-document-key="([^"]+)"/g), match => match[1]);
}

function matches(document, name, term) {
  const fields = [document.title, document.type, document.sourceFileName];

  if (name) {
    fields.push(name);
  }

  const origin = document.origin;

  if (origin) {
    fields.push(origin.inboxId, origin.documentId, origin.detached ? 'detached' : 'imported');
  }

  return fields.join(' ').toLowerCase().includes(term);
}

// The fixture sources already have descending timestamps and ascending IDs within ties.
function project(sources, query = '', inbox = '', limit = pageSize) {
  const term = query.trim().slice(0, 200).toLowerCase();
  const candidates = [];
  const page = sources.map(source => ({ ...source, documents: [] }));

  for (const [index, { name, documents }] of sources.entries()) {
    if (inbox && name !== inbox) {
      continue;
    }

    const groups = new Map();
    let kept = 0;

    for (const document of documents) {
      if (term && !matches(document, name, term)) {
        continue;
      }

      const latest = groups.get(document.title);

      if (latest) {
        latest.earlier++;
        continue;
      }

      if (kept === limit) {
        continue;
      }

      const candidate = { document, index, name, earlier: 0 };
      candidates.push(candidate);
      kept++;

      if (!term) {
        groups.set(document.title, candidate);
      }
    }
  }

  candidates.sort((left, right) =>
    right.document.createdAt.localeCompare(left.document.createdAt) ||
    left.name.localeCompare(right.name) ||
    left.document.id.localeCompare(right.document.id));

  const rows = candidates.slice(0, limit);

  for (const { document, index } of rows) {
    page[index].documents.push(document);
  }

  return { page, rows };
}

function check() {
  const sources = fixture(120, 'hub');
  const [zulu, alpha] = sources;
  const older = zulu.documents.at(-1);
  const longTitle = 'a'.repeat(198) + '🌐';
  const originId = 'f10eb881-dc39-4177-b31a-048903570c6d';

  // Only the origin display fields reach the renderer in this in-memory probe.
  older.origin = { inboxId: originId, documentId: 'remote-id', detached: true };
  alpha.documents[0].origin = { inboxId: originId, documentId: 'peer-id', detached: false };
  alpha.documents[0].title = zulu.documents[0].title;
  alpha.documents[1].title = longTitle;
  alpha.documents[2].title = 'Café & tea';
  alpha.documents[2].type = 'briefing';
  sources.push({ name: 'offline', available: false, documents: [] });

  const { page, rows } = project(sources);
  const complete = render(sources);
  assert.match(render(page), /Results are incomplete/);
  assert.match(render(page, '', 'offline'), /No readable documents/);
  assert.deepEqual(keys(render(page)), keys(complete).slice(0, pageSize));
  assert.equal(rows.find(row => row.document === zulu.documents[0]).earlier, 1);
  assert.equal(rows.find(row => row.document === alpha.documents[0]).earlier, 0);
  assert.ok(!keys(render(page)).includes('zulu/' + older.id));

  const queries = [' r ', 'rt 00', 'FiNg', 'mmary-0', 'ZULU', 'html zulu', originId,
    'remote-id', 'DETACHED', 'imported', 'peer-id imported', ' & ', 'CAFÉ', 'cafe\u0301',
    'tea brief', 'report needle', 'needle', 'Report 00000', longTitle + 'extra', 'doc-00000'];

  for (const inbox of ['', 'alpha', 'zulu', 'offline']) {
    for (const query of queries) {
      const expected = keys(render(sources, query, inbox));
      const all = project(sources, query, inbox, 120);
      const first = project(sources, query, inbox);

      const live = [];
      const pageCount = Math.max(1, Math.ceil(expected.length / pageSize));
      for (let number = 1; number <= pageCount; number++) {
        live.push(...keys(render(sources, query, inbox, number)));
      }

      assert.deepEqual(live, expected, query);
      assert.deepEqual(keys(render(all.page)), expected, query);
      assert.deepEqual(keys(render(first.page)), expected.slice(0, pageSize), query);
    }
  }

  assert.deepEqual(keys(render(sources, 'report needle')), ['zulu/' + older.id]);
  assert.deepEqual(keys(render(sources, 'Report 00000')), ['alpha/doc-00001', 'zulu/doc-00000', 'zulu/' + older.id]);
  assert.deepEqual(keys(render(sources, longTitle + 'extra')), ['alpha/doc-00003']);
  assert.deepEqual(keys(render(sources, 'cafe\u0301')), []);

  const originals = alpha.documents.filter(document => !document.origin);
  const snapshot = renderIndex(originals, '', { ...options, clientSearch: true, basePath: '/i/fixture' });
  const attributes = Array.from(snapshot.matchAll(/data-document-key="([^"]+)" data-search-text="([^"]+)"/g),
    ([, id, text]) => ({ id, text: text.replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code))) }));

  assert.equal(attributes.length, originals.length);

  for (const query of queries) {
    const term = query.trim().slice(0, 200).toLowerCase();
    const ids = attributes.filter(row => row.text.includes(term)).map(row => row.id);

    assert.deepEqual(ids, keys(renderIndex(originals, query, options)), query);
  }

  zulu.documents.pop();
  assert.deepEqual(keys(render(project(sources, 'needle').page)), []);
  assert.deepEqual(keys(render(sources, 'needle')), []);
  assert.deepEqual(keys(render(sources, 'needle', '', 1)), []);

  console.log(JSON.stringify({ node: process.version, hub_cases: queries.length * 4, static_cases: queries.length, passed: true }));
}

function measure(count, view, mode, copies) {
  assert.ok([100, 1000, 10000].includes(count));
  assert.ok(['viewer', 'hub'].includes(view));
  assert.ok(['full', 'page', 'live', 'live-full'].includes(mode));
  assert.ok(copies === 1 || (copies === 4 && count === 1000));

  const inputs = Array.from({ length: copies }, () => fixture(count, view));
  const before = process.memoryUsage().rss;
  const start = performance.now();
  const bodies = inputs.map(sources => {
    if (mode === 'live' || mode === 'live-full') {
      return render(sources, '', '', mode === 'live' ? 1 : undefined, liveOptions);
    }

    return render(mode === 'full' ? sources : project(sources).page);
  });
  const bytes = bodies.reduce((total, body) => total + Buffer.byteLength(body), 0);
  const elapsed = performance.now() - start;
  const rss = process.memoryUsage().rss;
  const peak = process.resourceUsage().maxRSS;
  const rows = mode === 'full' || mode === 'live-full' ? count : pageSize;

  for (const body of bodies) {
    assert.equal(keys(body).length, rows);
    if (mode === 'live' || mode === 'live-full') {
      assert.equal(body.match(/data-delete-document /g)?.length, rows);
    }
  }

  const sources = inputs[0];
  const older = sources[0].documents.at(-1);
  const expected = (view === 'hub' ? 'zulu/' : '') + older.id;
  const searchMs = [];

  for (let run = 0; run < 3; run++) {
    const start = performance.now();
    const body = render(sources, 'NEEDLE');
    searchMs.push(performance.now() - start);

    assert.deepEqual(keys(body), [expected]);
  }

  assert.deepEqual(keys(render(project(sources, 'NEEDLE').page)), [expected]);
  assert.deepEqual(keys(render(sources, 'NEEDLE', '', 1)), [expected]);
  console.log(JSON.stringify({
    node: process.version, count, view, mode, copies, rows_per_body: rows, total_bytes: bytes,
    render_ms: elapsed, rss_before_bytes: before, rss_after_bytes: rss, peak_rss_kib: peak,
    full_search_ms: searchMs,
  }));
}

const [size, view, mode, copies] = process.argv.slice(2);

if (size === 'check') {
  check();
} else {
  measure(Number(size), view, mode, Number(copies));
}
