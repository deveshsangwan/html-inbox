# Ordinary listing comparison on 12 December 2026

Four simultaneous listings of 5,000 records used **77.9% less peak RSS on Node 20 and 81.4% less on Node 24** with eight readers than with the unbounded backend. The median fell from 436.8 to 96.4 MiB and from 567.2 to 105.3 MiB, respectively. The worst observed eight-reader peak was below the best unbounded peak in all six 5,000-record groups. This supports limiting active work. The measurements establish no hard memory ceiling. Each listing still retains entries and results, and the server retains responses. [Issue #91](https://github.com/deveshsangwan/html-inbox/issues/91) remains open.

## Tradeoffs

The reader-count decision remains open for target storage. The measurements cover warm ext4 on NVMe only. Before a 1.x forward-port, check how cold caches, slower or network-backed storage, APFS and NTFS affect the latency cost of using eight readers. Cross-platform correctness tests do not measure that cost.

**Decision for maintainer review.** Keep eight if limiting active filesystem work takes priority over batch latency. Both choices removed most of the unbounded peak for four direct lists at 5,000 records. Eight allows one quarter as many simultaneous metadata jobs as 32. For a single Node 20 listing at that size, the RSS ranges separated (74.1–74.7 versus 87.6–88.1 MiB). The single-list ranges overlap on Node 24, as do the HTTP ranges on both runtimes. For four direct lists, eight used 0.5 MiB more median peak RSS on Node 20 and 4.3 MiB less on Node 24. A maintainer prioritizing elapsed time could reasonably choose 32. Neither choice bounds the number or size of pending responses.

Eight is a memory-first choice with a recurring latency cost. The 32-reader loop had the lower median elapsed time in 13 of 18 runtime, count and mode combinations. All 13 had overlapping three-sample ranges. Overlap does not establish equivalent timings. The largest median penalty for eight was 19.8% for four direct listings of 1,000 records on Node 20. Even the fastest eight-reader sample there took 429.2 ms, above the 32-reader median of 397.5 ms. At that size eight also took 15.3% longer for Node 20 HTTP and 14.6% longer for four direct lists on Node 24. A single listing at 5,000 on Node 20 took 15.3% longer with eight.

- At 5,000 records the eight-reader loop reduced median process CPU for four listings by 20.6% and 15.9% against unbounded. Its median batch time was 4.4% and 13.9% lower. The Node 24 timing ranges overlap.
- Against 32 readers, eight took 14.8% and 1.4% longer for four listings at 5,000. Their direct batch RSS medians were close. Eight kept the lower active-work limit and lower median single-list and HTTP peaks on both runtimes. The HTTP ranges for eight and 32 overlap. Garbage collection, request overlap and response allocations contribute to those peaks.
- Eight sometimes lost to unbounded. At 1,000 records Node 20 HTTP elapsed rose 11.5% and Node 24 direct batch elapsed rose 12.6%. A single Node 24 listing at 5,000 took 3.2% longer. These ranges overlap. At 100 records on Node 20 a single list used 4.7% more process CPU. On Node 24 the 100-record HTTP case used 12.4% more peak RSS and 9.3% more process CPU with eight than with 32.

## Inputs and checks

[Measured checkout a92201d](https://github.com/deveshsangwan/html-inbox/commit/a92201d0993d5152888a5fef9be10b37547ce95c) includes [parent 7e07aae](https://github.com/deveshsangwan/html-inbox/commit/7e07aae939d55fa624bc36df0d7a01a03ec13b87). Only `backend.ts` comes from that parent for the unbounded comparison. All variants use the measured checkout’s other inputs, including the catalog precision repair and viewer renderer. Of 198 JavaScript files per build, only `backend.js` differs. This isolates the listing change. The [November series](../README.md) and its failed strict tool identity audit remain separate.

Run the [reproduction procedure](../README.md#reproduce) at the measured checkout with the following arguments. Use an unused output path and the installed lockfile dependencies. This run used Node 24.19.0 on PATH for compilation and an output directory outside the repository on Linux ext4, /dev/nvme0n1p2.

```sh
python3 -I -B scripts/bench/listing.py --node20 "$NODE20" --node24 "$NODE24" \
  --base 7e07aae939d55fa624bc36df0d7a01a03ec13b87 --samples 3 --out "$OUT"
for node in "$NODE20" "$NODE24"; do
  "$node" scripts/bench/listing-behavior.cjs "$OUT/check-home" \
    "$OUT/dist-base" "$OUT/dist-8" "$OUT/dist-32"
done
```

The [162 raw samples](samples.jsonl.gz) include exact commands and outputs. The [environment and hashes](environment.json.gz) identify the source, builds, runner and filesystem. All samples exited zero without stderr. Direct results were compared in full against expected metadata and ordering. The direct hash covers that expectation. HTTP responses matched the full warm response, with one hash per size across builds and runtimes. Both diagnostic runs matched on records, all six sorted warnings, permission modes and injected denial.

The [check logs](checks.tar.gz) include commands, build logs, both diagnostic runs and fixture cleanup. The earlier shared queue interruption happened before admission. The successful serial window ran from 11:29:38 to 11:34:36 UTC. The focused suite passed 87 tests per runtime and all ten runner tests passed. The two intentional failure probes changed the first eight-read setup signal to require nine in a private compiled test copy. They failed that test alone and the following FIFO test passed. The 1,830-entry inventory of installed dependencies, the maintained CLI output and backend source matched before and after this window.

The [before and after inventories](inventories.tar.xz) each map relative paths to mode, modification time in nanoseconds, size and either file SHA-256, link target or null for directories. Both JSON files have SHA-256 `db14d6581927976072c14045a572101002d5e01efebdafe499a2d3c87c2c1990`. They cover this window only. The November cache changes remain recorded separately.

## Results

Each cell gives the median and minimum–maximum of three rotated samples. Fixtures were freshly written with 10 KiB HTML bodies. The OS cache was warm and uncontrolled. Each child warmed once with a direct list and HTTP cases also warmed one request. No physical disk or cold-start result is inferred. Elapsed measures the operation or whole simultaneous batch. Process CPU and peak RSS include startup and warmup. HTTP includes the loopback clients and server in one process.

| Node | Entries | Mode | Readers | Peak RSS MiB | Elapsed ms | Process CPU ms |
|---|---:|---|---|---:|---:|---:|
| v20.20.2 | 100 | direct1 | unbounded | 59.8 (59.3–59.9) | 18.3 (15.7–18.8) | 152.1 (148.7–193.6) |
| v20.20.2 | 100 | direct1 | 8 | 56.7 (56.6–57.1) | 15.1 (14.4–19.7) | 159.2 (154.5–166.9) |
| v20.20.2 | 100 | direct1 | 32 | 57.6 (57.4–57.6) | 14.9 (14.5–15.6) | 152.0 (150.8–153.1) |
| v20.20.2 | 100 | direct4 | unbounded | 65.5 (65.3–66.2) | 104.9 (85.6–116.1) | 284.5 (252.2–299.7) |
| v20.20.2 | 100 | direct4 | 8 | 61.4 (61.0–61.5) | 56.5 (54.0–79.3) | 249.9 (245.0–270.3) |
| v20.20.2 | 100 | direct4 | 32 | 62.4 (62.4–62.4) | 57.4 (54.0–110.6) | 246.5 (243.4–276.7) |
| v20.20.2 | 100 | http4 | unbounded | 113.9 (112.3–121.5) | 136.3 (123.7–151.0) | 543.6 (541.5–550.6) |
| v20.20.2 | 100 | http4 | 8 | 114.2 (112.5–118.8) | 126.8 (121.4–128.8) | 545.4 (540.3–573.7) |
| v20.20.2 | 100 | http4 | 32 | 115.2 (108.4–115.5) | 116.1 (113.0–208.7) | 528.0 (522.3–597.3) |
| v20.20.2 | 1000 | direct1 | unbounded | 103.5 (103.3–103.6) | 122.9 (116.1–132.0) | 713.8 (707.1–827.7) |
| v20.20.2 | 1000 | direct1 | 8 | 63.6 (63.5–64.6) | 109.2 (106.9–134.0) | 652.3 (642.0–655.2) |
| v20.20.2 | 1000 | direct1 | 32 | 64.8 (64.1–65.2) | 109.1 (100.2–117.6) | 644.9 (624.0–650.5) |
| v20.20.2 | 1000 | direct4 | unbounded | 160.2 (160.1–162.4) | 514.0 (495.7–531.5) | 1600.8 (1513.5–1609.1) |
| v20.20.2 | 1000 | direct4 | 8 | 70.8 (70.7–70.9) | 476.2 (429.2–480.8) | 1273.2 (1270.8–1327.1) |
| v20.20.2 | 1000 | direct4 | 32 | 72.5 (71.9–73.5) | 397.5 (392.0–473.2) | 1229.1 (1216.9–1298.6) |
| v20.20.2 | 1000 | http4 | unbounded | 265.8 (264.2–267.2) | 928.0 (895.3–964.8) | 2462.5 (2446.6–2574.5) |
| v20.20.2 | 1000 | http4 | 8 | 204.2 (204.0–205.7) | 1034.5 (915.0–1266.6) | 2318.9 (2242.6–2496.0) |
| v20.20.2 | 1000 | http4 | 32 | 234.8 (231.0–239.2) | 896.9 (866.3–920.4) | 2269.8 (2249.1–2296.8) |
| v20.20.2 | 5000 | direct1 | unbounded | 202.7 (200.7–212.1) | 654.8 (652.7–664.0) | 2872.3 (2862.0–2916.3) |
| v20.20.2 | 5000 | direct1 | 8 | 74.2 (74.1–74.7) | 560.2 (497.5–647.2) | 2362.4 (2262.6–2450.0) |
| v20.20.2 | 5000 | direct1 | 32 | 87.7 (87.6–88.1) | 485.7 (475.8–511.5) | 2208.4 (2207.4–2219.6) |
| v20.20.2 | 5000 | direct4 | unbounded | 436.8 (433.5–438.4) | 2513.4 (2509.4–2549.6) | 6757.6 (6648.9–6807.4) |
| v20.20.2 | 5000 | direct4 | 8 | 96.4 (93.9–97.5) | 2403.6 (2249.0–2459.8) | 5367.6 (5367.1–5427.9) |
| v20.20.2 | 5000 | direct4 | 32 | 95.9 (95.5–97.6) | 2094.4 (2015.5–2413.9) | 5194.4 (5189.4–5385.4) |
| v20.20.2 | 5000 | http4 | unbounded | 873.0 (863.3–887.9) | 4582.3 (4467.0–4808.2) | 10927.3 (10624.6–11198.3) |
| v20.20.2 | 5000 | http4 | 8 | 519.7 (401.2–525.2) | 4384.5 (4209.1–4465.2) | 9297.4 (9216.8–9510.8) |
| v20.20.2 | 5000 | http4 | 32 | 533.3 (517.7–659.1) | 4318.1 (4167.2–4322.7) | 9146.7 (9067.0–9159.5) |
| v24.19.0 | 100 | direct1 | unbounded | 73.8 (73.7–73.9) | 13.1 (12.7–13.1) | 163.5 (154.5–169.8) |
| v24.19.0 | 100 | direct1 | 8 | 70.7 (70.6–71.2) | 12.1 (11.9–16.4) | 154.8 (154.5–166.5) |
| v24.19.0 | 100 | direct1 | 32 | 73.2 (72.6–73.3) | 13.1 (12.8–13.3) | 156.4 (153.9–168.9) |
| v24.19.0 | 100 | direct4 | unbounded | 78.2 (78.0–79.2) | 91.6 (82.8–94.5) | 242.3 (241.8–253.2) |
| v24.19.0 | 100 | direct4 | 8 | 74.4 (74.0–74.6) | 50.8 (47.8–56.5) | 231.1 (225.0–235.3) |
| v24.19.0 | 100 | direct4 | 32 | 75.0 (74.3–75.1) | 51.8 (49.2–68.4) | 236.4 (217.3–239.5) |
| v24.19.0 | 100 | http4 | unbounded | 123.7 (108.3–124.7) | 121.3 (121.1–130.4) | 426.9 (404.4–436.9) |
| v24.19.0 | 100 | http4 | 8 | 117.8 (117.5–118.0) | 98.3 (95.5–112.8) | 419.2 (411.4–434.2) |
| v24.19.0 | 100 | http4 | 32 | 104.8 (104.4–107.8) | 96.0 (89.5–117.2) | 383.3 (372.1–389.6) |
| v24.19.0 | 1000 | direct1 | unbounded | 116.4 (114.2–116.6) | 109.0 (108.5–131.0) | 656.2 (622.0–713.2) |
| v24.19.0 | 1000 | direct1 | 8 | 76.2 (76.1–76.2) | 97.9 (97.8–132.0) | 530.6 (516.9–584.7) |
| v24.19.0 | 1000 | direct1 | 32 | 76.4 (76.4–76.4) | 91.1 (89.8–99.0) | 516.1 (510.9–518.0) |
| v24.19.0 | 1000 | direct4 | unbounded | 175.1 (173.2–176.2) | 438.4 (431.0–490.1) | 1274.7 (1249.8–1301.1) |
| v24.19.0 | 1000 | direct4 | 8 | 84.0 (83.9–84.7) | 493.5 (440.7–880.1) | 1182.7 (1146.3–1303.7) |
| v24.19.0 | 1000 | direct4 | 32 | 84.9 (84.4–84.9) | 430.7 (418.1–563.9) | 1165.1 (1139.3–1256.7) |
| v24.19.0 | 1000 | http4 | unbounded | 297.9 (296.3–299.6) | 843.9 (798.8–846.0) | 2133.7 (2069.4–2187.3) |
| v24.19.0 | 1000 | http4 | 8 | 243.9 (242.8–245.5) | 830.5 (794.7–1005.6) | 2048.4 (1980.1–2061.2) |
| v24.19.0 | 1000 | http4 | 32 | 243.2 (242.9–252.1) | 794.7 (791.9–815.4) | 1960.3 (1926.9–1977.8) |
| v24.19.0 | 5000 | direct1 | unbounded | 258.7 (257.9–258.9) | 478.9 (477.0–528.1) | 2225.4 (2174.4–2316.2) |
| v24.19.0 | 5000 | direct1 | 8 | 87.3 (87.0–87.8) | 494.1 (481.8–518.3) | 2055.7 (2035.6–2152.1) |
| v24.19.0 | 5000 | direct1 | 32 | 88.6 (87.6–95.9) | 505.8 (465.5–527.2) | 2118.5 (2082.5–2130.1) |
| v24.19.0 | 5000 | direct4 | unbounded | 567.2 (550.4–593.1) | 2253.6 (2196.9–2412.2) | 6070.8 (6028.7–6157.5) |
| v24.19.0 | 5000 | direct4 | 8 | 105.3 (105.1–106.2) | 1940.6 (1894.7–2536.3) | 5105.2 (5016.9–5600.4) |
| v24.19.0 | 5000 | direct4 | 32 | 109.6 (108.3–110.3) | 1913.8 (1912.5–2295.1) | 5150.5 (4973.3–5263.0) |
| v24.19.0 | 5000 | http4 | unbounded | 1065.7 (1040.0–1106.6) | 4093.0 (3925.8–4350.1) | 9707.9 (9528.0–9787.5) |
| v24.19.0 | 5000 | http4 | 8 | 544.8 (392.6–682.7) | 3860.4 (3857.6–3956.0) | 8710.7 (8624.4–8949.9) |
| v24.19.0 | 5000 | http4 | 32 | 574.0 (570.8–580.6) | 3883.4 (3769.6–3900.6) | 8590.6 (8584.6–8658.3) |

## Test sensitivity after the measurement

[110cb7f](https://github.com/deveshsangwan/html-inbox/commit/110cb7fb745db2b0996a4f02c7f2843dddfde685) changes the listing regression and documentation since the measured checkout. The production files and measurement scripts are unchanged. The [test and mutation logs](mutations.tar.gz) record 87 focused passes on each runtime, ten runner test passes and 18 expected failures from nine separate production mutations on Node 20.20.2 and 24.19.0. No tests were cancelled.

For each mutation, start with a fresh copy of the compiled CLI from the focused build. In `backend.js`, replace the sole occurrence of `old` with `new` from the corresponding entry in `mutants.json`. The archive includes the exact replacement strings, original and modified SHA-256 hashes, commands, expected test and observed failures. Run `node --test --test-reporter=tap <copy>/backend-listing.test.js` on each runtime. The test file stays unchanged throughout.

The tests caught hardening the ninth record after failure without reading its metadata, removing the queued-worker guard, serving waiters in reverse order, releasing twice, overwriting the first error, losing an undefined rejection, omitting sibling drain, sorting ties by ID and admitting nine simultaneous reads. The hardening-only mutation failed the admission count on both runtimes, with nine attempts where eight were expected. This check is separate from the earlier withheld-signal test of the test harness itself.
