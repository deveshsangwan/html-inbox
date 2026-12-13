#!/usr/bin/env python3
"""Interleaved parent/candidate process pairs for the signature workloads.

Builds are the caller's job: pass each compiled dist and the source pin it came from.
run.py hashes every dist it loads, so the per-process environment.json records build identity.
"""
import argparse
import json
import re
import shutil
import statistics
import subprocess
import sys
import tempfile
import time
from collections import defaultdict
from contextlib import closing
from pathlib import Path

if __package__:
    from . import run as bench
else:
    import run as bench

REPO = Path(__file__).resolve().parents[2]
RUNNER = REPO / 'scripts/bench/run.py'


def parse_args():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--parent-dist', type=Path, required=True)
    parser.add_argument('--parent-ref', required=True)
    parser.add_argument('--candidate-dist', type=Path, required=True)
    parser.add_argument('--candidate-ref', required=True)
    parser.add_argument('--node', action='append', required=True, help='Node executable; repeat to measure each runtime separately')
    parser.add_argument('--workload', choices=['signatures', 'signature-history'], default='signatures')
    parser.add_argument('--cells', default='100:10240', help='comma-separated count:size cells')
    parser.add_argument('--variants', default='parent,candidate', help='ordered subset of parent,keys,candidate')
    parser.add_argument('--pairs', type=int, default=5)
    parser.add_argument('--timeout', type=int, default=1200)
    parser.add_argument('--out', type=Path, required=True)
    args = parser.parse_args()

    variants = args.variants.split(',')
    if not variants or len(set(variants)) != len(variants) or not set(variants) <= {'parent', 'keys', 'candidate'}:
        parser.error('--variants must be a duplicate-free subset of parent,keys,candidate')
    if not 1 <= args.pairs <= 20:
        parser.error('--pairs must be between 1 and 20')
    if not 1 <= args.timeout <= 3600:
        parser.error('--timeout must be between 1 and 3600 seconds')
    if args.out.exists():
        parser.error('--out must not exist; every qualification uses a fresh directory')

    args.variants = variants
    args.cells = [tuple(int(part) for part in cell.split(':')) for cell in args.cells.split(',')]
    return args


def plan_runs(args, nodes):
    """Every process in execution order. Runtime versions contain dots, so logs append to the full name."""
    # Freeze the selected graphs before starting the first block. Keys and full
    # must agree even if the candidate dist changes between child processes.
    builds = {}
    if 'parent' in args.variants:
        builds['parent'] = bench.signature_build(args.parent_dist.resolve(), args.parent_ref)
    if 'candidate' in args.variants or 'keys' in args.variants:
        builds['candidate'] = bench.signature_build(args.candidate_dist.resolve(), args.candidate_ref)

    runs = []
    for runtime, node in nodes.items():
        for count, size in args.cells:
            for pair in range(args.pairs):
                # Reverse adjacent blocks. With three variants, rotate the middle
                # position too so each six-block cycle uses every ordering once.
                offset = (pair // 2) % 3 if len(args.variants) == 3 else 0
                order = args.variants[offset:] + args.variants[:offset]
                if pair % 2:
                    order.reverse()

                for variant in order:
                    output = args.out / f'{runtime}-{count}-{size}-pair{pair}-{variant}'
                    build = builds['parent' if variant == 'parent' else 'candidate']
                    runs.append(dict(runtime=runtime, node=node, count=count, size=size, pair=pair, variant=variant, timeout=args.timeout,
                                     implementation=dict(build, signature_mode='keys' if variant == 'keys' else 'full'),
                                     out=output, log=output.parent / (output.name + '.log')))

    paths = [run['out'] for run in runs] + [run['log'] for run in runs]
    if len(set(paths)) != len(paths):
        raise ValueError('planned output or log paths collide')

    return runs


def probe_inputs(args, interrupts):
    timeout = min(args.timeout, bench.PROBE_TIMEOUT_SECONDS)
    with tempfile.TemporaryDirectory() as directory:
        runner = bench.ProcessRunner(args.out, bench.fixture_environment(Path(directory)), timeout, interrupts)
        commit = runner.capture('probe/commit', ['git', 'rev-parse', 'HEAD'], timeout).strip()
        dirty = runner.capture('probe/dirty', ['git', 'status', '--porcelain'], timeout)
        nodes = {}
        for node in args.node:
            version = runner.capture('probe/node-version', [node, '--version'], timeout).strip()
            if not re.fullmatch(r'v[0-9]+\.[0-9]+\.[0-9]+(?:-[\w.-]+)?', version):
                raise ValueError('unexpected Node version')
            if version in nodes:
                raise ValueError('each --node must be a distinct runtime version')
            nodes[version] = str(Path(shutil.which(node) or node).resolve())
        interrupts.check()

    return nodes, dict(commit=commit, dirty=dirty, invocation=sys.argv)


def runner_command(run, workload):
    implementation = run['implementation']
    return [sys.executable, str(RUNNER), workload, '--node', run['node'], '--counts', str(run['count']),
            '--sizes', str(run['size']), '--samples', '1', '--timeout', str(run['timeout']),
            '--implementation-dist', implementation['dist'], '--implementation-ref', implementation['asserted_source_ref'],
            '--signature-mode', implementation['signature_mode'], '--out', str(run['out'])]


def run_block(command, log, interrupts):
    # Only run.py owns the workload sessions. Let it finish TERM/KILL, reap
    # helpers and remove credentials even when the whole terminal is interrupted.
    child = subprocess.Popen(command, stdout=log, stderr=subprocess.STDOUT, start_new_session=True)
    while interrupts.signum is None:
        try:
            return child.wait(timeout=.1)
        except subprocess.TimeoutExpired:
            continue

    # A signal during Popen remains pending until we have a child to notify.
    child.send_signal(interrupts.signum)
    return child.wait()


def run_pairs(args, nodes, interrupts):
    planned = plan_runs(args, nodes)
    commands = []
    for run in planned:
        if interrupts.signum is not None:
            break

        command = runner_command(run, args.workload)

        started = time.time()
        with run['log'].open('x') as log:
            exit_code = run_block(command, log, interrupts)
        entry = dict(run, out=str(run['out']), log=str(run['log']), command=command, exit_code=exit_code,
                     wall_seconds=round(time.time() - started, 3))
        commands.append(entry)
        with (args.out / 'commands.jsonl').open('a') as log:
            log.write(json.dumps(entry) + '\n')
        print('DONE', run['out'].name, exit_code, entry['wall_seconds'], flush=True)

        if exit_code:
            # Stop measuring, but still summarize so the failed and unrun blocks are reported as missing.
            print(run['log'].read_text(), flush=True)
            break

    return planned, commands


def block(run):
    return (run['runtime'], run['count'], run['size'], run['variant'], run['pair'])


def check_environment(run, workload):
    output = run['out']
    environment = json.loads((output / 'environment.json').read_text())
    if run['implementation'].get('dist_js_format') != bench.DIST_HASH_FORMAT:
        raise ValueError(f'unsupported signature graph format in paired plan: {output}')

    expected = dict(node=run['runtime'], counts=[run['count']], sizes=[run['size']], samples=1,
                    signature_implementation=run['implementation'])
    for field, value in expected.items():
        if environment.get(field) != value:
            raise ValueError(f'{field} differs from the paired plan: {output}')

    # --out distinguishes otherwise identical invocations in different blocks.
    if environment.get('invocation') != runner_command(run, workload)[1:]:
        raise ValueError(f'runner invocation differs from the paired plan: {output}')

    return environment['fixture_root']


def measured_stdout(run, workload, fixture_root):
    """Only the measured child may contribute observations to this block."""
    output = run['out']
    count = run['count']
    build = run['implementation']
    helper = [run['node'], '--expose-gc', str(RUNNER.with_name('workload.cjs'))]
    fixture = Path(fixture_root) / f'signatures-{count}-0'
    arguments = [str(fixture), str(count), str(run['size']), '1', build['signature_mode'], '-', build['dist']]
    control = ('control/spawn-floor', ['/bin/true'], 'none')
    expected = [control,
                (f'signatures/setup/{count}', [*helper, 'signature-setup', *arguments], 'passed: helper output'),
                (f'signatures/process/{count}', [*helper, workload, *arguments], 'passed: helper output'),
                control]

    rows = [json.loads(line) for line in (output / 'samples.jsonl').read_text().splitlines()]
    if len(rows) != len(expected):
        raise ValueError(f'unexpected child count: {output}')

    for row, (label, command, behavior) in zip(rows, expected):
        if (row.get('label') != label or row.get('command') != command or row.get('exit_code') != 0
                or row.get('behavior') != behavior):
            raise ValueError(f'invalid child receipt for {label}: {output}')
        if label != f'signatures/process/{count}' and row['stdout'] != '':
            raise ValueError(f'unexpected stdout for {label}: {output}')

    return rows[2]['stdout']


def summarize(planned, commands, workload):
    plans = {block(run): run for run in planned}
    exit_codes = {block(entry): entry['exit_code'] for entry in commands}
    if len(exit_codes) != len(commands) or not exit_codes.keys() <= plans.keys():
        raise ValueError('duplicate or unplanned paired process')

    missing_processes = [dict(runtime=run['runtime'], count=run['count'], body_bytes=run['size'], variant=run['variant'], pair=run['pair'],
                              reason='not run' if block(run) not in exit_codes else f"exit {exit_codes[block(run)]}")
                         for run in planned if exit_codes.get(block(run)) != 0]

    per_process = defaultdict(list)
    per_pair = {}
    missing_operations = []
    for entry in commands:
        if entry['exit_code']:
            continue

        run = plans[block(entry)]
        output = run['out']
        if Path(entry['out']) != output or entry.get('command') != runner_command(run, workload):
            raise ValueError(f'runner command or output differs from the paired plan: {output}')
        if entry.get('implementation') != run['implementation']:
            raise ValueError(f'command implementation differs from the paired plan: {output}')

        fixture_root = check_environment(run, workload)
        if json.loads((output / 'summary.json').read_text())['success'] is not True:
            raise ValueError(f'unsuccessful runner summary: {output}')

        cleanup = json.loads((output / 'cleanup.json').read_text())
        required = ('fixture_root_removed', 'children_reaped', 'process_groups_empty')
        if (any(cleanup.get(key) is not True for key in required) or cleanup.get('unverified_groups') != []
                or cleanup.get('fixture_root') != fixture_root):
            raise ValueError(f'incomplete cleanup: {output}')

        operations = defaultdict(list)
        mode = 'uncached-parent' if run['variant'] == 'parent' else run['implementation']['signature_mode']
        for line in measured_stdout(run, workload, fixture_root).splitlines():
            operation = json.loads(line)
            bench.check_signature_operation(operation, run['size'], mode)
            operations[operation['label']].append(operation)

        expected = bench.signature_operation_counts(workload, entry['count'])
        for label in sorted(set(expected) | set(operations)):
            if len(operations[label]) != expected[label]:
                missing_operations.append(dict(runtime=entry['runtime'], count=entry['count'], body_bytes=entry['size'], variant=entry['variant'],
                                               pair=entry['pair'], operation=label, expected=expected[label], observed=len(operations[label])))

        for label, rows in operations.items():
            if not rows:
                continue

            key = (entry['runtime'], entry['count'], entry['size'], label, entry['variant'])
            process = dict(cpu_ms=statistics.median(row['cpu_ms'] for row in rows),
                           wall_ms=statistics.median(row['wall_ms'] for row in rows),
                           verifications=statistics.median(row['crypto']['verifications'] for row in rows),
                           retained_heap_bytes=max(row['memory_after_gc']['heapUsed'] for row in rows), samples=len(rows))
            per_process[key].append(process)
            per_pair[key + (entry['pair'],)] = process

    summary = []
    for (runtime, count, size, label, variant), processes in sorted(per_process.items()):
        cpu = [process['cpu_ms'] for process in processes]
        summary.append(dict(runtime=runtime, count=count, body_bytes=size, operation=label, variant=variant, processes=len(processes),
                            samples=sum(process['samples'] for process in processes),
                            cpu_ms_median=statistics.median(cpu), cpu_ms_min=min(cpu), cpu_ms_max=max(cpu),
                            wall_ms_median=statistics.median(process['wall_ms'] for process in processes),
                            verifications_median=statistics.median(process['verifications'] for process in processes),
                            retained_heap_bytes_max=max(process['retained_heap_bytes'] for process in processes)))
    return dict(complete=not missing_processes and not missing_operations, missing_processes=missing_processes,
                missing_operations=missing_operations, marginal=summary, paired=paired_comparisons(per_pair, 'parent'),
                paired_vs_keys=paired_comparisons(per_pair, 'keys'))


def paired_comparisons(per_pair, comparator):
    """Only compare within the same runtime, fixture and interleaved block."""
    comparisons = []
    for (runtime, count, size, label, variant, pair), process in sorted(per_pair.items()):
        reference = per_pair.get((runtime, count, size, label, comparator, pair))
        if variant in ('parent', comparator) or reference is None:
            continue

        baseline = reference['cpu_ms']
        cpu = process['cpu_ms']
        comparisons.append({'runtime': runtime, 'count': count, 'body_bytes': size, 'operation': label,
                            'pair': pair, 'variant': variant, f'{comparator}_cpu_ms': baseline, 'variant_cpu_ms': cpu,
                            'cpu_ms_delta': cpu - baseline, 'cpu_ratio': cpu / baseline if baseline else None})
    return comparisons


def main():
    args = parse_args()
    args.out.mkdir(parents=True)
    with closing(bench.Interrupts()) as interrupts:
        try:
            nodes, harness = probe_inputs(args, interrupts)
        except bench.RunInterrupted:
            sys.exit(128 + interrupts.signum)
        (args.out / 'harness.json').write_text(json.dumps(harness, indent=2) + '\n')

        result = summarize(*run_pairs(args, nodes, interrupts), args.workload)
        # The last runner can exit successfully just as cancellation reaches
        # the driver. Keep its actual status, but never qualify that pairing.
        signum = interrupts.signum
        if signum is not None:
            result.update(complete=False, interrupted_by=signum)
        (args.out / 'pairs-summary.json').write_text(json.dumps(result, indent=2) + '\n')

    if signum is not None:
        sys.exit(128 + signum)

    for row in result['marginal']:
        print(f"{row['runtime']} {row['count']}:{row['body_bytes']} {row['operation']} {row['variant']}: "
              f"CPU median {row['cpu_ms_median']:.3f} ms [{row['cpu_ms_min']:.3f}, {row['cpu_ms_max']:.3f}] "
              f"processes={row['processes']} samples={row['samples']}")
    for comparator, rows in [('parent', result['paired']), ('keys', result['paired_vs_keys'])]:
        for row in rows:
            print(f"{row['runtime']} {row['count']}:{row['body_bytes']} {row['operation']} pair{row['pair']} {row['variant']}/{comparator}: "
                  f"{row['variant_cpu_ms']:.3f}/{row[comparator + '_cpu_ms']:.3f} ms")
    for row in result['missing_processes'] + result['missing_operations']:
        print('MISSING', json.dumps(row), flush=True)

    if not result['complete']:
        sys.exit(1)


if __name__ == '__main__':
    main()
