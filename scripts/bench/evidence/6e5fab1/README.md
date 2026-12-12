# Sender custody and viewer checks

[Measured commit 6e5fab1](https://github.com/deveshsangwan/html-inbox/commit/6e5fab147b9c83e0ee14a60db69142bdf700efd0) has tree `33b45e39494bf983f2689206873499fdbcb69b59`. The [targeted archive](targeted.tar.gz) holds the raw peer, viewer and parser reports, the rejecting parser fixture, all 15 supervisor receipts and logs. Its SHA-256 is `48bc5bd89e74343482494c96ed4d4dad08927cc8045d640895e481f04f6f0158`. All 66 files matched the source bytes. The earlier [complete profiles](../9394bb0) remain the verifier test fixtures.

Both Node 24.19.0 and 20.20.2 used the same clean build on Linux tmpfs with uncontrolled caches. Each real 100-record peer run transferred 100 bodies initially, zero on the second pass and one on repair. After each pass the sender's saved receipts matched the receiver's, and the confirmed outbox entries matched the current fingerprint and receiver storage incarnation. Viewer checks verified the complete index link set, the empty state and content bytes.

All 33 Python tests and eight Node tests per runtime passed. The CLI profile and its verifier passed on each runtime. Its supervisor receipts are included without duplicating the CLI raw files. The production parser candidate matched its oracle. The always-accept candidate failed on the adversarial corpus as intended. All ten runner reports recorded successful cleanup, including the two expected failures. All 15 supervised steps joined without strays, survivors or unproved processes. The original generated trees were restored.

## Reproduce

Use the [earlier build procedure](../9394bb0/README.md#reproduce) at the measured commit. The compiled digest matched 9394bb0, while the new bundle digest differed. Keep the timings separate. With NODE24 and NODE20 set to absolute runtime paths, run these commands from the repository root.

```sh
python3 -m unittest discover -s scripts/bench -p 'test_*.py'
mkdir -p artifacts/bench
printf '%s' 'exports.validateHtml = () => ({ok:true, errors:[], warnings:[]});' > artifacts/bench/invalid.cjs
for node in "$NODE24" "$NODE20"; do
  major=$("$node" -p 'process.versions.node.split(".")[0]')
  "$node" --test scripts/bench/*.test.cjs
  python3 scripts/bench/run.py cli --node "$node" --counts 0,100 --samples 1 --timeout 90 --out "artifacts/bench/cli$major"
  python3 scripts/bench/verify_report.py "artifacts/bench/cli$major" "$(git rev-parse HEAD)" "$major" pull_request
  python3 scripts/bench/run.py viewer --node "$node" --counts 0,100 --samples 2 --timeout 60 --out "artifacts/bench/viewer$major"
  python3 scripts/bench/run.py parser --node "$node" --candidate packages/cli/dist/html-validation.js --sizes 10240 --samples 1 --timeout 15 --out "artifacts/bench/good$major"
  if python3 scripts/bench/run.py parser --node "$node" --candidate artifacts/bench/invalid.cjs --sizes 10240 --samples 1 --timeout 15 --out "artifacts/bench/bad$major"; then exit 1; fi
  grep -q AssertionError "artifacts/bench/bad$major/failures.jsonl" || exit 1
  python3 scripts/bench/run.py sync --node "$node" --counts 0,100 --samples 1 --timeout 450 --out "artifacts/bench/sync$major"
done
```

The peer run exercises behavior with one sample per count. It cannot establish a performance difference.
