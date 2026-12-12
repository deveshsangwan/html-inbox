"""Exercise both verifier profiles against real reports and change one observation at a time."""
import json
from pathlib import Path
import shutil
import tarfile
import tempfile
import unittest
from unittest.mock import patch

from run import BUNDLE, REPO, BehaviorCheckError
from verify_report import verify

ARCHIVE = Path(__file__).parent / 'evidence/9394bb0/qualification.tar.gz'
COMMIT = '9394bb0a898cbf4088c558e3ab9da2c5dc733120'


class ReportTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.directory = Path(temp.name)

    def load_report(self, profile):
        with tarfile.open(ARCHIVE) as archive:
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
        for row in rows:
            if row['label'].startswith('cli/'):
                row['command'][:2] = [str(Path(shutil.which('node')).resolve()), str(BUNDLE)]
        version = next(row for row in rows if row['label'] == 'cli/version')
        version['stdout'] = json.loads((REPO / 'packages/cli/package.json').read_text())['version'] + '\n'
        self.write_samples(rows)

        path = self.directory / 'environment.json'
        environment = json.loads(path.read_text())
        with patch('verify_report.build_fingerprints', return_value=environment['fingerprints']):
            verify(self.directory, COMMIT, 20, 'pull_request', workspace=True)
            for field, value in [('stdout', 'wrong\n'), ('command', ['/wrong/node', str(BUNDLE)])]:
                with self.subTest(field=field):
                    original = version[field]
                    version[field] = value
                    self.write_samples(rows)
                    with self.assertRaisesRegex(BehaviorCheckError, 'package version|wrong CLI executable'):
                        verify(self.directory, COMMIT, 20, 'pull_request', workspace=True)
                    version[field] = original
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

    def test_resource_fields_must_agree_with_the_fixture_even_when_timings_match(self):
        rows = self.load_report('full20')
        cases = [
            ('sync/100', 'peer/initial/100', 'io.wchar', None),
            ('sync/100', 'peer/initial/100', 'wire.responseBytes', None),
            ('sync/100', 'peer/initial/100', 'wire.requests', 0),
            ('sync/100', 'peer/initial/100', 'receiver.commits', 0),
            ('sync/100', 'peer/initial/100', 'transferred', None),
            ('managed/100', 'managed/status/100', 'records', 0),
            ('managed/100', 'managed/publish/100', 'bodyBytes', 0),
            ('viewer/100', 'viewer/content/100', 'response_bytes', 1),
            ('viewer/0', 'viewer/index/0', 'response_bytes', 0),
            ('parser/text/10240', 'parser/text/10240', 'bytes', 1),
        ]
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
