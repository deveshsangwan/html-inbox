"""Exercise the public runner end to end with synthetic fixtures."""
import argparse
from contextlib import closing
import hashlib
import json
import os
import select
from pathlib import Path
import shutil
import signal
import socket
import subprocess
import sys
import tempfile
import time
import unittest
from unittest import mock

if __package__:
    from . import run as bench, signature_pairs
else:
    import run as bench
    import signature_pairs

RUNNER = Path(__file__).with_name('run.py')
CLEAN = {'fixture_root_removed': True, 'children_reaped': True, 'process_groups_empty': True}

# Answers the runner's metadata probes; the scenario body then handles workload commands.
# HANG_PROBE makes the version probe fork a descendant and hang, to exercise probe supervision.
FAKE_NODE = '''
def record_fakes(child, port=0):
    identities = []
    for pid in (os.getpid(), child):
        with open(f'/proc/{pid}/stat', 'rb') as stream:
            start = int(stream.read().rsplit(b')', 1)[1].split()[19])
        identities.append([pid, start])

    with open(PIDS + '.tmp', 'w') as stream:
        json.dump({'identities': identities, 'port': port}, stream)
    os.replace(PIDS + '.tmp', PIDS)

if sys.argv[1] == '--version':
    if HANG_PROBE:
        child = os.fork()
        if child == 0:
            while True: time.sleep(1)
        record_fakes(child)
        while True: time.sleep(1)
    print('v20.0.0'); sys.exit(0)
if sys.argv[1] == '-p':
    print('{}'); sys.exit(0)
command = sys.argv[2] if len(sys.argv) > 2 else ''
'''

# Completes the `cli --counts 0` workload: version, seed, an empty list and a minimal empty-library export.
SUCCEEDING = '''
if command == '--version':
    with open('packages/cli/package.json') as package:
        print(json.load(package)['version'])
if command == 'seed' and LOCK_FIXTURES:
    locked = os.path.join(os.environ['TMPDIR'], 'locked')
    os.makedirs(locked)
    open(os.path.join(locked, 'file'), 'w').close()
    os.chmod(locked, 0o500)
if command == 'list':
    print(LIST_OUTPUT)
if command == 'export':
    out = sys.argv[sys.argv.index('--out') + 1]
    import hashlib
    from pathlib import Path
    files = []
    owner = '12345678-1234-4321-8123-123456789abc'
    capability = 'AAECAwQFBgcICQoLDA0ODw'
    inbox = 'i/' + capability
    marker = json.dumps(dict(schemaVersion=1, ownerId=owner)).encode()
    digest = hashlib.sha256()
    for name in sorted(['index.html', '__html-inbox/ownership.json', inbox + '/index.html',
                        inbox + '/assets/viewer.js', inbox + '/assets/viewer.css', inbox + '/assets/favicon.png',
                        inbox + '/assets/BARLOW-LICENSE.txt', inbox + '/assets/barlow-500.woff2', inbox + '/assets/barlow-semi-condensed-600.woff2',
                        inbox + '/security-headers.json']):
        path = Path(out, name)
        path.parent.mkdir(parents=True, exist_ok=True)
        content = marker if name == '__html-inbox/ownership.json' else b'file'
        sha = hashlib.sha256(content).hexdigest()
        files.append(dict(path=name, size=len(content), sha256=sha))
        digest.update(f'{name}\\0{sha}\\0{len(content)}\\0'.encode())
        if name != MISSING_EXPORT_FILE:
            path.write_bytes(content)
    manifest = dict(schemaVersion=1, generatedAt='2026-11-07T00:00:00.000Z',
                    documentCount=0, files=files, snapshotHash=digest.hexdigest())
    Path(out, inbox, 'snapshot-manifest.json').write_text(json.dumps(manifest, indent=2))
    print(json.dumps(dict(outputDir=out, inboxPath='/' + inbox, capability=capability, ownerId=owner, manifest=manifest)))
    if SIGNAL_RUNNER:
        os.kill(os.getppid(), signal.SIGTERM)
    if FAIL_THEN_SIGNAL:
        # The child waits for cleanup TERM, then signals the runner after the export leader exits.
        runner = os.getppid()
        ready, notify = os.pipe()
        child = os.fork()
        if child == 0:
            signal.signal(signal.SIGTERM, lambda *_: (os.kill(runner, signal.SIGTERM), os._exit(0)))
            os.close(ready)
            os.write(notify, b'1')
            os.close(notify)
            while True: time.sleep(1)
        os.close(notify)
        assert os.read(ready, 1) == b'1'
        os.close(ready)
        record_fakes(child)
        sys.exit(17)
'''

# Ignores SIGTERM, holds a listener and forks a descendant, then records their identities.
HANGING = '''
signal.signal(signal.SIGTERM, signal.SIG_IGN)
listener = socket.socket()
listener.bind(('127.0.0.1', 0))
listener.listen()
child = os.fork()
if child == 0:
    while True: time.sleep(1)
record_fakes(child, listener.getsockname()[1])
while True: time.sleep(1)
'''

# Exits successfully while a forked descendant keeps running in the same process group.
STRAY = '''
child = os.fork()
if child == 0:
    signal.signal(signal.SIGTERM, signal.SIG_IGN)
    while True: time.sleep(1)
record_fakes(child)
sys.exit(0)
'''

FAILING = "print('synthetic failure', file=sys.stderr)\nsys.exit(17)\n"


def signature_row(label, mode='full', cpu=1):
    _, operation, count = label.split('/')
    attempts = int(count) if operation in ('snapshot-cold', 'snapshot-warm', 'list', 'get', 'churn-miss', 'churn-repeat') else 0
    calls = 0 if mode == 'uncached-parent' else attempts
    hits = calls if mode == 'full' and operation in ('snapshot-warm', 'list', 'get', 'churn-repeat') else 0
    memory = dict(rss=1024, heapUsed=64, heapTotal=128, external=5, arrayBuffers=1)
    cache = dict(keys=1, keyBytes=740, verifications=0, verificationBytes=0)
    if mode == 'full':
        cache.update(verifications=int(count), verificationBytes=int(count) * 1400)

    row = dict(label=label, cpu_ms=cpu, wall_ms=1, rss_bytes=1024, process_peak_rss_kib=1,
               io=dict(rchar=42, wchar=0, read_bytes=0, write_bytes=0, cancelled_write_bytes=0),
               signature_mode=mode, cache_usage=[] if mode == 'uncached-parent' else [cache],
               crypto=dict(parsedKeys=0, verifications=attempts - hits, signatureCalls=calls,
                           signatureHits=hits, signatureMisses=calls - hits),
               gc_excluded_from_operation_timing=True, memory_before_gc=memory, memory_before=memory,
               memory_after=memory, memory_after_gc=memory, records=int(count))
    if operation == 'get':
        row.update(bytes=10240)
    elif operation == 'worker-noop-validated-custody':
        row.update(routeId='fixture', transferred=0, wire=dict(requests=3, rejected=0, requestBytes=42, responseBytes=84))
    elif operation == 'worker-idle':
        row.update(interval_ms=1000)
    elif operation == 'worker-close':
        row.update(worker_record_removed=True)
    elif operation == 'adversarial':
        row.update(global_snapshot_validation=True, rejected=['signature', 'signed-field', 'public-key'])

    return row


def observe_process(pid):
    """Return (state, start time in ticks, command line) for `pid`.

    The state is 'running', 'exited' or 'absent', or None when the process cannot be observed.
    The start time survives exec, so it identifies a process across a changing command line.
    """
    try:
        stat = Path(f'/proc/{pid}/stat').read_bytes()
        command = Path(f'/proc/{pid}/cmdline').read_bytes()
    except (FileNotFoundError, ProcessLookupError):
        return 'absent', None, b''
    except OSError:
        return None, None, b''

    fields = stat.rsplit(b')', 1)[1].split()
    return ('exited' if fields[0] in (b'Z', b'X') else 'running'), int(fields[19]), command


def recorded_process_state(pid, executable):
    """Check whether a live PID's arguments include this test's fake executable."""
    state, _, command = observe_process(pid)
    if state != 'running':
        return state
    return 'ours' if os.fsencode(executable) in command.split(b'\0') else 'unconfirmed'


def kill_recorded_process(pid, executable, recorded_start):
    """SIGKILL a recorded fake that is provably ours; return a description when a live fake may remain."""
    state, start, command = observe_process(pid)
    if state is None:
        return f'{pid}: owner unobservable'
    if state != 'running' or start != recorded_start:
        return None
    if os.fsencode(executable) not in command.split(b'\0'):
        return f'{pid}: same start time but fixture command line unconfirmed'

    def still_ours():
        # The same start time proves the same process even mid-exec; absence, exit or a new start time prove it gone.
        later_state, later_start, _ = observe_process(pid)
        if later_state is None:
            return None
        return later_state == 'running' and later_start == start

    try:
        process = os.pidfd_open(pid)
    except OSError as error:
        # Descriptor exhaustion or access failures can leave a live fake behind; only proof of its end excuses them.
        if still_ours() is False:
            return None
        return f'{pid}: pidfd_open failed with errno {error.errno} while the fake may still run'

    try:
        ours = still_ours()
        if ours:
            signal.pidfd_send_signal(process, signal.SIGKILL)
            poller = select.poll()
            poller.register(process, select.POLLIN)
            if not poller.poll(2000):
                return f'{pid}: still running after SIGKILL'
        elif ours is None:
            return f'{pid}: owner unobservable after pinning'
    except ProcessLookupError:
        pass
    except OSError as error:
        return f'{pid}: could not confirm exit after pinning: {error}'
    finally:
        os.close(process)
    return None


class RunnerTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        self.pids = self.root / 'pids.json'
        self.executable = self.root / 'fake-node'
        # unittest reports cleanup failures separately from a test's primary failure.
        self.teardown_problems = []
        self.addCleanup(self.assert_no_unobservable_fakes)
        self.addCleanup(self.kill_recorded_processes)

    def kill_recorded_processes(self):
        if not self.pids.exists():
            return
        for pid, start in json.loads(self.pids.read_text())['identities']:
            problem = kill_recorded_process(pid, self.executable, start)
            if problem:
                self.teardown_problems.append(problem)

    def assert_no_unobservable_fakes(self):
        if self.teardown_problems:
            self.fail(f'synthetic processes may still run: {self.teardown_problems}')

    def start(self, scenario, timeout, output, lock_fixtures=False, list_output='[]', missing_export_file=None,
              signal_runner=False, fail_then_signal=False, hang_probe=False, executable_mode=0o700, workload='cli',
              signature_mode='full', ignore_sigchld=False):
        settings = (f'PIDS = {str(self.pids)!r}\nLOCK_FIXTURES = {lock_fixtures}\nLIST_OUTPUT = {list_output!r}\n'
                    f'MISSING_EXPORT_FILE = {missing_export_file!r}\nSIGNAL_RUNNER = {signal_runner}\n'
                    f'FAIL_THEN_SIGNAL = {fail_then_signal}\nHANG_PROBE = {hang_probe}\n')
        header = '#!/usr/bin/env python3\nimport json, os, signal, socket, sys, time\n'
        self.executable.write_text(header + settings + FAKE_NODE + scenario)
        self.executable.chmod(executable_mode)

        self.addCleanup(self.remove_fixture_root, output)
        # The runner's fixture roots go inside this test's directory, so even a regressed runner cannot leave one in /tmp.
        temporary = self.root / 'tmp'
        temporary.mkdir(exist_ok=True)
        signature_args = ['--sizes', '10240', '--signature-mode', signature_mode] if workload in bench.SIGNATURE_WORKLOADS else []
        command = [sys.executable, str(RUNNER), workload, *signature_args, '--counts', '0', '--samples', '1', '--allow-stale-build',
                   '--node', str(self.executable), '--timeout', str(timeout), '--out', str(output)]
        if ignore_sigchld:
            # Only the child changes its disposition. exec preserves it on Linux.
            launcher = ('import os, signal, sys; signal.signal(signal.SIGCHLD, signal.SIG_IGN); '
                        'os.execv(sys.argv[1], sys.argv[1:])')
            command = [sys.executable, '-c', launcher, *command]

        runner = subprocess.Popen(command, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                  env={**os.environ, 'TMPDIR': str(temporary)})
        self.addCleanup(self.stop_runner, runner)
        return runner

    def remove_fixture_root(self, output):
        # Runs after stop_runner, so a regressed runner cannot leave its synthetic fixture root in TMPDIR.
        environment = output / 'environment.json'
        if not environment.exists():
            return
        root = Path(json.loads(environment.read_text())['fixture_root'])
        self.assertEqual(root.parent, self.root / 'tmp')
        self.assertTrue(root.name.startswith('html-inbox-bench-') and not root.is_symlink())
        for directory, _, _ in os.walk(root):
            os.chmod(directory, 0o700)
        shutil.rmtree(root, ignore_errors=True)

    def stop_runner(self, runner):
        if runner.poll() is None:
            runner.kill()
        try:
            runner.communicate(timeout=5)
        except subprocess.TimeoutExpired:
            # A leaked fake can hold the runner's output pipes open; stop it, then collect the runner.
            self.kill_recorded_processes()
            runner.communicate(timeout=5)

    def finish(self, runner, output):
        runner.communicate(timeout=20)
        cleanup = json.loads((output / 'cleanup.json').read_text())
        summary = json.loads((output / 'summary.json').read_text())

        return runner.returncode, {key: cleanup[key] for key in CLEAN}, summary

    def assert_failed_cleanly(self, runner, output):
        exit_code, cleanup, summary = self.finish(runner, output)
        self.assertNotEqual(exit_code, 0)
        self.assertEqual(cleanup, CLEAN)
        self.assertFalse(summary['success'])

    def assert_processes_gone(self):
        recorded = json.loads(self.pids.read_text())
        port = recorded['port']
        if port:
            with socket.socket() as listener:
                listener.bind(('127.0.0.1', port))

        for pid, start in recorded['identities']:
            state, observed_start, _ = observe_process(pid)
            self.assertIsNotNone(state, f'cannot verify process {pid}')
            self.assertFalse(state == 'running' and observed_start == start, f'live descendant {pid}')

    def failures(self, output):
        return [json.loads(line) for line in (output / 'failures.jsonl').read_text().splitlines()]

    def parse_counts(self, workload, counts):
        import run

        arguments = ['run.py', workload, '--counts', counts, '--out', str(self.root / 'results'), '--allow-stale-build']
        with mock.patch.object(sys, 'argv', arguments):
            return run.parse_arguments()

    def test_only_sync_accepts_the_two_page_count(self):
        self.assertEqual(self.parse_counts('sync', '0,129').counts, [0, 129])
        self.assertEqual(self.parse_counts('sync', '1,129').counts, [1, 129])
        for workload, counts in [('baseline', '129'), ('managed', '129'), ('sync', '129,129'), ('sync', '130')]:
            with self.subTest(workload=workload, counts=counts):
                with mock.patch.object(sys, 'stderr'), self.assertRaises(SystemExit) as error:
                    self.parse_counts(workload, counts)
                self.assertEqual(error.exception.code, 2)

    def test_one_record_smoke_is_sync_only(self):
        self.assertEqual(self.parse_counts('sync', '1').counts, [1])
        with mock.patch.object(sys, 'stderr'), self.assertRaises(SystemExit) as error:
            self.parse_counts('baseline', '1')
        self.assertEqual(error.exception.code, 2)

    def test_successful_run_reports_samples_and_clean_receipt(self):
        output = self.root / 'results'
        exit_code, cleanup, summary = self.finish(self.start(SUCCEEDING, 10, output), output)

        self.assertEqual(exit_code, 0)
        self.assertEqual(cleanup, CLEAN)
        self.assertTrue(summary['success'])
        self.assertEqual(sorted(summary['groups']), ['cli/export/0', 'cli/list/0', 'cli/version', 'control/spawn-floor', 'setup/0'])
        self.assertEqual(summary['groups']['control/spawn-floor']['n'], 2)
        self.assertFalse((output / 'failures.jsonl').exists())
        rows = [json.loads(line) for line in (output / 'samples.jsonl').read_text().splitlines()]
        self.assertTrue(all(row['wall_ms'] > 0 and row['exit_code'] == 0 for row in rows if 'wall_ms' in row))
        self.assertEqual({row['label']: row['behavior'] for row in rows if 'wall_ms' in row},
                         {'control/spawn-floor': 'none', 'cli/version': 'passed', 'setup/0': 'passed: helper output',
                          'cli/list/0': 'passed', 'cli/export/0': 'passed'})
        self.assertTrue(all(row['runner_peak_rss_kib_at_spawn'] > 0 for row in rows if 'wall_ms' in row))
        environment = json.loads((output / 'environment.json').read_text())
        self.assertGreater(environment['runner_peak_rss_kib_before_workloads'], 0)
        self.assertEqual(len(environment['fingerprints']['node_sha256']), 64)

    def test_empty_or_wrong_cli_version_fails(self):
        for name, scenario in [('silent', ''), ('wrong', 'print("unexpected version")')]:
            with self.subTest(name=name):
                output = self.root / name
                self.assert_failed_cleanly(self.start(scenario, 10, output), output)
                failure = self.failures(output)[0]
                self.assertEqual(failure['label'], 'cli/version')
                self.assertIn('package version', failure['error'])

    def test_inherited_ignored_sigchld_preserves_child_status_and_usage(self):
        for scenario, status in [(SUCCEEDING, 0), (FAILING, 17)]:
            with self.subTest(status=status):
                output = self.root / f'ignored-{status}'
                runner = self.start(scenario, 10, output, ignore_sigchld=True)
                code, cleanup, summary = self.finish(runner, output)
                self.assertEqual(cleanup, CLEAN)
                self.assertEqual(code == 0, status == 0)
                self.assertEqual(summary['success'], status == 0)

                rows = map(json.loads, (output / 'samples.jsonl').read_text().splitlines())
                version = next(row for row in rows if row['label'] == 'cli/version')
                self.assertEqual(version['exit_code'], status)
                self.assertGreater(version['peak_rss_kib'], 0)
                if status:
                    self.assertIn('exit 17', self.failures(output)[0]['error'])
                    self.assertNotIn('cli/version', summary['groups'])

    def test_empty_list_must_be_an_array(self):
        for name, payload in [('object', '{}'), ('string', '""')]:
            with self.subTest(name=name):
                output = self.root / name
                self.assert_failed_cleanly(self.start(SUCCEEDING, 10, output, list_output=payload), output)
                self.assertIn('JSON array', self.failures(output)[0]['error'])

    def test_failed_behavior_check_is_recorded(self):
        output = self.root / 'results'
        self.assert_failed_cleanly(self.start(SUCCEEDING, 10, output, list_output='[{"id": "unexpected"}]'), output)

        failure = self.failures(output)[0]
        self.assertEqual(failure['label'], 'cli/list/0')
        self.assertIn('BehaviorCheckError', failure['error'])
        rows = [json.loads(line) for line in (output / 'samples.jsonl').read_text().splitlines()]
        self.assertEqual([row['behavior'] for row in rows if row['label'] == 'cli/list/0'], ['failed'])
        groups = json.loads((output / 'summary.json').read_text())['groups']
        self.assertNotIn('cli/list/0', groups)
        self.assertIn('cli/version', groups)

    def test_export_missing_any_required_file_fails(self):
        cases = {'index.html': 'no root index.html', '__html-inbox/ownership.json': 'no ownership marker',
                 'i/AAECAwQFBgcICQoLDA0ODw/index.html': 'exactly one inbox index',
                 'i/AAECAwQFBgcICQoLDA0ODw/assets/viewer.js': 'file set differs',
                 'i/AAECAwQFBgcICQoLDA0ODw/assets/favicon.png': 'file set differs',
                 'i/AAECAwQFBgcICQoLDA0ODw/assets/barlow-500.woff2': 'file set differs'}
        for name, expected_error in cases.items():
            with self.subTest(missing=name):
                output = self.root / f'results-{name.replace("/", "-")}'
                self.assert_failed_cleanly(self.start(SUCCEEDING, 10, output, missing_export_file=name), output)

                failure = self.failures(output)[0]
                self.assertEqual(failure['label'], 'cli/export/0')
                self.assertIn('BehaviorCheckError', failure['error'])
                self.assertIn(expected_error, failure['error'])

    def test_current_export_must_include_icon_even_with_matching_hashes(self):
        output = self.root / 'no-icon'
        scenario = SUCCEEDING.replace(", inbox + '/assets/favicon.png'", "")

        self.assert_failed_cleanly(self.start(scenario, 10, output), output)
        self.assertIn('incomplete or unexpected export manifest', self.failures(output)[0]['error'])

    def test_ownership_marker_must_support_replacement_even_with_matching_hashes(self):
        cases = [
            ('malformed', "b'file'", 'invalid ownership marker JSON'),
            ('boolean', "json.dumps(dict(schemaVersion=True, ownerId=owner)).encode()", 'invalid ownership marker schema'),
            ('other', "json.dumps(dict(schemaVersion=1, ownerId='23456789-1234-4321-8123-123456789abc')).encode()",
             'ownership marker mismatch'),
        ]
        for name, content, message in cases:
            with self.subTest(name=name):
                scenario = SUCCEEDING.replace('content = marker if', f'content = {content} if')
                output = self.root / name
                self.assert_failed_cleanly(self.start(scenario, 10, output), output)
                self.assertIn(message, self.failures(output)[0]['error'])

    def test_matching_but_invalid_owner_cannot_authorize_replacement(self):
        output = self.root / 'invalid-owner'
        scenario = SUCCEEDING.replace('12345678-1234-4321-8123-123456789abc', 'not-a-uuid')
        self.assert_failed_cleanly(self.start(scenario, 10, output), output)
        self.assertIn('invalid export owner UUID', self.failures(output)[0]['error'])

    def test_invalid_capability_fails_even_with_matching_paths_and_hashes(self):
        for capability in ('short', 'AAECAwQFBgcICQoLDA0ODx'):
            with self.subTest(capability=capability):
                output = self.root / capability
                scenario = SUCCEEDING.replace('AAECAwQFBgcICQoLDA0ODw', capability)
                self.assert_failed_cleanly(self.start(scenario, 10, output), output)
                self.assertIn('export capability', self.failures(output)[0]['error'])

    def test_inconsistent_manifest_and_modified_file_fail(self):
        cases = [('stored', "Path(out, inbox, 'snapshot-manifest.json').write_text('{}')",
                  'stored manifest mismatch'),
                 ('boolean', "Path(out, inbox, 'snapshot-manifest.json').write_text("
                  "json.dumps(dict(manifest, schemaVersion=True), indent=2))", 'stored manifest mismatch'),
                 ('linked', "p = Path(out, '__html-inbox/ownership.json'); p.rename(p.with_name('target')); p.symlink_to('target')",
                  'linked export ownership marker'),
                 ('digest', "Path(out, inbox, 'assets/viewer.js').write_bytes(b'edit')",
                  'size or hash mismatch')]
        for name, mutation, message in cases:
            with self.subTest(name=name):
                output = self.root / name
                scenario = SUCCEEDING + '\n    ' + mutation
                self.assert_failed_cleanly(self.start(scenario, 10, output), output)
                failure = self.failures(output)[0]
                self.assertEqual(failure['label'], 'cli/export/0')
                self.assertIn(message, failure['error'])

    def test_peer_noop_must_reconcile_over_the_wire(self):
        import tarfile

        archive_path = RUNNER.parent / 'evidence/9394bb0/qualification.tar.gz'
        with tarfile.open(archive_path) as archive, archive.extractfile('full20/samples.jsonl') as samples:
            peer = next(row for row in map(json.loads, samples) if row['label'] == 'sync/0')

        # Keep a single sample per operation from the two-sample archive.
        operations = {row['label']: row for row in map(json.loads, peer['stdout'].splitlines())}
        # Supply synthetic v3 byte counts so only the missing wire request invalidates this fixture.
        for operation in operations.values():
            for side in ('source', 'receiver'):
                if side in operation:
                    operation[side]['ledgerReplacementBytes'] = 4096 * operation[side]['commits']

        for phase in ('initial', 'noop'):
            operations[f'peer/{phase}/0'].update(historyReady=True, deadlineMs=300_000)

        operations['peer/noop/0']['wire']['requests'] = 0
        payload = '\n'.join(map(json.dumps, operations.values()))
        output = self.root / 'no-requests'
        scenario = f"if command == 'sync': sys.stdout.write({payload!r})"
        self.assert_failed_cleanly(self.start(scenario, 10, output, workload='sync'), output)
        self.assertIn('invalid requests for peer/noop/0', self.failures(output)[0]['error'])

    def test_success_exit_with_incomplete_or_malformed_operations_fails(self):
        partial = json.dumps(dict(label='viewer/idle/0', wall_ms=1000, cpu_ms=1, rss_bytes=1024))
        for case, payload in [('empty', ''), ('truncated', partial), ('malformed', '{')]:
            with self.subTest(case=case):
                output = self.root / case
                scenario = f"if command == 'viewer': sys.stdout.write({payload!r})"
                runner = self.start(scenario, 10, output, workload='viewer')
                self.assert_failed_cleanly(runner, output)
                self.assertEqual(self.failures(output)[0]['label'], 'viewer/0')
                last = json.loads((output / 'samples.jsonl').read_text().splitlines()[-1])
                self.assertEqual((last['exit_code'], last['behavior'], last['stdout']), (0, 'failed', payload))

    def test_signature_setup_must_be_silent_and_process_output_complete(self):
        row = json.dumps(signature_row('signatures/list/0'))
        for phase, mode in [('setup', 'signature-setup'), ('process', 'signature-history')]:
            with self.subTest(phase=phase):
                output = self.root / phase
                scenario = f"if sys.argv[3] == {mode!r}: print({row!r})"
                self.assert_failed_cleanly(self.start(scenario, 10, output, workload='signature-history'), output)

                failure = self.failures(output)[0]
                self.assertEqual(failure['label'], f'signatures/{phase}/0')
                self.assertIn('operation counts', failure['error'])
                last = json.loads((output / 'samples.jsonl').read_text().splitlines()[-1])
                self.assertEqual((last['exit_code'], last['behavior'], last['stdout'].strip()), (0, 'failed', row))

    def test_standalone_keys_run_rejects_complete_full_cache_output(self):
        output = self.root / 'wrong-mode'
        counts = bench.signature_operation_counts('signature-history', 0)
        payload = '\n'.join(json.dumps(signature_row(label)) for label, n in counts.items() for _ in range(n))
        scenario = f"if sys.argv[3] == 'signature-history': print({payload!r})"
        runner = self.start(scenario, 10, output, workload='signature-history', signature_mode='keys')
        self.assert_failed_cleanly(runner, output)
        self.assertIn('expected keys, got full', self.failures(output)[0]['error'])

    def test_unlaunchable_node_is_recorded_as_probe_failure(self):
        output = self.root / 'results'
        self.assert_failed_cleanly(self.start(SUCCEEDING, 10, output, executable_mode=0o600), output)

        failure = self.failures(output)[0]
        self.assertTrue(failure['label'].startswith('probe/'))
        self.assertIn('PermissionError', failure['error'])

    def test_hanging_probe_and_its_descendant_are_stopped(self):
        output = self.root / 'results'
        self.assert_failed_cleanly(self.start(SUCCEEDING, 1, output, hang_probe=True), output)

        self.assert_processes_gone()
        failure = self.failures(output)[0]
        self.assertEqual(failure['label'], 'probe/node-version')
        self.assertIn('TimeoutError', failure['error'])

    def test_signature_pair_probe_times_out_and_reaps_the_group_before_any_block(self):
        output = self.root / 'pairs'
        header = '#!/usr/bin/env python3\nimport json, os, sys, time\n'
        self.executable.write_text(header + f'PIDS = {str(self.pids)!r}\nHANG_PROBE = True\n' + FAKE_NODE)
        self.executable.chmod(0o700)
        result = subprocess.run([sys.executable, str(RUNNER.with_name('signature_pairs.py')),
                                 '--parent-dist', 'parent', '--parent-ref', 'parent',
                                 '--candidate-dist', 'candidate', '--candidate-ref', 'candidate',
                                 '--node', str(self.executable), '--timeout', '1', '--out', str(output)],
                                capture_output=True, timeout=15, env={**os.environ, 'TMPDIR': str(self.root)})

        self.assertNotEqual(result.returncode, 0)
        self.assert_processes_gone()
        failure = self.failures(output)[0]
        self.assertEqual(failure['label'], 'probe/node-version')
        self.assertIn('TimeoutError', failure['error'])
        self.assertFalse((output / 'commands.jsonl').exists())

    def assert_runner_reaped(self, pid, start):
        state, observed_start, _ = observe_process(pid)
        self.assertIsNotNone(state, f'cannot verify runner {pid}')
        self.assertNotEqual(observed_start, start, 'runner was not reaped')

    def test_unobservable_runner_does_not_demonstrate_reaping(self):
        with mock.patch.object(sys.modules[__name__], 'observe_process', return_value=(None, None, b'')):
            with self.assertRaisesRegex(AssertionError, 'cannot verify runner'):
                self.assert_runner_reaped(12345, 100)

    def test_signature_pair_interrupt_reaps_runner_and_resistant_workload_before_stopping(self):
        for signum, group in [(signal.SIGINT, False), (signal.SIGTERM, False), (signal.SIGHUP, False), (signal.SIGINT, True)]:
            with self.subTest(signal=signum.name, group=group):
                self.kill_recorded_processes()
                self.pids.unlink(missing_ok=True)
                target = 'group' if group else 'driver'
                output = self.root / f'{target}-{signum.name}'
                runner_pid = output.with_suffix('.pid')
                header = '#!/usr/bin/env python3\nimport json, os, signal, socket, sys, time\n'
                settings = f'PIDS = {str(self.pids)!r}\nHANG_PROBE = False\n'
                scenario = f"""
if sys.argv[3] == 'signature-setup':
    sys.exit(0)
with open({str(runner_pid)!r}, 'w') as stream:
    stream.write(str(os.getppid()))
"""
                self.executable.write_text(header + settings + FAKE_NODE + scenario + HANGING)
                self.executable.chmod(0o700)
                dist = str(bench.DIST)
                driver = subprocess.Popen([sys.executable, str(RUNNER.with_name('signature_pairs.py')),
                                           '--parent-dist', dist, '--parent-ref', 'parent',
                                           '--candidate-dist', dist, '--candidate-ref', 'candidate',
                                           '--node', str(self.executable), '--cells', '0:10240', '--pairs', '1',
                                           '--timeout', '30', '--out', str(output)], start_new_session=True,
                                          stdout=subprocess.PIPE, stderr=subprocess.PIPE, env={**os.environ, 'TMPDIR': str(self.root)})
                self.addCleanup(self.stop_runner, driver)
                deadline = time.monotonic() + 10
                while not self.pids.exists():
                    if driver.poll() is not None:
                        self.fail(driver.communicate())
                    self.assertLess(time.monotonic(), deadline, 'paired helper never started')
                    time.sleep(.05)

                pid = int(runner_pid.read_text())
                state, start, _ = observe_process(pid)
                self.assertEqual(state, 'running')
                if group:
                    os.killpg(driver.pid, signum)
                else:
                    driver.send_signal(signum)

                driver.communicate(timeout=15)
                self.assertEqual(driver.returncode, 128 + signum)
                self.assert_runner_reaped(pid, start)
                self.assert_processes_gone()
                commands = (output / 'commands.jsonl').read_text().splitlines()
                self.assertEqual(len(commands), 1)
                self.assertEqual(json.loads(commands[0])['exit_code'], 128 + signum)
                self.assertFalse((output / 'v20.0.0-0-10240-pair0-candidate').exists())
                summary = json.loads((output / 'pairs-summary.json').read_text())
                self.assertFalse(summary['complete'])
                self.assertEqual(summary['interrupted_by'], signum)

                block = output / 'v20.0.0-0-10240-pair0-parent'
                cleanup = json.loads((block / 'cleanup.json').read_text())
                self.assertEqual({key: cleanup[key] for key in CLEAN}, CLEAN)
                self.assertEqual(cleanup['unverified_groups'], [])
                self.assertFalse(Path(cleanup['fixture_root']).exists())
                self.assertIn('RunInterrupted', self.failures(block)[0]['error'])

    def test_signal_from_a_workload_cancels_run(self):
        output = self.root / 'results'
        runner = self.start(SUCCEEDING, 10, output, signal_runner=True)
        exit_code, cleanup, summary = self.finish(runner, output)

        self.assertEqual(exit_code, 128 + signal.SIGTERM)
        self.assertEqual(cleanup, CLEAN)
        self.assertFalse(summary['success'])
        self.assertEqual(summary['interrupted_by'], signal.SIGTERM)

    def test_signal_takes_exit_status_precedence_over_workload_failure(self):
        output = self.root / 'results'
        runner = self.start(SUCCEEDING, 10, output, fail_then_signal=True)
        exit_code, cleanup, summary = self.finish(runner, output)

        self.assertEqual(exit_code, 128 + signal.SIGTERM)
        self.assertEqual(cleanup, CLEAN)
        self.assertFalse(summary['success'])
        self.assertEqual(summary['interrupted_by'], signal.SIGTERM)
        self.assertIn('exit 17', summary['failure'])
        self.assert_processes_gone()

    @unittest.skipIf(os.geteuid() == 0, 'root can remove read-only directories')
    def test_failed_fixture_removal_fails_successful_workloads(self):
        output = self.root / 'results'
        runner = self.start(SUCCEEDING, 10, output, lock_fixtures=True)
        runner.communicate(timeout=20)
        cleanup = json.loads((output / 'cleanup.json').read_text())
        fixture_root = Path(cleanup['fixture_root'])

        self.assertNotEqual(runner.returncode, 0)
        self.assertFalse(cleanup['fixture_root_removed'])
        self.assertTrue(fixture_root.exists())
        self.assertFalse(json.loads((output / 'summary.json').read_text())['success'])
        self.assertFalse((output / 'failures.jsonl').exists())

    def test_nonzero_exit(self):
        output = self.root / 'results'
        self.assert_failed_cleanly(self.start(FAILING, 1, output), output)

        row = next(row for row in map(json.loads, (output / 'samples.jsonl').read_text().splitlines()) if row['label'] == 'cli/version')
        self.assertEqual(row['exit_code'], 17)
        self.assertIn('synthetic failure', row['stderr'])
        self.assertNotIn('cli/version', json.loads((output / 'summary.json').read_text())['groups'])

    def test_timeout_kills_owned_process_group(self):
        output = self.root / 'results'
        self.assert_failed_cleanly(self.start(HANGING, 1, output), output)

        self.assert_processes_gone()
        failure = self.failures(output)[0]
        self.assertIn('TimeoutError', failure['error'])
        self.assertEqual(failure['reaped']['exit_code'], -signal.SIGKILL)
        self.assertGreater(failure['reaped']['peak_rss_kib'], 0)

    def test_clean_exit_during_timeout_cleanup_is_still_a_timeout(self):
        output = self.root / 'results'
        scenario = 'signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))\nwhile True: signal.pause()'
        self.assert_failed_cleanly(self.start(scenario, 3, output), output)

        failure = self.failures(output)[0]
        self.assertEqual(failure['label'], 'cli/version')
        self.assertIn('TimeoutError', failure['error'])
        self.assertEqual(failure['reaped']['exit_code'], 0)
        self.assertGreater(failure['reaped']['elapsed_to_abort_ms'], 0)
        self.assertNotIn('cli/version', json.loads((output / 'summary.json').read_text())['groups'])

    def test_runner_signals_clean_up_before_exit(self):
        for signum in [signal.SIGINT, signal.SIGTERM, signal.SIGHUP]:
            with self.subTest(signal=signum.name):
                self.kill_recorded_processes()
                self.pids.unlink(missing_ok=True)
                output = self.root / f'results-{signum.name}'
                runner = self.start(HANGING, 60, output)
                deadline = time.monotonic() + 10
                while not self.pids.exists():
                    self.assertLess(time.monotonic(), deadline, 'fake workload never started')
                    time.sleep(.05)

                runner.send_signal(signum)
                self.assert_failed_cleanly(runner, output)

                self.assert_processes_gone()
                failure = self.failures(output)[0]
                self.assertIn('RunInterrupted', failure['error'])
                self.assertEqual(failure['reaped']['exit_code'], -signal.SIGKILL)
                self.assertGreaterEqual(failure['reaped']['cpu_ms'], 0)

    def test_descendant_outliving_successful_leader_fails_run(self):
        output = self.root / 'results'
        self.assert_failed_cleanly(self.start(STRAY, 10, output), output)

        self.assert_processes_gone()
        self.assertIn('outlived the workload process', self.failures(output)[0]['error'])
        rows = [json.loads(line) for line in (output / 'samples.jsonl').read_text().splitlines()]
        self.assertEqual([row['exit_code'] for row in rows if row['label'] == 'cli/version'], [0])
        self.assertNotIn('cli/version', json.loads((output / 'summary.json').read_text())['groups'])


class GroupObservationTests(unittest.TestCase):
    def test_interrupts_restore_caller_on_exception_and_pipe_failure(self):
        import run

        reader, writer = os.pipe2(os.O_NONBLOCK | os.O_CLOEXEC)
        self.addCleanup(os.close, reader)
        self.addCleanup(os.close, writer)
        self.addCleanup(signal.set_wakeup_fd, signal.set_wakeup_fd(writer))
        self.addCleanup(signal.signal, signal.SIGCHLD, signal.signal(signal.SIGCHLD, signal.SIG_IGN))
        handlers = {sig: signal.getsignal(sig) for sig in run.DEFERRED_SIGNALS}

        with mock.patch.object(os, 'pipe2', side_effect=OSError('pipe unavailable')):
            with self.assertRaisesRegex(OSError, 'pipe unavailable'):
                run.Interrupts()
        self.assertEqual(signal.getsignal(signal.SIGCHLD), signal.SIG_IGN)
        self.assertEqual(signal.set_wakeup_fd(writer), writer)

        with self.assertRaisesRegex(RuntimeError, 'caller failed'):
            with closing(run.Interrupts()) as interrupts:
                fds = (interrupts.reader, interrupts.writer)
                self.assertEqual(signal.getsignal(signal.SIGCHLD), signal.SIG_DFL)
                self.assertEqual(signal.set_wakeup_fd(interrupts.writer), interrupts.writer)
                raise RuntimeError('caller failed')

        self.assertEqual(signal.set_wakeup_fd(writer), writer)
        self.assertEqual(signal.getsignal(signal.SIGCHLD), signal.SIG_IGN)
        self.assertEqual({sig: signal.getsignal(sig) for sig in run.DEFERRED_SIGNALS}, handlers)
        interrupts.close()
        for fd in fds:
            with self.assertRaises(OSError):
                os.fstat(fd)

    def test_failed_reap_has_no_resource_claim(self):
        import run

        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory)
            runner = run.ProcessRunner(output, {}, 10, mock.Mock())
            reap = runner.reap

            def lose_usage(child):
                reap(child)
                raise RuntimeError('reap failed')

            with mock.patch.object(runner, 'wait_for_exit', side_effect=TimeoutError('primary deadline')), \
                    mock.patch.object(runner, 'reap', side_effect=lose_usage):
                with self.assertRaisesRegex(RuntimeError, 'reap failed'):
                    runner.run('synthetic', [sys.executable, '-c', 'import time; time.sleep(30)'])

            failure = json.loads((output / 'failures.jsonl').read_text())
            self.assertIn('primary deadline', failure['context'])
            self.assertIsNone(failure['reaped'])
            self.assertIsNone(runner.active)

    def test_unreadable_proc_fails_cleanup_but_kills_and_reaps_the_workload(self):
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory)
            interrupts = mock.Mock()
            runner = bench.ProcessRunner(output, {}, 10, interrupts)
            with mock.patch.object(runner, 'wait_for_exit', side_effect=TimeoutError('primary deadline')), \
                    mock.patch.object(Path, 'read_bytes', side_effect=PermissionError('cannot inspect /proc')):
                with self.assertRaisesRegex(PermissionError, 'cannot inspect /proc'):
                    runner.run('synthetic', [sys.executable, '-c', 'import time; time.sleep(30)'])

            self.assertIsNone(runner.active)
            self.assertEqual(list(runner.unverified_groups.values()), [None])
            failure = json.loads((output / 'failures.jsonl').read_text())
            self.assertIn('primary deadline', failure['context'])


class TeardownTests(unittest.TestCase):
    """Deterministic branches of the identity-checked teardown used by RunnerTests."""

    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.executable = Path(directory.name) / 'fake-node'
        self.executable.write_text('import os, time\nos.write(1, b"R")\ntime.sleep(60)\n')

    def start_fake(self):
        # The script path can appear in argv before an interpreter has finished exec.
        process = subprocess.Popen([sys.executable, str(self.executable)], stdout=subprocess.PIPE)
        self.addCleanup(process.stdout.close)
        self.addCleanup(process.wait, 10)
        self.addCleanup(process.kill)

        readable, _, _ = select.select([process.stdout], [], [], 10)
        self.assertTrue(readable, 'fake did not signal readiness')
        self.assertEqual(process.stdout.read(1), b'R')
        self.assertEqual(recorded_process_state(process.pid, self.executable), 'ours')
        return process, observe_process(process.pid)[1]

    def test_live_fake_is_killed(self):
        process, start = self.start_fake()

        self.assertIsNone(kill_recorded_process(process.pid, self.executable, start))
        self.assertEqual(process.wait(10), -signal.SIGKILL)

    def test_reaped_fake_is_absent(self):
        process, start = self.start_fake()
        process.kill()
        process.wait(10)

        self.assertIsNone(kill_recorded_process(process.pid, self.executable, start))

    def test_other_program_is_left_alone(self):
        process, start = self.start_fake()

        self.assertIsNone(kill_recorded_process(process.pid, self.executable, start + 1))
        self.assertIn('unconfirmed', kill_recorded_process(process.pid, Path('/not/the/fake'), start))
        self.assertIsNone(process.poll())

    def test_pin_failure_with_live_owner_is_reported(self):
        process, start = self.start_fake()

        for code in [24, 13]:  # EMFILE, EACCES
            with self.subTest(errno=code), mock.patch('os.pidfd_open', side_effect=OSError(code, 'synthetic')) as pin:
                problem = kill_recorded_process(process.pid, self.executable, start)
                pin.assert_called_once_with(process.pid)
                self.assertIn(f'errno {code}', problem)
                self.assertIsNone(process.poll())

    def test_pin_failure_after_proved_end_is_not_reported(self):
        module = sys.modules[__name__]
        command = str(self.executable).encode()
        for later in [('absent', None, b''), ('exited', 100, command), ('running', 200, b'/bin/other')]:
            with self.subTest(later=later[0]):
                observations = iter([('running', 100, command), later])
                with mock.patch.object(module, 'observe_process', side_effect=lambda pid: next(observations)), \
                        mock.patch('os.pidfd_open', side_effect=OSError(22, 'synthetic EINVAL')):
                    self.assertIsNone(kill_recorded_process(12345, self.executable, 100))

    def test_pin_failure_with_same_process_mid_exec_is_reported(self):
        module = sys.modules[__name__]
        observations = iter([('running', 100, str(self.executable).encode()), ('running', 100, b'')])
        with mock.patch.object(module, 'observe_process', side_effect=lambda pid: next(observations)), \
                mock.patch('os.pidfd_open', side_effect=OSError(24, 'synthetic EMFILE')):
            self.assertIn('errno 24', kill_recorded_process(12345, self.executable, 100))

    def test_unobservable_owner_is_reported(self):
        module = sys.modules[__name__]
        with mock.patch.object(module, 'observe_process', return_value=(None, None, b'')):
            self.assertIn('owner unobservable', kill_recorded_process(12345, self.executable, 100))


class InstrumentationTests(unittest.TestCase):
    def test_existing_parser_workload_reports_nonzero_read_counters(self):
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory) / 'results'
            result = subprocess.run(['python3', str(RUNNER), 'parser', '--counts', '0', '--sizes', '10240',
                                     '--samples', '1', '--out', str(output)], capture_output=True, timeout=20)
            self.assertEqual(result.returncode, 0, result.stderr.decode())
            rows = [json.loads(line) for line in (output / 'samples.jsonl').read_text().splitlines()]
            operations = [json.loads(line) for row in rows for line in row['stdout'].splitlines()]
            self.assertEqual(len(operations), 2)
            for operation in operations:
                self.assertGreater(operation['io']['rchar'], 0, operation['label'])
            cleanup = json.loads((output / 'cleanup.json').read_text())
            self.assertEqual({key: cleanup[key] for key in CLEAN}, CLEAN)
            self.assertEqual(cleanup['unverified_groups'], [])

    def test_real_empty_signature_history_has_one_silent_setup_and_thirteen_observations(self):
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory) / 'results'
            result = subprocess.run([sys.executable, str(RUNNER), 'signature-history', '--counts', '0', '--sizes', '10240',
                                     '--samples', '1', '--timeout', '10', '--out', str(output)],
                                    capture_output=True, timeout=40)
            self.assertEqual(result.returncode, 0, result.stderr.decode())

            rows = [json.loads(line) for line in (output / 'samples.jsonl').read_text().splitlines()]
            setup, process = [row for row in rows if row['label'].startswith('signatures/')]
            self.assertEqual((setup['label'], setup['stdout']), ('signatures/setup/0', ''))
            self.assertEqual(process['label'], 'signatures/process/0')
            self.assertEqual([setup['behavior'], process['behavior']], ['passed: helper output'] * 2)
            labels = [json.loads(line)['label'] for line in process['stdout'].splitlines()]
            self.assertCountEqual(labels, ['signatures/snapshot-cold/0', 'signatures/list/0'] +
                                  ['signatures/snapshot-warm/0'] * 5 +
                                  ['signatures/churn-miss/0', 'signatures/churn-repeat/0'] * 3)

    def test_signature_setup_preserves_measured_fixture_body(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            fixture = root / 'signatures'
            env = {key: directory for key in ('HOME', 'TMPDIR', 'XDG_CONFIG_HOME', 'XDG_STATE_HOME', 'XDG_DATA_HOME',
                                               'HTML_INBOX_HOME', 'HTML_INBOX_CATALOG_HOME')}
            subprocess.run(['node', str(RUNNER.with_name('workload.cjs')), 'signature-setup', str(fixture),
                            '2', '10240', '1', 'full'], env={**env, 'PATH': os.environ['PATH']},
                           check=True, timeout=30, capture_output=True)

            # SHA-256 of the 10 KiB HTML used by the a97f965 signature fixture.
            for store in ('source', 'churn'):
                ledger = json.loads((fixture / store / 'sync/ledger.json').read_text())
                hashes = [record['sha256'] for record in ledger['records'].values()]
                self.assertEqual(hashes, ['c74131ed556bec6b02af2922797d49d0a1850163aa7da04efb7d043a1a308524'] * 2)

            # An enrolled but smaller store must never be timed under a larger count.
            for store in ('churn', 'source'):
                ledger_file = fixture / store / 'sync/ledger.json'
                ledger = json.loads(ledger_file.read_text())
                ledger['records'].popitem()
                ledger_file.write_text(json.dumps(ledger))
                result = subprocess.run(['node', str(RUNNER.with_name('workload.cjs')), 'signature-history',
                                         str(fixture), '2', '10240', '1', 'full'],
                                        env={**env, 'PATH': os.environ['PATH']}, timeout=30, capture_output=True)
                self.assertNotEqual(result.returncode, 0)
                self.assertIn(f'{store} fixture record count', result.stderr.decode())

    def test_companion_arguments_stay_opt_in_and_require_complete_build_identity(self):
        cases = [(['cli', '--signature-mode', 'keys'], '--signature-mode requires'),
                 (['cli', '--implementation-dist', '/synthetic/dist', '--implementation-ref', 'synthetic'],
                  '--implementation-dist and --implementation-ref require'),
                 (['signatures', '--implementation-dist', '/synthetic/dist'], 'must be supplied together'),
                 (['signature-history', '--implementation-ref', 'synthetic'], 'must be supplied together'),
                 (['signatures', '--sizes', '10240,1048576'], 'exactly one --sizes value'),
                 (['signature-history'], 'exactly one --sizes value')]
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory) / 'results'
            for arguments, message in cases:
                with self.subTest(arguments=arguments):
                    result = subprocess.run(['python3', str(RUNNER), *arguments, '--out', str(output)],
                                            capture_output=True, timeout=5)
                    self.assertEqual(result.returncode, 2)
                    self.assertIn(message, result.stderr.decode())
                    self.assertFalse(output.exists())

    def test_signature_pair_driver_rejects_incomplete_or_reused_qualification_inputs(self):
        driver = RUNNER.with_name('signature_pairs.py')
        required = ['--parent-dist', '/synthetic/parent', '--parent-ref', 'parent', '--candidate-dist', '/synthetic/candidate',
                    '--candidate-ref', 'candidate', '--node', 'node']
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory) / 'pairs'
            cases = [(required[2:], 'the following arguments are required: --parent-dist'),
                     (required + ['--variants', 'parent,parent'], '--variants must be'),
                     (required + ['--pairs', '0'], '--pairs must be'),
                     (required + ['--out', directory], '--out must not exist')]
            for arguments, message in cases:
                with self.subTest(arguments=arguments):
                    if '--out' not in arguments:
                        arguments = arguments + ['--out', str(output)]
                    result = subprocess.run(['python3', str(driver), *arguments], capture_output=True, timeout=5)
                    self.assertEqual(result.returncode, 2)
                    self.assertIn(message, result.stderr.decode())
                    self.assertFalse(output.exists())

    def test_signature_fingerprint_covers_external_javascript_graph(self):
        with tempfile.TemporaryDirectory() as directory:
            dist = Path(directory)
            (dist / 'nested').mkdir()
            (dist / 'sync-store.js').write_text('require("./nested/adapter.cjs")')
            args = argparse.Namespace(workload='signatures', implementation_dist=dist,
                                      implementation_ref='external', signature_mode='full')

            def fingerprint():
                return bench.signature_implementation(args)['dist_js_sha256']

            original = fingerprint()
            for suffix in ('.js', '.cjs', '.mjs'):
                module = dist / 'nested' / ('adapter' + suffix)
                module.write_text('one')
                added = fingerprint()
                self.assertNotEqual(added, original)
                module.write_text('two')
                self.assertNotEqual(fingerprint(), added)
                module.unlink()

            (dist / 'nested/adapter.js.map').write_text('unloaded')
            self.assertEqual(fingerprint(), original)

    def test_signature_graph_frames_selected_files_relative_to_their_own_dist(self):
        with tempfile.TemporaryDirectory() as directory:
            dist = Path(directory)
            first = dist / 'a.js'
            second = dist / 'b.js'
            first.write_bytes(b'//x')
            second.write_bytes(b'y')
            original = bench.signature_build(dist, 'external')
            self.assertEqual(original['dist_js_format'], 'path-nul-size-nul-content-v2')
            framed = b'a.js\0' b'3\0//x' b'b.js\0' b'1\0y'
            self.assertEqual(original['dist_js_sha256'], hashlib.sha256(framed).hexdigest())

            # Without a size prefix both streams would be a.js NUL //xb.js NUL y.
            first.write_bytes(b'//')
            second.rename(dist / 'xb.js')
            moved = bench.signature_build(dist, 'external')
            self.assertNotEqual(moved['dist_js_sha256'], original['dist_js_sha256'])

    def pair_arguments(self, out, count, pairs, variants):
        return argparse.Namespace(out=out, cells=[(count, 10240)], pairs=pairs, variants=variants, timeout=90,
                                  parent_dist=out / 'parent', parent_ref='parent',
                                  candidate_dist=out / 'candidate', candidate_ref='candidate')

    def test_signature_pair_plan_gives_every_dotted_runtime_process_its_own_output_and_log(self):
        args = self.pair_arguments(Path('/synthetic/pairs'), 100, 5, ['parent', 'keys', 'candidate'])
        runs = signature_pairs.plan_runs(args, {'v20.20.2': '/node20', 'v24.19.0': '/node24'})

        self.assertEqual(len(runs), 30)
        paths = [run['out'] for run in runs] + [run['log'] for run in runs]
        self.assertEqual(len(set(paths)), 60)
        for run in runs:
            self.assertEqual(run['log'].name, run['out'].name + '.log')
        self.assertEqual([run['variant'] for run in runs[:6]], ['parent', 'keys', 'candidate', 'candidate', 'keys', 'parent'])

    def test_three_way_blocks_balance_each_position_then_repeat(self):
        variants = ['parent', 'keys', 'candidate']
        args = self.pair_arguments(Path('/synthetic/pairs'), 100, 7, variants)
        runs = signature_pairs.plan_runs(args, {'v20.20.2': '/node20'})
        orders = [tuple(run['variant'] for run in runs if run['pair'] == block) for block in range(7)]

        self.assertEqual(len(set(orders[:6])), 6)
        self.assertEqual(orders[0], orders[6])
        for position in range(3):
            self.assertCountEqual([order[position] for order in orders[:6]], variants * 2)

        args.variants = ['parent', 'candidate']
        runs = signature_pairs.plan_runs(args, {'v20.20.2': '/node20'})
        self.assertEqual([run['variant'] for run in runs], (args.variants + args.variants[::-1]) * 3 + args.variants)

    def pair_environment(self, run):
        build = run['implementation']
        invocation = [str(RUNNER.resolve()), 'signatures', '--node', run['node'], '--counts', str(run['count']),
                      '--sizes', '10240', '--samples', '1', '--timeout', '90', '--implementation-dist', build['dist'],
                      '--implementation-ref', build['asserted_source_ref'], '--signature-mode', build['signature_mode'],
                      '--out', str(run['out'])]
        return dict(node=run['runtime'], counts=[run['count']], sizes=[run['size']], samples=1,
                    invocation=invocation,
                    fixture_root=str(run['out'] / 'fixture'), signature_implementation=run['implementation'])

    def command_receipt(self, run, exit_code=0):
        return dict(run, exit_code=exit_code, command=[sys.executable, *self.pair_environment(run)['invocation']])

    def test_signature_pairs_reject_mismatched_process_and_changed_graph(self):
        with tempfile.TemporaryDirectory() as directory:
            args = self.pair_arguments(Path(directory), 100, 2, ['keys', 'candidate'])
            args.candidate_dist.mkdir()
            module = args.candidate_dist / 'sync-store.js'
            module.write_text('original')
            planned = signature_pairs.plan_runs(args, {'v20.20.2': '/node20'})
            run = planned[-1]
            run['out'].mkdir()
            path = run['out'] / 'environment.json'
            with self.assertRaises(FileNotFoundError):
                signature_pairs.check_environment(run, 'signatures')

            environment = self.pair_environment(run)
            path.write_text(json.dumps(environment))
            signature_pairs.check_environment(run, 'signatures')
            for version in [None, 'old-format']:
                implementation = dict(run['implementation'])
                if version is None:
                    del implementation['dist_js_format']
                else:
                    implementation['dist_js_format'] = version

                path.write_text(json.dumps(dict(environment, signature_implementation=implementation)))
                with self.subTest(version=version), self.assertRaisesRegex(ValueError, 'signature_implementation'):
                    signature_pairs.check_environment(run, 'signatures')
                with self.subTest(plan=version), self.assertRaisesRegex(ValueError, 'graph format'):
                    signature_pairs.check_environment(dict(run, implementation=implementation), 'signatures')

            for field, value in [('node', 'v24.19.0'), ('counts', [0]), ('sizes', [1]), ('samples', 2),
                                 ('invocation', ['run.py', 'signature-history'])]:
                with self.subTest(field=field), self.assertRaisesRegex(ValueError, 'paired plan'):
                    path.write_text(json.dumps({**environment, field: value}))
                    signature_pairs.check_environment(run, 'signatures')

            module.write_text('changed')
            changed = bench.signature_build(args.candidate_dist, args.candidate_ref)
            for field, value in [('dist', '/other'), ('asserted_source_ref', 'parent'), ('signature_mode', 'full'),
                                 ('dist_js_sha256', changed['dist_js_sha256']), ('companion_sha256', {})]:
                implementation = {**run['implementation'], field: value}
                with self.subTest(field=field), self.assertRaisesRegex(ValueError, 'signature_implementation'):
                    path.write_text(json.dumps(dict(environment, signature_implementation=implementation)))
                    signature_pairs.summarize(planned, [self.command_receipt(run)], 'signatures')

    def write_signature_block(self, run, labels):
        output = run['out']
        output.mkdir()
        environment = self.pair_environment(run)
        root = environment['fixture_root']
        (output / 'environment.json').write_text(json.dumps(environment))
        (output / 'summary.json').write_text(json.dumps({'success': True}))
        (output / 'cleanup.json').write_text(json.dumps(dict(CLEAN, fixture_root=root, unverified_groups=[])))

        mode = {'parent': 'uncached-parent', 'keys': 'keys', 'candidate': 'full'}[run['variant']]
        cpu = {'parent': 10, 'keys': 8, 'candidate': 4}[run['variant']]
        operations = [json.dumps(signature_row(label, mode, cpu)) for label in labels]
        count = run['count']
        helper = [run['node'], '--expose-gc', str(RUNNER.resolve().with_name('workload.cjs'))]
        args = [f'{root}/signatures-{count}-0', str(count), str(run['size']), '1',
                run['implementation']['signature_mode'], '-', run['implementation']['dist']]
        control = dict(label='control/spawn-floor', command=['/bin/true'], exit_code=0, behavior='none', stdout='')
        setup = dict(label=f'signatures/setup/{count}', command=helper + ['signature-setup'] + args,
                     exit_code=0, behavior='passed: helper output', stdout='')
        measured = dict(label=f'signatures/process/{count}', command=helper + ['signatures'] + args,
                        exit_code=0, behavior='passed: helper output', stdout='\n'.join(operations))
        (output / 'samples.jsonl').write_text(''.join(json.dumps(row) + '\n' for row in [control, setup, measured, control]))

    def test_signature_resources_are_required_live_and_during_pair_aggregation(self):
        with tempfile.TemporaryDirectory() as directory:
            args = self.pair_arguments(Path(directory), 100, 1, ['candidate'])
            planned = signature_pairs.plan_runs(args, {'v20.20.2': '/node20'})
            run = planned[0]
            counts = bench.signature_operation_counts('signatures', 100)
            self.write_signature_block(run, [label for label, n in counts.items() for _ in range(n)])
            samples = run['out'] / 'samples.jsonl'
            rows = [json.loads(line) for line in samples.read_text().splitlines()]
            original = rows[2]['stdout']
            bench.check_operations(original, counts, 10240, expected_signature_mode='full')
            commands = [self.command_receipt(run)]
            self.assertTrue(signature_pairs.summarize(planned, commands, 'signatures')['complete'])

            for field in ['wire', 'rejected', 'transferred', 'signatureHits', 'cache_usage', 'io', 'worker_record_removed', 'memory_after_gc']:
                operations = [json.loads(line) for line in original.splitlines()]
                noop = next(row for row in operations if '/worker-noop-' in row['label'])
                if field == 'signatureHits':
                    noop['crypto'][field] = 1
                elif field == 'rejected':
                    noop['wire'][field] = 1
                elif field == 'transferred':
                    noop[field] = False
                elif field == 'worker_record_removed':
                    del next(row for row in operations if '/worker-close/' in row['label'])[field]
                else:
                    del noop[field]

                rows[2]['stdout'] = '\n'.join(map(json.dumps, operations))
                samples.write_text('\n'.join(map(json.dumps, rows)))
                with self.subTest(live=field), self.assertRaisesRegex(bench.BehaviorCheckError, 'signatures/worker-'):
                    bench.check_operations(rows[2]['stdout'], counts, 10240, expected_signature_mode='full')
                with self.subTest(aggregate=field), self.assertRaisesRegex(bench.BehaviorCheckError, 'signatures/worker-'):
                    signature_pairs.summarize(planned, commands, 'signatures')

    def test_isolated_reads_must_validate_every_record_in_all_variants(self):
        with tempfile.TemporaryDirectory() as directory:
            args = self.pair_arguments(Path(directory), 100, 1, ['parent', 'keys', 'candidate'])
            planned = signature_pairs.plan_runs(args, {'v20.20.2': '/node20'})
            counts = bench.signature_operation_counts('signatures', 100)
            for run in planned:
                self.write_signature_block(run, [label for label, n in counts.items() for _ in range(n)])

            commands = [self.command_receipt(run) for run in planned]
            self.assertTrue(signature_pairs.summarize(planned, commands, 'signatures')['complete'])
            for run in planned:
                samples = run['out'] / 'samples.jsonl'
                original = samples.read_text()
                for name in ['snapshot-cold', 'snapshot-warm', 'list', 'get', 'churn-miss', 'churn-repeat']:
                    rows = [json.loads(line) for line in original.splitlines()]
                    operations = [json.loads(line) for line in rows[2]['stdout'].splitlines()]
                    target = next(row for row in operations if row['label'] == f'signatures/{name}/100')
                    target['crypto'] = dict.fromkeys(target['crypto'], 0)
                    rows[2]['stdout'] = '\n'.join(map(json.dumps, operations))
                    samples.write_text('\n'.join(map(json.dumps, rows)))

                    with self.subTest(mode=target['signature_mode'], operation=name):
                        with self.assertRaisesRegex(bench.BehaviorCheckError, 'wrong verification count'):
                            bench.check_operations(rows[2]['stdout'], counts, 10240, expected_signature_mode=target['signature_mode'])
                        with self.assertRaisesRegex(bench.BehaviorCheckError, 'wrong verification count'):
                            signature_pairs.summarize(planned, commands, 'signatures')

                samples.write_text(original)

        for name in ['snapshot-cold', 'churn-miss']:
            row = signature_row(f'signatures/{name}/100')
            row['crypto'].update(verifications=0, signatureMisses=0, signatureHits=100)
            with self.assertRaisesRegex(bench.BehaviorCheckError, 'expected fresh verifications'):
                bench.check_signature_operation(row, 10240, 'full')

    def test_signature_pairs_reject_swapped_blocks_of_the_same_variant(self):
        with tempfile.TemporaryDirectory() as directory:
            args = self.pair_arguments(Path(directory), 0, 2, ['candidate'])
            planned = signature_pairs.plan_runs(args, {'v20.20.2': '/node20'})
            counts = bench.signature_operation_counts('signatures', 0)
            for run in planned:
                self.write_signature_block(run, [label for label, n in counts.items() for _ in range(n)])

            commands = [self.command_receipt(run) for run in planned]
            self.assertTrue(signature_pairs.summarize(planned, commands, 'signatures')['complete'])

            wrong = dict(commands[0], command=commands[1]['command'])
            with self.assertRaisesRegex(ValueError, 'runner command'):
                signature_pairs.summarize(planned, [wrong, commands[1]], 'signatures')

            wrong = dict(commands[0], implementation={})
            with self.assertRaisesRegex(ValueError, 'command implementation'):
                signature_pairs.summarize(planned, [wrong, commands[1]], 'signatures')

            first, second = [run['out'] for run in planned]
            temporary = first.rename(Path(directory) / 'temporary')
            second.rename(first)
            temporary.rename(second)
            with self.assertRaisesRegex(ValueError, 'runner invocation'):
                signature_pairs.summarize(planned, commands, 'signatures')

    def test_signature_driver_preserves_interrupt_during_registration_or_clean_exit(self):
        for phase in ['spawn', 'exit']:
            with self.subTest(phase=phase), tempfile.TemporaryDirectory() as directory:
                output = Path(directory) / 'pairs'
                variants = ['candidate', 'keys'] if phase == 'spawn' else ['candidate']
                args = self.pair_arguments(output, 0, 1, variants)
                args.workload = 'signatures'
                nodes = {'v20.20.2': '/node20'}
                run = signature_pairs.plan_runs(args, nodes)[0]
                counts = bench.signature_operation_counts(args.workload, 0)
                child = mock.Mock()

                def clean_exit(timeout=None):
                    if phase == 'exit':
                        interrupts.handle(signal.SIGINT, None)
                    return 0

                def spawn(*args, **kwargs):
                    self.write_signature_block(run, [label for label, n in counts.items() for _ in range(n)])
                    if phase == 'spawn':
                        interrupts.handle(signal.SIGINT, None)
                    return child

                child.wait.side_effect = clean_exit
                interrupts = bench.Interrupts()
                with mock.patch.object(bench, 'Interrupts', return_value=interrupts), \
                     mock.patch.object(signature_pairs, 'parse_args', return_value=args), \
                     mock.patch.object(signature_pairs, 'probe_inputs', return_value=(nodes, {})), \
                     mock.patch.object(subprocess, 'Popen', side_effect=spawn) as launch, self.assertRaises(SystemExit) as error:
                    signature_pairs.main()

                self.assertEqual(error.exception.code, 128 + signal.SIGINT)
                self.assertEqual(launch.call_count, 1)
                self.assertEqual(child.send_signal.call_count, int(phase == 'spawn'))
                child.wait.assert_called_once()
                self.assertEqual(json.loads((output / 'commands.jsonl').read_text())['exit_code'], 0)
                summary = json.loads((output / 'pairs-summary.json').read_text())
                self.assertEqual(summary['interrupted_by'], signal.SIGINT)
                self.assertFalse(summary['complete'])
                self.assertEqual(len(summary['missing_processes']), len(variants) - 1)

    def test_signature_pairs_bind_observations_to_the_measured_child(self):
        with tempfile.TemporaryDirectory() as directory:
            args = self.pair_arguments(Path(directory), 0, 1, ['parent', 'keys', 'candidate'])
            planned = signature_pairs.plan_runs(args, {'v20.20.2': '/node20', 'v24.19.0': '/node24'})
            counts = bench.signature_operation_counts('signatures', 0)
            for run in planned:
                self.write_signature_block(run, [label for label, n in counts.items() for _ in range(n)])

            commands = [self.command_receipt(run) for run in planned]
            result = signature_pairs.summarize(planned, commands, 'signatures')
            self.assertTrue(result['complete'])
            self.assertEqual(len(result['paired_vs_keys']), 2 * len(counts))
            self.assertEqual({row['cpu_ratio'] for row in result['paired_vs_keys']}, {0.5})
            self.assertEqual({row['cpu_ratio'] for row in result['paired']}, {0.4, 0.8})

            samples = planned[2]['out'] / 'samples.jsonl'
            original = samples.read_text()
            samples.write_text((planned[5]['out'] / 'samples.jsonl').read_text())
            with self.assertRaisesRegex(ValueError, 'invalid child receipt'):
                signature_pairs.summarize(planned, commands, 'signatures')

            for fault in ['misplaced stdout', 'wrong dist', 'failed child', 'unchecked', 'missing floor', 'wrong label']:
                rows = [json.loads(line) for line in original.splitlines()]
                setup, measured = rows[1:3]
                if fault == 'misplaced stdout':
                    setup['stdout'], measured['stdout'] = measured['stdout'], ''
                elif fault == 'wrong dist':
                    measured['command'][-1] = '/other'
                elif fault == 'failed child':
                    setup['exit_code'] = 1
                elif fault == 'unchecked':
                    measured['behavior'] = 'none'
                elif fault == 'missing floor':
                    rows.pop()
                else:
                    measured['label'] = setup['label']

                samples.write_text(''.join(json.dumps(row) + '\n' for row in rows))
                with self.subTest(fault=fault), self.assertRaisesRegex(ValueError, 'child|stdout'):
                    signature_pairs.summarize(planned, commands, 'signatures')

    def test_signature_pair_summary_checks_every_block_against_intended_operations(self):
        intended = bench.signature_operation_counts('signatures', 100)
        self.assertEqual(sum(intended.values()), 19)
        self.assertEqual(intended['signatures/snapshot-warm/100'], 5)
        self.assertEqual(bench.signature_operation_counts('signature-history', 1000)['signatures/churn-miss/1000'], 18)
        self.assertNotIn('signatures/worker-idle/1000', bench.signature_operation_counts('signature-history', 1000))
        empty_cell = bench.signature_operation_counts('signatures', 0)
        self.assertNotIn('signatures/get/0', empty_cell)
        self.assertNotIn('signatures/adversarial/0', empty_cell)
        self.assertEqual(sum(empty_cell.values()), 17)

        # Adversarial is absent from every block, so it cannot be inferred from observed rows.
        complete_labels = [label for label, times in intended.items() for _ in range(times) if 'adversarial' not in label]
        truncated_labels = [label for label in complete_labels if 'snapshot-warm' not in label] + ['signatures/snapshot-warm/100']
        with tempfile.TemporaryDirectory() as directory:
            args = self.pair_arguments(Path(directory), 100, 2, ['parent', 'candidate'])
            planned = signature_pairs.plan_runs(args, {'v20.20.2': '/node20'})
            self.write_signature_block(planned[0], complete_labels)
            self.write_signature_block(planned[1], truncated_labels)
            self.write_signature_block(planned[2], complete_labels)
            commands = [self.command_receipt(planned[0]), self.command_receipt(planned[1]), self.command_receipt(planned[2], 1)]
            result = signature_pairs.summarize(planned, commands, 'signatures')

            empty_args = self.pair_arguments(Path(directory) / 'empty', 100, 1, ['parent', 'candidate'])
            empty = signature_pairs.plan_runs(empty_args, {'v24.19.0': '/node24'})
            (Path(directory) / 'empty').mkdir()
            for run in empty:
                self.write_signature_block(run, [])
            empty_result = signature_pairs.summarize(empty, [self.command_receipt(run) for run in empty], 'signatures')

        self.assertFalse(result['complete'])
        self.assertEqual([(row['pair'], row['variant'], row['reason']) for row in result['missing_processes']],
                         [(1, 'candidate', 'exit 1'), (1, 'parent', 'not run')])
        self.assertEqual(sorted((row['pair'], row['variant'], row['operation'].split('/')[1], row['expected'], row['observed'])
                                for row in result['missing_operations']),
                         [(0, 'candidate', 'adversarial', 1, 0), (0, 'candidate', 'snapshot-warm', 5, 1), (0, 'parent', 'adversarial', 1, 0)])
        self.assertEqual({row['operation'].split('/')[1]: row['cpu_ratio'] for row in result['paired']}['get'], 0.4)
        self.assertEqual({(row['operation'].split('/')[1], row['variant']): row['samples'] for row in result['marginal']}
                         [('snapshot-warm', 'parent')], 5)
        with tempfile.TemporaryDirectory() as directory:
            zero = signature_pairs.plan_runs(self.pair_arguments(Path(directory), 0, 1, ['parent']), {'v20.20.2': '/node20'})
            self.write_signature_block(zero[0], [label for label, times in empty_cell.items() for _ in range(times)])
            command = self.command_receipt(zero[0])
            zero_result = signature_pairs.summarize(zero, [command], 'signatures')
            with self.assertRaisesRegex(ValueError, 'duplicate'):
                signature_pairs.summarize(zero, [command] * 2, 'signatures')

            samples = zero[0]['out'] / 'samples.jsonl'
            samples.write_text(samples.read_text().replace('uncached-parent', 'full'))
            with self.assertRaisesRegex(bench.BehaviorCheckError, 'wrong signature mode'):
                signature_pairs.summarize(zero, [command], 'signatures')

            cleanup = dict(CLEAN, process_groups_empty=False, unverified_groups=[{'group': 123, 'survivors': [124]}])
            (zero[0]['out'] / 'cleanup.json').write_text(json.dumps(cleanup))
            with self.assertRaisesRegex(ValueError, 'incomplete cleanup'):
                signature_pairs.summarize(zero, [command], 'signatures')

        self.assertTrue(zero_result['complete'], zero_result['missing_operations'])
        self.assertFalse(empty_result['complete'])
        self.assertEqual(len(empty_result['missing_operations']), 2 * len(intended))
        self.assertEqual(empty_result['marginal'], [])

if __name__ == '__main__':
    unittest.main()
