"""Check the report downloaded by the resource workflow without imposing timing budgets."""
import json
from pathlib import Path
import sys

from run import check_operations, expect, operation_counts, summarize


def verify(directory, commit, major, event):
    def read(name):
        return json.loads((directory / name).read_text())

    environment = read('environment.json')
    summary = read('summary.json')
    cleanup = read('cleanup.json')
    full = event == 'workflow_dispatch'
    samples = 2 if full else 1
    expect(environment['commit'] == commit and environment['node'].startswith(f'v{major}.'), 'wrong revision or runtime')
    expect(environment['counts'] == [0, 100] and environment['samples'] == samples, 'wrong fixture selection')
    expect(not environment['stale_build_inputs'] and not environment['allow_stale_build'], 'stale build')
    expect(summary['success'] and not (directory / 'failures.jsonl').exists(), 'unsuccessful benchmark')
    expect(cleanup['fixture_root_removed'] and cleanup['children_reaped'] and cleanup['process_groups_empty']
           and not cleanup['unverified_groups'], 'incomplete cleanup')

    expected = {'control/spawn-floor': 2, 'cli/version': samples}
    helpers = {}
    for count in (0, 100):
        expected[f'setup/{count}'] = 1
        for label in ('cli/list', 'cli/export', 'disk/export'):
            expected[f'{label}/{count}'] = samples
        if full:
            for mode in ('viewer', 'worker', 'managed', 'sync'):
                helpers[f'{mode}/{count}'] = operation_counts(mode, count, samples)

    if full:
        for size in (10240, 1048576, 9437184):
            for shape in ('text', 'dense'):
                label = f'parser/{shape}/{size}'
                helpers[label] = {label: samples}
        expected.update(dict.fromkeys(helpers, 1))

    rows = []
    for line in (directory / 'samples.jsonl').read_text().splitlines():
        row = json.loads(line)
        label = row['label']
        expect(expected.get(label, 0) > 0, f'unexpected sample: {label}')
        expected[label] -= 1
        if label.startswith('disk/'):
            expect(row['logical_bytes'] > 0, 'empty export')
            continue
        expect(row['exit_code'] == 0, f'failed sample: {label}')
        if label in helpers:
            row['operations'] = check_operations(row['stdout'], helpers[label])
        rows.append(row)

    expect(not any(expected.values()), f'missing samples: {expected}')
    expect(summarize(rows) == summary['groups'], 'summary does not match raw samples')


if __name__ == '__main__':
    verify(Path(sys.argv[1]), *sys.argv[2:])
