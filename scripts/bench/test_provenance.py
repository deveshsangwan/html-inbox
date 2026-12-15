"""Check build provenance in isolated replicas of the CLI's tsc and ncc output trees."""
import hashlib
import io
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest import mock

if __package__:
    from . import run
else:
    import run


def set_mtime(path, tick):
    # Adjacent ticks differ by less than the precision of floating-point epoch seconds.
    timestamp = 1_700_000_000_000_000_000 + tick
    os.utime(path, ns=(timestamp, timestamp))


def write(path, data, tick):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)
    set_mtime(path, tick)

    return path


class BuildProvenanceTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.repo = Path(temporary.name)
        self.cli = self.repo / 'packages/cli'
        self.node = write(self.repo / 'node', b'node', 0)
        harness = write(self.repo / 'scripts/bench/run.py', b'runner', 0)
        write(self.repo / 'node_modules/parse5/package.json', b'{"version":"fixture"}', 0)

        self.shared = [self.repo / 'package.json', self.repo / 'tsconfig.base.json', self.repo / 'pnpm-lock.yaml',
                       self.cli / 'package.json', self.cli / 'tsconfig.json', self.cli / 'src/parse-srcset.d.ts']
        for path in self.shared:
            write(path, b'{}', 1)

        write(self.cli / 'src/index.ts', b'entry', 1)
        self.source = write(self.cli / 'src/sync/lazy.ts', b'lazy', 1)
        self.compiled = write(self.cli / 'dist/sync/lazy.js', b'compiled lazy', 2)
        self.index = write(self.cli / 'dist/index.js', b'compiled entry', 4)
        self.chunk = write(self.cli / 'bundle/chunks/42.js', b'lazy chunk', 5)
        self.entry = write(self.cli / 'bundle/index.js', b'entrypoint', 6)

        paths = mock.patch.multiple(run, REPO=self.repo, DIST=self.cli / 'dist', BUNDLE=self.entry, HARNESS=[harness])
        paths.start()
        self.addCleanup(paths.stop)

    def arguments(self, *flags):
        argv = ['run.py', 'cli', '--node', str(self.node), '--out', str(self.repo / 'out'), *flags]

        with mock.patch.object(sys, 'argv', argv):
            return run.parse_arguments()

    def metadata(self, *flags):
        runner = mock.Mock()
        runner.capture.return_value = '{}'

        return run.collect_metadata(self.arguments(*flags), runner, self.repo)

    def test_metadata_covers_all_javascript_and_preserves_entry_and_dist_fields(self):
        write(self.cli / 'bundle/vendor/42.cjs', b'commonjs', 5)
        write(self.cli / 'bundle/42.mjs', b'module', 5)
        write(self.cli / 'bundle/index.js.map', b'map', 0)
        write(self.cli / 'dist/index.d.ts', b'declaration', 9)

        with mock.patch.object(run, 'HASH_CHUNK_BYTES', 3):
            metadata = self.metadata()

        fingerprints = metadata['fingerprints']
        files = {'42.mjs': b'module', 'chunks/42.js': b'lazy chunk', 'index.js': b'entrypoint',
                 'vendor/42.cjs': b'commonjs'}
        expected = {f'packages/cli/bundle/{name}': dict(bytes=len(data), sha256=hashlib.sha256(data).hexdigest())
                    for name, data in files.items()}
        self.assertEqual(fingerprints['bundle_js_files'], expected)
        self.assertEqual(metadata['bundle_js_bytes'], sum(map(len, files.values())))
        self.assertEqual(metadata['bundle_bytes'], len(b'entrypoint'))
        self.assertEqual(fingerprints['bundle_sha256'], hashlib.sha256(b'entrypoint').hexdigest())
        dist = (b'packages/cli/dist/index.js\0' b'14\0compiled entry'
                b'packages/cli/dist/sync/lazy.js\0' b'13\0compiled lazy')
        self.assertEqual(fingerprints['dist_js_format'], 'path-nul-size-nul-content-v2')
        self.assertEqual(fingerprints['dist_js_sha256'], hashlib.sha256(dist).hexdigest())
        self.assertEqual(metadata['stale_build_inputs'], [])
        self.assertFalse(metadata['allow_stale_build'])

    def test_dist_digest_separates_content_from_the_next_path(self):
        directory = self.cli / 'dist'
        write(self.index, b'//packages/cli/dist/x', 4)
        original = run.dist_javascript_sha256(directory, self.repo)
        self.assertNotEqual(original, run.dist_javascript_sha256(directory, directory))

        # These two layouts had the same concatenated path-NUL-content stream.
        write(self.index, b'//', 4)
        moved = directory / 'xpackages/cli/dist/sync/lazy.js'
        moved.parent.mkdir(parents=True)
        self.compiled.rename(moved)
        self.assertNotEqual(original, run.dist_javascript_sha256(directory, self.repo))

    def test_dist_digest_rejects_a_size_change_after_open(self):
        size = self.index.stat().st_size
        for reported in (size - 1, size + 1):
            with self.subTest(reported=reported), mock.patch('os.fstat', return_value=mock.Mock(st_size=reported)):
                with self.assertRaisesRegex(run.BehaviorCheckError, 'while hashing'):
                    run.dist_javascript_sha256(self.cli / 'dist', self.repo)

    def test_bundle_digest_distinguishes_content_paths_and_membership(self):
        args = self.arguments()

        def digest():
            return run.build_fingerprints(args)['bundle_js_sha256']

        original = digest()
        write(self.chunk, b'LAZY chunk', 5)
        self.assertNotEqual(digest(), original)

        write(self.chunk, b'lazy chunk', 6)
        self.assertEqual(digest(), original)
        renamed = self.chunk.rename(self.chunk.parent / '43.js')
        self.assertNotEqual(digest(), original)

        renamed.unlink()
        self.assertNotEqual(digest(), original)
        write(self.chunk, b'lazy chunk', 5)
        duplicate = write(self.entry.parent / '42.js', b'lazy chunk', 5)
        self.assertNotEqual(digest(), original)
        duplicate.unlink()
        self.assertEqual(digest(), original)

    def test_unrelated_refresh_cannot_hide_edit_and_override_records_it(self):
        write(self.source, b'edited', 3)
        set_mtime(self.index, 5)

        with mock.patch.object(sys, 'stderr', new_callable=io.StringIO) as stderr, self.assertRaises(SystemExit):
            self.arguments()

        self.assertIn('packages/cli/src/sync/lazy.ts', stderr.getvalue())
        metadata = self.metadata('--allow-stale-build')
        self.assertTrue(metadata['allow_stale_build'])
        self.assertEqual(metadata['stale_build_inputs'], ['packages/cli/src/sync/lazy.ts'])

        set_mtime(self.compiled, 3)
        self.assertEqual(run.stale_build_inputs(), [])

    def test_shared_inputs_must_predate_even_the_first_output(self):
        for path in self.shared:
            with self.subTest(path=path):
                set_mtime(path, 3)
                self.assertEqual(run.stale_build_inputs(), [str(path.relative_to(self.repo))])
                set_mtime(path, 1)

    def test_missing_compilation_and_leftover_output_are_stale(self):
        self.source.rename(self.source.with_name('moved.ts'))

        self.assertEqual(run.stale_build_inputs(), [
            'packages/cli/dist/sync/lazy.js has no source',
            'packages/cli/src/sync/moved.ts missing output packages/cli/dist/sync/moved.js',
        ])

    def test_each_bundle_file_must_follow_the_last_compilation(self):
        for path in (self.chunk, self.entry):
            with self.subTest(path=path):
                set_mtime(path, 3)
                self.assertEqual(run.stale_build_inputs(), [f'{path.relative_to(self.repo)} predates packages/cli/dist'])
                set_mtime(path, 4)

        self.assertEqual(run.stale_build_inputs(), [])


if __name__ == '__main__':
    unittest.main()
