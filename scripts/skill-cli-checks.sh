#!/usr/bin/env bash
set -euo pipefail

# The registry consumer has its own home, npm cache, prefix and viewer.
log=$(mktemp)
trap 'rm -f "$log"' EXIT
node scripts/skill-cli-package-smoke.mjs >"$log" 2>&1 &
registry=$!
result=0
node --test --test-concurrency=1 scripts/skill-cli-plugins.test.mjs scripts/skill-cli-resolution.test.mjs scripts/skill-cli-windows.test.mjs || result=$?
wait "$registry" || result=$?
cat "$log"
exit "$result"
