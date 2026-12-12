"""Exercise both verifier profiles against real reports and change one observation at a time."""
import json
from pathlib import Path
import shutil
import tarfile
import tempfile
import unittest
from unittest.mock import patch

from run import BUNDLE, DIST_HASH_FORMAT, REPO, REPORT_VERSION, BehaviorCheckError, check_operations
from verify_report import verify

ARCHIVE = Path(__file__).parent / 'evidence/9394bb0/qualification.tar.gz'
COMMIT = '9394bb0a898cbf4088c558e3ab9da2c5dc733120'
V2_ARCHIVE = Path(__file__).parent / 'evidence/bc5ffe0/qualification.tar.gz'
V2_COMMIT = 'bc5ffe0df323d728a797b96ea3ce0da9b5bfdfb7'


class ReportTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.directory = Path(temp.name)

    def load_report(self, profile, source=ARCHIVE):
        with tarfile.open(source) as archive:
            for name in ('environment.json', 'cleanup.json', 'summary.json', 'samples.jsonl'):
                with archive.extractfile(f'{profile}/{name}') as stream:
                    (self.directory / name).write_bytes(stream.read())

        return list(map(json.loads, (self.directory / 'samples.jsonl').read_text().splitlines()))

    def write_samples(self, rows):
        (self.directory / 'samples.jsonl').write_text('\n'.join(map(json.dumps, rows)))

    def test_valid_profiles_and_missing_sample(self):
        for event, profile in [('pull_request', 'cli'), ('workflow_dispatch', 'full')]:
            for major in (20, 24):
                with self.subTest(event=event, major=major):
                    rows = self.load_report(f'{profile}{major}')
                    verify(self.directory, COMMIT, major, event)
                    self.write_samples(rows[:-1])
                    with self.assertRaisesRegex(BehaviorCheckError, 'missing samples'):
                        verify(self.directory, COMMIT, major, event)

    def test_process_metrics_behavior_and_summary(self):
        rows = self.load_report('cli20')
        for key, value in [('peak_rss_kib', None), ('input_blocks', -1), ('cpu_ms', float('inf')),
                           ('runner_peak_rss_kib_at_spawn', True), ('behavior', 'none'), ('wall_ms', 100),
                           ('stdout', '')]:
            with self.subTest(key=key):
                self.write_samples([rows[0], {**rows[1], key: value}, *rows[2:]])
                with self.assertRaises(BehaviorCheckError):
                    verify(self.directory, COMMIT, 20, 'pull_request')

    def test_empty_list_must_be_an_array(self):
        rows = self.load_report('cli20')
        listing = next(row for row in rows if row['label'] == 'cli/list/0')
        for payload in ('{}', '""'):
            with self.subTest(payload=payload):
                listing['stdout'] = payload
                self.write_samples(rows)
                with self.assertRaisesRegex(BehaviorCheckError, 'JSON array'):
                    verify(self.directory, COMMIT, 20, 'pull_request')

    def test_list_metadata_and_export_snapshot(self):
        rows = self.load_report('cli20')
        listing = next(row for row in rows if row['label'] == 'cli/list/100')
        documents = json.loads(listing['stdout'])
        documents[0].pop('title')
        listing['stdout'] = json.dumps(documents)
        self.write_samples(rows)
        with self.assertRaisesRegex(BehaviorCheckError, 'wrong list metadata'):
            verify(self.directory, COMMIT, 20, 'pull_request')

        rows = self.load_report('cli20')
        export = next(row for row in rows if row['label'] == 'cli/export/100')
        result = json.loads(export['stdout'])
        result['manifest']['files'][0]['size'] += 1
        export['stdout'] = json.dumps(result)
        self.write_samples(rows)
        with self.assertRaisesRegex(BehaviorCheckError, 'invalid snapshot hash'):
            verify(self.directory, COMMIT, 20, 'pull_request')

    def test_workspace_checks_harness_digest_cli_command_and_version(self):
        rows = self.load_report('cli20')
        node = str(Path(shutil.which('node')).resolve())
        for row in rows:
            if row['label'].startswith('cli/'):
                row['command'][:2] = [node, str(BUNDLE)]
            if row['label'].startswith('setup/'):
                row['command'][:2] = [node, str(REPO / 'scripts/bench/workload.cjs')]
        version = next(row for row in rows if row['label'] == 'cli/version')
        version['stdout'] = json.loads((REPO / 'packages/cli/package.json').read_text())['version'] + '\n'
        self.write_samples(rows)

        path = self.directory / 'environment.json'
        environment = json.loads(path.read_text())
        environment['report_version'] = REPORT_VERSION
        environment['fingerprints']['dist_js_format'] = DIST_HASH_FORMAT
        path.write_text(json.dumps(environment))
        with patch('verify_report.build_fingerprints', return_value=environment['fingerprints']):
            verify(self.directory, COMMIT, 20, 'pull_request', workspace=True)
            setup = next(row for row in rows if row['label'] == 'setup/100')
            for row, field, value in [(version, 'stdout', 'wrong\n'), (version, 'command', ['/wrong/node', str(BUNDLE)]),
                                      (setup, 'command', [*setup['command'][:-1], '2'])]:
                with self.subTest(field=field, label=row['label']):
                    original = row[field]
                    row[field] = value
                    self.write_samples(rows)
                    with self.assertRaisesRegex(BehaviorCheckError, 'package version|wrong command'):
                        verify(self.directory, COMMIT, 20, 'pull_request', workspace=True)
                    row[field] = original
            self.write_samples(rows)

            changed = json.loads(path.read_text())
            changed['fingerprints']['harness_sha256']['scripts/bench/run.py'] = '0' * 64
            path.write_text(json.dumps(changed))
            with self.assertRaisesRegex(BehaviorCheckError, 'differ from workspace'):
                verify(self.directory, COMMIT, 20, 'pull_request', workspace=True)

    def test_unknown_dist_format_is_not_a_legacy_report(self):
        self.load_report('cli20')
        path = self.directory / 'environment.json'
        environment = json.loads(path.read_text())
        environment['fingerprints']['dist_js_format'] = 'unknown'
        path.write_text(json.dumps(environment))
        with self.assertRaisesRegex(BehaviorCheckError, 'unknown dist fingerprint format'):
            verify(self.directory, COMMIT, 20, 'pull_request')

    def test_provenance_is_required_even_when_samples_match(self):
        self.load_report('cli20')
        path = self.directory / 'environment.json'
        environment = json.loads(path.read_text())
        for key, value in [('filesystem', ''), ('parser', None), ('bundle_js_bytes', 0),
                           ('bundle_js_files', {}), ('bundle_js_sha256', '0' * 64), ('harness_sha256', {}),
                           ('candidate_sha256', '0' * 64)]:
            with self.subTest(key=key):
                container = environment if key in environment else environment['fingerprints']
                original = container[key]
                container[key] = value
                path.write_text(json.dumps(environment))
                with self.assertRaises(BehaviorCheckError):
                    verify(self.directory, COMMIT, 20, 'pull_request')
                container[key] = original

    def test_new_peer_samples_require_history_and_the_api_deadline(self):
        rows = self.load_report('full20')
        peer = next(row for row in rows if row['label'] == 'sync/100')
        noop = next(row for row in map(json.loads, peer['stdout'].splitlines()) if row['label'] == 'peer/noop/100')
        expected = {noop['label']: 1}
        check_operations(json.dumps(noop), expected, report_version=1)
        noop.update(historyReady=True, deadlineMs=300_000)
        check_operations(json.dumps(noop), expected, report_version=2)
        for side in ('source', 'receiver'):
            noop[side]['ledgerReplacementBytes'] = 4096 * noop[side]['commits']
        check_operations(json.dumps(noop), expected)
        for key, value in [('historyReady', False), ('deadlineMs', 30_000)]:
            with self.subTest(key=key):
                missing = noop.copy()
                del missing[key]
                for changed in (missing, {**noop, key: value}):
                    with self.assertRaises(BehaviorCheckError):
                        check_operations(json.dumps(changed), expected)

    def test_offline_reports_retain_the_pre_observer_formats(self):
        for archive, commit in ((ARCHIVE, COMMIT), (V2_ARCHIVE, V2_COMMIT)):
            for major in (20, 24):
                with self.subTest(commit=commit, major=major):
                    self.load_report(f'full{major}', archive)
                    verify(self.directory, commit, major, 'workflow_dispatch')
                    with self.assertRaisesRegex(BehaviorCheckError, 'report version'):
                        verify(self.directory, commit, major, 'workflow_dispatch', workspace=True)

        self.load_report('full20', V2_ARCHIVE)
        path = self.directory / 'environment.json'
        environment = json.loads(path.read_text())
        del environment['report_version']
        path.write_text(json.dumps(environment))
        with self.assertRaisesRegex(BehaviorCheckError, 'report version'):
            verify(self.directory, V2_COMMIT, 20, 'workflow_dispatch')

        path.write_text(json.dumps({**environment, 'report_version': REPORT_VERSION}))
        with self.assertRaisesRegex(BehaviorCheckError, 'ledgerReplacementBytes'):
            verify(self.directory, V2_COMMIT, 20, 'workflow_dispatch')

    def test_peer_bytes_track_commits_including_empty_publication(self):
        rows = self.load_report('full20', V2_ARCHIVE)
        for row in rows:
            if not row['label'].startswith('sync/'):
                continue

            operations = {op['label']: op for op in map(json.loads, row['stdout'].splitlines())}
            for label, sample in operations.items():
                sides = [side for side in ('source', 'receiver') if side in sample]
                for side in sides:
                    sample[side]['ledgerReplacementBytes'] = 4096 * sample[side]['commits']

                check_operations(json.dumps(sample), {label: 1}, 10240)
                for side in sides:
                    self.check_invalid_bytes(sample, side)

    def check_invalid_bytes(self, sample, side):
        label = sample['label']
        counters = sample[side].copy()
        del counters['ledgerReplacementBytes']
        missing = {**sample, side: counters}
        with self.subTest(label=label, side=side), self.assertRaisesRegex(BehaviorCheckError, 'ledgerReplacementBytes'):
            check_operations(json.dumps(missing), {label: 1}, 10240)

        for value in (None, -1, True, 0.5, 0 if counters['commits'] else 1):
            changed = {**sample, side: {**counters, 'ledgerReplacementBytes': value}}
            with self.subTest(label=label, side=side, value=value):
                with self.assertRaisesRegex(BehaviorCheckError, 'ledgerReplacementBytes'):
                    check_operations(json.dumps(changed), {label: 1}, 10240)

    def test_resource_fields_must_agree_with_the_fixture_even_when_timings_match(self):
        rows = self.load_report('full20')
        cases = [
            ('sync/100', 'peer/initial/100', 'io.wchar', None),
            ('sync/100', 'peer/initial/100', 'wire.responseBytes', None),
            ('sync/100', 'peer/initial/100', 'wire.requests', 0),
            ('sync/100', 'peer/noop/100', 'wire.requestBytes', 0),
            ('sync/100', 'peer/noop/100', 'wire.responseBytes', 0),
            ('sync/100', 'peer/initial/100', 'receiver.commits', 0),
            ('sync/100', 'peer/initial/100', 'transferred', None),
            ('managed/100', 'managed/status/100', 'records', 0),
            ('managed/100', 'managed/publish/100', 'bodyBytes', 0),
            ('managed/100', 'managed/publish/100', 'source.commits', 0),
            ('viewer/0', 'viewer/idle/0', 'interval_ms', 0),
            ('worker/0', 'worker/idle/0', 'interval_ms', None),
            ('viewer/100', 'viewer/content/100', 'response_bytes', 1),
            ('viewer/0', 'viewer/index/0', 'response_bytes', 0),
            ('parser/text/10240', 'parser/text/10240', 'bytes', 1),
        ]
        for side in ('source', 'receiver'):
            for field in ('htmlOpens', 'htmlBytesRead', 'hashPasses', 'bodyTransfers'):
                cases.append(('sync/100', 'peer/noop/100', f'{side}.{field}', 1))
            cases.append(('sync/100', 'peer/noop/100', f'{side}.ledgerReplacementBytes', -1))

        for process, label, field, value in cases:
            with self.subTest(label=label, field=field):
                row = next(row for row in rows if row['label'] == process)
                output = row['stdout']
                operations = list(map(json.loads, output.splitlines()))
                sample = next(operation for operation in operations if operation['label'] == label)
                parent, _, key = field.rpartition('.')
                counters = sample[parent] if parent else sample
                counters[key] = value
                row['stdout'] = '\n'.join(map(json.dumps, operations))
                self.write_samples(rows)
                with self.assertRaises(BehaviorCheckError):
                    verify(self.directory, COMMIT, 20, 'workflow_dispatch')
                row['stdout'] = output
