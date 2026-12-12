#!/usr/bin/env python3
"""Interleaved parent/candidate process pairs for the signature workloads.

Builds are the caller's job: pass each compiled dist and the source pin it came from.
run.py hashes every dist it loads, so the per-process environment.json records build identity.
"""
import argparse
import json
import re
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


def plan_runs(args, runtimes):
    """Every process in execution order. Runtime versions contain dots, so logs append to the full name."""
    # Freeze the selected graphs before starting the first block. Keys and full
    # must agree even if the candidate dist changes between child processes.
    builds = {}
    if 'parent' in args.variants:
        builds['parent'] = bench.signature_build(args.parent_dist.resolve(), args.parent_ref)
    if 'candidate' in args.variants or 'keys' in args.variants:
        builds['candidate'] = bench.signature_build(args.candidate_dist.resolve(), args.candidate_ref)

    runs = []
    for runtime in runtimes:
        for count, size in args.cells:
            for pair in range(args.pairs):
                # Reverse alternate pairs so warm-up and thermal drift do not favor one variant.
                order = args.variants if pair % 2 == 0 else list(reversed(args.variants))
                for variant in order:
                    output = args.out / f'{runtime}-{count}-{size}-pair{pair}-{variant}'
                    build = builds['parent' if variant == 'parent' else 'candidate']
                    runs.append(dict(runtime=runtime, count=count, size=size, pair=pair, variant=variant,
                                     implementation=dict(build, signature_mode='keys' if variant == 'keys' else 'full'),
                                     out=output, log=output.parent / (output.name + '.log')))

    paths = [run['out'] for run in runs] + [run['log'] for run in runs]
    if len(set(paths)) != len(paths):
        raise ValueError('planned output or log paths collide')

    return runs


def probe_inputs(args):
    timeout = min(args.timeout, bench.PROBE_TIMEOUT_SECONDS)
    with closing(bench.Interrupts()) as interrupts, tempfile.TemporaryDirectory() as directory:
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
            nodes[version] = node
        interrupts.check()

    return nodes, dict(commit=commit, dirty=dirty, invocation=sys.argv)


def run_pairs(args, nodes):
    planned = plan_runs(args, list(nodes))
    commands = []
    for run in planned:
        implementation = run['implementation']
        command = [sys.executable, str(RUNNER), args.workload, '--node', nodes[run['runtime']], '--counts', str(run['count']),
                   '--sizes', str(run['size']), '--samples', '1', '--timeout', str(args.timeout),
                   '--implementation-dist', implementation['dist'], '--implementation-ref', implementation['asserted_source_ref'],
                   '--signature-mode', implementation['signature_mode'], '--out', str(run['out'])]

        started = time.time()
        with run['log'].open('x') as log:
            result = subprocess.run(command, stdout=log, stderr=subprocess.STDOUT)
        entry = dict(run, out=str(run['out']), log=str(run['log']), command=command, exit_code=result.returncode,
                     wall_seconds=round(time.time() - started, 3))
        commands.append(entry)
        with (args.out / 'commands.jsonl').open('a') as log:
            log.write(json.dumps(entry) + '\n')
        print('DONE', run['out'].name, result.returncode, entry['wall_seconds'], flush=True)

        if result.returncode:
            # Stop measuring, but still summarize so the failed and unrun blocks are reported as missing.
            print(run['log'].read_text(), flush=True)
            break

    return planned, commands


def block(run):
    return (run['runtime'], run['count'], run['size'], run['variant'], run['pair'])


def check_environment(run, workload):
    output = run['out']
    environment = json.loads((output / 'environment.json').read_text())
    expected = dict(node=run['runtime'], counts=[run['count']], sizes=[run['size']], samples=1,
                    signature_implementation=run['implementation'])
    for field, value in expected.items():
        if environment.get(field) != value:
            raise ValueError(f'{field} differs from the paired plan: {output}')

    if environment.get('invocation', [])[1:2] != [workload]:
        raise ValueError(f'workload differs from the paired plan: {output}')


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
        if Path(entry['out']) != output:
            raise ValueError(f'output differs from the paired plan: {output}')

        check_environment(run, workload)
        if json.loads((output / 'summary.json').read_text())['success'] is not True:
            raise ValueError(f'unsuccessful runner summary: {output}')

        cleanup = json.loads((output / 'cleanup.json').read_text())
        required = ('fixture_root_removed', 'children_reaped', 'process_groups_empty')
        if any(cleanup.get(key) is not True for key in required) or cleanup.get('unverified_groups') != []:
            raise ValueError(f'incomplete cleanup: {output}')

        operations = defaultdict(list)
        mode = 'uncached-parent' if run['variant'] == 'parent' else run['implementation']['signature_mode']
        for raw in (output / 'samples.jsonl').read_text().splitlines():
            sample = json.loads(raw)
            for line in sample['stdout'].splitlines():
                operation = json.loads(line)
                if operation.get('signature_mode') != mode:
                    raise ValueError(f'operation mode differs from the paired plan: {output}')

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
                missing_operations=missing_operations, marginal=summary, paired=paired_comparisons(per_pair))


def paired_comparisons(per_pair):
    """Each variant against the parent inside the same interleaved block, so drift between blocks cancels."""
    comparisons = []
    for (runtime, count, size, label, variant, pair), process in sorted(per_pair.items()):
        parent = per_pair.get((runtime, count, size, label, 'parent', pair))
        if variant == 'parent' or parent is None:
            continue

        comparisons.append(dict(runtime=runtime, count=count, body_bytes=size, operation=label, pair=pair, variant=variant,
                                parent_cpu_ms=parent['cpu_ms'], variant_cpu_ms=process['cpu_ms'],
                                cpu_ms_delta=process['cpu_ms'] - parent['cpu_ms'],
                                cpu_ratio=process['cpu_ms'] / parent['cpu_ms'] if parent['cpu_ms'] else None))
    return comparisons


def main():
    args = parse_args()
    args.out.mkdir(parents=True)
    nodes, harness = probe_inputs(args)
    (args.out / 'harness.json').write_text(json.dumps(harness, indent=2) + '\n')

    result = summarize(*run_pairs(args, nodes), args.workload)
    (args.out / 'pairs-summary.json').write_text(json.dumps(result, indent=2) + '\n')
    for row in result['marginal']:
        print(f"{row['runtime']} {row['count']}:{row['body_bytes']} {row['operation']} {row['variant']}: "
              f"CPU median {row['cpu_ms_median']:.3f} ms [{row['cpu_ms_min']:.3f}, {row['cpu_ms_max']:.3f}] "
              f"processes={row['processes']} samples={row['samples']}")
    for row in result['paired']:
        print(f"{row['runtime']} {row['count']}:{row['body_bytes']} {row['operation']} pair{row['pair']} {row['variant']}/parent: "
              f"{row['variant_cpu_ms']:.3f}/{row['parent_cpu_ms']:.3f} ms")
    for row in result['missing_processes'] + result['missing_operations']:
        print('MISSING', json.dumps(row), flush=True)

    if not result['complete']:
        sys.exit(1)


if __name__ == '__main__':
    main()
