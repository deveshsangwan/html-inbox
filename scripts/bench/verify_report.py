"""Check the report downloaded by the resource workflow without imposing timing budgets."""
import argparse
import hashlib
import json
from pathlib import Path
import shutil

from run import (BUNDLE, DIST_HASH_FORMAT, HARNESS, REPO, REPORT_VERSION, BehaviorCheckError,
                 build_fingerprints, check_export_report, check_listing,
                 check_metrics, check_operations, check_version, expect, operation_counts, summarize)


def check_provenance(environment):
    for field in ('parser', 'filesystem', 'cache'):
        expect(isinstance(environment.get(field), str) and environment[field], f'missing {field}')
    expect(environment['node'] == 'v' + environment['versions']['node'], 'runtime versions disagree')
    expect(environment['limits']['concurrency'] == 1 and environment['limits']['timeout_seconds'] > 0,
           'missing execution limits')

    fingerprints = environment['fingerprints']
    # Legacy reports have no format field. Workspace verification requires an exact match.
    if 'dist_js_format' in fingerprints:
        expect(fingerprints['dist_js_format'] == DIST_HASH_FORMAT, 'unknown dist fingerprint format')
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


def check_command(row, node, root, samples):
    label = row['label']
    cli = [node, str(BUNDLE)]
    helper = [node, str(REPO / 'scripts/bench/workload.cjs')]
    if label == 'control/spawn-floor':
        expected = ['/bin/true']
    elif label == 'cli/version':
        expected = cli + ['--version']
    elif label.startswith('parser/'):
        _, shape, size = label.split('/')
        expected = helper + ['parser', str(root), '0', size, str(samples), shape]
    else:
        mode, count = label.rsplit('/', 1)
        library = str(root / f'library-{count}')
        if mode.startswith('cli/'):
            expected = cli + [mode.split('/')[1], '--json', '--home', library]
            if mode == 'cli/export':
                expected += ['--out', str(root / 'export')]
        elif mode == 'setup':
            expected = helper + ['seed', library, count, '10240', '1']
        else:
            store = library if mode == 'viewer' else str(root / f'{mode}-{count}')
            expected = helper + [mode, store, count, '10240', str(samples)]

    expect(row.get('command') == expected, f'wrong command for {label}')


def check_cli_output(row, workspace):
    label = row['label']
    output = row.get('stdout')
    expect(isinstance(output, str) and output.strip(), f'empty output for {label}')
    if label == 'cli/version':
        if workspace:
            check_version(output)
        return

    count = int(label.rsplit('/', 1)[1])
    expected_ids = [f'bench-{i:05}' for i in range(count)]
    if label.startswith('cli/list/'):
        check_listing(output, expected_ids)
    else:
        check_export_report(json.loads(output), expected_ids)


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
    # A missing version must not downgrade a framed report to the unversioned schema.
    framed = 'dist_js_format' in environment['fingerprints']
    if not workspace and not framed and 'report_version' not in environment:
        version = 1
    else:
        version = environment.get('report_version')
        supported = (REPORT_VERSION,) if workspace else (2, REPORT_VERSION)
        expect(framed and type(version) is int and version in supported, 'unknown report version')

    node = None
    if workspace:
        # Do not take executable or candidate paths from the downloaded report.
        node = shutil.which('node')
        expect(node, 'missing workspace runtime')
        node = str(Path(node).resolve())
        actual = build_fingerprints(argparse.Namespace(node=node, candidate=None))
        expect(environment['fingerprints'] == actual, 'report fingerprints differ from workspace')
        root = Path(environment['fixture_root'])
        expect(root.is_absolute() and root.name.startswith('html-inbox-bench-')
               and str(root) == cleanup['fixture_root'], 'inconsistent fixture root')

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
        if workspace:
            check_command(row, node, root, samples)
        check_metrics(row, ('wall_ms', 'cpu_ms', 'peak_rss_kib', 'runner_peak_rss_kib_at_spawn',
                            'input_blocks', 'output_blocks'), label)
        operations = ()
        if label in helpers:
            expect(row.get('behavior') == 'passed: helper output', f'unchecked helper: {label}')
            operations = check_operations(row['stdout'], helpers[label], environment['sizes'][0], report_version=version)
        else:
            behavior = 'none' if label == 'control/spawn-floor' else 'passed'
            expect(row.get('behavior') == behavior, f'wrong behavior status: {label}')
            if label.startswith('cli/'):
                check_cli_output(row, workspace)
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
    try:
        verify(**vars(parser.parse_args()))
    except (BehaviorCheckError, KeyError, TypeError, ValueError, OSError) as error:
        parser.error(f'invalid report: {error}')
