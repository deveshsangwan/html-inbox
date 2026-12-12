# Complete managed export with the signature cache and read-view safeguards

The second December comparison includes the initial-stat cleanup and pooled-buffer isolation fixes. It uses Linux pidfd completion instead of the [earlier comparison’s](README.md) 5 ms polling. The primary operation is a fresh release-bundle CLI process from spawn through exit, including export of 10 KiB bodies. The paired change is the median of seven individual differences or percentages. The two arm medians describe each arm separately.

| Node | Records | #119 median ms | With #122 median ms | Paired ms | Paired % | Paired range ms | Faster |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 20.20.2 | 1 | 156.88 | 153.47 | −1.83 | −1.14 | −7.92 to +10.48 | 4/7 |
| 20.20.2 | 100 | 1005.10 | 619.70 | −412.56 | −41.18 | −660.16 to −35.49 | 7/7 |
| 24.19.0 | 1 | 136.60 | 135.85 | −0.75 | −0.55 | −3.14 to +11.96 | 5/7 |
| 24.19.0 | 100 | 795.21 | 560.73 | −221.39 | −28.36 | −358.68 to −199.88 | 7/7 |

At 100 records, median paired CLI CPU fell by 554.63 and 252.03 ms respectively. Peak CLI RSS fell by 30,940 and 3,376 KiB. Batch operation time fell by 62.62% and 53.72%. Node 24 batch end RSS rose by 2,576,384 bytes (+3.02%), while its process peak rose by 556 KiB (+0.65%). At one record the Node 20 batch process took 11.38 ms longer at the paired median. The in-process batch itself took 2.24 ms longer (+15.42%, two of seven faster), following a 0.53 ms increase in the earlier comparison. There is no consistent one-record win.

[All 28 pairs](pidfd-pairs.csv) give both arms of all eleven metrics, in alternating AB/BA order starting with AB. [Separate instrumented probes](pidfd-io.csv) give native counts and seven Linux process counters before and after. At 100 records both arms checked **8,623,896 ledger bytes in 102 CLI opens** and 8,539,348 bytes in 101 batch opens. This saves repeated reconstruction and validation, while retaining full ledger reads. Physical device traffic depends on caching.

## Reproduce in two disposable checkouts

A and B start at #119 `3315817544feb9a5de8abf400e1c87dfc285f2fa`. In B apply only the CLI source delta below, then copy the measured runner. Check the two trees before making a private local commit so the runner can verify a clean checkout.

```sh
parent=613235603f44a45887721d4ae261d83dc6ff472f
candidate=42921bfdf360640c8c4edcb03b6591578c136d6f
git diff --binary "$parent" "$candidate" -- packages/cli/src | git apply --index
test "$(git write-tree)" = ef389c6a5e8687e3c5e04ed3f25011e998c1d65b
git checkout "$candidate" -- scripts/bench/run.py scripts/bench/managed_read.py scripts/bench/managed-read.cjs scripts/bench/managed-read-io.cjs
test "$(git write-tree)" = 231df3295fe896ad61499661f8aacfaacee40657
git commit -m 'Private CLI overlay and managed-read harness'
```

Use matching private locked dependencies in each checkout. The measured builds used Node 24.19.0 from each `packages/cli` directory, with private compiler caches read-only. The emitted `sync-model.js` and `sync-signatures.js` matched between arms. A's bundle was 1,289,690 bytes (SHA-256 `0f480731cd186dcdd1fc5f5a755c64dc908aa3565c5314a3d42a19b167263887`). B's was 1,300,134 bytes (`4d2821d779eb25eb42ff3d3c30208ae1bcdccb6e10a6044542360797487fe484`), up 10,444 bytes.

```sh
node ../../node_modules/tsc-rs/bin/tsc-rs -p tsconfig.json
node ../../node_modules/@vercel/ncc/dist/ncc/cli.js build dist/index.js -o bundle --no-cache
```

From B's root use the absolute path to A, an exact runtime binary and a fresh output directory for each run, first Node 20.20.2 then 24.19.0.

```sh
python3 -B scripts/bench/run.py managed-read --baseline-repo "$A" \
  --expected-baseline-commit 3315817544feb9a5de8abf400e1c87dfc285f2fa \
  --node "$NODE" --counts 1,100 --sizes 10240 --samples 7 --timeout 30 --out "$OUT"
```

Both runs completed 81 child rows including two spawn controls each (0.73–0.95 ms across both runs). The saved-output audit checked all 11,452 files in 76 trees, manifests and snapshot hashes, 38 pair comparisons and 16 profiles. Fixed-option exports matched byte for byte. CLI comparisons allow only generated ownership and manifest fields and their dependent bytes. Both fixture roots were removed and the groups joined. This is a single-host comparison with uncontrolled filesystem caching. It does not time the subsequently integrated viewer and deletion changes, or establish cold-cache, tail or larger-workload performance.
