# Complete managed export with explicit reader selection

Using the same signature cache in both arms, #122 reduced complete release-bundle CLI export time for **100 distinct 10 KiB documents** in every pair on each runtime. At one record the candidate was slower in most pairs. This comparison isolates the CLI delta through `6c61e81` on #119 `864a56c`. It measures the private builds below, separate from the multi-PR composition and standalone PR build.

| Node | Documents | #119 median ms | Combined median ms | Paired median ms | Paired median % | Paired range ms | Faster |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 20.20.2 | 1 | 149.02 | 155.88 | +6.50 | +4.37% | −8.55 to +17.48 | 2/7 |
| 20.20.2 | 100 | 990.42 | 574.68 | −420.40 | −42.96% | −480.86 to −401.72 | 7/7 |
| 24.19.0 | 1 | 135.54 | 141.32 | +2.53 | +1.82% | −0.54 to +18.08 | 1/7 |
| 24.19.0 | 100 | 796.11 | 542.70 | −260.24 | −32.69% | −319.79 to −15.82 | 7/7 |

At 100 records paired median CLI CPU fell by 562.83 and 266.45 ms respectively, and CLI peak RSS by 30,636 and 3,296 KiB. Batch operation time fell by 63.53% and 51.95%. Node 24 batch end RSS rose by 3,313,664 bytes (+3.94%) and process peak by 1,192 KiB (+1.43%). At one record the paired medians for in-process batch time increased by 1.33 ms and 0.78 ms. Bundle size grew 10,664 bytes. Both arms still checked 8,623,896 ledger bytes in 102 CLI opens and 8,539,348 in 101 batch opens.

[All 28 pairs and eleven metrics](explicit-reader-pairs.csv) · [All 16 instrumented I/O profiles](explicit-reader-io.csv)

## Reproduction and build identities

Use two disposable clean checkouts A and B of `864a56c032f6c3505ea0a6c17022c95e1de85664`. In B, with the PR commits available, apply only the CLI delta and replace the four harness files as follows.

```sh
parent=cb616177b690e15da44e1ad04708cd89cfb6d429
candidate=6c61e81001bebb4ed3513dba3b83e51a438c7d7b
git diff --binary "$parent" "$candidate" -- packages/cli/src | git apply --index
test "$(git write-tree)" = 05d6808c2c04d561f019ab2461704d567dd2eb9a
git checkout "$candidate" -- scripts/bench/run.py scripts/bench/managed_read.py scripts/bench/managed-read.cjs scripts/bench/managed-read-io.cjs
test "$(git write-tree)" = 6acda55bfdb7424788927399339ce3b1b23e13ac
git commit -m 'Private CLI overlay and managed-read harness'
```

Build both with identical locked dependencies and private read-only compiler caches, Node 24.19.0 and the [previously recorded build commands](https://github.com/deveshsangwan/html-inbox/blob/6c61e81001bebb4ed3513dba3b83e51a438c7d7b/scripts/bench/evidence/issue-96/incremental-119/pidfd.md#reproduce-in-two-disposable-checkouts). The signature verifier and its caller matched in source and compiled JS. A’s bundle was 1,289,690 bytes (`0f480731cd186dcdd1fc5f5a755c64dc908aa3565c5314a3d42a19b167263887`), B’s 1,300,354 (`7ad31350c1e9fbb8a3045a552ea3ced6bc28ade2b405e84337caf01d80b7b1f6`). From B use an absolute A path, an exact Node binary and fresh output per runtime, 20.20.2 then 24.19.0.

```sh
python3 -B scripts/bench/run.py managed-read --baseline-repo "$A" \
  --expected-baseline-commit 864a56c032f6c3505ea0a6c17022c95e1de85664 \
  --node "$NODE" --counts 1,100 --sizes 10240 --samples 7 --timeout 30 --out "$OUT"
```

The Linux pidfd runner timed launch through exit, including publication. Seven alternating AB/BA pairs per runtime and count. Each absolute and relative change is computed per pair before taking its median. Separate preload probes stayed outside primary timing. Audits reconstructed 162 process rows including four spawn controls, all eleven metrics, 76 exports with 11,452 files, 38 output comparisons and 16 raw I/O profiles. Fixed-option output matched exactly. Generated owner and timestamp fields and their dependent manifest bytes are the only allowed CLI differences. Both fixture roots and all recorded process groups were absent after join. Single host, uncontrolled filesystem cache, no cold-cache, tail, cross-host, larger-body or higher-count claim.
