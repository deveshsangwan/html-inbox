# Test audit, 26 December 2026

The baseline was `6220c8e9`. I reviewed PR activity from 26 November 19:12 UTC through 26 December 19:12 UTC, including superseded commits. The sample covers 295 GitHub Actions runs, 300 attempts and all 147 failed job logs. A failing aggregate Verify job counts only once with its underlying failures.

## What went wrong

Of 224 Verify runs, 19 were cancelled and 38 skipped. **55 of 167 completed first attempts failed (32.9%).** Four passed on a same-commit rerun (2.4% of first attempts). Another rerun repeated the original failure. Only five runs were retried, so the rerun count alone misses much of the noise.

The table groups first attempts by the strongest evidence available. **20 of 167 (12.0%)** appear to be test or infrastructure noise, including two successful retries. Fourteen failures point to product defects and 21 remain uncertain. This estimate includes failures traced to incorrect fixtures and missed timing assumptions. A timeout alone does not establish a flake. Runs with a demonstrated defect take precedence over other failures in the same run. Resource report had one separate [artifact download failure](https://github.com/deveshsangwan/html-inbox/actions/runs/48966873593) in 71 runs.

| Classification | Evidence | Verify run IDs |
| --- | --- | --- |
| Caught | Export manifest, lost place, npm verification timer, Windows rename, hub history or release syntax | [51959669172](https://github.com/deveshsangwan/html-inbox/actions/runs/51959669172), [51332440181](https://github.com/deveshsangwan/html-inbox/actions/runs/51332440181), [51328735780](https://github.com/deveshsangwan/html-inbox/actions/runs/51328735780), [49604054009](https://github.com/deveshsangwan/html-inbox/actions/runs/49604054009), [48981636090](https://github.com/deveshsangwan/html-inbox/actions/runs/48981636090), [48971184815](https://github.com/deveshsangwan/html-inbox/actions/runs/48971184815), [48967074563](https://github.com/deveshsangwan/html-inbox/actions/runs/48967074563), [48966873608](https://github.com/deveshsangwan/html-inbox/actions/runs/48966873608), [48962947471](https://github.com/deveshsangwan/html-inbox/actions/runs/48962947471) |
| Noise | Offer fault missed or queue deadline exceeded, then passed on the same SHA | [51303056989](https://github.com/deveshsangwan/html-inbox/actions/runs/51303056989), [48963616906](https://github.com/deveshsangwan/html-inbox/actions/runs/48963616906) |
| Noise | Checked the stale list before refresh | [51383662677](https://github.com/deveshsangwan/html-inbox/actions/runs/51383662677) |
| Caught | Scroll timeout after deleting a document, including two successful retries | [51616244355](https://github.com/deveshsangwan/html-inbox/actions/runs/51616244355), [51961653616](https://github.com/deveshsangwan/html-inbox/actions/runs/51961653616), [51954534055](https://github.com/deveshsangwan/html-inbox/actions/runs/51954534055), [51953779619](https://github.com/deveshsangwan/html-inbox/actions/runs/51953779619), [51927896642](https://github.com/deveshsangwan/html-inbox/actions/runs/51927896642) |
| Noise | Wrong fixture device number or registry response and home | [51328829429](https://github.com/deveshsangwan/html-inbox/actions/runs/51328829429), [48972822506](https://github.com/deveshsangwan/html-inbox/actions/runs/48972822506) |
| Noise | Reader queried before navigation settled | [48983518615](https://github.com/deveshsangwan/html-inbox/actions/runs/48983518615), [48982854834](https://github.com/deveshsangwan/html-inbox/actions/runs/48982854834) |
| Noise | Worker fixture relied on wall-clock backoff during restart | [49605437589](https://github.com/deveshsangwan/html-inbox/actions/runs/49605437589), [48981180731](https://github.com/deveshsangwan/html-inbox/actions/runs/48981180731), [48975792328](https://github.com/deveshsangwan/html-inbox/actions/runs/48975792328), [48972973443](https://github.com/deveshsangwan/html-inbox/actions/runs/48972973443) |
| Noise | Missed setup hold, mutation seam or remaining-time margin | [48993438819](https://github.com/deveshsangwan/html-inbox/actions/runs/48993438819), [48976812122](https://github.com/deveshsangwan/html-inbox/actions/runs/48976812122), [48968596041](https://github.com/deveshsangwan/html-inbox/actions/runs/48968596041), [48961735013](https://github.com/deveshsangwan/html-inbox/actions/runs/48961735013), [48960402894](https://github.com/deveshsangwan/html-inbox/actions/runs/48960402894) |
| Noise | Injected fault or hold not reached, including one Windows browser buffer exhaustion | [48969806154](https://github.com/deveshsangwan/html-inbox/actions/runs/48969806154), [48968607520](https://github.com/deveshsangwan/html-inbox/actions/runs/48968607520), [48958616441](https://github.com/deveshsangwan/html-inbox/actions/runs/48958616441) |
| Noise | DNS resolution for nodejs.org failed | [48963462937](https://github.com/deveshsangwan/html-inbox/actions/runs/48963462937) |
| Unclear | Insufficient evidence to separate product races from harness failures | [51973285230](https://github.com/deveshsangwan/html-inbox/actions/runs/51973285230), [51960670433](https://github.com/deveshsangwan/html-inbox/actions/runs/51960670433), [51384827720](https://github.com/deveshsangwan/html-inbox/actions/runs/51384827720), [49119350951](https://github.com/deveshsangwan/html-inbox/actions/runs/49119350951), [49017562003](https://github.com/deveshsangwan/html-inbox/actions/runs/49017562003), [48995580533](https://github.com/deveshsangwan/html-inbox/actions/runs/48995580533), [48992332108](https://github.com/deveshsangwan/html-inbox/actions/runs/48992332108), [48990777467](https://github.com/deveshsangwan/html-inbox/actions/runs/48990777467), [48990653357](https://github.com/deveshsangwan/html-inbox/actions/runs/48990653357), [48985176337](https://github.com/deveshsangwan/html-inbox/actions/runs/48985176337), [48981767813](https://github.com/deveshsangwan/html-inbox/actions/runs/48981767813), [48980212799](https://github.com/deveshsangwan/html-inbox/actions/runs/48980212799), [48977521126](https://github.com/deveshsangwan/html-inbox/actions/runs/48977521126), [48973022889](https://github.com/deveshsangwan/html-inbox/actions/runs/48973022889), [48972046473](https://github.com/deveshsangwan/html-inbox/actions/runs/48972046473), [48971840610](https://github.com/deveshsangwan/html-inbox/actions/runs/48971840610), [48970699286](https://github.com/deveshsangwan/html-inbox/actions/runs/48970699286), [48967453806](https://github.com/deveshsangwan/html-inbox/actions/runs/48967453806), [48960476564](https://github.com/deveshsangwan/html-inbox/actions/runs/48960476564), [48959502390](https://github.com/deveshsangwan/html-inbox/actions/runs/48959502390), [48958778082](https://github.com/deveshsangwan/html-inbox/actions/runs/48958778082) |

Five macOS first attempts timed out waiting for a saved scroll position. [PR #151](https://github.com/deveshsangwan/html-inbox/pull/151) reproduced the timeout by delaying font readiness and fixed it in `45984753`. A separate local test also reproduced the app taking control without a surviving anchor after a cached reload. The five runs have the same failure signature, though the individual logs cannot establish which navigation path ran. The earlier Linux failure checked the deleted row before refresh and was addressed in `e48d5c9d`.

## What changed after the failures

These are 20 historical first attempts. A run can have several failing jobs. Each appears once below, grouped by the main symptom. The changes address specific risks. A new failure rate needs a fresh sample of PRs.

| First attempts | Symptom | Prevention |
| ---: | --- | --- |
| 5 | Queue and restart timing, including a passing rerun | `758f994b` holds the fixture clock still during backoff and isolates setup from the deadline under test. The worker must still respect the persisted retry time. |
| 3 | Browser checked a stale list or unfinished navigation | `e48d5c9d` waits for the deleted row to detach. `8d97237d` waits for the library URL and search control. |
| 2 | Wrong device number or inconsistent registry fixtures | `3e5e8620` uses the actual device number. `14288dd0` isolates the consumer home and routes registry replies by path. |
| 4 | CLI hold missing or too little time left at an arbitrary checkpoint | The IPC holds and longer setup budget from `0179618d` and `758f994b` remain. The tests now timestamp cancellation and socket closure against the earlier of the request and pass deadlines. Slow cleanup cannot turn an on-time cancellation into a failure. |
| 1 | Shutdown started before the intended mutation | `758f994b` separates setup from the short shutdown budget. Successful drain remains covered for each operation and the body case exercises timeout. |
| 1 | The repair test sometimes failed before the offer reached the proxy | Drop the completed offer response once, check the fault hit and verify that polling leaves the blocked record unchanged. |
| 3 | A malformed identity reply never reached the client | Use the production attempt budget, count a fault only after reading the upstream reply and check the specific rejection for all nine inputs. One run also exhausted Windows socket buffers. [A rerun with two concurrent suites](https://github.com/deveshsangwan/html-inbox/actions/runs/52038452350/job/160917654636) hit the same error, so Windows CI now runs browser files serially. |
| 1 | Both runtime download hosts failed DNS resolution | Verify warns and makes one more setup attempt with the same pinned action and Node version. A second failure stops the job. No test gets a retry. |

A separate run in the uncertain group, [51960670433](https://github.com/deveshsangwan/html-inbox/actions/runs/51960670433), failed both a clock-skew check and a crash recovery check. Both symptoms can be induced with delayed I/O. Keep clock skew on a serial runner and use controlled clocks for lease expiry. The crash test now checks the exact storage event and fails early if the sender finishes before it.

## Good tests

The following checks have concrete failure evidence. The first group comes from PR logs, including failures on branches that did not introduce the underlying bug. The second comes from local agent work. The local search covered 354 project threads, including archived and delegated work. It used captured test output and follow-up fixes. It cannot see unrecorded shell runs, and some command output was truncated. A red test during development counts here when the fix addresses the behavior it demonstrated.

| PR evidence | Behavior worth preserving | Fix |
| --- | --- | --- |
| #120 and two other Windows jobs | Independent public deleters racing to rename one document hit EPERM | `83af5130` |
| #81 | Hub history restored the wrong selection after a dropdown change | `e237c229` |
| #136 | Returning to a searched library moved the opened row about 51 px | `805f186a` |
| #132 | A stalled registry response exhausted the entire retry budget on Node 20 | `daa853a8` |
| #151 and four other PR runs | A missing row must leave scroll restoration to the browser on both fresh and cached returns | `1e59ccb5`, `45984753` |
| #153 | The real export smoke found an unexpected file in the benchmark manifest | `583611be` |

| Local failure evidence | Fix or regression coverage |
| --- | --- |
| Opening and deleting from a managed inbox after its disk number changes | `4d1161d9` |
| Deletion lock errors across IPC, secondary failures and precise Windows file identity | `462af1b9`, `5382b473`, `cf62cb65`, `52972090` |
| A failed listing admitting more reads or returning before sibling operations finish | `110cb7fb`, `a5e2148d`, `973c1182` |
| Scoped reader data retained after close and ledger bytes mutable through adjacent buffers | `a2059340`, `332b90ce` |
| Periodic repair starved by busy peers, lost deferred turns and expiry during admission | `61e8e920`, `2b15a899`, `d086d1af`, `7a23b9a3` |
| Search history, keyboard focus and deletion cancellation after layout changes | `69c3c94b`, `7ef10cb7` |
| Pending browser and viewer startup outliving fixture cleanup | `8b27e42b`, `602ac15c` |
| Site builds accepting ambiguous closing head tags | `3ef5ea8f` |

## Decisions

Nine independent reviews covered all 138 test files. Decisions below also account for tests that only run with special fixtures. The merged base (`b250d7ce`) added 15 cases to the initial 2,096. Of those 2,111 cases, 1,876 were marked keep, 40 were marked trim and 195 were removed. One new scroll regression brings the total to 1,917. All 66 existing cases flagged as good tests remain, including two with revised assertions.

**Keep** the good tests above and the other distinct behavior checks. Examples include both fault and successful recovery paths, explicit platform differences, authorization boundaries, real CLI lifecycle tests and the two directions of a truncated sync transfer.

**Trim** shell resolution to one check per accepted minor and representative malformed version, plus separate argument, environment, probe reuse and fallback checks. Keep one check of the generated capability format. Use the catalog and enrollment APIs to create disposable peers while retaining actual CLI commands for worker operations. Keep the delayed-font regression from #151. Also check fresh and cached returns after deletion by observing whether the app takes over scroll restoration. The cached test failed before the reload fix. The fresh test failed when `openedRow &&` was removed from the compiled history handler. Both pass with the guards in place.

Exercise each storage fault boundary once where error codes use identical cleanup paths. Keep EIO in acquisition and commit tests, ENOSPC in file and directory sync failures, and mixed failures for error reporting. Verify session counts immediately after multiroute push and pull. Keep timeout coverage for the shared shutdown path alongside successful drain checks for each operation.

**Delete** assertions on removed analytics controls, Node's path and built-in test sharding behavior, repeated export and metadata cases, duplicate runtime type guards and tests that vary only a proxy label. Remove tests where startup or the retry tick could deliver the work before the claimed trigger. Keep isolated clock changes, periodic reconciliation, the optional historical CLI compatibility test and real restart checks. Test shared clipboard and dialog behavior once, retaining delivery, focus and isolation coverage in both the local and static readers.

## Timing method

Run the stages of `pnpm verify` in order, recording elapsed time per stage and continuing after failures. Then run `pnpm test:bench` and the managed retention check. Run the opt-in systemd and registry smoke checks alongside the browser stage. Report the median across complete runs on Linux with four CPUs and Node 24.19.0. Ten full baseline runs passed. One interrupted invocation and three attempts affected by a full temporary filesystem were replaced. The last three used a separate memory-backed temporary directory.

For hosted wall time, measure from workflow creation to the last job completion, including queue time. Compare complete first attempts with all Source, Browser and Skills jobs. Among 30 comparable baseline runs with the general shard, the median was 358.5 seconds overall and 366 seconds for the 24 passing first attempts. The longest job was macOS general 15 times and Linux serial sync 15 times. Focused checks, skipped or cancelled runs and time between attempts are excluded from this comparison.
