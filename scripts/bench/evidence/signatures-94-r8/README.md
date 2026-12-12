# Signature verification measurements

## R8 full operations

[Download the R8 transcripts and raw measurements](raw.tar.gz). The archive contains 30 successful processes × 19 nested observations. Its SHA-256 is `27a8aa89c136cabb5fb5d693a30cac9210d1dc60f5c050d06e7bd8f829d937d6`. All 166 original file digests were checked before packaging. The 167th file, `file-hashes.json`, is their original manifest (SHA-256 `2b8b5786b9bf315aa9fd6b011586524283a7eb5f15a62b24d9d020e66d2b7808`). Paths to the checkout, runtimes and temporary directory, plus the host name, are replaced by placeholders in the public copy. Digests in the original manifest refer to the original bytes. Numeric results, commands' arguments apart from those paths, runtime versions, exit codes and code fingerprints are preserved.

The comparator was [08d5b2b](https://github.com/deveshsangwan/html-inbox/commit/08d5b2b056515ad876ac8aec2a164eea82050fa0). The full and key-only variants used the candidate dist from [a97f965](https://github.com/deveshsangwan/html-inbox/commit/a97f9657b9f625034a1a0055876b9e4c172565c9). Their respective JS graph digests were `5a1510ff1f4d2bbc7d6de0927ea2d959d86bf4b37c1f5223ee78fe992f47b8c2` and `efc7bdbfde50de4cfbe324abec45f61950c09b6e43e08c4d65ad5c28c638482b`. R7 built the private dists. Its supervisor stopped after detecting adopted children at the bench-test step. R8 independently checked the graphs, ran only the measurement and count checker, and recorded successful joins and exits.

Each fresh process used 100 synthetic records with 10,240-byte bodies. List/get occur after the first snapshot. Worker startup follows reads, public custody preparation and a confirmed TLS reconciliation. Sender and receiver share the process and cache. Five paired blocks per runtime alternate execution order. CPU is process user + system time around the nested operation. Explicit GC occurs outside that window. The OS filesystem cache was uncontrolled on tmpfs.

| Median of five within-block CPU ratios | Node 20.20.2 full/parent | Full/keys | Node 24.19.0 full/parent | Full/keys |
| --- | ---: | ---: | ---: | ---: |
| Managed list | 0.520 | 0.682 | 0.560 | 0.613 |
| Managed get | 0.202 | 0.361 | 0.315 | 0.351 |
| Prepared TLS worker no-op | 0.346 | 0.575 | 0.438 | 0.469 |
| First snapshot | 0.655 | 1.034 | 0.958 | 1.071 |
| Newly signed records | 0.554 | 1.046 | 0.765 | 1.064 |

To audit a cell, unpack the archive in an empty directory. Each `pairs/<runtime>-100-10240-pair<block>-<variant>/samples.jsonl` has the setup and measured child rows. Decode the measured row's `stdout` as JSON Lines. Group `cpu_ms` by operation label and take the median within each process. Divide the full median by the parent or keys median in the same block, then take the median of those five ratios. `paired-cpu-analysis.json` lists every block value and ratio (SHA-256 `14487fa61b61805a8b7730ef602ca11a907a01d700e725140dac2280ee773577`). `pairs/pairs-summary.json` retains the spreads, wall times, crypto counts and retained heap (SHA-256 `7c961fab9709f55053d12b316ef719c239ee129223f9c2593a6d582d1340c04e`). Per-operation and process peak RSS remain in the raw samples.

The full-operation comparisons apply only to those pins and that cell. Initial sync, a cold daemon, remote peers, 1,000-record workers and 10,000-record full reads remain unqualified. The later PR114 integration changes outer process supervision, RSS controls and the cleanup receipt. The nested signature timer and exact fixture body carry forward.

[Build fingerprints](builds.json.gz) lists the preserved R7 SHA-256 for each compiled JavaScript path in both variants, the source archive refs, compile arguments and the graph digest checked in each R8 environment. Recompute the graph by iterating sorted relative JS paths and feeding each UTF-8 path, one NUL byte and the complete file bytes to SHA-256. The keys adapter and full cache load identical candidate JS.

## Repeating FIFO scan above capacity, December 12

A separate verifier-only probe signs 300 distinct 32 KiB messages with one ephemeral Ed25519 key. Each variant scans the full set to prime its verifier, then scans it again in the same order. The success cache fits 253 tuples under the 16 MiB byte limit. Loading the first 47 evicted tuples displaces the next tuples before they can be reused. All 300 verifications miss on the second scan, even though all messages and signatures are unchanged. The regression test also checks that scanning only the retained suffix hits on every record.

| Runtime | Median within-block full/keys CPU | Five-block range | Native verifications per full scan | Charged verification bytes |
| --- | ---: | ---: | ---: | ---: |
| Node 20.20.2 | 1.445 | 1.316–1.782 | 300 | 16,749,612 |
| Node 24.19.0 | 1.280 | 1.221–1.694 | 300 | 16,749,612 |

The full cache cost more CPU in **all ten pairs**. In this access pattern key reuse still helps avoid reparsing, while the success cache pays to encode, look up, retain and evict each tuple. The charge covers retained inputs. Allocation overhead and process RSS can exceed it. The implementation keeps a fixed bound and benefits long-lived processes with repeated reads that fit. No speedup is claimed for scans larger than capacity.

[Probe source](fifo.cjs) and [all 20 scan results](fifo-results.jsonl). To reproduce after building the CLI, run `node --expose-gc scripts/bench/evidence/signatures-94-r8/fifo.cjs packages/cli/dist/sync-signatures.js` once with each runtime. The production verifier JS SHA-256 was `47fab9f2f2bcad71bd75b2aef336aa0d109ecf169302516f2f70ca3fa4d725d6`, identical to the preserved R8 candidate module. Each runtime used one process, five alternating full/keys blocks, fresh verifier instances and the same pre-signed inputs within that process. Key generation, signing, priming, forced GC and receipt serialization occur outside the CPU window. This isolates native verification and cache overhead on synthetic long messages. It does not estimate full ledger-read or TLS worker latency at capacity.
