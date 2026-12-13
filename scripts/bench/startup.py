#!/usr/bin/env python3
"""Compare two npm-installed CLI artifacts on Linux; build/install before running."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import signal
import statistics
import subprocess
import tempfile
import time


def digest(file):
    checksum = hashlib.sha256()
    with file.open('rb') as stream:
        while chunk := stream.read(64 * 1024):
            checksum.update(chunk)

    return checksum.hexdigest()


def fingerprint(directory):
    return {str(p.relative_to(directory)): digest(p)
            for p in sorted(directory.rglob('*')) if p.is_file()}


def measure(command, **options):
    # Ignoring SIGCHLD can auto-reap the leader before group cleanup, allowing PID reuse.
    if signal.getsignal(signal.SIGCHLD) != signal.SIG_DFL:
        raise RuntimeError('startup measurement requires the default SIGCHLD disposition')

    interrupts = []
    is_waiting = False

    def interrupt(signum, frame):
        nonlocal is_waiting

        # During spawn and cleanup, record interrupts without unwinding either operation.
        if signum != signal.SIGALRM:
            interrupts.append(signum)

        if not is_waiting:
            return

        is_waiting = False
        if signum == signal.SIGALRM:
            raise TimeoutError(command)

        raise InterruptedError(signum)

    # exec preserves ignored signals and resets caught signals to default.
    previous = {number: signal.signal(number, interrupt) for number in (signal.SIGINT, signal.SIGTERM)
                if signal.getsignal(number) != signal.SIG_IGN}
    previous[signal.SIGALRM] = signal.signal(signal.SIGALRM, interrupt)
    try:
        start = time.perf_counter()
        child = subprocess.Popen(command, start_new_session=True, **options)
        owns_leader = True

        try:
            is_waiting = True
            if interrupts:
                is_waiting = False
                raise InterruptedError(interrupts[0])

            signal.alarm(30)
            os.waitid(os.P_PID, child.pid, os.WEXITED | os.WNOWAIT)
            is_waiting = False
            elapsed = (time.perf_counter() - start) * 1000
        except ChildProcessError:
            owns_leader = False
            raise
        finally:
            is_waiting = False
            signal.alarm(0)

            if owns_leader:
                try:
                    os.killpg(child.pid, signal.SIGKILL)
                except ProcessLookupError:
                    pass

                _, status, usage = os.wait4(child.pid, 0)
                child.returncode = os.waitstatus_to_exitcode(status)
    finally:
        for number, handler in previous.items():
            signal.signal(number, handler)

        # The first interrupt takes precedence over a timeout, after reaping.
        if interrupts:
            signal.raise_signal(interrupts[0])

    return child.returncode, elapsed, usage


def capture(command, cwd, env):
    with tempfile.TemporaryFile() as stdout, tempfile.TemporaryFile() as stderr:
        code, elapsed, usage = measure(command, cwd=cwd, env=env, stdout=stdout, stderr=stderr)
        stdout.seek(0)
        stderr.seek(0)

        return code, stdout.read().decode(), stderr.read().decode(), elapsed, usage


def has_expected_output(operation, stdout, stderr, version):
    if operation == 'error':
        return not stdout and stderr.startswith('html-inbox: ') and '--json' in stderr

    if stderr:
        return False

    if operation in ('help', 'noargs'):
        return stdout.startswith('Usage: html-inbox ')

    if operation == 'version':
        return stdout == f'{version}\n'

    return operation == 'list' and stdout == '[]\n'


def check_launcher_bindings(consumer, node, path):
    shim = consumer / 'node_modules/.bin/html-inbox'
    entry = consumer / 'node_modules/html-inbox/bundle/index.js'
    if not (shim.is_symlink() and shim.resolve() == entry and entry.is_file() and os.access(shim, os.X_OK)):
        raise RuntimeError(f'{consumer}: local html-inbox shim must link to executable {entry}')

    # npm prepends local and ancestor bin directories before the CLI's env node shebang runs.
    bins = [str(parent / 'node_modules/.bin') for parent in (consumer, *consumer.parents)]
    selected = shutil.which('node', path=os.pathsep.join([*bins, path]))
    if not selected or not node.samefile(selected):
        raise RuntimeError(f'{consumer}: launcher node {selected} differs from {node}')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--base', type=Path, required=True, help='baseline consumer directory')
    parser.add_argument('--candidate', type=Path, required=True, help='candidate consumer directory')
    parser.add_argument('--base-ref', required=True)
    parser.add_argument('--candidate-ref', required=True)
    parser.add_argument('--node', type=Path, required=True)
    parser.add_argument('--launchers', default='direct,npm,npx')
    parser.add_argument('--samples', type=int, default=20)
    parser.add_argument('--out', type=Path, required=True)
    args = parser.parse_args()
    launchers = args.launchers.split(',')
    if not hasattr(os, 'wait4') or not 1 <= args.samples <= 100 or any(x not in ['direct', 'npm', 'npx'] for x in launchers):
        parser.error('Linux wait4, 1..100 samples and direct/npm/npx launchers required')

    if len(launchers) != len(set(launchers)):
        parser.error('duplicate launcher names are not allowed')

    def interrupt(signum, frame):
        raise InterruptedError(f'signal {signum}')

    if signal.getsignal(signal.SIGTERM) != signal.SIG_IGN:
        signal.signal(signal.SIGTERM, interrupt)

    args.out.mkdir(parents=True, exist_ok=False)
    node = args.node.resolve()
    consumers = {'base': args.base.resolve(), 'candidate': args.candidate.resolve()}
    versions = {v: json.loads((p / 'node_modules/html-inbox/package.json').read_text())['version']
                for v, p in consumers.items()}
    rows = []
    expected = {}
    with tempfile.TemporaryDirectory(prefix='html-inbox-startup-') as temporary:
        root = Path(temporary)
        env = {'PATH': str(node.parent) + ':/usr/bin:/bin', 'HOME': temporary, 'TMPDIR': temporary,
               'XDG_CONFIG_HOME': temporary, 'HTML_INBOX_HOME': str(root / 'library'),
               'HTML_INBOX_CATALOG_HOME': str(root / 'catalog'), 'npm_config_cache': str(root / 'npm-cache'),
               'npm_config_update_notifier': 'false', 'NO_COLOR': '1'}

        if 'npm' in launchers or 'npx' in launchers:
            for consumer in consumers.values():
                check_launcher_bindings(consumer, node, env['PATH'])

        def probe_version(*executable):
            code, output, errors, _, _ = capture([*executable, '--version'], root, env)
            if code != 0 or not output.strip():
                raise RuntimeError(f'{executable} version probe failed ({code}): {errors}')

            return output.strip()

        metadata = dict(base_ref=args.base_ref, candidate_ref=args.candidate_ref, node=str(node),
                        node_version=probe_version(node), machine=list(os.uname()), samples=args.samples, warmups=2,
                        node_sha256=digest(node), runner_sha256=digest(Path(__file__)),
                        cache='uncontrolled warm filesystem caches', launchers=launchers,
                        fingerprints={v: fingerprint(p / 'node_modules/html-inbox') for v, p in consumers.items()})
        for name in launchers:
            if name == 'direct':
                continue

            cli = (node.parent / name).resolve()
            metadata[name] = dict(path=str(cli), sha256=digest(cli), version=probe_version(node, cli))
        (args.out / 'environment.json').write_text(json.dumps(metadata, indent=2) + '\n')

        def run(variant, launcher, operation, arguments, sample):
            consumer = consumers[variant]
            if launcher == 'direct':
                command = [str(node), str(consumer / 'node_modules/html-inbox/bundle/index.js'), *arguments]
            else:
                cli = metadata[launcher]['path']
                prefix = ['exec', '--offline', '--', 'html-inbox'] if launcher == 'npm' else ['--offline', 'html-inbox']
                command = [str(node), cli, *prefix, *arguments]

            exit_code, output, errors, elapsed, usage = capture(command, consumer, env)
            behavior = dict(stdout=output, stderr=errors, exit_code=exit_code)
            label = f'{variant}/{launcher}/{operation} sample {sample}'
            expected_exit = 1 if operation == 'error' else 0
            if exit_code != expected_exit:
                raise RuntimeError(f'{label}: expected exit {expected_exit}, got {behavior!r}')

            if not has_expected_output(operation, output, errors, versions[variant]):
                raise RuntimeError(f'{label}: unexpected output {behavior!r}')

            # No arguments must print exactly the same usage as --help.
            key = (launcher, 'help' if operation == 'noargs' else operation)
            baseline = expected.setdefault(key, behavior)
            if behavior != baseline:
                raise RuntimeError(f'{label}: behavior mismatch, expected {baseline!r}, got {behavior!r}')

            if sample < 0:
                return

            row = dict(variant=variant, launcher=launcher, operation=operation, sample=sample,
                       command=command, cwd=str(consumer), wall_ms=elapsed,
                       cpu_ms=(usage.ru_utime + usage.ru_stime) * 1000, peak_rss_kib=usage.ru_maxrss, **behavior)
            rows.append(row)
            with (args.out / 'samples.jsonl').open('a') as stream:
                stream.write(json.dumps(row) + '\n')

        operations = {'help': ['--help'], 'version': ['--version'], 'noargs': [],
                      'error': ['--version', '--json'], 'list': ['list', '--json']}
        for launcher in launchers:
            for operation, arguments in operations.items():
                for sample in range(-2, args.samples):
                    for variant in (['base', 'candidate'] if sample % 2 == 0 else ['candidate', 'base']):
                        run(variant, launcher, operation, arguments, sample)

    summary = []
    for launcher in launchers:
        for operation in operations:
            for variant in consumers:
                subset = [r for r in rows if (r['variant'], r['launcher'], r['operation']) == (variant, launcher, operation)]
                metrics = {metric: dict(min=min(values), median=statistics.median(values), max=max(values))
                           for metric in ['wall_ms', 'cpu_ms', 'peak_rss_kib']
                           for values in [[r[metric] for r in subset]]}
                summary.append(dict(variant=variant, launcher=launcher, operation=operation, n=len(subset), **metrics))
    (args.out / 'summary.json').write_text(json.dumps(summary, indent=2) + '\n')
    (args.out / 'cleanup.json').write_text(json.dumps(dict(fixture_removed=not root.exists())) + '\n')


if __name__ == '__main__':
    main()
