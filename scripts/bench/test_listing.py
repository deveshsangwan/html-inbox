"""Check #91 build isolation without compiling or measuring a workload."""
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

import listing


class ListingRuntimeTests(unittest.TestCase):
    def test_baseline_is_required_before_building(self):
        with tempfile.TemporaryDirectory() as directory:
            out = Path(directory) / 'results'
            result = subprocess.run([sys.executable, '-I', '-B', listing.__file__, '--out', out,
                                     '--node20', 'unused', '--node24', 'unused'],
                                    capture_output=True, text=True, timeout=10)

            self.assertEqual(result.returncode, 2)
            self.assertIn('required: --base', result.stderr)
            self.assertFalse(out.exists())

    def test_behavior_checks_variant_and_dependency_hashes_against_one_manifest(self):
        script = listing.REPO / 'scripts/bench/listing-behavior.cjs'
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            builds = []
            manifest = {}
            for variant in ['base', '8', '32']:
                build = root / f'dist-{variant}'
                build.mkdir()
                builds.append(build)
                (build / 'backend.js').write_text(variant)
                (build / 'support.js').write_text('shared')
                manifest[variant] = {'files': {file.name: listing.digest(file) for file in build.iterdir()}}

            (root / 'environment.json').write_text(json.dumps({'builds': manifest}))
            for name in ['backend.js', 'support.js']:
                with self.subTest(name=name):
                    file = builds[1] / name
                    original = file.read_bytes()
                    file.write_text('stale')
                    result = subprocess.run(['node', script, root / 'absent/home', *builds],
                                            capture_output=True, text=True, timeout=10)
                    self.assertNotEqual(result.returncode, 0)
                    self.assertIn('compiled files differ for 8', result.stderr)
                    self.assertEqual(result.stdout, '')
                    file.write_bytes(original)

            # A self-consistent manifest can still describe a confounded comparison.
            support = builds[2] / 'support.js'
            support.write_text('different')
            manifest['32']['files']['support.js'] = listing.digest(support)
            (root / 'environment.json').write_text(json.dumps({'builds': manifest}))

            result = subprocess.run(['node', script, root / 'absent/home', *builds],
                                    capture_output=True, text=True, timeout=10)
            self.assertNotEqual(result.returncode, 0)
            self.assertIn('unexpected supporting files for 32', result.stderr)
            self.assertEqual(result.stdout, '')

    def test_behavior_requires_three_distinct_backends_before_creating_fixture(self):
        script = listing.REPO / 'scripts/bench/listing-behavior.cjs'
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            builds = [root / name for name in ['base', '8', '32']]
            for build in builds:
                build.mkdir()
                (build / 'backend.js').write_bytes(b'duplicate')

            # A missing parent makes an early mkdir fail with ENOENT instead of the input error.
            fixture = root / 'absent/home'
            for count in range(4):
                with self.subTest(count=count):
                    result = subprocess.run(['node', script, fixture, *builds[:count]],
                                            capture_output=True, text=True, timeout=10)
                    self.assertNotEqual(result.returncode, 0)
                    self.assertIn('expected three distinct compiled backends' if count == 3
                                  else 'expected three build directories', result.stderr)
                    self.assertEqual(result.stdout, '')

    def test_one_executable_cannot_cover_both_runtimes(self):
        with patch.object(subprocess, 'check_output', return_value='v24.19.0\n'):
            self.assertEqual(listing.runtime_version('node', 24), 'v24.19.0')

            with self.assertRaisesRegex(ValueError, 'Expected Node 20'):
                listing.runtime_version('node', 20)


class ListingBuildTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.repo = Path(temporary.name)
        (self.repo / 'node_modules').mkdir()
        external = tempfile.TemporaryDirectory()
        self.addCleanup(external.cleanup)
        self.out = Path(external.name) / 'results'
        self.out.mkdir()

        cli = self.repo / 'packages/cli'
        self.source = cli / 'src/backend.ts'
        self.source.parent.mkdir(parents=True)
        self.source.write_bytes(b'const LISTING_READ_LIMIT = 8;\n')
        self.live = cli / 'dist/backend.js'
        self.live.parent.mkdir()
        self.live.write_bytes(b'maintained build')
        for path in [self.repo / 'tsconfig.base.json', cli / 'package.json', cli / 'tsconfig.json']:
            path.write_text('{}')

        repo = patch.object(listing, 'REPO', self.repo)
        repo.start()
        self.addCleanup(repo.stop)

    def check_checkout(self):
        self.assertEqual(self.source.read_bytes(), b'const LISTING_READ_LIMIT = 8;\n')
        self.assertEqual(self.live.read_bytes(), b'maintained build')

    def exercise_build(self, failure=None, *, stale_output=False, missing_output=False, change_support=False):
        def compile_variant(command, *, cwd, **options):
            self.check_checkout()
            self.assertIn(self.out, cwd.parents)
            content = (cwd / 'src/backend.ts').read_bytes()
            (cwd / 'dist').mkdir()
            if missing_output:
                return

            (cwd / 'dist/backend.js').write_bytes(b'stale' if stale_output else content)
            support = cwd / 'dist/nested/support.js'
            support.parent.mkdir()
            support.write_bytes(b'changed' if change_support and content == self.source.read_bytes() else b'shared')

            if failure and content == self.source.read_bytes():
                raise failure

        with patch.object(subprocess, 'check_output', return_value=b'parent'), \
                patch.object(subprocess, 'run', side_effect=compile_variant):
            return listing.build_variants(self.out, 'abc123')

    def test_separate_builds(self):
        builds = self.exercise_build()
        self.check_checkout()
        self.assertFalse(list(self.out.glob('listing-build-*')))
        self.assertTrue((self.out / 'node_modules').samefile(self.repo / 'node_modules'))
        self.assertEqual(json.loads((self.out / 'package.json').read_text())['type'], 'commonjs')

        expected = {'base': b'parent', '8': self.source.read_bytes(), '32': b'const LISTING_READ_LIMIT = 32;\n'}
        for variant, content in expected.items():
            backend = self.out / f'dist-{variant}/backend.js'
            self.assertEqual(backend.read_bytes(), content)
            self.assertEqual(builds[variant]['files']['backend.js'], listing.digest(backend))

    def test_selected_base_supplies_only_the_baseline_backend(self):
        candidate = self.source.read_bytes()
        with patch.object(subprocess, 'check_output', return_value=b'selected') as read:
            variants = listing.backend_variants(candidate, 'abc123')

        read.assert_called_once_with(['git', 'show', 'abc123:packages/cli/src/backend.ts'], cwd=self.repo)
        self.assertEqual(variants['base'], b'selected')
        self.assertEqual(variants['8'], candidate)
        self.assertEqual(variants['32'], b'const LISTING_READ_LIMIT = 32;\n')

    def check_partial_build_cleanup(self, failure):
        with self.assertRaises(type(failure)):
            self.exercise_build(failure)

        self.check_checkout()
        self.assertFalse(list(self.out.glob('listing-build-*')))
        self.assertFalse((self.out / 'dist-8').exists())

    def test_compiler_failure(self):
        self.check_partial_build_cleanup(subprocess.CalledProcessError(1, 'tsc-rs'))

    def test_interrupted_build(self):
        self.check_partial_build_cleanup(KeyboardInterrupt())

    def test_repeated_compiler_output_is_rejected(self):
        with self.assertRaisesRegex(ValueError, 'three distinct compiled backends'):
            self.exercise_build(stale_output=True)

        self.check_checkout()
        self.assertFalse(list(self.out.glob('listing-build-*')))

    def test_different_supporting_javascript_is_rejected(self):
        with self.assertRaisesRegex(ValueError, r'compiled difference in 8 versus base: nested[\\/]support\.js'):
            self.exercise_build(change_support=True)

        self.check_checkout()
        self.assertFalse(list(self.out.glob('listing-build-*')))

    def test_missing_compiler_output_names_the_variant(self):
        with self.assertRaisesRegex(ValueError, 'did not produce backend.js for base'):
            self.exercise_build(missing_output=True)

        self.check_checkout()
        self.assertFalse(list(self.out.glob('listing-build-*')))

    def test_seeder_resolves_isolated_dist(self):
        workload = self.repo / 'scripts/bench/workload.cjs'
        workload.parent.mkdir(parents=True)
        workload.write_text('// seed')
        self.exercise_build()

        seeder = listing.prepare_seeder(self.out / 'fixtures', self.out)
        self.assertEqual(seeder.read_bytes(), workload.read_bytes())
        self.assertTrue((seeder.parent / '../../packages/cli/dist').samefile(self.out / 'dist-32'))
