#!/usr/bin/env python3
"""Linux resource runner. No third party Python packages; build and bundle first."""
import argparse
import base64
from collections import Counter
from datetime import datetime
import filecmp
import hashlib
import json
import math
import os
from pathlib import Path
import re
import resource
import select
import shutil
import signal
import statistics
import subprocess
import sys
import tempfile
import time

REPO = Path(__file__).resolve().parents[2]
BUNDLE = REPO / 'packages/cli/bundle/index.js'
DIST = REPO / 'packages/cli/dist'
HARNESS = [Path(__file__).resolve(), REPO / 'scripts/bench/workload.cjs', REPO / 'scripts/bench/sync.cjs']
SIGNATURE_WORKLOADS = ('signatures', 'signature-history')
SUPPORTED_COUNTS = [0, 100, 1000, 5000, 10000]
SUPPORTED_SIZES = [10240, 1048576, 9437184]
MAX_FIXTURE_BYTES = 1 << 30
DEFERRED_SIGNALS = [signal.SIGINT, signal.SIGTERM, signal.SIGHUP]
TERMINATE_GRACE_SECONDS = 2
KILL_SETTLE_SECONDS = 2
PROBE_TIMEOUT_SECONDS = 60
HASH_CHUNK_BYTES = 1 << 20
DIST_HASH_FORMAT = 'path-nul-size-nul-content-v2'
REPORT_VERSION = 3


class BehaviorCheckError(RuntimeError):
    """A workload produced output that does not match its fixture."""


class RunInterrupted(Exception):
    """A deferred SIGINT, SIGTERM or SIGHUP cancelled the run."""


def expect(condition, message):
    # Explicit raises keep behavior checks active under `python -O`, which strips assert statements.
    if not condition:
        raise BehaviorCheckError(message)


def parse_arguments():
    allowed_counts = SUPPORTED_COUNTS
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('workload', choices=['baseline', 'cli', 'viewer', 'worker', 'parser', 'managed', 'sync', 'managed-read', *SIGNATURE_WORKLOADS])
    parser.add_argument('--counts')
    parser.add_argument('--sizes')
    parser.add_argument('--samples', type=int)
    parser.add_argument('--node', default=shutil.which('node'))
    parser.add_argument('--out', type=Path, required=True)
    parser.add_argument('--candidate', help='CommonJS module exporting validateHtml for exact-result parser comparison')
    parser.add_argument('--signature-mode', choices=['full', 'keys'], default='full',
                        help='Signatures companion only: production behavior or parsed-key reuse without verification reuse')
    parser.add_argument('--implementation-dist', type=Path, help='Signatures only: prebuilt production dist directory')
    parser.add_argument('--implementation-ref', help='Signatures only: asserted source pin for the selected build, independently verify its build receipt')
    parser.add_argument('--timeout', type=int, default=600)
    parser.add_argument('--allow-stale-build', action='store_true',
                        help='measure even when build inputs are newer than the build; recorded in environment.json')
    parser.add_argument('--baseline-repo', type=Path, help='Clean baseline checkout for managed-read')
    parser.add_argument('--expected-baseline-commit', help='Full baseline SHA for managed-read (legacy default 610c931)')
    args = parser.parse_args()

    paired = args.workload == 'managed-read'
    if args.counts is None:
        args.counts = '1,100' if paired else '0,100'
    if args.sizes is None:
        args.sizes = '10240' if paired else '10240,1048576,9437184'
    if args.samples is None:
        args.samples = 7 if paired else 3

    try:
        args.counts = [int(n) for n in args.counts.split(',')]
        args.sizes = [int(n) for n in args.sizes.split(',')]
    except ValueError:
        parser.error('counts and sizes must be comma-separated integers')

    if args.workload == 'sync':
        allowed_counts = [*SUPPORTED_COUNTS, 1, 129]

    if not args.node:
        parser.error('node was not found; supply --node with an executable path')

    if paired or args.expected_baseline_commit is not None:
        from managed_read import resolve_expected_baseline_commit
        try:
            args.expected_baseline_commit = resolve_expected_baseline_commit(args.workload, args.expected_baseline_commit)
        except ValueError as error:
            parser.error(str(error))

    if paired:
        allowed_counts = [1, 100]
        if not __debug__:
            parser.error('managed-read requires Python assertions enabled')
        if not args.baseline_repo or args.sizes != [10240]:
            parser.error('managed-read requires --baseline-repo and --sizes 10240')
        args.baseline_repo = args.baseline_repo.resolve()
    elif args.baseline_repo:
        parser.error('--baseline-repo is only supported by managed-read')

    if args.candidate and args.workload not in ['baseline', 'parser']:
        parser.error('--candidate requires the parser or baseline workload')
    if args.signature_mode != 'full' and args.workload not in SIGNATURE_WORKLOADS:
        parser.error('--signature-mode requires the signatures workload')
    if (args.implementation_dist or args.implementation_ref) and args.workload not in SIGNATURE_WORKLOADS:
        parser.error('--implementation-dist and --implementation-ref require the signatures workload')
    if bool(args.implementation_dist) != bool(args.implementation_ref):
        parser.error('--implementation-dist and --implementation-ref must be supplied together')
    if args.workload in SIGNATURE_WORKLOADS and len(args.sizes) != 1:
        parser.error('signature workloads take exactly one --sizes value')
    if len(set(args.counts)) != len(args.counts) or len(set(args.sizes)) != len(args.sizes):
        parser.error('counts and sizes must not contain duplicates')
    if any(n not in allowed_counts for n in args.counts):
        parser.error(f'counts for {args.workload} must be drawn from {allowed_counts}')
    if any(n not in SUPPORTED_SIZES for n in args.sizes):
        parser.error('sizes must be drawn from 10240,1048576,9437184')
    if args.workload != 'parser' and max(args.counts) * args.sizes[0] > MAX_FIXTURE_BYTES:
        parser.error('record count times the first size must not exceed 1 GiB of fixture bodies')
    if not 1 <= args.samples <= 100:
        parser.error('samples must be between 1 and 100')
    if not 1 <= args.timeout <= 3600:
        parser.error('timeout must be between 1 and 3600 seconds')
    if not Path('/proc/self/io').exists() or not hasattr(os, 'pidfd_open'):
        parser.error('resource collection requires Linux 5.3+ /proc and Python 3.9+ pidfd_open')
    if not BUNDLE.is_file() or not (DIST / 'index.js').is_file():
        parser.error('build and bundle first: pnpm build && pnpm --filter html-inbox bundle')

    if args.workload in SIGNATURE_WORKLOADS:
        args.implementation_dist = (args.implementation_dist or DIST).resolve()
        if not (args.implementation_dist / 'sync-store.js').is_file():
            parser.error('signature implementation dist must contain sync-store.js')

        has_cache = (args.implementation_dist / 'sync-signatures.js').is_file()
        if args.signature_mode == 'keys' and not has_cache:
            parser.error('--signature-mode keys requires a build with sync-signatures.js')

        args.expected_signature_mode = args.signature_mode if has_cache else 'uncached-parent'

    stale_inputs = stale_build_inputs()
    if paired:
        cli = args.baseline_repo / 'packages/cli'
        if not (cli / 'bundle/index.js').is_file() or not (cli / 'dist/index.js').is_file():
            parser.error('build and bundle the baseline checkout first')
        stale_inputs.extend(f'baseline: {path}' for path in stale_build_inputs(args.baseline_repo))
    if stale_inputs and not args.allow_stale_build:
        parser.error(f'the build is older than its inputs; rebuild or pass --allow-stale-build: {stale_inputs[:5]}')

    args.stale_inputs = stale_inputs
    args.node = str(Path(args.node).resolve())
    args.out = args.out.resolve()
    return args


def javascript_files(directory):
    return sorted(path for path in directory.rglob('*')
                  if path.suffix in ('.js', '.cjs', '.mjs') and path.is_file())


def stale_build_inputs(repo=None):
    """Check the src -> dist -> bundle build order. Only fingerprints identify the actual bytes."""
    repo = REPO if repo is None else repo
    cli = repo / 'packages/cli'
    dist = cli / 'dist'
    compiled = {path: path.stat().st_mtime_ns for path in javascript_files(dist)}
    oldest_output = min(compiled.values())
    newest_output = max(compiled.values())
    shared = [repo / 'package.json', cli / 'package.json', cli / 'tsconfig.json',
              repo / 'tsconfig.base.json', repo / 'pnpm-lock.yaml']
    stale = []

    # The CLI tsconfig mirrors src under dist. Refreshing one output says nothing about its siblings.
    extensions = {'.ts': '.js', '.cts': '.cjs', '.mts': '.mjs'}
    for source in (cli / 'src').rglob('*'):
        if not source.is_file():
            continue

        if source.suffix not in extensions or source.name.endswith(('.d.ts', '.d.cts', '.d.mts')):
            shared.append(source)
            continue

        output = dist / source.relative_to(cli / 'src').with_suffix(extensions[source.suffix])
        emitted = compiled.pop(output, None)

        if emitted is None:
            stale.append(f'{source.relative_to(repo)} missing output {output.relative_to(repo)}')
        elif source.stat().st_mtime_ns > emitted:
            stale.append(str(source.relative_to(repo)))

    for orphan in compiled:
        stale.append(f'{orphan.relative_to(repo)} has no source')

    for path in shared:
        if not path.is_file() or path.stat().st_mtime_ns > oldest_output:
            stale.append(str(path.relative_to(repo)))

    # ncc can write lazy chunks independently of the entrypoint.
    for artifact in javascript_files(cli / 'bundle'):
        if artifact.stat().st_mtime_ns < newest_output:
            stale.append(f'{artifact.relative_to(repo)} predates packages/cli/dist')

    return sorted(stale)


def update_hash(digest, path, *, prefix_size=False):
    # Large allocations in the runner can contaminate later child RSS measurements.
    with path.open('rb') as stream:
        size = os.fstat(stream.fileno()).st_size
        if prefix_size:
            digest.update(str(size).encode() + b'\0')

        total = 0
        while chunk := stream.read(HASH_CHUNK_BYTES):
            total += len(chunk)
            expect(total <= size, f'file grew while hashing {path}')
            digest.update(chunk)
        expect(total == size, f'file shrank while hashing {path}')

    return digest


def sha256_file(path):
    return update_hash(hashlib.sha256(), path).hexdigest()


def dist_javascript_sha256(directory, relative_to):
    # A NUL ends a filename, but arbitrary JS bytes need a length before the next path.
    digest = hashlib.sha256()
    for artifact in javascript_files(directory):
        digest.update(artifact.relative_to(relative_to).as_posix().encode() + b'\0')
        update_hash(digest, artifact, prefix_size=True)

    return digest.hexdigest()


def build_fingerprints(args):
    bundle_files = {str(path.relative_to(REPO)): dict(bytes=path.stat().st_size, sha256=sha256_file(path))
                    for path in javascript_files(BUNDLE.parent)}
    # Hash an unambiguous manifest so paths, lengths and content all contribute to the bundle identity.
    manifest = json.dumps(bundle_files, sort_keys=True, separators=(',', ':')).encode()
    entry = bundle_files[str(BUNDLE.relative_to(REPO))]

    return dict(bundle_sha256=entry['sha256'], bundle_js_files=bundle_files,
                bundle_js_sha256=hashlib.sha256(manifest).hexdigest(),
                dist_js_format=DIST_HASH_FORMAT, dist_js_sha256=dist_javascript_sha256(DIST, REPO),
                node_sha256=sha256_file(Path(args.node)),
                harness_sha256={str(p.relative_to(REPO)): sha256_file(p) for p in HARNESS},
                lockfile_sha256=sha256_file(REPO / 'pnpm-lock.yaml'),
                candidate_sha256=sha256_file(Path(args.candidate)) if args.candidate else None)


def signature_build(dist, ref):
    # Comparators may live outside the checkout, so use names relative to the selected build.
    return dict(dist=str(dist), asserted_source_ref=ref, source_pin_verified=False,
                dist_js_format=DIST_HASH_FORMAT, dist_js_sha256=dist_javascript_sha256(dist, dist),
                companion_sha256={name: sha256_file(REPO / 'scripts/bench' / name)
                                  for name in ['run.py', 'workload.cjs', 'signatures.cjs']})


def signature_implementation(args):
    if args.workload not in SIGNATURE_WORKLOADS:
        return None

    return dict(signature_build(args.implementation_dist, args.implementation_ref), signature_mode=args.signature_mode)


def host_description():
    cpuinfo = Path('/proc/cpuinfo').read_text()
    model = next((line.split(':', 1)[1].strip() for line in cpuinfo.splitlines() if line.startswith('model name')), None)
    memory = next(line.split()[1] for line in Path('/proc/meminfo').read_text().splitlines() if line.startswith('MemTotal:'))

    return dict(machine=list(os.uname()), cpu_model=model, cpu_count=os.cpu_count(), mem_total_kib=int(memory),
                python=sys.version)


def load_average():
    return [float(value) for value in Path('/proc/loadavg').read_text().split()[:3]]


def runner_peak_rss_kib():
    return resource.getrusage(resource.RUSAGE_SELF).ru_maxrss


def collect_metadata(args, runner, fixture_root):
    # Probes run under the same process-group supervision and environment as workloads, but record no samples.
    def probe(label, *command):
        return runner.capture(f'probe/{label}', list(command), min(PROBE_TIMEOUT_SECONDS, args.timeout))

    fingerprints = build_fingerprints(args)
    bundle_files = fingerprints['bundle_js_files']

    metadata = dict(report_version=REPORT_VERSION,
                commit=probe('commit', 'git', 'rev-parse', 'HEAD').strip(),
                dirty=probe('dirty', 'git', '--no-optional-locks', 'status', '--porcelain'),
                node=probe('node-version', args.node, '--version').strip(),
                versions=json.loads(probe('node-versions', args.node, '-p', 'JSON.stringify(process.versions)')),
                parser=json.loads((REPO / 'node_modules/parse5/package.json').read_text())['version'],
                filesystem=probe('filesystem', 'stat', '-f', '-c', '%T', str(fixture_root)).strip(),
                host=host_description(), load_average_before=load_average(),
                samples=args.samples, counts=args.counts, sizes=args.sizes,
                cache='fresh isolated fixtures; filesystem cache uncontrolled/warm; no OS cache eviction',
                bundle_bytes=bundle_files[str(BUNDLE.relative_to(REPO))]['bytes'],
                bundle_js_bytes=sum(file['bytes'] for file in bundle_files.values()),
                stale_build_inputs=args.stale_inputs,
                allow_stale_build=args.allow_stale_build,
                limits={'timeout_seconds': args.timeout, 'concurrency': 1}, fixture_root=str(fixture_root),
                fingerprints=fingerprints, signature_implementation=signature_implementation(args),
                runner_peak_rss_kib_before_workloads=runner_peak_rss_kib(),
                invocation=sys.argv)

    if args.workload == 'managed-read':
        from managed_read import build_info

        baseline = args.baseline_repo
        metadata['expected_baseline_commit'] = args.expected_baseline_commit
        metadata['compared_builds'] = {
            'baseline': build_info(baseline, probe('baseline-commit', 'git', '-C', str(baseline), 'rev-parse', 'HEAD').strip(),
                                   probe('baseline-dirty', 'git', '--no-optional-locks', '-C', str(baseline), 'status', '--porcelain'),
                                   args.expected_baseline_commit),
            'candidate': build_info(REPO, metadata['commit'], metadata['dirty']),
        }
        for name in ('managed_read.py', 'managed-read.cjs', 'managed-read-io.cjs'):
            path = REPO / 'scripts/bench' / name
            fingerprints['harness_sha256'][str(path.relative_to(REPO))] = sha256_file(path)

    return metadata


def live_group_members(group):
    """List non-zombie processes whose process group is `group`."""
    members = []
    with os.scandir('/proc') as entries:
        for entry in entries:
            if not entry.name.isdigit():
                continue
            try:
                fields = Path(entry.path, 'stat').read_bytes().rsplit(b')', 1)[1].split()
            except (FileNotFoundError, ProcessLookupError):
                continue
            if int(fields[2]) == group and fields[0] not in (b'Z', b'X'):
                members.append(int(entry.name))

    return members


def wait_for_group_exit(group, seconds):
    deadline = time.monotonic() + seconds
    while (members := live_group_members(group)) and time.monotonic() < deadline:
        time.sleep(.01)

    return members


def signal_group(group, signum):
    try:
        os.killpg(group, signum)
    except ProcessLookupError:
        pass


class Interrupts:
    """Turn SIGINT/SIGTERM/SIGHUP into a flag plus a wakeup descriptor.

    Raising from the handler could abandon a half-finished cleanup, so signals
    are acted on only at explicit checkpoints and while waiting for a child.
    """

    def __init__(self):
        self.signum = None
        self.previous_handlers = {}
        self.previous_sigchld = None
        self.reader, self.writer = os.pipe2(os.O_NONBLOCK | os.O_CLOEXEC)
        try:
            self.previous_fd = signal.set_wakeup_fd(self.writer, warn_on_full_buffer=False)
        except BaseException:
            os.close(self.reader)
            os.close(self.writer)
            raise

        try:
            for signum in DEFERRED_SIGNALS:
                self.previous_handlers[signum] = signal.signal(signum, self.handle)

            # Linux preserves explicit SIG_IGN across exec. Auto-reaping would release
            # the group leader's PID before stop_group finishes and discard its usage.
            self.previous_sigchld = signal.signal(signal.SIGCHLD, signal.SIG_DFL)
        except BaseException:
            self.close()
            raise

    def close(self):
        """Restore an embedding caller's signal state after all its children have joined."""
        if self.reader is None:
            return

        signal.set_wakeup_fd(self.previous_fd)
        for signum, handler in self.previous_handlers.items():
            signal.signal(signum, handler)
        if self.previous_sigchld is not None:
            signal.signal(signal.SIGCHLD, self.previous_sigchld)

        os.close(self.reader)
        os.close(self.writer)
        self.reader = self.writer = None

    def handle(self, signum, frame):
        self.signum = signum

    def drain(self):
        while True:
            try:
                os.read(self.reader, 512)
            except BlockingIOError:
                return

    def check(self):
        if self.signum is not None:
            raise RunInterrupted(f'signal {self.signum}')


class ProcessRunner:
    """Run each command in its own process group and collect wait4 resources."""

    def __init__(self, out, env, timeout, interrupts):
        self.out = out
        self.env = env
        self.timeout = timeout
        self.interrupts = interrupts
        self.rows = []
        self.active = None
        self.unverified_groups = {}

    def append(self, row, operations=()):
        with (self.out / 'samples.jsonl').open('a') as stream:
            stream.write(json.dumps(row) + '\n')

        # Raw output stays in samples.jsonl; memory keeps only what the summary needs, so the
        # runner's high-water mark (inherited by later children) does not grow with output size.
        if 'wall_ms' in row and row['behavior'] in ('passed', 'passed: helper output', 'none'):
            self.rows.append(dict(label=row['label'], wall_ms=row['wall_ms'], operations=operations))

    def run(self, label, command, check=None, *, expected_operations=None, fixture_size=None, expected_signature_mode=None, extra_env=None):
        """Run a measured command; its row records how its behavior was checked.

        Helpers assert inside Node. Verify their sample counts independently
        before including operation timings in the summary.
        """
        def measured(result, completed):
            behavior = 'none' if completed else result['failure']
            operations = ()
            try:
                if completed and expected_operations is not None:
                    operations = check_operations(result['output'], expected_operations, fixture_size,
                                                  expected_signature_mode=expected_signature_mode)
                    behavior = 'passed: helper output'
                if completed and check:
                    check(result['output'])
                    behavior = 'passed'
            except BaseException:
                behavior = 'failed'
                raise
            finally:
                row = dict(label=label, command=command, pid=result['pid'], process_group=result['pid'],
                           exit_code=result['exit_code'], wall_ms=result['wall_ms'],
                           cpu_ms=result['cpu_ms'], peak_rss_kib=result['peak_rss_kib'],
                           runner_peak_rss_kib_at_spawn=result['runner_peak_rss_kib_at_spawn'],
                           input_blocks=result['input_blocks'], output_blocks=result['output_blocks'],
                           behavior=behavior, stdout=result['output'], stderr=result['errors'])
                if extra_env:
                    row['explicit_probe_environment'] = extra_env
                self.append(row, operations)
            # Paired workloads compare this command with its partner after each process exits.
            return row

        return self.supervise(label, command, self.timeout, measured, extra_env=extra_env)

    def capture(self, label, command, timeout):
        """Run an unmeasured helper command, such as a metadata probe, and return its output."""
        return self.supervise(label, command, timeout, lambda result, completed: result['output'])

    def supervise(self, label, command, timeout, finish, *, extra_env=None):
        self.interrupts.check()

        with tempfile.TemporaryFile() as stdout, tempfile.TemporaryFile() as stderr:
            try:
                result = self.execute(label, command, timeout, stdout, stderr, extra_env)
                if result['exit_code']:
                    result['failure'] = 'not checked: command failed'
                    finish(result, False)
                    raise RuntimeError(f"{label}: exit {result['exit_code']}: {result['errors'][-2000:]}")
                if result['strays']:
                    result['failure'] = 'not checked: stray descendants'
                    finish(result, False)
                    raise RuntimeError(f"{label}: descendants {result['strays']} outlived the workload process")
                return finish(result, True)
            except BaseException as error:
                self.record_failure(label, command, error, stdout, stderr)
                raise

    def execute(self, label, command, timeout, stdout, stderr, extra_env):
        env = self.env if not extra_env else {**self.env, **extra_env}
        runner_peak_at_spawn = runner_peak_rss_kib()
        start = time.perf_counter()
        child = subprocess.Popen(command, env=env, cwd=REPO, stdout=stdout, stderr=stderr, start_new_session=True)
        self.active = child
        self.unverified_groups[child.pid] = None
        wait_error = None
        try:
            self.wait_for_exit(child.pid, label, start + timeout)
        except (TimeoutError, RunInterrupted) as error:
            wait_error = error
            raise
        finally:
            wall_ms = (time.perf_counter() - start) * 1000
            try:
                strays, survivors = self.stop_group(child.pid)
            finally:
                exit_code, usage = self.reap(child)

            # A child can exit successfully in response to TERM after the deadline.
            # Attach its reaped usage to the pending failure, never to an accepted sample.
            if wait_error is not None:
                wait_error.reaped = dict(exit_code=exit_code, elapsed_to_abort_ms=wall_ms,
                                         cpu_ms=(usage.ru_utime + usage.ru_stime) * 1000,
                                         peak_rss_kib=usage.ru_maxrss, runner_peak_rss_kib_at_spawn=runner_peak_at_spawn,
                                         input_blocks=usage.ru_inblock, output_blocks=usage.ru_oublock)
        if survivors:
            raise RuntimeError(f'{label}: process group {child.pid} survived SIGKILL: {survivors}')

        stdout.seek(0)
        stderr.seek(0)
        return dict(pid=child.pid, exit_code=exit_code, wall_ms=wall_ms, cpu_ms=(usage.ru_utime + usage.ru_stime) * 1000,
                    peak_rss_kib=usage.ru_maxrss, runner_peak_rss_kib_at_spawn=runner_peak_at_spawn,
                    input_blocks=usage.ru_inblock, output_blocks=usage.ru_oublock,
                    output=stdout.read().decode(errors='replace'), errors=stderr.read().decode(errors='replace'),
                    strays=strays)

    def record_failure(self, label, command, error, stdout, stderr):
        stdout.seek(0)
        stderr.seek(0)
        # A cleanup failure raised during a timeout or interrupt keeps the original cause visible.
        with (self.out / 'failures.jsonl').open('a') as stream:
            stream.write(json.dumps(dict(label=label, command=command, error=repr(error),
                                         context=repr(error.__context__) if error.__context__ else None,
                                         reaped=getattr(error, 'reaped', None),
                                         stdout=stdout.read().decode(errors='replace'),
                                         stderr=stderr.read().decode(errors='replace'))) + '\n')

    def wait_for_exit(self, pid, label, deadline):
        """Wait without reaping, so the zombie leader keeps its group ID reserved for cleanup."""
        process = os.pidfd_open(pid)
        poller = select.poll()
        poller.register(process, select.POLLIN)
        poller.register(self.interrupts.reader, select.POLLIN)
        try:
            while True:
                remaining = deadline - time.perf_counter()
                if remaining <= 0:
                    raise TimeoutError(label)

                ready = {fd for fd, _ in poller.poll(remaining * 1000)}
                # A pending signal is reported against the command that was running when it arrived.
                if self.interrupts.reader in ready:
                    self.interrupts.drain()
                    self.interrupts.check()
                if process in ready:
                    return
        finally:
            os.close(process)

    def stop_group(self, group):
        """Terminate the owned group, returning descendants that outlived the leader and any survivors.

        Linux will not reuse the leader's PID as a group ID until the leader is
        reaped, so signalling here cannot reach an unrelated process group.
        """
        # Even if /proc becomes unreadable, signal the pinned group and leave its
        # receipt unverified. A scan error cannot establish that the group is empty.
        try:
            strays = [pid for pid in live_group_members(group) if pid != group]
            signal_group(group, signal.SIGTERM)
            wait_for_group_exit(group, TERMINATE_GRACE_SECONDS)
        finally:
            signal_group(group, signal.SIGKILL)

        survivors = wait_for_group_exit(group, KILL_SETTLE_SECONDS)

        if survivors:
            self.unverified_groups[group] = survivors
        else:
            del self.unverified_groups[group]
        return strays, survivors

    def reap(self, child):
        # A leader stuck after SIGKILL stays unreaped and keeps the receipt false rather than blocking forever.
        deadline = time.monotonic() + KILL_SETTLE_SECONDS
        while True:
            pid, status, usage = os.wait4(child.pid, os.WNOHANG)
            if pid:
                break
            if time.monotonic() >= deadline:
                raise RuntimeError(f'workload process {child.pid} could not be reaped after SIGKILL')
            time.sleep(.01)

        child.returncode = os.waitstatus_to_exitcode(status)
        self.active = None

        return child.returncode, usage


def check_version(output):
    version = json.loads((REPO / 'packages/cli/package.json').read_text())['version']
    expect(output == version + '\n', 'CLI did not print the package version')


def check_listing(output, expected_ids):
    documents = json.loads(output)
    expect(isinstance(documents, list), 'list did not return a JSON array')
    expect(len(documents) == len(expected_ids), 'wrong list length')
    expect(all(isinstance(item, dict) and isinstance(item.get('id'), str) for item in documents),
           'list entry has no document ID')
    for index, document in enumerate(sorted(documents, key=lambda item: item['id'])):
        expected = dict(schemaVersion=1, id=expected_ids[index], title=f'Benchmark {index}', type='report',
                        createdAt='2026-11-07T00:00:00.000Z', sourceFileName='fixture.html')
        expect(type(document.get('schemaVersion')) is int and document == expected,
               f'wrong list metadata for {expected_ids[index]}')


def run_workloads(args, runner, root, builds=None):
    node = [args.node]
    helper = node + [str(REPO / 'scripts/bench/workload.cjs')]
    cli = node + [str(BUNDLE)]

    # A trivial process gives a reference RSS for launching a child with minimal work.
    runner.run('control/spawn-floor', ['/bin/true'])

    if args.workload in ['baseline', 'cli']:
        for _ in range(args.samples):
            runner.run('cli/version', cli + ['--version'], check_version)

    for count in args.counts:
        if args.workload == 'managed-read':
            from managed_read import run_count
            run_count(args, REPO, root, count, node, runner.run, builds)
            continue

        home = root / f'library-{count}'
        expected_ids = [f'bench-{i:05}' for i in range(count)]
        if args.workload in SIGNATURE_WORKLOADS:
            signature_helper = node + ['--expose-gc', str(REPO / 'scripts/bench/workload.cjs')]
            for sample in range(args.samples):
                signature_root = root / f'signatures-{count}-{sample}'
                fixture_args = [str(signature_root), str(count), str(args.sizes[0]), '1', args.signature_mode, '-', str(args.implementation_dist)]
                runner.run(f'signatures/setup/{count}', signature_helper + ['signature-setup'] + fixture_args,
                           expected_operations={}, expected_signature_mode=args.expected_signature_mode)
                runner.run(f'signatures/process/{count}', signature_helper + [args.workload] + fixture_args,
                           expected_operations=signature_operation_counts(args.workload, count), fixture_size=args.sizes[0],
                           expected_signature_mode=args.expected_signature_mode)
                shutil.rmtree(signature_root)

        if args.workload in ['baseline', 'cli', 'viewer']:
            runner.run(f'setup/{count}', helper + ['seed', str(home), str(count), str(args.sizes[0]), '1'], expected_operations={})

        if args.workload in ['baseline', 'cli']:
            def check_list(output):
                check_listing(output, expected_ids)

            for _ in range(args.samples):
                runner.run(f'cli/list/{count}', cli + ['list', '--json', '--home', str(home)], check_list)
                measure_export(runner, cli, home, root / 'export', count, expected_ids)

        for mode in ['viewer', 'worker', 'managed', 'sync']:
            if args.workload in ['baseline', mode]:
                store = home if mode == 'viewer' else root / f'{mode}-{count}'
                runner.run(f'{mode}/{count}', helper + [mode, str(store), str(count), str(args.sizes[0]), str(args.samples)],
                           expected_operations=operation_counts(mode, count, args.samples), fixture_size=args.sizes[0])

    if args.workload in ['baseline', 'parser']:
        for size in args.sizes:
            for shape in ['text', 'dense']:
                command = helper + ['parser', str(root), '0', str(size), str(args.samples), shape]
                if args.candidate:
                    command.append(str(Path(args.candidate).resolve()))
                label = f'parser/{shape}/{size}'
                runner.run(label, command, expected_operations={label: args.samples})

    runner.run('control/spawn-floor', ['/bin/true'])
    runner.interrupts.check()


EXPORT_FONTS = ('BARLOW-LICENSE.txt', 'barlow-500.woff2', 'barlow-semi-condensed-600.woff2')


def check_export_report(result, expected_ids, *, require_current_assets=False):
    owner = result.get('ownerId')
    expect(isinstance(owner, str) and re.fullmatch(r'[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}',
                                                  owner, re.IGNORECASE), 'invalid export owner UUID')
    capability = result.get('capability')
    expect(isinstance(capability, str) and re.fullmatch(r'[A-Za-z0-9_-]{22}', capability),
           'invalid export capability')
    # The last base64url character contains padding bits. Match validation.ts's canonical round trip.
    decoded = base64.urlsafe_b64decode(capability + '==')
    expect(base64.urlsafe_b64encode(decoded).decode().rstrip('=') == capability, 'noncanonical export capability')
    prefix = 'i/' + capability
    expect(result['inboxPath'] == '/' + prefix, 'export capability mismatch')

    manifest = result['manifest']
    expect(type(manifest.get('schemaVersion')) is int and manifest['schemaVersion'] == 1,
           'invalid export manifest schema')
    expect(type(manifest.get('documentCount')) is int and manifest['documentCount'] == len(expected_ids),
           'wrong manifest document count')
    try:
        datetime.strptime(manifest.get('generatedAt'), '%Y-%m-%dT%H:%M:%S.%fZ')
    except (TypeError, ValueError) as error:
        raise BehaviorCheckError('invalid export timestamp') from error

    # Mirror the public export layout in static-export.ts independently of the reported file list.
    expected = {'index.html', '__html-inbox/ownership.json', f'{prefix}/index.html',
                f'{prefix}/assets/viewer.css', f'{prefix}/assets/viewer.js', f'{prefix}/security-headers.json'}
    for document in expected_ids:
        for suffix in ('index.html', 'content/index.html', 'copy.json'):
            expected.add(f'{prefix}/documents/{document}/{suffix}')
    paths = [entry['path'] for entry in manifest['files']]
    fonts = {f'{prefix}/assets/{name}' for name in EXPORT_FONTS}

    # Archived reports can predate the favicon or both the favicon and the bundled fonts.
    icon = f'{prefix}/assets/favicon.png'
    if require_current_assets or icon in paths:
        expected.add(icon)
        expected |= fonts
    elif not fonts.isdisjoint(paths):
        expected |= fonts

    expect(paths == sorted(expected), 'incomplete or unexpected export manifest')
    snapshot = hashlib.sha256()
    for entry in manifest['files']:
        expect(type(entry['size']) is int and entry['size'] > 0
               and re.fullmatch('[0-9a-f]{64}', entry['sha256']),
               'invalid export manifest entry')
        snapshot.update(f"{entry['path']}\0{entry['sha256']}\0{entry['size']}\0".encode())
    expect(snapshot.hexdigest() == manifest['snapshotHash'], 'invalid snapshot hash')


def manifest_bytes(manifest):
    # Match static-export.ts's JSON.stringify(manifest, null, 2), including JSON types.
    return json.dumps(manifest, indent=2, ensure_ascii=False).encode()


def check_manifest(result, destination, expected_ids):
    # Replacement uses this marker independently of the file hashes in the snapshot.
    marker = destination / '__html-inbox/ownership.json'
    expect(not marker.parent.is_symlink() and not marker.is_symlink(), 'linked export ownership marker')
    try:
        ownership = json.loads(marker.read_text())
    except ValueError as error:
        raise BehaviorCheckError('invalid ownership marker JSON') from error

    expect(isinstance(ownership, dict) and type(ownership.get('schemaVersion')) is int
           and ownership['schemaVersion'] == 1, 'invalid ownership marker schema')
    expect(ownership.get('ownerId') == result.get('ownerId'), 'export ownership marker mismatch')

    inbox = next(destination.glob('i/*/index.html')).parent
    prefix = inbox.relative_to(destination).as_posix()
    expect(result['outputDir'] == str(destination) and result['capability'] == inbox.name,
           'export capability or destination mismatch')
    manifest = result['manifest']
    expect((inbox / 'snapshot-manifest.json').read_bytes() == manifest_bytes(manifest), 'stored manifest mismatch')
    check_export_report(result, expected_ids, require_current_assets=True)

    expected = {entry['path'] for entry in manifest['files']}
    actual = {p.relative_to(destination).as_posix() for p in destination.rglob('*') if p.is_file()}
    expect(actual == expected | {f'{prefix}/snapshot-manifest.json'}, 'export file set differs from manifest')
    for entry in manifest['files']:
        path = destination / entry['path']
        expect(path.stat().st_size == entry['size'] and sha256_file(path) == entry['sha256'],
               f'export size or hash mismatch for {path}')


def measure_export(runner, cli, home, destination, count, expected_ids):
    def check_export(output):
        # Even an empty library exports the private root, ownership marker and one inbox index.
        expect((destination / 'index.html').is_file(), 'export has no root index.html')
        expect((destination / '__html-inbox/ownership.json').is_file(), 'export has no ownership marker')
        expect(len(list(destination.glob('i/*/index.html'))) == 1, 'export does not have exactly one inbox index')

        check_manifest(json.loads(output), destination, expected_ids)
        exported = list(destination.glob('**/documents/*/content/index.html'))
        exported_ids = sorted(content.parent.parent.name for content in exported)
        expect(exported_ids == expected_ids, f'export wrote {len(exported_ids)} documents, expected {count}')
        # Each sample reuses these paths. Never reuse a prior sample's comparison at the same mtime.
        filecmp.clear_cache()
        for content in exported:
            original = home / 'documents' / content.parent.parent.name / 'index.html'
            # filecmp compares in small chunks, keeping large bodies out of the runner's memory peak.
            expect(filecmp.cmp(content, original, shallow=False), f'{content} differs from its source document')

    runner.run(f'cli/export/{count}', cli + ['export', '--json', '--home', str(home), '--out', str(destination)], check_export)

    files = [p for p in destination.rglob('*') if p.is_file()]
    runner.append(dict(label=f'disk/export/{count}', logical_bytes=sum(p.stat().st_size for p in files),
                       allocated_bytes=sum(p.stat().st_blocks * 512 for p in files)))
    shutil.rmtree(destination)


def signature_operation_counts(workload, count):
    """Operation labels and repeat counts each process must emit, mirroring signatures.cjs."""
    churn_rounds = -(-18_000 // count) if count >= 1000 else 3
    operations = {'snapshot-cold': 1, 'snapshot-warm': 5, 'list': 1, 'churn-miss': churn_rounds, 'churn-repeat': churn_rounds}
    if count:
        # Without records there is nothing to get or corrupt, so signatures.cjs skips both.
        operations.update({'get': 1, 'adversarial': 1})
    if workload == 'signatures':
        operations.update({'worker-startup': 1, 'worker-noop-validated-custody': 1, 'worker-idle': 1, 'worker-close': 1})

    return Counter({f'signatures/{name}/{count}': times for name, times in operations.items()})


def check_signature_operation(row, size, expected_mode):
    """Check both fresh helper output and the raw rows used for paired comparisons."""
    label = row['label']
    _, operation, count = label.split('/')
    check_metrics(row, ('wall_ms', 'cpu_ms', 'rss_bytes', 'process_peak_rss_kib'), label)
    check_metrics(row.get('io'), ('rchar', 'wchar', 'read_bytes', 'write_bytes', 'cancelled_write_bytes'), label)
    expect(row.get('gc_excluded_from_operation_timing') is True, f'unverified GC boundary for {label}')
    for phase in ('memory_before_gc', 'memory_before', 'memory_after', 'memory_after_gc'):
        check_metrics(row.get(phase), ('rss', 'heapUsed', 'heapTotal', 'external', 'arrayBuffers'), label)

    crypto = row.get('crypto')
    check_metrics(crypto, ('parsedKeys', 'verifications', 'signatureCalls', 'signatureHits', 'signatureMisses'), label)
    expect(crypto['signatureCalls'] == crypto['signatureHits'] + crypto['signatureMisses'],
           f'inconsistent hit/miss counts for {label}')

    mode = row.get('signature_mode')
    expect(mode == expected_mode and mode in ('uncached-parent', 'keys', 'full'),
           f'wrong signature mode for {label}: expected {expected_mode}, got {mode}')
    caches = row.get('cache_usage')
    if mode == 'uncached-parent':
        expect(caches == [] and crypto['signatureCalls'] == 0, f'unexpected parent cache for {label}')
    else:
        expect(isinstance(caches, list) and len(caches) == 1, f'missing singleton cache for {label}')
        check_metrics(caches[0], ('keys', 'keyBytes', 'verifications', 'verificationBytes'), label)
        expect(crypto['verifications'] == crypto['signatureMisses'], f'inconsistent verifications for {label}')
        if mode == 'keys':
            expect(crypto['signatureHits'] == caches[0]['verifications'] == caches[0]['verificationBytes'] == 0,
                   f'unexpected verification reuse for {label}')

    # Each isolated read validates the whole ledger exactly once. Worker passes
    # have variable background activity and the corruption checks can fail early.
    if operation in ('snapshot-cold', 'snapshot-warm', 'list', 'get', 'churn-miss', 'churn-repeat'):
        attempts = crypto['verifications'] if mode == 'uncached-parent' else crypto['signatureCalls']
        expect(attempts == int(count), f'wrong verification count for {label}')
        if operation in ('snapshot-cold', 'churn-miss'):
            expect(crypto['verifications'] == int(count), f'expected fresh verifications for {label}')

    if operation in ('snapshot-cold', 'snapshot-warm', 'list', 'churn-miss', 'churn-repeat'):
        check_metrics(row, ('records',), label)
        expect(row.get('records') == int(count), f'wrong record count for {label}')
    elif operation == 'get':
        check_metrics(row, ('bytes',), label)
        expect(row.get('bytes') == size, f'wrong body size for {label}')
    elif operation == 'worker-noop-validated-custody':
        check_metrics(row, ('transferred',), label)
        wire = row.get('wire')
        check_metrics(wire, ('requests', 'requestBytes', 'responseBytes', 'rejected'), label)
        expect(min(wire['requests'], wire['requestBytes'], wire['responseBytes']) > 0 and wire['rejected'] == 0,
               f'invalid TLS traffic for {label}')
        expect(isinstance(row.get('routeId'), str) and row['routeId'] and row.get('transferred') == 0,
               f'invalid no-op route or transfer count for {label}')
    elif operation == 'worker-idle':
        check_metrics(row, ('interval_ms',), label)
        expect(row.get('interval_ms') == 1000, f'wrong observation interval for {label}')
    elif operation == 'worker-close':
        expect(row.get('worker_record_removed') is True, f'unverified worker closure for {label}')
    elif operation == 'adversarial':
        expect(row.get('global_snapshot_validation') is True and
               row.get('rejected') == ['signature', 'signed-field', 'public-key'], f'incomplete corruption checks for {label}')


def operation_counts(mode, count, samples):
    if mode == 'viewer':
        expected = {f'viewer/idle/{count}': 1, f'viewer/first-index/{count}': 1, f'viewer/index/{count}': samples}
        if count:
            expected[f'viewer/first-content/{count}'] = 1
            expected[f'viewer/content/{count}'] = samples
        return expected

    if mode == 'worker':
        return {f'worker/window/{count}': samples}

    prefix = 'peer/source-' if mode == 'sync' else 'managed/'
    expected = {f'{prefix}{name}/{count}': samples for name in ('enroll', 'publish', 'status')}
    if mode == 'sync':
        expected.update({f'peer/initial/{count}': samples, f'peer/noop/{count}': samples})
        if count:
            expected[f'peer/repair/{count}'] = samples
    return expected


def check_metrics(row, fields, label):
    expect(isinstance(row, dict), f'missing counters for {label}')
    for field in fields:
        value = row.get(field)
        if field in ('wall_ms', 'cpu_ms'):
            expect(type(value) in (int, float) and math.isfinite(value) and value >= 0,
                   f'invalid {field} for {label}')
        else:
            expect(type(value) is int and value >= 0, f'invalid {field} for {label}')


def check_storage(counters, label, report_version):
    body = ('htmlOpens', 'htmlBytesRead', 'hashPasses', 'bodyTransfers')
    check_metrics(counters, ('commits', *body), label)
    if not label.startswith('peer/'):
        return

    if label.startswith('peer/noop/'):
        expect(all(counters[field] == 0 for field in body), f'unexpected body work for {label}')

    # Older offline reports predate the rename observer. Still validate any recorded byte count.
    if report_version >= 3 or 'ledgerReplacementBytes' in counters:
        check_metrics(counters, ('ledgerReplacementBytes',), label)
        commits = counters['commits']
        total = counters['ledgerReplacementBytes']
        expect(total >= commits and (total == 0) == (commits == 0), f'invalid ledgerReplacementBytes for {label}')


def check_operation_resources(row, size, report_version):
    label = row['label']
    amount = int(label.rsplit('/', 1)[1])
    check_metrics(row.get('io'), ('rchar', 'wchar', 'read_bytes', 'write_bytes', 'cancelled_write_bytes'), label)
    if label.startswith(('viewer/idle/', 'worker/')):
        check_metrics(row, ('interval_ms',), label)
        expect(row.get('interval_ms') == 1000, f'wrong observation interval for {label}')

    if label.startswith(('peer/initial/', 'peer/noop/', 'peer/repair/')):
        check_storage(row.get('source'), label, report_version)
        check_storage(row.get('receiver'), label, report_version)
        check_metrics(row.get('wire'), ('requests', 'rejected', 'requestBytes', 'responseBytes'), label)
        check_metrics(row, ('transferred',), label)
        phase = label.split('/')[1]
        transfers = {'initial': amount, 'noop': 0, 'repair': 1}[phase]
        expect(row['transferred'] == row['receiver']['bodyTransfers'] == transfers, f'wrong transfers for {label}')
        expect(row['wire']['requests'] > 0 and row['wire']['rejected'] == 0, f'invalid requests for {label}')
        expect(row['wire']['requestBytes'] > 0 and row['wire']['responseBytes'] > 0, f'missing payload for {label}')
        # Each PUT sends the original uncompressed body. Protocol messages add to that lower bound.
        if transfers:
            expect(row['wire']['requestBytes'] >= transfers * size, f'payload smaller than bodies for {label}')
        if report_version >= 2 or 'deadlineMs' in row:
            check_metrics(row, ('deadlineMs',), label)
            expect(row.get('deadlineMs') == 300_000, f'wrong reconciliation deadline for {label}')
        if report_version >= 2 or 'historyReady' in row:
            expect(row.get('historyReady') is True, f'unconfirmed history for {label}')

        # A future receiver may commit multiple bodies together.
        expect(not transfers or row['receiver']['commits'] > 0, f'missing commit for {label}')
    elif label.startswith(('managed/', 'peer/source-')):
        if 'status/' in label:
            check_metrics(row, ('records',), label)
            expect(row['records'] == amount, f'wrong record count for {label}')
        else:
            check_storage(row.get('source'), label, report_version)
            if 'publish/' in label:
                check_metrics(row, ('bodyBytes',), label)
                expect(row['bodyBytes'] == amount * size, f'wrong publication size for {label}')
                expect(not amount or row['source']['commits'] > 0, f'missing publication commit for {label}')
    elif label.startswith('parser/'):
        check_metrics(row, ('bytes',), label)
        expect(row.get('bytes') == amount, f'wrong parser input size for {label}')
    elif label.startswith('viewer/') and not label.startswith('viewer/idle/'):
        check_metrics(row, ('response_bytes',), label)
        expect(row['response_bytes'] == size if 'content/' in label else row['response_bytes'] > 0,
               f'wrong response size for {label}')


def check_viewer_request(row, position):
    label = row['label']
    count = int(label.rsplit('/', 1)[1])
    if position == 0:
        expect(label == f'viewer/idle/{count}', 'viewer must start with idle')
        return

    # A nonempty library pairs each index with one document, including first use.
    sample, content = divmod(position - 1, 2 if count else 1)
    prefix = 'first-' if sample == 0 else ''
    endpoint = 'content' if content else 'index'
    expect(label == f'viewer/{prefix}{endpoint}/{count}', 'wrong viewer request order')
    if content:
        expect(row.get('document') == f'bench-{sample % count:05}', 'wrong viewer document rotation')


def check_operations(output, expected, fixture_size=None, *, report_version=REPORT_VERSION, expected_signature_mode=None):
    operations = []
    counts = Counter()
    for line in output.splitlines():
        row = json.loads(line)
        expect(isinstance(row, dict) and isinstance(row.get('label'), str), 'invalid operation row')
        label = row['label']
        if label.startswith('signatures/'):
            check_signature_operation(row, fixture_size, expected_signature_mode)
        else:
            check_metrics(row, ('wall_ms', 'cpu_ms', 'rss_bytes'), label)
        if label.startswith(('peer/', 'managed/', 'viewer/', 'parser/', 'worker/')):
            check_operation_resources(row, fixture_size, report_version)
        if label.startswith('viewer/'):
            check_viewer_request(row, len(operations))
        operations.append((label, row['wall_ms']))

        if label.startswith('worker/'):
            expect(label.startswith(('worker/idle/', 'worker/maintenance/')), 'unexpected worker label')
            check_metrics(row, ('passes',), label)
            state = label.split('/')[1]
            expect(row.get('state') == state and row.get('passes') == int(state == 'maintenance')
                   and type(row.get('completed_run_at')) is int and row['completed_run_at'] > 0,
                   f'inconsistent worker sample: {label}')
            label = f"worker/window/{label.split('/', 2)[2]}"
        counts[label] += 1

    expect(dict(counts) == expected, f'operation counts {dict(counts)} differ from expected {expected}')
    if operations and operations[0][0].startswith(('managed/', 'peer/')):
        # operation_counts lists storage phases in the order executed on each fresh store.
        phases = list(expected)
        repetitions = expected[phases[0]]
        expect([label for label, _ in operations] == phases * repetitions, 'wrong storage phase order')

    return operations


def summarize(rows):
    groups = {}
    for row in rows:
        if 'wall_ms' in row:
            groups.setdefault(row['label'], []).append(row['wall_ms'])
        for label, wall_ms in row.get('operations', []):
            groups.setdefault('operation/' + label, []).append(wall_ms)

    return {label: dict(n=len(values), min_ms=min(values), median_ms=statistics.median(values), max_ms=max(values))
            for label, values in groups.items()}


def cleanup_receipt(root, runner):
    return dict(fixture_root_removed=not root.exists(),
                children_reaped=runner.active is None,
                process_groups_empty=not runner.unverified_groups,
                fixture_root=str(root),
                unverified_groups=[dict(group=group, survivors=members) for group, members in runner.unverified_groups.items()])


def fixture_environment(root):
    return {'PATH': os.environ.get('PATH', ''), 'HOME': str(root), 'TMPDIR': str(root),
            'XDG_CONFIG_HOME': str(root), 'XDG_STATE_HOME': str(root), 'XDG_DATA_HOME': str(root),
            'HTML_INBOX_HOME': str(root), 'HTML_INBOX_CATALOG_HOME': str(root / 'catalog')}


def main():
    args = parse_arguments()
    args.out.mkdir(parents=True, exist_ok=False)
    interrupts = Interrupts()
    root = Path(tempfile.mkdtemp(prefix='html-inbox-bench-'))
    runner = ProcessRunner(args.out, fixture_environment(root), args.timeout, interrupts)
    failure = None
    try:
        metadata = collect_metadata(args, runner, root)
        (args.out / 'environment.json').write_text(json.dumps(metadata, indent=2))
        run_workloads(args, runner, root, metadata.get('compared_builds'))
    except BaseException as error:
        failure = error

    # Cleanup decides success too: a run that leaves fixtures or processes behind is not accepted.
    # TMPDIR is inside the root, so this also removes TLS credentials.
    shutil.rmtree(root, ignore_errors=True)
    cleanup = cleanup_receipt(root, runner)
    is_clean = cleanup['fixture_root_removed'] and cleanup['children_reaped'] and cleanup['process_groups_empty']

    # One cancellation decision, taken after cleanup, drives both the summary and the exit status.
    # Signals arriving after this point no longer change the outcome.
    signum = interrupts.signum
    success = failure is None and is_clean and signum is None
    (args.out / 'cleanup.json').write_text(json.dumps(cleanup, indent=2))
    (args.out / 'summary.json').write_text(json.dumps(dict(
        success=success, interrupted_by=signum, failure=None if failure is None else repr(failure),
        load_average_after=load_average(), runner_peak_rss_kib_after=runner_peak_rss_kib(),
        groups=summarize(runner.rows)), indent=2))

    if signum is not None:
        print(f'interrupted by signal {signum}; see {args.out}', file=sys.stderr)
        sys.exit(128 + signum)
    if failure is not None:
        raise failure
    if not success:
        sys.exit(f'cleanup incomplete; see {args.out / "cleanup.json"}')


if __name__ == '__main__':
    main()
