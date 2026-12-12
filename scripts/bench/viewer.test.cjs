const assert = require('node:assert/strict');
const { test } = require('node:test');
const { assertViewerIndex } = require('./workload.cjs');

test('viewer index requires an empty state or the complete set of fixture links', () => {
  const empty = '<h2 id="empty-title">No documents yet</h2>';
  const first = '<a href="/documents/bench-00000">Benchmark 0</a>';
  const second = '<a href="/documents/bench-00001">Benchmark 1</a>';

  assertViewerIndex(empty, 0);
  assertViewerIndex(second + first, 2);
  assert.throws(() => assertViewerIndex('', 0), assert.AssertionError);
  assert.throws(() => assertViewerIndex('Benchmark 0', 2), assert.AssertionError);
  assert.throws(() => assertViewerIndex(first + first, 2), assert.AssertionError);
  assert.throws(() => assertViewerIndex(first + empty, 1), assert.AssertionError);
  assert.throws(() => assertViewerIndex(`<!--${first}-->`, 1), assert.AssertionError);
  assert.throws(() => assertViewerIndex(`<!--${empty}-->`, 0), assert.AssertionError);
  assert.throws(() => assertViewerIndex(first.replace('href', 'data-href'), 1), assert.AssertionError);
});
