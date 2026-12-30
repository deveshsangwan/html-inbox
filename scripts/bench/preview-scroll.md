# Library preview scrolling

Run the same Chromium workload against two builds. Save the baseline under the repository so its modules can still resolve dependencies. Use the matching checkout's built CLI directory instead if dependency versions changed.

```sh
pnpm build
mkdir -p artifacts/preview-scroll
cp -R packages/cli/dist artifacts/preview-scroll/baseline
# After making changes, rebuild the candidate.
pnpm build
node scripts/bench/preview-scroll.cjs --dist artifacts/preview-scroll/baseline
node scripts/bench/preview-scroll.cjs
```

Add `--plain` to both commands to remove all media. Use `--speed 1200` to test a slower scroll. Install the Playwright Chromium build with `pnpm exec playwright install chromium` if needed. Run several alternating samples serially on an idle machine. Keep the Chromium version, fixture size, scroll speed and viewport the same across builds.

Each invocation publishes 80 synthetic HTML reports to a temporary local backend, starts a loopback hub on a random port and opens a fresh Chromium page. Seven reports in the mixed workload contain a 1280×720 PNG and an opaque payload under a video data URL. The payload exercises transport and removal of blocked media, without testing playback. The page scrolls downward at 2,500 CSS pixels per second after a one-second pause. Chromium emulates 50 Mbps download and 25 ms latency.

The command emits one JSON sample. The first screen contributes to network and CPU load but is excluded from arrival counts.

- `readyOnEntry` counts cards with the viewer's `data-loaded` marker on the first sampled frame in the viewport. This measures when the viewer reveals the iframe. Actual paint can be later.
- `neverShown` counts cards that passed through the viewport without becoming ready. Their blank time ends when they leave. For the last screen, the measurement continues until the visible cards load, with a ten-second timeout.
- `medianBlankMs`, `p95BlankMs` and `afterStopMs` measure the visible delay in milliseconds. Compare `p95FrameGapMs` as well. A slow renderer can produce fewer samples during the scroll.
- `previewRequests` and `previewBytes` cover only preview requests. Bytes are Chromium's encoded transfer counts including headers for completed requests and reported chunks for unfinished requests. Canceled transfers may be undercounted.

This is a diagnostic benchmark. Timings depend on device and system load. There are no timing assertions or real inbox inputs.
