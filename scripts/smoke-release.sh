#!/usr/bin/env bash
# Run on the unsigned build worker before uploading the exact archive for approval.
set -euo pipefail

archive="html-inbox-${RELEASE_VERSION:?}.tgz"
if [[ "$RELEASE_VERSION" != 0.7.4 ]]; then
  exec node scripts/package-smoke.mjs "$archive"
fi

work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
previous="$work/html-inbox-0.7.3.tgz"
curl --fail --silent --show-error --max-time 60 https://registry.npmjs.org/html-inbox/-/html-inbox-0.7.3.tgz -o "$previous"
echo "8f3bef357bd2722ca2a4df10f22a7226066eb1938ac27ce278a46132eaf2172456f26ab89196825824100064526820170966bcf5bf96f257ed97a02a6dde27c9  $previous" | sha512sum --strict --check -
node scripts/package-smoke.mjs "$archive" --upgrade-from "$previous"

# Both sides must execute the same bytes that passed the installed upgrade.
mkdir "$work/previous" "$work/candidate"
tar -xzf "$previous" -C "$work/previous"
tar -xzf "$archive" -C "$work/candidate"
node scripts/patch-upgrade-network.mjs "$work/previous/package/bundle/index.js" "$work/candidate/package/bundle/index.js"
