"""Check hosted or archived resource reports without imposing timing budgets."""
import argparse
import hashlib
import json
from pathlib import Path
import shutil
import subprocess

from run import (BUNDLE, DIST_HASH_FORMAT, HARNESS, REPO, REPORT_VERSION, BehaviorCheckError,
                 build_fingerprints, check_export_report, check_listing,
                 check_metrics, check_operations, check_version, expect, manifest_bytes, operation_counts, summarize)

# Only the original 9394bb0 runner produced the unversioned fixtures supported here.
LEGACY_RUNNER_SHA256 = 'b3728bb33101ccf32f90f06a1564516d6d6036cd35a97f7c1f1af376f9512bad'


def check_provenance(environment):
    for field in ('parser', 'filesystem', 'cache'):
        expect(isinstance(environment.get(field), str) and environment[field], f'missing {field}')

    expect(environment['node'] == 'v' + environment['versions']['node'], 'runtime versions disagree')
    check_metrics(environment['limits'], ('concurrency', 'timeout_seconds'), 'limits')
    expect(environment['limits']['concurrency'] == 1 and environment['limits']['timeout_seconds'] > 0,
           'missing execution limits')

    fingerprints = environment['fingerprints']
    # Legacy reports have no format field. Workspace verification requires an exact match.
    if 'dist_js_format' in fingerprints:
        expect(fingerprints['dist_js_format'] == DIST_HASH_FORMAT, 'unknown dist fingerprint format')
    expect(fingerprints['candidate_sha256'] is None, 'hosted reports must use the production parser')
    files = fingerprints['bundle_js_files']
    check_metrics(environment, ('bundle_bytes', 'bundle_js_bytes'), 'bundle')
    for path, entry in files.items():
        check_metrics(entry, ('bytes',), path)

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


def recorded_paths(row):
    # Offline verification binds the whole report to one runtime and checkout without accessing either.
    command = row.get('command')
    expect(isinstance(command, list) and len(command) >= 2, 'missing recorded command')
    node, script = map(Path, command[:2])
    suffix = BUNDLE.relative_to(REPO) if row['label'].startswith('cli/') else Path('scripts/bench/workload.cjs')
    expect(node.is_absolute() and script.is_absolute() and '..' not in script.parts
           and script.parts[-len(suffix.parts):] == suffix.parts, 'wrong recorded entry point')
    return str(node), script.parents[len(suffix.parts) - 1]


def check_command(row, node, repo, root, samples, fixture_size):
    label = row['label']
    if label == 'control/spawn-floor':
        expect(row.get('command') == ['/bin/true'], 'wrong spawn control')
        return

    cli = [node, str(repo / BUNDLE.relative_to(REPO))]
    helper = [node, str(repo / 'scripts/bench/workload.cjs')]
    if label == 'cli/version':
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
            expected = helper + ['seed', library, count, str(fixture_size), '1']
        else:
            store = library if mode == 'viewer' else str(root / f'{mode}-{count}')
            expected = helper + [mode, store, count, str(fixture_size), str(samples)]

    expect(row.get('command') == expected, f'wrong command for {label}')


def check_cli_output(row, workspace, root):
    """Return the expected disk label and logical bytes after an export, otherwise None."""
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
        return

    result = json.loads(output)
    expect(result['outputDir'] == str(root / 'export'), 'wrong export destination')
    check_export_report(result, expected_ids)
    manifest = result['manifest']
    # The manifest lists every file except itself.
    total = sum(entry['size'] for entry in manifest['files']) + len(manifest_bytes(manifest))
    return f'disk/export/{count}', total


def expected_rows(event, samples):
    expected = {'control/spawn-floor': 2}
    if event == 'peer-smoke':
        return expected, {'sync/1': operation_counts('sync', 1, samples)}

    expected['cli/version'] = samples
    helpers = {}
    for count in (0, 100):
        helpers[f'setup/{count}'] = {}
        for label in ('cli/list', 'cli/export', 'disk/export'):
            expected[f'{label}/{count}'] = samples
        if event == 'workflow_dispatch':
            for mode in ('viewer', 'worker', 'managed', 'sync'):
                helpers[f'{mode}/{count}'] = operation_counts(mode, count, samples)

    if event == 'workflow_dispatch':
        for size in (10240, 1048576, 9437184):
            for shape in ('text', 'dense'):
                label = f'parser/{shape}/{size}'
                helpers[label] = {label: samples}

    return expected, helpers


def check_outcome(directory, summary, cleanup, root):
    expect(summary['success'] is True and summary['failure'] is None and summary['interrupted_by'] is None
           and not (directory / 'failures.jsonl').exists(), 'unsuccessful benchmark')

    expect(root.is_absolute() and root.name.startswith('html-inbox-bench-')
           and str(root) == cleanup['fixture_root'], 'inconsistent fixture root')
    expect(cleanup['fixture_root_removed'] is True and cleanup['children_reaped'] is True
           and cleanup['process_groups_empty'] is True and cleanup['unverified_groups'] == [], 'incomplete cleanup')


def verify(directory, commit, major, event, *, workspace=False):
    def read(name):
        return json.loads((directory / name).read_text())

    environment = read('environment.json')
    summary = read('summary.json')
    root = Path(environment['fixture_root'])
    check_outcome(directory, summary, read('cleanup.json'), root)

    expect(event in ('pull_request', 'workflow_dispatch', 'peer-smoke'), 'unknown report type')
    samples = 2 if event == 'workflow_dispatch' else 1
    counts = [1] if event == 'peer-smoke' else [0, 100]
    expect(environment['commit'] == commit and environment['node'].startswith(f'v{major}.'), 'wrong revision or runtime')
    check_provenance(environment)

    # Versioned reports always use the framed digest. Removing a version must not relax peer checks.
    fingerprints = environment['fingerprints']
    legacy = (not workspace and event != 'peer-smoke' and 'report_version' not in environment
              and 'dist_js_format' not in fingerprints
              and fingerprints['harness_sha256']['scripts/bench/run.py'] == LEGACY_RUNNER_SHA256)
    if legacy:
        version = 1
    else:
        version = environment.get('report_version')
        supported = (REPORT_VERSION,) if workspace else (2, REPORT_VERSION)
        expect('dist_js_format' in fingerprints and type(version) is int and version in supported,
               'unknown report version')

    node = None
    repo = REPO
    if workspace:
        # Do not take executable or candidate paths from the downloaded report.
        node = shutil.which('node')
        expect(node, 'missing workspace runtime')
        node = str(Path(node).resolve())
        actual = build_fingerprints(argparse.Namespace(node=node, candidate=None))
        expect(environment['fingerprints'] == actual, 'report fingerprints differ from workspace')
        runtime = subprocess.check_output([node, '--version'], env={}, text=True, timeout=10).strip()
        expect(environment['node'] == runtime, 'node version differs from workspace')
        parser_version = json.loads((REPO / 'node_modules/parse5/package.json').read_text())['version']
        expect(environment['parser'] == parser_version, 'parser version differs from workspace')

    expect(environment['dirty'] == '', 'dirty source tree')
    check_metrics(environment, ('samples',), 'fixture')
    expect(environment['counts'] == counts and environment['samples'] == samples
           and all(type(n) is int for n in environment['counts']), 'wrong fixture selection')
    expect(environment['sizes'] == [10240, 1048576, 9437184] and all(type(n) is int for n in environment['sizes']),
           'wrong fixture sizes')
    expect(environment['stale_build_inputs'] == [] and environment['allow_stale_build'] is False, 'stale build')

    expected, helpers = expected_rows(event, samples)
    expected.update(dict.fromkeys(helpers, 1))

    rows = []
    pending_disk = None
    for line in (directory / 'samples.jsonl').read_text().splitlines():
        row = json.loads(line)
        label = row['label']
        expect(expected.get(label, 0) > 0, f'unexpected sample: {label}')
        expected[label] -= 1
        if label.startswith('disk/'):
            check_metrics(row, ('logical_bytes', 'allocated_bytes'), label)
            expect(pending_disk == (label, row['logical_bytes']), 'disk row disagrees with preceding export')
            pending_disk = None
            continue

        expect(pending_disk is None, 'missing disk row after export')
        expect(type(row['exit_code']) is int and row['exit_code'] == 0, f'failed sample: {label}')
        if node is None and label != 'control/spawn-floor':
            node, repo = recorded_paths(row)
        check_command(row, node, repo, root, samples, environment['sizes'][0])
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
                pending_disk = check_cli_output(row, workspace, root)
        rows.append(dict(label=label, wall_ms=row['wall_ms'], operations=operations))

    expect(not any(expected.values()), f'missing samples: {expected}')
    for label, group in summary['groups'].items():
        check_metrics(group, ('n',), label)
    expect(summarize(rows) == summary['groups'], 'summary does not match raw samples')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('directory', type=Path)
    parser.add_argument('commit')
    parser.add_argument('major')
    parser.add_argument('event', choices=('pull_request', 'workflow_dispatch', 'peer-smoke'))
    parser.add_argument('--workspace', action='store_true', help='compare with this build and node on PATH')
    try:
        verify(**vars(parser.parse_args()))
    except (BehaviorCheckError, KeyError, TypeError, ValueError, OSError, subprocess.SubprocessError) as error:
        parser.error(f'invalid report: {error}')
