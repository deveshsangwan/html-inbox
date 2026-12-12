"""Verify both resource workflow profiles and reject corrupt downloads."""
import json
from pathlib import Path
import tempfile
import unittest

from run import BehaviorCheckError, operation_counts, summarize
from verify_report import verify


def operation(label):
    io = dict(rchar=10, wchar=10, read_bytes=0, write_bytes=0, cancelled_write_bytes=0)
    row = dict(label=label, wall_ms=1, cpu_ms=1, rss_bytes=4096, io=io)
    storage = dict(commits=1, htmlOpens=1, htmlBytesRead=10, hashPasses=1, bodyTransfers=0)
    if label.startswith('worker/'):
        row.update(label=label.replace('/window/', '/idle/'), passes=0, state='idle', completed_run_at=1)
    if label.startswith(('managed/', 'peer/')):
        row.update(source=storage, records=0, bodyBytes=0)
    if label.startswith(('peer/initial/', 'peer/noop/', 'peer/repair/')):
        _, phase, count = label.split('/')
        transfers = {'initial': int(count), 'noop': 0, 'repair': 1}[phase]
        row.update(transferred=transfers, receiver=dict(storage, bodyTransfers=transfers),
                   wire=dict(requests=1, rejected=0, requestBytes=10, responseBytes=10))
    return row


class ReportTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.directory = Path(temp.name)

    def write_report(self, full=False):
        samples = 2 if full else 1
        sizes = [10240, 1048576, 9437184]
        environment = dict(commit='pin', dirty='', node='v20.0.0', counts=[0, 100], sizes=sizes, samples=samples,
                           stale_build_inputs=[], allow_stale_build=False)
        cleanup = dict(fixture_root_removed=True, children_reaped=True, process_groups_empty=True, unverified_groups=[])
        rows = []

        def process(label, behavior='passed', operations=None):
            rows.append(dict(label=label, exit_code=0, wall_ms=2, cpu_ms=1, peak_rss_kib=4,
                             runner_peak_rss_kib_at_spawn=2, input_blocks=0, output_blocks=0,
                             behavior=behavior, stdout='\n'.join(map(json.dumps, operations or []))))

        process('control/spawn-floor', 'none')
        for _ in range(samples):
            process('cli/version')
        for count in (0, 100):
            process(f'setup/{count}', 'passed: helper output')
            for _ in range(samples):
                process(f'cli/list/{count}')
                process(f'cli/export/{count}')
                rows.append(dict(label=f'disk/export/{count}', logical_bytes=10, allocated_bytes=0))
            if full:
                for mode in ('viewer', 'worker', 'managed', 'sync'):
                    counts = operation_counts(mode, count, samples)
                    operations = [operation(label) for label, n in counts.items() for _ in range(n)]
                    process(f'{mode}/{count}', 'passed: helper output', operations)

        if full:
            for size in sizes:
                for shape in ('text', 'dense'):
                    label = f'parser/{shape}/{size}'
                    process(label, 'passed: helper output', [operation(label)] * samples)
        process('control/spawn-floor', 'none')
        self.write_samples(rows)

        measured = []
        for row in rows:
            operations = [(json.loads(line)['label'], 1) for line in row.get('stdout', '').splitlines()]
            measured.append(dict(row, operations=operations))
        summary = dict(success=True, groups=summarize(measured))
        for name, value in [('environment', environment), ('cleanup', cleanup), ('summary', summary)]:
            (self.directory / f'{name}.json').write_text(json.dumps(value))
        return rows

    def write_samples(self, rows):
        (self.directory / 'samples.jsonl').write_text('\n'.join(map(json.dumps, rows)))

    def test_valid_profiles_and_missing_sample(self):
        for event in ('pull_request', 'workflow_dispatch'):
            with self.subTest(event=event):
                rows = self.write_report(full=event == 'workflow_dispatch')
                verify(self.directory, 'pin', 20, event)
                self.write_samples(rows[:-1])
                with self.assertRaisesRegex(BehaviorCheckError, 'missing samples'):
                    verify(self.directory, 'pin', 20, event)

    def test_process_metrics_behavior_and_summary(self):
        rows = self.write_report()
        for key, value in [('peak_rss_kib', None), ('input_blocks', -1), ('cpu_ms', float('inf')),
                           ('runner_peak_rss_kib_at_spawn', True), ('behavior', 'none'), ('wall_ms', 100)]:
            with self.subTest(key=key):
                self.write_samples([rows[0], {**rows[1], key: value}, *rows[2:]])
                with self.assertRaises(BehaviorCheckError):
                    verify(self.directory, 'pin', 20, 'pull_request')

    def test_peer_resources_cannot_disappear_from_a_valid_timing_summary(self):
        rows = self.write_report(full=True)
        sync = next(row for row in rows if row['label'] == 'sync/100')
        operations = list(map(json.loads, sync['stdout'].splitlines()))
        initial = next(row for row in operations if row['label'] == 'peer/initial/100')
        for counters, key in [(initial['io'], 'wchar'), (initial['wire'], 'responseBytes'),
                              (initial['receiver'], 'commits'), (initial, 'transferred')]:
            with self.subTest(key=key):
                original = counters.pop(key)
                sync['stdout'] = '\n'.join(map(json.dumps, operations))
                self.write_samples(rows)
                with self.assertRaisesRegex(BehaviorCheckError, key):
                    verify(self.directory, 'pin', 20, 'workflow_dispatch')
                counters[key] = original
