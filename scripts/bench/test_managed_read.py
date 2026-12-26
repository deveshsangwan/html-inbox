"""Check that export comparison admits only the explicitly recorded CLI nonces."""
import hashlib
import io
from itertools import product
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

import run
from managed_read import (
    CAPABILITY,
    GENERATED_AT,
    MANIFEST_FILE,
    OWNER,
    OWNER_FILE,
    PROC_IO_FIELDS,
    build_info,
    checked_proc_io,
    compare_exports,
    inspect_export,
    parse_proc_io,
    resolve_expected_baseline_commit,
)


class ParentIdentityTests(unittest.TestCase):
    legacy = '610c931b7b22920cce59cf03e49c0de15ebaf2a2'
    parent = 'b24927abf4cae14c9bbf1753ff6ea2cfb7a945ad'

    def test_full_sha_boundary(self):
        self.assertEqual(resolve_expected_baseline_commit('managed-read', self.parent.upper()), self.parent)
        for value in ['', self.parent[:7], self.parent[:39], self.parent+'0', 'g'*40, 'HEAD',
                      'refs/heads/t3/shared-viewer-lifecycle-repair', ' '+self.parent, self.parent+'\n']:
            with self.subTest(value=value), self.assertRaisesRegex(ValueError, 'exactly 40 hexadecimal'):
                resolve_expected_baseline_commit('managed-read', value)

    def test_legacy_default_explicit_parent_and_unrelated_workloads(self):
        self.assertEqual(resolve_expected_baseline_commit('managed-read', None), self.legacy)
        self.assertEqual(resolve_expected_baseline_commit('managed-read', self.parent), self.parent)
        for workload in ['baseline', 'cli', 'viewer', 'worker', 'parser', 'managed', 'sync']:
            with self.subTest(workload=workload):
                self.assertIsNone(resolve_expected_baseline_commit(workload, None))
                with self.assertRaisesRegex(ValueError, 'only supported by managed-read'):
                    resolve_expected_baseline_commit(workload, self.parent)

    def test_clean_matching_baseline_keeps_build_hashes(self):
        with tempfile.TemporaryDirectory() as directory:
            repo = Path(directory)
            bundle = repo / 'packages/cli/bundle/index.js'
            module = repo / 'packages/cli/dist/index.js'
            for filename, data in [(bundle, b'synthetic bundle'), (module, b'synthetic compiled module')]:
                filename.parent.mkdir(parents=True)
                filename.write_bytes(data)
            lazy = bundle.parent / 'lazy.cjs'
            lazy.write_bytes(b'more code')
            result = build_info(repo, self.parent, '', self.parent)

            self.assertEqual(result['commit'], self.parent)
            self.assertEqual(result['bundle_sha256'], hashlib.sha256(bundle.read_bytes()).hexdigest())
            self.assertEqual(result['bundle_js']['packages/cli/bundle/lazy.cjs'], hashlib.sha256(lazy.read_bytes()).hexdigest())
            self.assertEqual(result['dist_js'], {'packages/cli/dist/index.js': hashlib.sha256(module.read_bytes()).hexdigest()})

    def test_mismatched_baseline_is_refused_including_implicit_legacy(self):
        for actual, requested in [(self.legacy, self.parent), (self.parent, None)]:
            expected = resolve_expected_baseline_commit('managed-read', requested)
            with self.subTest(actual=actual, expected=expected), self.assertRaisesRegex(ValueError, 'baseline must be exactly'):
                build_info(Path('unused-baseline'), actual, '', expected)

    def test_dirty_baseline_is_refused(self):
        with self.assertRaisesRegex(ValueError, 'checkout is dirty'):
            build_info(Path('unused-baseline'), self.parent, ' M source.ts', self.parent)

    def test_missing_build_files_still_refused(self):
        with tempfile.TemporaryDirectory() as directory:
            repo = Path(directory)
            with self.assertRaisesRegex(ValueError, 'Build the measured checkout first'):
                build_info(repo, self.parent, '', self.parent)

            module = repo / 'packages/cli/dist/index.js'
            module.parent.mkdir(parents=True)
            module.write_text('synthetic compiled module')
            with self.assertRaises(FileNotFoundError):
                build_info(repo, self.parent, '', self.parent)


class ManagedArgumentsTests(unittest.TestCase):
    def arguments(self, *options):
        argv = ['run.py', *options, '--node', sys.executable, '--out', 'unused-output']
        self.errors = io.StringIO()
        with patch.object(sys, 'argv', argv), patch.object(sys, 'stderr', self.errors):
            return run.parse_arguments()

    def test_defaults_and_staleness_are_checked_for_each_arm(self):
        with tempfile.TemporaryDirectory() as directory:
            repo = Path(directory)
            for area in ('dist', 'bundle'):
                file = repo / 'packages/cli' / area / 'index.js'
                file.parent.mkdir(parents=True)
                file.touch()

            args = ['managed-read', '--baseline-repo', str(repo)]
            with patch('run.stale_build_inputs', side_effect=[[], ['changed.ts']]), self.assertRaises(SystemExit):
                self.arguments(*args)

            self.assertIn('baseline: changed.ts', self.errors.getvalue())
            with patch('run.stale_build_inputs', side_effect=[[], ['changed.ts']]):
                parsed = self.arguments(*args, '--allow-stale-build')

            self.assertEqual(parsed.stale_inputs, ['baseline: changed.ts'])
            self.assertEqual((parsed.counts, parsed.sizes, parsed.samples), ([1, 100], [10240], 7))
            self.assertEqual(parsed.expected_baseline_commit, ParentIdentityTests.legacy)

    def test_mode_boundaries(self):
        for args, message in [
            (('managed-read',), 'requires --baseline-repo'),
            (('managed-read', '--baseline-repo', '.', '--counts', '129'), 'counts for managed-read'),
            (('managed-read', '--baseline-repo', '.', '--sizes', '1048576'), '--sizes 10240'),
            (('cli', '--baseline-repo', '.'), 'only supported by managed-read'),
            (('managed', '--counts', '1'), 'counts for managed'),
        ]:
            with self.subTest(args=args):
                with self.assertRaises(SystemExit):
                    self.arguments(*args)

                self.assertIn(message, self.errors.getvalue())


class BatchOperationTests(unittest.TestCase):
    def test_batch_labels_remain_independent_by_role_count_and_phase(self):
        expected = 'managed-read/batch/candidate/100'
        row = dict(label=expected, wall_ms=1, cpu_ms=1, rss_bytes=8192)
        self.assertEqual(run.check_operations(json.dumps(row), {expected: 1}), [(expected, 1)])

        for label in ('managed-read/batch/baseline/100', 'managed-read/batch/candidate/1',
                      'count-probe/batch/candidate/100', 'behavior/owned-100/candidate/batch'):
            with self.subTest(label=label), self.assertRaises(run.BehaviorCheckError):
                run.check_operations(json.dumps(dict(row, label=label)), {expected: 1})

        for count in (0, 2):
            with self.subTest(count=count), self.assertRaises(run.BehaviorCheckError):
                run.check_operations('\n'.join([json.dumps(row)] * count), {expected: 1})


class ProcIoTests(unittest.TestCase):
    def snapshot(self, values):
        return ''.join(f'{name}: {values[name]}\n' for name in PROC_IO_FIELDS)

    def test_known_nonzero_values_and_deltas_preserve_raw_text(self):
        before = dict(zip(PROC_IO_FIELDS, [100, 200, 3, 4, 500, 600, 7]))
        after = dict(zip(PROC_IO_FIELDS, [1100, 2200, 30, 40, 5500, 6600, 77]))
        raw_before, raw_after = self.snapshot(before), self.snapshot(after)
        result = checked_proc_io(raw_before, raw_after)
        self.assertEqual(result['raw_before'], raw_before)
        self.assertEqual(result['raw_after'], raw_after)
        self.assertEqual(result['before'], before)
        self.assertEqual(result['after'], after)
        self.assertEqual(result['delta'], dict(zip(PROC_IO_FIELDS, [1000, 2000, 27, 36, 5000, 6000, 70])))

    def test_zero_physical_io_is_valid(self):
        before = dict.fromkeys(PROC_IO_FIELDS, 0)
        after = {**before, 'rchar': 10240, 'syscr': 2}
        result = checked_proc_io(self.snapshot(before), self.snapshot(after))
        self.assertEqual(result['delta'], after)

    def test_every_named_field_is_required(self):
        for missing in PROC_IO_FIELDS:
            with self.subTest(missing=missing), self.assertRaisesRegex(ValueError, 'Missing'):
                parse_proc_io(''.join(f'{name}: 1\n' for name in PROC_IO_FIELDS if name != missing))

    def test_malformed_duplicate_unknown_and_decreasing_fields_reject(self):
        valid = self.snapshot(dict.fromkeys(PROC_IO_FIELDS, 10))
        for bad in ['', 'NaN', '-1', '+1', '1.5', '10x']:
            with self.subTest(integer=bad), self.assertRaisesRegex(ValueError, 'Invalid integer'):
                parse_proc_io(valid.replace('rchar: 10', f'rchar: {bad}'))
        for extra in ['rchar: 1\n', 'unknown: 1\n']:
            with self.subTest(extra=extra), self.assertRaisesRegex(ValueError, 'Unexpected or duplicate'):
                parse_proc_io(valid + extra)
        with self.assertRaisesRegex(ValueError, 'must be text'):
            parse_proc_io(None)
        with self.assertRaisesRegex(ValueError, 'decreased'):
            checked_proc_io(valid, valid.replace('rchar: 10', 'rchar: 9'))


class ExportEquivalenceTests(unittest.TestCase):
    def fixture(self, root, owner=OWNER, generated_at=GENERATED_AT, css=b'fixture style'):
        root.mkdir(mode=0o700)
        prefix = f'i/{CAPABILITY}'
        content = b'<html>distinct owned fixture</html>'
        files = {'index.html': b'private root', OWNER_FILE: json.dumps(dict(schemaVersion=1, ownerId=owner), indent=2).encode(),
                 f'{prefix}/index.html': b'list', f'{prefix}/assets/viewer.css': css, f'{prefix}/assets/viewer.js': b'script',
                 f'{prefix}/assets/favicon.png': b'icon',
                 f'{prefix}/assets/BARLOW-LICENSE.txt': b'licence', f'{prefix}/assets/barlow-500.woff2': b'font', f'{prefix}/assets/barlow-semi-condensed-600.woff2': b'font',
                 f'{prefix}/security-headers.json': b'{}', f'{prefix}/documents/original/index.html': b'shell',
                 f'{prefix}/documents/original/content/index.html': content, f'{prefix}/documents/original/copy.json': b'{}'}
        entries = [dict(path=name, sha256=hashlib.sha256(data).hexdigest(), size=len(data)) for name, data in sorted(files.items())]
        digest = hashlib.sha256()
        for entry in entries:
            for value in [entry['path'], entry['sha256'], str(entry['size'])]:
                digest.update(value.encode()); digest.update(b'\0')
        manifest = dict(schemaVersion=1, generatedAt=generated_at, documentCount=1, snapshotHash=digest.hexdigest(), files=entries)
        files[MANIFEST_FILE] = json.dumps(manifest, indent=2).encode()
        for name, data in files.items():
            filename = root / name
            filename.parent.mkdir(parents=True, exist_ok=True)
            filename.write_bytes(data)
            filename.chmod(0o600)
        for directory in root.rglob('*'):
            if directory.is_dir():
                directory.chmod(0o700)
        spec = {'documents': [dict(metadata=dict(id='original'), sha256=hashlib.sha256(content).hexdigest(), bytes=len(content))]}
        result = dict(outputDir=str(root), capability=CAPABILITY, inboxPath=f'/i/{CAPABILITY}', ownerId=owner, manifest=manifest)
        return spec, json.dumps(result, indent=2, ensure_ascii=False) + '\n'

    def test_cli_output_preserves_unicode_in_destination(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory) / 'résumé 例'
            spec, stdout = self.fixture(root)
            self.assertIn('résumé 例', stdout)
            inspect_export(root, spec, stdout)

            with self.assertRaises(AssertionError):
                inspect_export(root, spec, json.dumps(json.loads(stdout), indent=2) + '\n')

    def test_manifest_integers_are_strict_on_disk_and_stdout(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory) / 'export'
            spec, stdout = self.fixture(root, css=b'x')
            path = root / MANIFEST_FILE
            original = path.read_bytes()
            inspect_export(root, spec, stdout)
            inspect_export(root, spec, stdout, deterministic=True)

            fields = ('documentCount', 'schemaVersion', 'size')
            for field, value in product(fields, (True, 1.0)):
                result = json.loads(stdout)
                manifest = result['manifest']
                target = next(e for e in manifest['files'] if e['size'] == 1) if field == 'size' else manifest
                self.assertEqual(target[field], 1)
                target[field] = value
                altered = json.dumps(result, indent=2, ensure_ascii=False) + '\n'
                for source, deterministic in product(('disk', 'stdout', 'both'), (False, True)):
                    with self.subTest(deterministic=deterministic, field=field, value=value, source=source):
                        path.write_bytes(original if source == 'stdout' else json.dumps(manifest, indent=2).encode())
                        with self.assertRaises(AssertionError):
                            inspect_export(root, spec, stdout if source == 'disk' else altered, deterministic)

    def test_full_fixed_options_compare_every_file_byte(self):
        with tempfile.TemporaryDirectory() as directory:
            first, second = Path(directory) / 'first', Path(directory) / 'second'
            spec, stdout = self.fixture(first)
            other, output = self.fixture(second)
            a = inspect_export(first, spec, stdout, deterministic=True)
            b = inspect_export(second, other, output, deterministic=True)
            self.assertTrue(compare_exports(first, second, a, b, True)['exact_all_file_bytes'])

    def test_cli_owner_time_differences_are_explicit(self):
        with tempfile.TemporaryDirectory() as directory:
            first, second = Path(directory) / 'first', Path(directory) / 'second'
            spec, stdout = self.fixture(first)
            other, output = self.fixture(second, owner='22222222-2222-4222-8222-222222222222', generated_at='2026-11-07T00:00:01.000Z')
            a = inspect_export(first, spec, stdout)
            b = inspect_export(second, other, output)
            result = compare_exports(first, second, a, b, False)
            self.assertEqual(set(result['differing_nonce_files']), {OWNER_FILE, MANIFEST_FILE})
            self.assertFalse(result['exact_all_file_bytes'])

    def test_valid_changed_asset_is_not_normalized_away(self):
        with tempfile.TemporaryDirectory() as directory:
            first, second = Path(directory) / 'first', Path(directory) / 'second'
            spec, stdout = self.fixture(first)
            other, output = self.fixture(second, css=b'wrong but internally hashed')
            a = inspect_export(first, spec, stdout)
            b = inspect_export(second, other, output)
            with self.assertRaises(AssertionError):
                compare_exports(first, second, a, b, False)

    def test_nonce_file_format_changes_are_rejected(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory) / 'export'
            spec, stdout = self.fixture(root)
            filename = root / OWNER_FILE
            filename.write_text(json.dumps(json.loads(filename.read_text())))
            with self.assertRaises(AssertionError):
                inspect_export(root, spec, stdout)
