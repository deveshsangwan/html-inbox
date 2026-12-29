# Ordinary reader disconnects

Verify runs this probe in a separate process on each selected Linux Source runtime’s first shard. For a local check, run `pnpm build` and `node scripts/bench/next/body-disconnect.cjs` on Linux in an isolated process. This standalone check temporarily instruments file reads and sets the per-body cap to 1 MiB. It creates two 1 MiB reports in a temporary home. One HTTP client disconnects immediately after the first native read on a selected original, preview or copy request. The probe holds the result of that read until the disconnect reaches the server. Three concurrent requests for the other document must still return the exact original, isolated preview and expected copy with the correct content policies.

On 27 December 2026 all nine cases read one 65,536-byte chunk, stopped with the signal's own reason and closed the file descriptor. Each cell below covers one set of four loopback requests. The timing includes the checks on the completed requests. Peak RSS covers the entire shared client/server process.

| Linux runtime | Content disconnect ms | Preview disconnect ms | Copy disconnect ms | Peak KiB |
| --- | ---: | ---: | ---: | ---: |
| 20.20.2 | 306 | 165 | 146 | 146,156 |
| 24.19.0 | 194 | 168 | 54 | 263,216 |
| 26.15.1 | 199 | 167 | 124 | 276,996 |

This checks cancellation at a controlled boundary. In an uncontrolled race, more reads can finish before the server observes the close. The cap applies to each input body. It does not bound total process memory, concurrent clients or allocations during parsing. Retain buffering until integrity and preview isolation can be guaranteed before releasing any bytes. See #102 and #165 for the existing-file behavior and scope.
