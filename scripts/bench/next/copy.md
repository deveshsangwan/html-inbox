# Viewer copy and preview probe for #100 and #101

Run from the repository root with workspace dependencies installed and Node 24.
Build once, then run the probe alone. Use the same compiled files for a Node 20
comparison if needed. Keep stdout as JSON Lines and check the exit status and
final cleanup record.

```sh
pnpm build
node --expose-gc scripts/bench/next/copy.cjs > /tmp/copy.jsonl
```

The primary reuse measures are avoided large parses and latency for requests
two and three in `repeat`. For responsiveness compare the worst observed
`/health` and 128-byte copy times against `idle`, alongside maximum event-loop
delay. Three bursts give a small diagnostic sample. Do not infer population
percentiles or claim a release improvement from one run.

## Workload

A separate client drives two successive fresh loopback hub processes, baseline
first. Each serves an ordinary read-only source in its own temporary home.
Warmup reads health, small copy and original content. Each row starts with an
empty cache and three sequential bursts. Each burst launches its large reads
together, then schedules one health and one small copy probe after 1, 3 or 5 ms
respectively. A fast request may finish before the probes arrive.

| Scenario | Large reads in each burst |
| --- | --- |
| idle | None |
| repeat | One copy of the same document across bursts |
| same-pair | Two copies of one new document per burst |
| distinct | Copies of two different new documents per burst |
| preview-repeat | One preview of the same document across bursts |
| preview-scan | Previews of two different new documents per burst |
| mixed | One new copy and one different new preview per burst |

Each large source is 256 KiB. Per viewer the client issues 30 timed large reads,
one original read and three further large copy checks. At most 512 KiB of large
input plus 128 bytes of small input are requested concurrently. This bounds
offered work. There is no added work queue. Parser allocations and HTTP buffers
are additional. Fetch times out after 10 seconds and each viewer has a 60-second
deadline. The probe waits for viewer exit and verifies home removal.

## Reading the records

- `large`, `health` and `small` contain elapsed milliseconds through body receipt
  in burst order. Within a mixed pair, copy comes first. `maxHealthMs` and
  `maxSmallMs` give observed maxima.
- `extractMs` and `previewMs` time synchronous large transforms in execution
  order. Each `hits` count represents an avoided extraction. `maxDelayMs`
  samples the viewer event loop at 1 ms resolution. `cpuMs` includes viewer
  user and system CPU across the row.
- `before`, `after` and `afterGC` are viewer memory snapshots in bytes. Forced GC
  runs before and after measurement. `peakRssKiB` is the viewer process lifetime
  high-water mark through the row. The client is excluded. `cachedBytes` counts
  retained serialized payload bytes only.

## Boundaries

The disposable reuse variant wraps compiled copy extraction after the regular
identity, visibility and body reads. Only 256 KiB inputs qualify. The single
entry holds at most 256 KiB of JSON keyed by the fresh body digest, extractor
function digest and both byte limits. Hits still decode and serialize JSON.
Concurrent identical reads can hit because extraction runs synchronously.
Preview stays unchanged. The probe checks response digests against unwrapped
functions, CSP and no-store headers, then checks a same-size edit, a lower
extraction limit and removal.

The browser dialog can reuse its own payload without HTTP. This probe measures
new requests and approximates scrolling with preview fetches. It does not test
frame lifecycle, managed suppression, cancellation, worker execution or reuse
across CLI exports. A production decision still needs those applicable checks,
representative request frequencies and longer independent runs.

## 27 December 2026 observation

The run on `337f7563` used Linux, Node 24.19.0, niceness +10 and CPUs 0 and 1.
The equivalent invocation after building is below. The 14 measurement records
in `copy.jsonl` were followed by successful cleanup. All response checks passed.

```sh
nice -n 10 taskset -c 0,1 node --expose-gc scripts/bench/next/copy.cjs > /tmp/copy.jsonl
```

Each pair shows baseline then reuse, in milliseconds. CPU is a total. The other
columns are maxima across three bursts.

| Scenario | Health | Small copy | Loop delay | CPU |
| --- | ---: | ---: | ---: | ---: |
| idle | 5.9 / 3.6 | 10.6 / 12.9 | 4.7 / 4.5 | 15.5 / 27.3 |
| repeat | 60.2 / 3.2 | 107.7 / 107.0 | 100.0 / 101.6 | 357.6 / 201.0 |
| same-pair | 115.2 / 41.2 | 146.4 / 42.2 | 89.1 / 114.6 | 530.2 / 368.5 |
| distinct | 93.3 / 112.2 | 141.8 / 154.2 | 81.5 / 98.4 | 483.7 / 499.8 |
| preview-repeat | 2.5 / 2.7 | 8.0 / 11.8 | 1.9 / 6.6 | 19.6 / 19.9 |
| preview-scan | 4.6 / 5.0 | 11.7 / 9.9 | 11.6 / 3.7 | 37.2 / 33.4 |
| mixed | 2.2 / 2.2 | 95.1 / 108.8 | 84.0 / 89.2 | 340.3 / 354.0 |

The first repeat request took 108.9 / 106.8 ms. The next two took 61.4 / 6.0
and 55.1 / 5.5 ms, about 90% lower on hits. Reuse avoided two of three parses
in `repeat` and three of six in `same-pair`. The retained JSON was 187,246 bytes,
matching the difference in post-GC ArrayBuffer bytes for `repeat`. Lifetime peak
viewer RSS reached 205,828 / 179,148 KiB. Fixed ordering and different GC
histories prevent attributing the RSS difference to reuse.

Distinct copies had zero hits and used 16.1 ms more CPU with reuse (+3.3%).
Baseline synchronous extraction took 32.7–98.3 ms per large document across
scenarios. Preview creation took 0.2–1.6 ms. The mixed health probes sometimes
missed stalls that the small copy and loop timer captured.

Keep reuse experimental until repeated HTTP traffic justifies retaining the
payload. Prioritize a bounded off-thread copy comparison for first requests.
These samples provide little reason to move preview creation off-thread.
