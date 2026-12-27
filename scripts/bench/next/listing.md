# Live library admission (#91)

Allow up to four simultaneous library requests per HTTP listener. Excess requests receive HTTP 503 with `Retry-After: 1` before starting storage work. There is no application queue. This is a proposed 1.0 overload behavior. Four allows a small burst of interactive requests while bounding the number of whole-library results held for slow clients. The optimum depends on the workload.

The backend's existing eight metadata read slots limit outstanding filesystem operations. These new slots count requests, including HEAD, from admission through the last source read and the HTTP response closing. A disconnected client cannot cause replacement work to start while the original reads are still running. Other URLs remain available. A slow source can occupy a slot indefinitely. After rendering, the viewer closes connections that fail to drain the listing within 30 seconds, including any queued requests on that connection. The limit does not cap a single response's byte size, the number of mounted inboxes, socket buffers or memory used by other listeners.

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
