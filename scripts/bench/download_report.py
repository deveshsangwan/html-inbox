"""Fetch the exact Actions archive produced by the resource report job."""
from contextlib import closing
import hashlib
from http.client import HTTPException, HTTPSConnection
import os
from pathlib import Path
import re
import time
from urllib.request import HTTPRedirectHandler, build_opener


class RejectStorageRedirects(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        fp.close()
        raise ValueError('unexpected archive storage redirect')


def archive_url(repository, artifact_id, token):
    # GitHub can finalize an upload before it becomes visible. Only retry the initial API 404.
    path = f'/repos/{repository}/actions/artifacts/{artifact_id}/zip'
    for attempt in range(1, 5):
        with closing(HTTPSConnection('api.github.com', timeout=20)) as api:
            api.request('GET', path, headers={'Authorization': f'Bearer {token}', 'User-Agent': 'html-inbox-bench'})
            response = api.getresponse()
            print(f'Artifact {artifact_id} attempt {attempt} returned HTTP {response.status}', flush=True)
            if response.status == 302:
                location = response.getheader('Location', '')
                if not location.startswith('https://'):
                    raise ValueError('missing or invalid artifact redirect')
                return location

            if response.status != 404 or attempt == 4:
                raise RuntimeError(f'archive lookup failed with HTTP {response.status}')

        time.sleep(attempt)


def download(repository, artifact_id, digest, token, destination):
    digest = digest.removeprefix('sha256:')
    if not re.fullmatch('[0-9]+', artifact_id) or not re.fullmatch('[0-9a-f]{64}', digest):
        raise ValueError('missing or invalid artifact ID or digest')

    # Use a separate, unauthenticated request to the signed URL. Never log it.
    location = archive_url(repository, artifact_id, token)
    try:
        with build_opener(RejectStorageRedirects).open(location, timeout=45) as response:
            data = response.read()
    except (HTTPException, OSError, ValueError):
        raise RuntimeError('archive storage download failed') from None

    if hashlib.sha256(data).hexdigest() != digest:
        raise ValueError('downloaded archive does not match upload digest')

    destination.write_bytes(data)
    print(f'Verified artifact {artifact_id}, SHA-256 {digest}')


if __name__ == '__main__':
    download(os.environ['GITHUB_REPOSITORY'], os.environ['ARTIFACT_ID'], os.environ['DIGEST'],
             os.environ.pop('GH_TOKEN'), Path('artifacts/report.zip'))
