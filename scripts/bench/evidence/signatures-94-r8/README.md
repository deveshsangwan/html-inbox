# Signature verification measurements

## R8 full operations

[Download the R8 transcripts and raw measurements](raw.tar.gz). The archive contains 30 successful processes × 19 nested observations. Its SHA-256 is `27a8aa89c136cabb5fb5d693a30cac9210d1dc60f5c050d06e7bd8f829d937d6`. All 166 original file digests were checked before packaging. The 167th file, `file-hashes.json`, is their original manifest (SHA-256 `2b8b5786b9bf315aa9fd6b011586524283a7eb5f15a62b24d9d020e66d2b7808`). Paths to the checkout, runtimes and temporary directory, plus the host name, are replaced by placeholders in the public copy. Of those 166 files, 102 still match the original hashes. The [64 replacement digests](scrubbed-sha256.txt) cover the two argv files, harness, commands, 30 environments and 30 sample files. After extraction, check each member against its replacement digest where listed and its original digest otherwise. Numeric results, commands' arguments apart from those paths, runtime versions, exit codes and code fingerprints are preserved.

The comparator was [08d5b2b](https://github.com/deveshsangwan/html-inbox/commit/08d5b2b056515ad876ac8aec2a164eea82050fa0). The full and key-only variants used the candidate dist from [a97f965](https://github.com/deveshsangwan/html-inbox/commit/a97f9657b9f625034a1a0055876b9e4c172565c9). The parent JS graph digest was `5a1510ff1f4d2bbc7d6de0927ea2d959d86bf4b37c1f5223ee78fe992f47b8c2`. Both full and key-only loaded `efc7bdbfde50de4cfbe324abec45f61950c09b6e43e08c4d65ad5c28c638482b`. R7 built the private dists. Its supervisor stopped after detecting adopted children at the bench-test step. R8 independently checked the graphs, ran only the measurement and count checker, and recorded successful joins and exits.

Each fresh process used 100 synthetic records with 10,240-byte bodies. List/get occur after the first snapshot. Worker startup follows reads, public custody preparation and a confirmed TLS reconciliation. Sender and receiver share the process and cache. Node 20 ran first, followed by Node 24. Each runtime used five blocks. Parent and full swapped ends each block, with keys always in the middle. This leaves a possible position effect for comparisons with keys. CPU is process user + system time around the nested operation. Explicit GC occurs outside that window. The OS filesystem cache was uncontrolled on tmpfs.

| Median of five within-block CPU ratios | Node 20.20.2 full/parent | Full/keys | Node 24.19.0 full/parent | Full/keys |
| --- | ---: | ---: | ---: | ---: |
| Managed list | 0.520 | 0.682 | 0.560 | 0.613 |
| Managed get | 0.202 | 0.361 | 0.315 | 0.351 |
| Prepared TLS worker no-op | 0.346 | 0.575 | 0.438 | 0.469 |
| First snapshot | 0.655 | 1.034 | 0.958 | 1.071 |
| Newly signed records | 0.554 | 1.046 | 0.765 | 1.064 |

**Worker CPU covers the whole pass, including variable verification activity.** Every measured no-op made four requests, sent 70,932 request bytes and received 167,547 response bytes, with no rejected requests or transfers. The amount of local validation varied. These ranges count native `crypto.verifications` on the parent and verifier entries (`crypto.signatureCalls`, including hits) on keys and full. They do not count ledger reads directly.

| Runtime | Parent calls | Keys calls | Full calls | CPU per call, full/parent | CPU per call, full/keys |
| --- | ---: | ---: | ---: | ---: | ---: |
| Node 20.20.2 | 31,800–32,200 | 27,000–28,400 | 24,900–25,400 | 0.440 [0.439–0.445] | 0.636 [0.633–0.641] |
| Node 24.19.0 | 26,400–26,900 | 26,400–26,800 | 21,200–21,600 | 0.539 [0.535–0.548] | 0.591 [0.576–0.595] |

Divide each pass's CPU by its call count before taking the within-block ratio and median [range]. This sensitivity check still includes non-crypto work. Faster passes allow less time for background checks. R8 did not isolate why counts varied or measure a fixed amount of verification work. The cache leaves repeated global validation in place.

**The warm gains depend on reuse.** In a separate [verifier-only scan of 8,500 descriptors](#capacity-with-signed-document-descriptors), the FIFO retained 6,978. Repeating the same ordered scan missed all 8,500. Median full/keys CPU was 1.098 on Node 20 and 1.117 on Node 24. In Node 24 block 0 the full verifier took 1,386.085 ms of CPU versus 1,354.277 ms for the uncached parent. Large full reads and workers remain unmeasured at these pins.

To audit a cell, unpack the archive in an empty directory. Each `pairs/<runtime>-100-10240-pair<block>-<variant>/samples.jsonl` has the setup and measured child rows. Decode the measured row's `stdout` as JSON Lines. Group `cpu_ms` by operation label and take the median within each process. Divide the full median by the parent or keys median in the same block, then take the median of those five ratios. `paired-cpu-analysis.json` lists every block value and ratio (SHA-256 `14487fa61b61805a8b7730ef602ca11a907a01d700e725140dac2280ee773577`). `pairs/pairs-summary.json` retains the spreads, wall times, crypto counts and retained heap (SHA-256 `7c961fab9709f55053d12b316ef719c239ee129223f9c2593a6d582d1340c04e`). Per-operation and process peak RSS remain in the raw samples.

The following medians across five processes per variant capture memory at the end of the prepared TLS no-op. Peak RSS is the Node process high-water mark through that point, including prior reads, custody setup and both peers. It is neither an operation delta nor a sum across the process tree. On Node 20 the full variant used about 21 MiB more peak RSS than the parent. Heap after forced GC was similar. The verification input budget does not cap process RSS.

| Runtime | Variant | Peak RSS MiB | Resident MiB | Heap after GC MiB |
| --- | --- | ---: | ---: | ---: |
| Node 20.20.2 | Parent | 120.23 | 116.46 | 8.43 |
| Node 20.20.2 | Keys | 120.30 | 116.87 | 8.44 |
| Node 20.20.2 | Full | 141.35 | 125.82 | 8.42 |
| Node 24.19.0 | Parent | 174.78 | 161.41 | 9.27 |
| Node 24.19.0 | Keys | 171.95 | 159.27 | 9.32 |
| Node 24.19.0 | Full | 170.74 | 157.38 | 9.37 |

On Node 20, median peak RSS for parent and full was 59.48 and 59.08 MiB through get. By worker startup, after custody preparation, those peaks were 119.34 and 136.07 MiB. Through no-op the ranges were 118.84–120.71 and 138.71–152.13 MiB. Median `heapTotal` after startup was 47.24 versus 55.24 MiB and after no-op was 50.24 versus 60.23 MiB. Similar post-GC live heaps are consistent with transient allocations, including building exact cache identities. R8 collected no allocation trace to attribute the difference.

The full-operation comparisons apply only to those pins and that cell. Initial sync, a cold daemon, remote peers, 1,000-record workers and 10,000-record full reads remain unqualified. The later PR114 integration changes outer process supervision, RSS controls and the cleanup receipt. The nested signature timer and exact fixture body carry forward.

[Build fingerprints](builds.json.gz) lists the preserved R7 SHA-256 for each compiled JavaScript path in both variants, the source archive refs, compile arguments and the graph digest checked in each R8 environment. The keys adapter and full cache load identical candidate JS.

Use `signature_implementation.dist_js_sha256` to identify the selected build. The separate `fingerprints.dist_js_sha256` and stale-input check describe the harness checkout. Verify the selected build against its own source and per-file manifest. R8's graph digest alone cannot distinguish every file boundary. Its historical algorithm feeds SHA-256 each sorted dist-relative JS path in UTF-8, one NUL byte and the complete file bytes, without a length before the next path. Keep that algorithm for R8 reproduction only.

## Reproducing the R8 cell

Use the harness at `a97f965` with its own fresh build. Set the two dist paths to independently verified builds matching the graph digests above, the runtime paths to Node 20.20.2 and 24.19.0, and `OUT` to an absent output directory. The archived `pairs/harness.json` records the original invocation.

```sh
python3 scripts/bench/signature_pairs.py \
  --parent-dist "$PARENT_DIST" --parent-ref 08d5b2b056515ad876ac8aec2a164eea82050fa0 \
  --candidate-dist "$CANDIDATE_DIST" --candidate-ref a97f9657b9f625034a1a0055876b9e4c172565c9 \
  --node "$NODE20" --node "$NODE24" --cells 100:10240 \
  --variants parent,keys,candidate --pairs 5 --out "$OUT"
```

## Repeating FIFO scan above capacity, December 12

A separate verifier-only probe signs 300 distinct 32 KiB messages with one ephemeral Ed25519 key. Each variant scans the full set to prime its verifier, then scans it again in the same order. The success cache fits 253 tuples under the 16 MiB byte limit. Loading the first 47 evicted tuples displaces the next tuples before they can be reused. All 300 verifications miss on the second scan, even though all messages and signatures are unchanged. The regression test also checks that scanning only the retained suffix hits on every record.

| Runtime | Median within-block full/keys CPU | Five-block range | Native verifications per full scan | Charged verification bytes |
| --- | ---: | ---: | ---: | ---: |
| Node 20.20.2 | 1.445 | 1.316–1.782 | 300 | 16,749,612 |
| Node 24.19.0 | 1.280 | 1.221–1.694 | 300 | 16,749,612 |

The full cache cost more CPU in **all ten pairs**. In this access pattern key reuse still helps avoid reparsing, while the success cache pays to encode, look up, retain and evict each tuple. The charge covers retained inputs. Allocation overhead and process RSS can exceed it. The implementation keeps a fixed bound and benefits long-lived processes with repeated reads that fit. No speedup is claimed for scans larger than capacity.

[Probe source](fifo.cjs) and [all 20 scan results](fifo-results.jsonl). To reproduce after building the CLI, run `node --expose-gc scripts/bench/evidence/signatures-94-r8/fifo.cjs packages/cli/dist/sync-signatures.js` once with each runtime. The production verifier JS SHA-256 was `47fab9f2f2bcad71bd75b2aef336aa0d109ecf169302516f2f70ca3fa4d725d6`, identical to the preserved R8 candidate module. Each runtime used one process, five alternating full/keys blocks, fresh verifier instances and the same pre-signed inputs within that process. Key generation, signing, priming, forced GC and receipt serialization occur outside the CPU window. This isolates native verification and cache overhead on synthetic long messages. It does not estimate full ledger-read or TLS worker latency at capacity.

## Capacity with signed document descriptors

R8's first snapshot charged 139,364 bytes for 100 tuples. At that average the byte budget would hold approximately 12,000 entries, shared across inboxes. The signed bytes encode metadata and hashes. Longer UTF-8 metadata can exhaust the budget within one inbox under the 10,000-record limit.

A separate [descriptor scan](descriptor-scan.cjs) used 8,500 distinct origin states with 160-character Japanese titles and one Ed25519 public key. Both production encoders agreed on every signed message. The candidate's schema parser accepted each signed descriptor. At 865–868 signed bytes each, only 6,978 fit in the FIFO (16,775,112 charged bytes). All 8,500 required native verification again on the next scan. The extra cache work cost about 10% on Node 20 and 12% on Node 24 relative to key reuse alone. On Node 24 at least one block also exceeded the uncached parent's CPU.

| Runtime | Full/parent median [min, max] | Full/keys median [min, max] |
| --- | ---: | ---: |
| Node 20.20.2 | 0.516 [0.489, 0.556] | 1.098 [1.067, 1.119] |
| Node 24.19.0 | 0.957 [0.934, 1.023] | 1.117 [1.067, 1.165] |

[All 36 scans](descriptor-results.jsonl) use the same compiled R8 modules as the earlier comparison. Build the two pinned sources into separate directories and run `node --expose-gc scripts/bench/evidence/signatures-94-r8/descriptor-scan.cjs <parent-dist> <candidate-dist>` once per runtime. Each process cycles through all six orders of parent, keys and full. Every variant primes on the same inputs before timing, with a fresh verifier for each keys/full block. The timed scan includes canonical encoding and signature verification. Signing, input parsing, forced GC, ledger I/O and TLS fall outside this measurement. These ratios describe this access pattern only.
