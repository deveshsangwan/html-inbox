"""Check the report downloaded by the resource workflow without imposing timing budgets."""
import argparse
import hashlib
import json
import math
from pathlib import Path
import shutil

from run import HARNESS, REPO, build_fingerprints, check_list_ids, check_operations, expect, operation_counts, summarize


def check_provenance(environment):
    for field in ('parser', 'filesystem', 'cache'):
        expect(isinstance(environment.get(field), str) and environment[field], f'missing {field}')
    expect(environment['node'] == 'v' + environment['versions']['node'], 'runtime versions disagree')
    expect(environment['limits']['concurrency'] == 1 and environment['limits']['timeout_seconds'] > 0,
           'missing execution limits')

    fingerprints = environment['fingerprints']
    expect(fingerprints['candidate_sha256'] is None, 'hosted reports must use the production parser')
    files = fingerprints['bundle_js_files']
    entry = files.get('packages/cli/bundle/index.js')
    expect(entry and entry['sha256'] == fingerprints['bundle_sha256']
           and entry['bytes'] == environment['bundle_bytes'], 'invalid bundle entrypoint')
    manifest = json.dumps(files, sort_keys=True, separators=(',', ':')).encode()
    expect(hashlib.sha256(manifest).hexdigest() == fingerprints['bundle_js_sha256'], 'bundle manifest mismatch')
    expect(sum(file['bytes'] for file in files.values()) == environment['bundle_js_bytes'], 'wrong bundle size')

    hashes = [fingerprints.get(field) for field in ('dist_js_sha256', 'node_sha256', 'lockfile_sha256')]
    hashes.extend(fingerprints['harness_sha256'].get(str(path.relative_to(REPO))) for path in HARNESS)
    hashes.extend(file['sha256'] for file in files.values())
    for digest in hashes:
        expect(isinstance(digest, str) and len(digest) == 64 and all(c in '0123456789abcdef' for c in digest),
               'missing or invalid build fingerprint')


def check_metrics(row, fields, label):
    expect(isinstance(row, dict), f'missing counters for {label}')
    for field in fields:
        value = row.get(field)
        expect(type(value) in (int, float) and math.isfinite(value) and value >= 0,
               f'invalid {field} for {label}')


def check_operation_resources(row, size):
    label = row['label']
    amount = int(label.rsplit('/', 1)[1])
    check_metrics(row.get('io'), ('rchar', 'wchar', 'read_bytes', 'write_bytes', 'cancelled_write_bytes'), label)
    storage = ('commits', 'htmlOpens', 'htmlBytesRead', 'hashPasses', 'bodyTransfers')
    if label.startswith(('peer/initial/', 'peer/noop/', 'peer/repair/')):
        check_metrics(row.get('source'), storage, label)
        check_metrics(row.get('receiver'), storage, label)
        check_metrics(row.get('wire'), ('requests', 'rejected', 'requestBytes', 'responseBytes'), label)
        check_metrics(row, ('transferred',), label)
        phase = label.split('/')[1]
        transfers = {'initial': amount, 'noop': 0, 'repair': 1}[phase]
        expect(row['transferred'] == row['receiver']['bodyTransfers'] == transfers, f'wrong transfers for {label}')
        expect(row['wire']['requests'] > 0 and row['wire']['rejected'] == 0, f'invalid requests for {label}')
        # A future receiver may commit multiple bodies together.
        expect(not transfers or row['receiver']['commits'] > 0, f'missing commit for {label}')
    elif label.startswith(('managed/', 'peer/source-')):
        if 'status/' in label:
            check_metrics(row, ('records',), label)
            expect(row['records'] == amount, f'wrong record count for {label}')
        else:
            check_metrics(row.get('source'), storage, label)
            if 'publish/' in label:
                check_metrics(row, ('bodyBytes',), label)
                expect(row['bodyBytes'] == amount * size, f'wrong publication size for {label}')
    elif label.startswith('parser/'):
        expect(row.get('bytes') == amount, f'wrong parser input size for {label}')
    elif label.startswith('viewer/') and not label.startswith('viewer/idle/'):
        check_metrics(row, ('response_bytes',), label)
        expect(row['response_bytes'] == size if 'content/' in label else row['response_bytes'] > 0,
               f'wrong response size for {label}')


def check_cli_output(label, output):
    expect(isinstance(output, str) and output.strip(), f'empty output for {label}')
    if label == 'cli/version':
        return

    count = int(label.rsplit('/', 1)[1])
    if label.startswith('cli/list/'):
        check_list_ids(output, [f'bench-{i:05}' for i in range(count)])
    else:
        result = json.loads(output)
        expect(result['manifest']['documentCount'] == count, 'wrong export count')


def verify(directory, commit, major, event, *, workspace=False):
    def read(name):
        return json.loads((directory / name).read_text())

    environment = read('environment.json')
    summary = read('summary.json')
    cleanup = read('cleanup.json')
    expect(event in ('pull_request', 'workflow_dispatch'), 'unknown report type')
    full = event == 'workflow_dispatch'
    samples = 2 if full else 1
    expect(environment['commit'] == commit and environment['node'].startswith(f'v{major}.'), 'wrong revision or runtime')
    check_provenance(environment)
    if workspace:
        # Do not take executable or candidate paths from the downloaded report.
        node = shutil.which('node')
        expect(node, 'missing workspace runtime')
        actual = build_fingerprints(argparse.Namespace(node=node, candidate=None))
        expect(environment['fingerprints'] == actual, 'report fingerprints differ from workspace')

    expect(not environment['dirty'], 'dirty source tree')
    expect(environment['counts'] == [0, 100] and environment['samples'] == samples, 'wrong fixture selection')
    expect(environment['sizes'] == [10240, 1048576, 9437184], 'wrong fixture sizes')
    expect(not environment['stale_build_inputs'] and not environment['allow_stale_build'], 'stale build')
    expect(summary['success'] and not (directory / 'failures.jsonl').exists(), 'unsuccessful benchmark')
    expect(cleanup['fixture_root_removed'] and cleanup['children_reaped'] and cleanup['process_groups_empty']
           and not cleanup['unverified_groups'], 'incomplete cleanup')

    expected = {'control/spawn-floor': 2, 'cli/version': samples}
    helpers = {}
    for count in (0, 100):
        helpers[f'setup/{count}'] = {}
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
            check_metrics(row, ('logical_bytes', 'allocated_bytes'), label)
            expect(row['logical_bytes'] > 0, 'empty export')
            continue

        expect(row['exit_code'] == 0, f'failed sample: {label}')
        check_metrics(row, ('wall_ms', 'cpu_ms', 'peak_rss_kib', 'runner_peak_rss_kib_at_spawn',
                            'input_blocks', 'output_blocks'), label)
        operations = ()
        if label in helpers:
            expect(row.get('behavior') == 'passed: helper output', f'unchecked helper: {label}')
            operations = check_operations(row['stdout'], helpers[label])
            for sample in row['stdout'].splitlines():
                check_operation_resources(json.loads(sample), environment['sizes'][0])
        else:
            behavior = 'none' if label == 'control/spawn-floor' else 'passed'
            expect(row.get('behavior') == behavior, f'wrong behavior status: {label}')
            if label.startswith('cli/'):
                check_cli_output(label, row.get('stdout'))
        rows.append(dict(label=label, wall_ms=row['wall_ms'], operations=operations))

    expect(not any(expected.values()), f'missing samples: {expected}')
    expect(summarize(rows) == summary['groups'], 'summary does not match raw samples')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('directory', type=Path)
    parser.add_argument('commit')
    parser.add_argument('major')
    parser.add_argument('event')
    parser.add_argument('--workspace', action='store_true', help='compare with this build and node on PATH')
    verify(**vars(parser.parse_args()))
