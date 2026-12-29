# Experiments for the next release

These are local diagnostics. Run one at a time after `pnpm build` from the repository root. Each note gives the command and the limits of its comparisons. The [original observations](results.tar.gz) come from the CLI built at `337f7563` on Linux with Node 24.19.0, restricted to CPUs 0 and 1 at niceness +10. Use a disposable local temporary directory. The scripts construct their own synthetic inputs. They do not take an existing library as an argument.

| Question | Decision from this run |
| --- | --- |
| [Listing, pages and search](library.md) (#91, #106, #107) | Try paging live output before indexing search. Preserve complete static output. Measure admission under actual concurrent HTTP load separately. |
| [Copy and preview](copy.md) (#100, #101) | Repeat HTTP requests benefit from reuse. Measure distinct-copy stalls and browser traffic before retaining user content or starting a worker. |
| [Managed reads and export](export.md) (#96, #109) | Preserve per-body validation and full output replacement. Both cached input and reused output can outlive their authority. |
| [Notification hints and storage ownership](notifications.md) (#111) | Keep polling. Stretching the fallback from 40 to 120 ms can miss a deadline when a hint is lost. The 40 ms hint variant saves no reads on normal completion. |
| [Retention and old readers](retention.md) (#105, #112) | Keep final bodies and enrollment copies. A durable delete can coexist with active readers and outbound work. |

## What would justify indexed storage?

For #103 and #104, compare the same managed operations under the same integrity and durability rules. The render probe starts with metadata already in memory. The export probe measures repeated ledger reads and exercises deletion after enumeration. Neither measures how an indexed writer performs under those checks.

Before changing formats, require an explicit integrity decision, driver qualification, the old-client refusal and recovery tests in #105, and comparable measurements of startup, idle work, due transfers, point reads and export at the proposed supported sizes. The existing JSON store remains the control. No conversion, new protocol, advertised capacity or minimum runtime follows from these samples.

## Verify the original results

The archive preserves all seven original output files. Extract them in an empty directory and check their hashes before inspecting the measurements.

```sh
tmp=$(mktemp -d)
tar -xzf scripts/bench/next/results.tar.gz -C "$tmp"
(cd "$tmp" && sha256sum --check SHA256SUMS)
```
