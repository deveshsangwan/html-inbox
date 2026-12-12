#!/usr/bin/env python3
"""#91 only. Build base/8/32, then run sequential paired warm ext4 workloads."""
import argparse
import hashlib
import json
import os
import re
from pathlib import Path
import shutil
import subprocess
import tempfile
import time

REPO = Path(__file__).resolve().parents[2]


def digest(file):
    return hashlib.sha256(file.read_bytes()).hexdigest()


def runtime_version(executable, major):
    version = subprocess.check_output([executable, '--version'], env={'PATH': os.environ['PATH']},
                                      text=True, timeout=10).strip()
    if not version.startswith(f'v{major}.'):
        raise ValueError(f'Expected Node {major} at {executable}, found {version}')

    return version


def backend_variants(candidate, base):
    baseline = subprocess.check_output(['git', 'show', f'{base}:packages/cli/src/backend.ts'], cwd=REPO)
    variants = {'base': baseline}

    for limit in ['8', '32']:
        content, count = re.subn(rb'^const LISTING_READ_LIMIT = (?:8|32)(?=;\r?$)',
                                 f'const LISTING_READ_LIMIT = {limit}'.encode(), candidate, flags=re.M)

        if count != 1:
            raise ValueError('Expected one LISTING_READ_LIMIT declaration set to 8 or 32')

        variants[limit] = content

    return variants


def build_variants(out, base):
    builds = {}

    # Both the scratch compiler and the retained builds resolve from here, even
    # when --out is outside the checkout or below an unrelated Node project.
    (out / 'node_modules').symlink_to(REPO / 'node_modules', target_is_directory=True)
    with (out / 'package.json').open('x') as package:
        json.dump({'private': True, 'type': 'commonjs'}, package)

    with tempfile.TemporaryDirectory(prefix='listing-build-', dir=out) as directory:
        workspace = Path(directory)
        cli = workspace / 'packages/cli'
        shutil.copytree(REPO / 'packages/cli/src', cli / 'src')
        for path in ['tsconfig.base.json', 'packages/cli/tsconfig.json', 'packages/cli/package.json']:
            shutil.copyfile(REPO / path, workspace / path)

        source = cli / 'src/backend.ts'
        for variant, content in backend_variants(source.read_bytes(), base).items():
            source.write_bytes(content)
            with (out / f'build-{variant}.log').open('w') as log:
                subprocess.run([REPO / 'node_modules/.bin/tsc-rs', '-p', 'tsconfig.json'], cwd=cli,
                               stdout=log, stderr=subprocess.STDOUT, check=True, timeout=180)

            # Moving the completed output leaves a clean dist for the next compile.
            target = out / f'dist-{variant}'
            if not (cli / 'dist/backend.js').is_file():
                raise ValueError(f'Compiler did not produce backend.js for {variant}')

            (cli / 'dist').rename(target)
            builds[variant] = {'source_sha256': hashlib.sha256(content).hexdigest(),
                               'files': {str(file.relative_to(target)): digest(file) for file in sorted(target.rglob('*.js'))}}

    if len({build['files']['backend.js'] for build in builds.values()}) != len(builds):
        raise ValueError('Expected three distinct compiled backends')

    baseline = builds['base']['files']
    for variant in ('8', '32'):
        files = builds[variant]['files']
        for name in sorted((baseline.keys() | files.keys()) - {'backend.js'}):
            if files.get(name) != baseline.get(name):
                raise ValueError(f'Unexpected compiled difference in {variant} versus base: {name}')

    return builds


def prepare_seeder(fixture_root, out):
    # workload.cjs resolves documents.js relative to its own location. The original
    # measurements seeded with the last build (32), independently of sample order.
    seeder = fixture_root / 'scripts/bench/workload.cjs'
    seeder.parent.mkdir(parents=True)
    shutil.copyfile(REPO / 'scripts/bench/workload.cjs', seeder)
    dist = fixture_root / 'packages/cli/dist'
    dist.parent.mkdir(parents=True)
    dist.symlink_to(out / 'dist-32', target_is_directory=True)

    return seeder


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--out', type=Path, required=True)
    parser.add_argument('--node20', required=True)
    parser.add_argument('--node24', required=True)
    parser.add_argument('--base', required=True, help='Git revision supplying the baseline backend.ts')
    parser.add_argument('--samples', type=int, default=3)
    args = parser.parse_args()

    if args.samples < 1:
        parser.error('--samples must be positive')

    out = args.out.resolve()
    if REPO / 'packages/cli' in out.parents:
        parser.error('--out must be outside packages/cli')

    versions = {'node20': runtime_version(args.node20, 20), 'node24': runtime_version(args.node24, 24)}
    base = subprocess.check_output(['git', 'rev-parse', '--verify', '--end-of-options', f'{args.base}^{{commit}}'],
                                   cwd=REPO, text=True).strip()
    print('Baseline backend.ts from', base, flush=True)

    revision = subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=REPO, text=True).strip()
    inputs = ['packages/cli/src', 'packages/cli/package.json', 'packages/cli/tsconfig.json',
              'tsconfig.base.json', 'pnpm-lock.yaml', 'scripts/bench/listing.cjs', 'scripts/bench/workload.cjs']
    status = subprocess.check_output(['git', 'status', '--porcelain', '--untracked-files=all', '--', *inputs],
                                     cwd=REPO, text=True)
    if status:
        parser.error(f'Clean build and workload inputs are required:\n{status}')

    out.mkdir(parents=True, exist_ok=False)
    builds = build_variants(out, base)
    hashes = {}

    fixture_root = Path(tempfile.mkdtemp(prefix='listing-fixtures-', dir=out))
    try:
        seeder = prepare_seeder(fixture_root, out)
        environment = {'base': base, 'candidate_commit': revision, 'input_status': status, 'runtimes': versions,
                       'runner_sha256': digest(Path(__file__)),
                       'build_node': subprocess.check_output(['node', '--version'], text=True).strip(),
                       'kernel': subprocess.check_output(['uname', '-a'], text=True).strip(),
                       'filesystem': subprocess.check_output(['df', '-T', str(fixture_root)], text=True),
                       'builds': builds, 'fixture_root': str(fixture_root), 'samples': args.samples,
                       'cache': 'uncontrolled warm OS cache; fixtures freshly written on filesystem reported above; child warms once before timing; no physical disk I/O claim'}
        (out / 'environment.json').write_text(json.dumps(environment, indent=2))

        for count in [100, 1000, 5000]:
            home = fixture_root / str(count)
            env = {'PATH': os.environ['PATH'], 'HOME': str(fixture_root), 'TMPDIR': str(fixture_root),
                   'HTML_INBOX_HOME': str(home), 'HTML_INBOX_CATALOG_HOME': str(fixture_root / 'catalog')}
            subprocess.run([args.node24, str(seeder), 'seed', str(home), str(count), '10240', '1'], env=env, check=True, timeout=180)

            for node, version in [(args.node20, versions['node20']), (args.node24, versions['node24'])]:
                for mode in ['direct1', 'direct4', 'http4']:
                    for sample in range(args.samples):
                        variants = ['base', '8', '32']
                        variants = variants[sample % 3:] + variants[:sample % 3]

                        for variant in variants:
                            command = [node, str(REPO / 'scripts/bench/listing.cjs'), str(out / f'dist-{variant}'), str(home), str(count), mode]
                            start = time.monotonic()
                            result = subprocess.run(command, cwd=REPO, env=env, text=True, capture_output=True, timeout=180)

                            row = {'variant': variant, 'sample': sample, 'command': command, 'exit_code': result.returncode,
                                   'process_wall_ms': (time.monotonic() - start) * 1000, 'stdout': result.stdout, 'stderr': result.stderr}
                            with (out / 'samples.jsonl').open('a') as stream:
                                stream.write(json.dumps(row) + '\n')

                            if result.returncode:
                                raise RuntimeError(result.stderr)

                            measured = json.loads(result.stdout)
                            if measured['node'] != version:
                                raise ValueError(f'Runtime changed from {version} to {measured["node"]}')

                            key = (count, mode)
                            if key in hashes and hashes[key] != measured['output_hash']:
                                raise ValueError(f'Output changed for {count} records in {mode} on {node} ({variant})')

                            hashes[key] = measured['output_hash']

                    print(node, count, mode, 'complete', flush=True)
    finally:
        shutil.rmtree(fixture_root)
        (out / 'cleanup.json').write_text(json.dumps({'fixture_removed': not fixture_root.exists(), 'children': 'sequential subprocess.run with timeout; no detached services'}))


if __name__ == '__main__':
    main()
