"""Exercise artifact visibility, integrity and authentication boundaries without network access."""
import hashlib
from http.client import IncompleteRead, InvalidURL
from io import BytesIO
from pathlib import Path
import tempfile
import traceback
import unittest
from unittest.mock import Mock, patch
from urllib.request import HTTPSHandler, build_opener

import download_report


class ArtifactTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.destination = Path(temporary.name) / 'report.zip'
        self.digest = hashlib.sha256(b'archive').hexdigest()
        self.api = self.patch('HTTPSConnection').return_value
        self.opener = self.patch('build_opener')
        self.open = self.opener.return_value.open
        self.open.return_value.__enter__.return_value.read.return_value = b'archive'
        self.delay = self.patch('time').sleep

    def patch(self, name):
        replacement = patch.object(download_report, name)
        self.addCleanup(replacement.stop)
        return replacement.start()

    def fetch(self, statuses):
        self.api.getresponse.side_effect = [
            Mock(status=status, getheader=Mock(return_value='https://storage.example/archive'))
            for status in statuses
        ]
        download_report.download('owner/repo', '17', self.digest, 'synthetic', self.destination)

    def test_retry_only_api_404_and_download_without_authorization(self):
        self.digest = 'sha256:' + self.digest
        self.fetch([404, 302])
        self.api.request.assert_called_with('GET', '/repos/owner/repo/actions/artifacts/17/zip',
                                            headers={'Authorization': 'Bearer synthetic', 'User-Agent': 'html-inbox-bench'})
        self.delay.assert_called_once_with(1)
        self.open.assert_called_once_with('https://storage.example/archive', timeout=45)
        self.assertEqual(self.destination.read_bytes(), b'archive')

    def test_lookup_failure_has_a_fixed_bound(self):
        for statuses in ([404] * 4, [403], [500]):
            with self.subTest(statuses=statuses):
                self.api.reset_mock()
                with self.assertRaises(RuntimeError):
                    self.fetch(statuses)
                self.assertEqual(self.api.request.call_count, len(statuses))
                self.open.assert_not_called()
                self.assertFalse(self.destination.exists())

    def test_missing_id_or_digest_never_reaches_api(self):
        for artifact_id, digest in [('', self.digest), ('17', ''), ('17/x', self.digest)]:
            with self.assertRaises(ValueError):
                download_report.download('owner/repo', artifact_id, digest, 'synthetic', self.destination)
        self.api.request.assert_not_called()

    def test_redirect_requires_https(self):
        self.api.getresponse.return_value = Mock(status=302, getheader=Mock(return_value='http://storage.example'))
        with self.assertRaisesRegex(ValueError, 'invalid artifact redirect'):
            download_report.download('owner/repo', '17', self.digest, 'synthetic', self.destination)
        self.open.assert_not_called()

    def test_storage_cannot_redirect_a_signed_url(self):
        self.opener.side_effect = build_opener
        redirect = BytesIO()
        redirect.code = 302
        redirect.msg = 'Found'
        redirect.info = lambda: {'location': 'http://storage.example/other?sig=private'}
        with patch.object(HTTPSHandler, 'https_open', return_value=redirect) as request:
            with patch('urllib.request.HTTPHandler.http_open') as insecure:
                with self.assertRaisesRegex(RuntimeError, 'storage download failed'):
                    self.fetch([302])
                request.assert_called_once()
                insecure.assert_not_called()
        self.assertTrue(redirect.closed)
        self.assertFalse(self.destination.exists())

    def test_storage_exceptions_never_print_the_signed_url(self):
        for failure in (InvalidURL('/archive?sig=private'), IncompleteRead(b'partial')):
            with self.subTest(failure=type(failure)):
                self.open.side_effect = failure if isinstance(failure, InvalidURL) else None
                self.open.return_value.__enter__.return_value.read.side_effect = failure
                with self.assertRaisesRegex(RuntimeError, 'storage download failed') as error:
                    self.fetch([302])
                trace = traceback.format_exception(type(error.exception), error.exception, None)
                self.assertNotIn('sig=private', ''.join(trace))
                self.assertFalse(self.destination.exists())

    def test_digest_mismatch_leaves_no_archive_to_extract(self):
        self.digest = '0' * 64
        with self.assertRaisesRegex(ValueError, 'upload digest'):
            self.fetch([302])
        self.assertFalse(self.destination.exists())

    def test_storage_errors_are_not_retried(self):
        self.open.side_effect = OSError('storage unavailable')
        with self.assertRaisesRegex(RuntimeError, "storage download failed"):
            self.fetch([302])
        self.delay.assert_not_called()
        self.assertFalse(self.destination.exists())
