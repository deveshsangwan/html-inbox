# Library rendering and search probe

This Linux and Node 24 experiment isolates HTML generation after metadata collection for #91, #106 and #107. Its primary metric is uncompressed UTF-8 body bytes. Row counts and ordered keys check the shape of the output. Use elapsed time and RSS to size further tests. One process per cell gives a fresh high-water mark and a single cold render sample.

Run from the repository root with dependencies installed. Stop on failure and run cells serially.

```sh
set -e
pnpm build
probe=scripts/bench/next/library.cjs
node "$probe" check
for count in 100 1000 10000; do
  for view in viewer hub; do
    for mode in full page; do
      nice -n 10 taskset -c 0,1 node --max-old-space-size=448 "$probe" "$count" "$view" "$mode" 1
      if [ "$count" = 1000 ]; then
        nice -n 10 taskset -c 0,1 node "$probe" "$count" "$view" "$mode" 4
      fi
    done
  done
done
```

## Observations on Node 24.19.0

Each pair gives full output followed by the 50-row projection. The search range uses the three full-corpus queries after the full render only. Elapsed times are rounded to tenths of a millisecond.

| View | Records | Copies | Total bytes | Render ms | Peak RSS KiB | Search ms |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Viewer | 100 | 1 | 71,939 / 37,908 | 19.1 / 21.2 | 57,500 / 59,116 | 0.2–0.3 |
| Hub | 100 | 1 | 80,187 / 42,336 | 23.5 / 22.1 | 60,284 / 59,116 | 0.4–0.6 |
| Viewer | 1,000 | 1 | 684,841 / 37,908 | 30.5 / 20.9 | 63,064 / 60,764 | 0.4–2.1 |
| Hub | 1,000 | 1 | 761,941 / 42,336 | 31.4 / 23.0 | 65,696 / 60,856 | 1.0–2.5 |
| Viewer | 1,000 | 4 | 2,739,364 / 151,632 | 55.7 / 23.7 | 74,324 / 69,704 | 0.6–1.2 |
| Hub | 1,000 | 4 | 3,047,764 / 169,344 | 59.6 / 24.7 | 78,572 / 70,084 | 0.9–1.5 |
| Viewer | 10,000 | 1 | 6,813,843 / 37,908 | 98.7 / 21.4 | 104,716 / 71,412 | 4.4–7.6 |
| Hub | 10,000 | 1 | 7,579,445 / 42,336 | 112.9 / 22.0 | 111,860 / 71,988 | 5.8–22.3 |

At 10,000 records the projection omitted over 99% of body bytes in both views. The first 50 fixture rows are identical across sizes. At 100 records the viewer projection took longer and peaked higher. These single observations justify testing end-to-end paging without establishing a production speedup.

## Measurement boundary

- The fixture provides sorted metadata in memory. A hub splits the total evenly across two inboxes, with four records per timestamp. Both modes use the compiled renderer in UTC without delete controls. The full mode renders every document.
- Page mode scans every source, keeps up to 50 distinct titles per source and merges by descending timestamp, ascending inbox and ascending document ID. It renders 50 group heads. The same title in two inboxes forms two groups. The model counts earlier members of retained groups through the end of each source. A search skips folding and matches across all source rows before taking the first 50.
- The renderer receives just those heads. Its counts and completeness flag describe that input. Earlier-member counts stay in the model. The measured bytes omit global counts, group expansion data and navigation. This is a size estimate for the initial rows, unsuitable as a drop-in response.
- `render_ms` includes selection, rendering and byte counting for all copies. `rss_before_bytes` includes independent arrays for every copy. `rss_after_bytes` includes all retained bodies. Linux `peak_rss_kib` covers process startup through byte counting. Four copies model simultaneous retention using serial synchronous renders. These numbers include runtime allocations and do not establish a safe concurrency cap.
- After capturing RSS, each invocation records three `full_search_ms` values from the production renderer for a single older match outside the first page. That work includes mapping, hub sorting where applicable, scanning, and rendering one result. It excludes metadata reads. The page model must return the same key. No byte or latency result measures network transfer, browser layout, scrolling or time to a usable page.

## Checks and decisions

All 80 hub and 20 static cases passed. The differential corpus compares all ordered keys and first-page keys to the live hub renderer. It covers ties, same-title matches across page boundaries, inbox selection, an unavailable source, short substrings, case, joined fields, origin IDs, status, entities, composed and decomposed Unicode, and the 200 UTF-16 unit limit. Removing the older record from the input checks fresh projection. Static checks filter out origin records and compare matching on decoded search attributes with the single-inbox renderer. No browser, export writer, storage validation or sync suppression code runs here.

1. Keep the existing shared eight read slots. Measure real overlapping requests with stalled reads, disconnects and failures before choosing request and byte budgets. Count pending work and responses still draining. Release capacity on every exit and check that new requests can make progress.
2. Keep CLI and static output complete. For live paging, require sources ordered by the same comparator as the merge. The current ordinary viewer only sorts by timestamp, so settle tie order first. Bind a cursor to source revisions, mount names, filter, query and the final ordered key. Restart explicitly on publication, removal, suppression or availability changes. Preserve unavailable-source warnings and derive deletion authority from the original mount.
3. Exact counts and earlier-title membership still require a scan here. Compare revision-bound summaries with an explicit partial state before promising a bounded first page. Verify Back, focus, previews, new indicators, reader neighbors, deletion and navigation with JavaScript disabled in a separate browser run.
4. Keep substring scanning as the reference until end-to-end search has a target and measured misses. Test any index against this corpus, query-time hub renames, and real deletion and suppression transitions. Require equivalent ordering and freshness before adoption.

## Integrated 1.0 candidate

Run `node scripts/bench/next/library.cjs check` to compare ordered keys across pages with full results for 80 hub filter and query cases and confirm the 20 static cases. All passed on Linux with Node 24.19.0 and 26.15.1. The earlier comparison omitted deletion controls and reported 39,934 bytes for the viewer and 44,702 for the hub. Those sizes understate the live response.

Run `node scripts/bench/next/library.cjs 1000 viewer live 1`, substituting `hub` for `viewer` and `live-full` for `live` to compare. Both modes use the same deletion token length and assert one delete button per visible row. The original `page` projection and `full` baseline still omit controls.

| 1,000 documents with deletion enabled | Complete response | First 50 rows |
| --- | ---: | ---: |
| Viewer | 1,676,359 B | 90,976 B |
| Hub | 1,779,459 B | 97,048 B |

[Both runtimes produced identical byte counts](results/library-with-controls.jsonl). Both pages exceed the proposed 64 KiB target. Metadata was already in memory. One cold render per variant cannot establish a latency gain. Paging still requires a full metadata scan and a hub sort. Keep the default complete view until response size, live browser and source costs are qualified.
