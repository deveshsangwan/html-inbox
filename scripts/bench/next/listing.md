# Live library admission (#91)

Allow up to four simultaneous library requests per HTTP listener. Excess requests receive HTTP 503 with `Retry-After: 1` before starting storage work. There is no application queue. This is a proposed 1.0 overload behavior. Four allows a small burst of interactive requests while bounding the number of whole-library results held for slow clients. The optimum depends on the workload.

GET and HEAD share the same four slots. A request keeps its slot until its source reads settle or time out and the rendered response closes. Health checks and document requests bypass this limit.

The listener allows 60 seconds in total for preferences and listing reads, including slow sources that are still making progress. On timeout, the viewer returns HTTP 503 with `Retry-After: 1`. The hub marks unfinished mounts unavailable and renders results from the remaining mounts. A disconnect or timeout signals local readers to stop starting new metadata reads. Native operations may remain blocked. Every unfinished read continues to count against a separate limit of four reads per source per listener until it settles. If all four stay blocked, the viewer immediately returns 503 on retries and the hub skips that source. Recovery requires a read to settle. The ordinary backend also shares eight metadata read permits across instances.

The listener checks for outbound progress every 30 seconds while a page drains. It closes the connection, including queued requests, after a full interval without an increase in bytes written. Incoming requests cannot reset the check. Large pages submit one 8 KiB chunk at a time so completion of one write allows the next to start. A slow connection can continue across many checks, although a write that stalls for a full interval can still time out. Progress is measured across the connection, including earlier responses in a pipeline.

The limits do not cap page size, socket buffers, the number of mounts or memory used by other listeners. A hub can still have up to four outstanding reads per mounted source. The measurements below predate the timeout and chunking changes.

## Reproduce

Build #165 at `62ca9e24` and this branch separately. Copy the probe into the same relative path on #165. Run the following commands from the repository root on each build, using `limited` for this branch and `original` for #165.

```sh
pnpm build
node scripts/bench/next/listing.cjs viewer limited
node scripts/bench/next/listing.cjs hub limited
```

Each process issues eight simultaneous loopback requests. Synthetic sources clone metadata for 1,000 rows, split evenly between two mounts for the hub. They stall until all eight requests arrive. Each success must include every expected key in order. A final request after the burst must succeed. One process contains both the HTTP server and the client that buffers and checks the returned HTML.

## Linux, Node 24.19.0

One process per run with affinity to CPUs 0 and 1 and niceness +10. See the [individual responses](results/).

| Server | Build | Source starts | HTTP 200 | HTTP 503 | First complete 200, ms | Process peak RSS, KiB |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Viewer | #165 | 8 | 8 | 0 | 124.7 | 109252 |
| Viewer | Limited | 4 | 4 | 4 | 84.9 | 103564 |
| Hub | #165 | 16 | 8 | 0 | 132.4 | 115152 |
| Hub | Limited | 8 | 4 | 4 | 92.5 | 107084 |

The limited server completed half as many full requests during the burst. These samples demonstrate admission and completeness. They cannot establish a throughput increase, a memory ceiling or a browser's first usable page. Remaining work includes a retained-byte budget, real storage and browser measurements, and testing separately with many mounts. CLI output and static export bypass this admission policy.
