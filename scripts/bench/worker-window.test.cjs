const assert = require('node:assert/strict');
const { test } = require('node:test');
const { recordWorkerWindows } = require('./workload.cjs');

const worker = { status: () => ({ processState: 'idle' }) };

test('an idle status cannot start sampling before zero-route bookkeeping commits', async () => {
  let observedPending;
  let commit;
  const pending = new Promise(resolve => { observedPending = resolve; });
  const committed = new Promise(resolve => { commit = resolve; });
  let reads = 0;
  const labels = [];
  const running = recordWorkerWindows({
    worker, intervalMs: 1, passCount: () => 1, samples: 1,
    async readWorker() {
      if (++reads === 1) {
        observedPending();
        return { lastRunAt: null, lastError: null };
      }
      await committed;
      return { lastRunAt: 123, lastError: null };
    },
    async record(label, operation) {
      labels.push('started');
      const row = await operation();
      labels.push(label(row));
      assert.equal(row.completed_run_at, 123);
      return row;
    },
  });

  try {
    await Promise.race([pending, running]);
    assert.deepEqual(labels, []);
  } finally {
    commit();
    await running;
  }

  assert.deepEqual(labels, ['started', 'worker/idle']);
});

test('a background pass inside a window gets its own label and completes before the next idle sample', async () => {
  const observations = [{ lastRunAt: 10 }, { lastRunAt: 10 }, { lastRunAt: 20 }];
  const rows = [];
  let passes = 1;
  await recordWorkerWindows({
    worker, intervalMs: 1, passCount: () => passes, samples: 2,
    async readWorker() { return { ...observations.shift(), lastError: null }; },
    async record(label, operation) {
      const pending = operation();
      if (rows.length === 0) passes++;
      const row = await pending;
      rows.push([label(row), row.passes, row.completed_run_at]);
      return row;
    },
  });

  assert.deepEqual(rows, [['worker/maintenance', 1, 10], ['worker/idle', 0, 20]]);
  assert.deepEqual(observations, []);
});

test('a failed startup pass cannot produce an idle observation', async () => {
  await assert.rejects(recordWorkerWindows({
    worker, passCount: () => 1, samples: 1,
    readWorker: async () => ({ lastRunAt: 10, lastError: 'worker-pass-failed' }),
    record: () => assert.fail('unexpected worker sample'),
  }), /zero-route worker pass failed/);
});

test('unexpected startup passes prevent sampling', async () => {
  for (const passes of [0, 2]) {
    await assert.rejects(recordWorkerWindows({
      worker, samples: 1, passCount: () => passes,
      readWorker: async () => ({ lastRunAt: 123, lastError: null }),
      record: () => assert.fail('unexpected worker sample'),
    }), /exactly one startup pass/);
  }
});

test('multiple passes within a window cannot establish the next idle boundary', async () => {
  let passes = 1;
  await assert.rejects(recordWorkerWindows({
    worker, samples: 1, intervalMs: 1, passCount: () => passes,
    readWorker: async () => ({ lastRunAt: 123, lastError: null }),
    async record(label, operation) {
      passes += 2;
      return operation();
    },
  }), /overlapping passes/);
});

test('a pass between observations conservatively marks the next window as maintenance', async () => {
  const windows = [];
  let passes = 1;
  await recordWorkerWindows({
    worker, samples: 3, intervalMs: 1, passCount: () => passes,
    readWorker: async () => ({ lastRunAt: passes * 10, lastError: null }),
    async record(label, operation) {
      const row = await operation();
      windows.push([label(row), row.completed_run_at]);
      if (windows.length === 1) passes++;
      return row;
    },
  });

  assert.deepEqual(windows, [['worker/idle', 10], ['worker/maintenance', 10], ['worker/idle', 20]]);
});
