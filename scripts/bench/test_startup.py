"""Exercise the standalone startup runner with disposable installed CLI fixtures."""
import hashlib
import json
import os
from pathlib import Path
import shutil
import signal
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

if __package__:
    from . import startup
else:
    import startup


NODE = """#!/bin/sh
print_version() {
    [ "$PWD" = "$HOME" ] && [ "$HOME" = "$TMPDIR" ] || exit 41
    [ -z "$NODE_OPTIONS$npm_config_prefix" ] || exit 42
    echo "$1"
}

case "$1" in
    --version) print_version v24.0.0; exit ;;
    */npm|*/npx)
        if [ "$2" = --version ]; then print_version 11.0.0; exit; fi
        case "$1" in
            */npm) shift 5 ;;
            */npx) shift 3 ;;
        esac ;;
    */bundle/index.js) shift ;;
    *) exit 2 ;;
esac
exec /bin/sh node_modules/html-inbox/bundle/index.js "$@"
"""

CLI = """
case "$*" in
    --help|"") echo 'Usage: html-inbox <command> [options]' ;;
    --version) echo 1.2.3 ;;
    "--version --json") echo "html-inbox: Unknown option '--json'" >&2; exit 1 ;;
    "list --json") echo '[]' ;;
    *) exit 2 ;;
esac
"""


class StandaloneTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.out = self.root / 'results'
        shutil.copyfile(startup.__file__, self.root / 'startup.py')
        self.node = self.root / 'node'
        self.node.write_text(NODE)
        self.node.chmod(0o700)
        for name in ('npm', 'npx'):
            (self.root / name).touch()

        for variant in ('base', 'candidate'):
            shim = self.root / variant / 'node_modules/.bin/html-inbox'
            shim.parent.mkdir(parents=True)
            shim.symlink_to('../html-inbox/bundle/index.js')

    def collect(self, base=CLI, candidate=CLI, *, launchers='direct', ignore_signals=False):
        for variant, script in [('base', base), ('candidate', candidate)]:
            package = self.root / variant / 'node_modules/html-inbox'
            (package / 'bundle').mkdir(parents=True)
            (package / 'package.json').write_text('{"version":"1.2.3"}')
            entry = package / 'bundle/index.js'
            entry.write_text(script)
            entry.chmod(0o700)

        command = [sys.executable, '-B', '-O', 'startup.py', '--base', 'base', '--candidate', 'candidate',
                   '--base-ref', 'old', '--candidate-ref', 'new', '--node', self.node.name, '--launchers', launchers,
                   '--out', 'results', '--samples', '1']
        if ignore_signals:
            command = ['/bin/sh', '-c', 'trap "" INT TERM; exec "$@"', 'sh', *command]

        return subprocess.run(command, cwd=self.root, text=True, capture_output=True, timeout=10)

    def test_collects_only_measured_samples_and_preserves_ignored_signals(self):
        script = 'kill -INT "$PPID"; kill -TERM "$PPID"\n' + CLI
        result = self.collect(script, script, launchers='direct,npm,npx', ignore_signals=True)
        self.assertEqual(result.returncode, 0, result.stderr)

        rows = [json.loads(line) for line in (self.out / 'samples.jsonl').read_text().splitlines()]
        summary = json.loads((self.out / 'summary.json').read_text())
        self.assertEqual(len(rows), 30)
        self.assertEqual(len(summary), 30)
        for row, group in zip(rows, summary):
            self.assertEqual(row['sample'], 0)
            self.assertEqual(row['exit_code'], 1 if row['operation'] == 'error' else 0)
            self.assertEqual(group['n'], 1)
            for metric in ('wall_ms', 'cpu_ms', 'peak_rss_kib'):
                self.assertGreaterEqual(row[metric], 0)
                self.assertEqual(group[metric]['median'], row[metric])

        self.assertEqual(json.loads((self.out / 'cleanup.json').read_text()), {'fixture_removed': True})

    def test_rejects_candidate_drift_after_warmups(self):
        candidate = """
if [ -f second ]; then echo 'Usage: html-inbox changed'; exit; fi
if [ -f first ]; then : > second; else : > first; fi
""" + CLI
        result = self.collect(candidate=candidate)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('candidate/direct/help sample 0: behavior mismatch', result.stderr)
        self.assertEqual(len((self.out / 'samples.jsonl').read_text().splitlines()), 1)
        self.assertFalse((self.out / 'summary.json').exists())

    def test_rejects_duplicate_launchers_before_writing_results(self):
        result = self.collect(launchers='direct,npm,direct')
        self.assertEqual(result.returncode, 2)
        self.assertIn('duplicate launcher', result.stderr)
        self.assertFalse(self.out.exists())

    def test_metadata_probes_use_private_working_directory_and_environment(self):
        with patch.dict(os.environ, NODE_OPTIONS='--require=outside', npm_config_prefix='/outside'):
            result = self.collect(launchers='direct,npm,npx')

        self.assertEqual(result.returncode, 0, result.stderr)
        metadata = json.loads((self.out / 'environment.json').read_text())
        self.assertEqual(metadata['node_version'], 'v24.0.0')
        for name in ('npm', 'npx'):
            self.assertEqual(metadata[name]['version'], '11.0.0')

    def test_direct_does_not_require_package_launchers(self):
        self.node = self.node.rename(self.root / 'node20')
        (self.root / 'candidate/node_modules/.bin/html-inbox').unlink()
        for name in ('npm', 'npx'):
            (self.root / name).unlink()

        result = self.collect()
        self.assertEqual(result.returncode, 0, result.stderr)
        metadata = json.loads((self.out / 'environment.json').read_text())
        self.assertEqual(metadata['launchers'], ['direct'])
        self.assertNotIn('npm', metadata)
        self.assertNotIn('npx', metadata)

    def test_rejects_missing_local_shim_before_direct_samples(self):
        (self.root / 'candidate/node_modules/.bin/html-inbox').unlink()
        result = self.collect(launchers='direct,npm')
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('local html-inbox shim', result.stderr)
        self.assertFalse((self.out / 'samples.jsonl').exists())

    def test_rejects_shim_pointing_to_other_consumer(self):
        shim = self.root / 'base/node_modules/.bin/html-inbox'
        shim.unlink()
        shim.symlink_to(self.root / 'candidate/node_modules/html-inbox/bundle/index.js')
        result = self.collect(launchers='npx')
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('local html-inbox shim', result.stderr)

    def test_rejects_unrelated_node_on_launcher_path(self):
        self.node = self.node.rename(self.root / 'node20')
        shutil.copy(self.node, self.root / 'node')
        result = self.collect(launchers='npm')
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('launcher node', result.stderr)

    def test_rejects_node_shadowed_by_ancestor_package(self):
        binaries = self.root / 'node_modules/.bin'
        binaries.mkdir(parents=True)
        shutil.copy(self.node, binaries / 'node')
        result = self.collect(launchers='npx')
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('launcher node', result.stderr)

    def test_fingerprints_include_the_final_partial_block(self):
        content = bytes(range(256)) * 513
        artifact = self.root / 'artifact'
        artifact.write_bytes(content)

        self.assertEqual(startup.digest(artifact), hashlib.sha256(content).hexdigest())

    def test_rejects_candidate_stderr_drift_during_warmup(self):
        result = self.collect(candidate=CLI.replace("option '--json'", "option: --json"))
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('candidate/direct/error sample -2: behavior mismatch', result.stderr)

    def test_rejects_wrong_exit_even_when_both_variants_agree(self):
        script = CLI.replace('exit 1', 'exit 0')
        result = self.collect(script, script)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('base/direct/error sample -2: expected exit 1', result.stderr)

    def test_rejects_wrong_output_even_when_both_variants_agree(self):
        script = CLI.replace('[]', '[1]')
        result = self.collect(script, script)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('base/direct/list sample -2: unexpected output', result.stderr)


class SupervisionTests(unittest.TestCase):
    def patch(self, target, name, **options):
        replacement = patch.object(target, name, **options)
        self.addCleanup(replacement.stop)
        return replacement.start()

    def setUp(self):
        self.spawn = self.patch(startup.subprocess, 'Popen')
        self.spawn.return_value.pid = 123
        self.wait = self.patch(os, 'waitid')
        self.kill = self.patch(os, 'killpg')
        self.reap = self.patch(os, 'wait4', side_effect=self.reap_after_kill)

        previous = signal.signal(signal.SIGTERM, self.interrupt_after_reap)
        self.addCleanup(signal.signal, signal.SIGTERM, previous)

    def reap_after_kill(self, pid, options):
        self.kill.assert_called_once_with(pid, signal.SIGKILL)

        return pid, 0, 'usage'

    def interrupt_after_reap(self, signum, frame):
        self.reap.assert_called_once_with(123, 0)

        raise InterruptedError('restored handler')

    def test_rejects_ignored_sigchld_before_spawning_or_arming_timer(self):
        previous = signal.signal(signal.SIGCHLD, signal.SIG_IGN)
        self.addCleanup(signal.signal, signal.SIGCHLD, previous)
        alarm = self.patch(signal, 'alarm')

        with self.assertRaisesRegex(RuntimeError, 'SIGCHLD'):
            startup.measure(['node'])

        self.assertEqual(signal.getsignal(signal.SIGCHLD), signal.SIG_IGN)
        for operation in (self.spawn, alarm, self.wait, self.kill, self.reap):
            operation.assert_not_called()

    def test_missing_waitable_leader_prevents_group_signal_and_reap(self):
        self.wait.side_effect = ChildProcessError('no child')
        with self.assertRaisesRegex(ChildProcessError, 'no child'):
            startup.measure(['node'])

        self.kill.assert_not_called()
        self.reap.assert_not_called()

    def test_timeout_kills_before_reaping(self):
        self.wait.side_effect = lambda *args: signal.raise_signal(signal.SIGALRM)
        with self.assertRaises(TimeoutError):
            startup.measure(['node'])

        self.wait.assert_called_once_with(os.P_PID, 123, os.WEXITED | os.WNOWAIT)
        self.reap.assert_called_once_with(123, 0)

    def test_interrupt_during_spawn_skips_wait_and_is_raised_after_reap(self):
        def spawn(*args, **kwargs):
            signal.raise_signal(signal.SIGTERM)

            return self.spawn.return_value

        self.spawn.side_effect = spawn
        with self.assertRaisesRegex(InterruptedError, 'restored handler'):
            startup.measure(['node'])

        self.wait.assert_not_called()

    def test_interrupt_during_cleanup_takes_precedence_over_timeout(self):
        self.wait.side_effect = lambda *args: signal.raise_signal(signal.SIGALRM)
        self.kill.side_effect = lambda *args: signal.raise_signal(signal.SIGTERM)
        with self.assertRaisesRegex(InterruptedError, 'restored handler'):
            startup.measure(['node'])

    def test_interrupt_unwinds_wait_immediately(self):
        continued = False

        def wait(*args):
            nonlocal continued
            signal.raise_signal(signal.SIGTERM)
            continued = True

        self.wait.side_effect = wait
        with self.assertRaisesRegex(InterruptedError, 'restored handler'):
            startup.measure(['node'])

        self.assertFalse(continued)

    def test_wall_time_includes_spawn_and_wait_but_excludes_cleanup(self):
        clock = self.patch(startup.time, 'perf_counter', return_value=1)

        def spawn(*args, **kwargs):
            clock.return_value = 1.125

            return self.spawn.return_value

        self.spawn.side_effect = spawn
        self.wait.side_effect = lambda *args: setattr(clock, 'return_value', 1.25)
        self.kill.side_effect = lambda *args: setattr(clock, 'return_value', 2)
        self.assertEqual(startup.measure(['node']), (0, 250, 'usage'))


if __name__ == '__main__':
    unittest.main()
