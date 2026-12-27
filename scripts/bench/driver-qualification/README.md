# SQLite driver probe for #103

This experiment exercises a disposable CommonJS package using `node:sqlite`. It does not import the HTML Inbox CLI, change its runtime requirements or accept a real library path.

On POSIX, install the workspace's locked build dependencies first. Run from the repository root with Node 24 and npm on PATH. Pass absolute paths to the proposed 24.19.0 floor and a Node 26 binary.

```sh
node scripts/bench/driver-qualification/run.cjs /path/to/node24 /path/to/node26
```

Use a fresh private temporary directory on the filesystem being evaluated. The runner creates its own subdirectory under the system temporary directory and removes it on return. It runs one child at a time with a 60-second limit per build or package command and a 10-second limit per probe. It uses the host's npm to pack once and install offline for each runtime. Both runtimes must execute the same installed JavaScript bytes. A run using one binary covers only that binary. Check the process exit code and the runtime versions in the output before accepting a pair.

Each output line records the archive SHA-512 digest, ncc and Node versions, SQLite version, FTS5 compile flag and separate DELETE and WAL journal results. The tests require all of the following.

- A read-only SQLite connection rejects writes. Its pinned snapshot stays on revision 1 during a write. WAL allows commit with that reader still active. DELETE reports busy until the reader releases its snapshot. A new read sees revision 2.
- Another connection cannot start an immediate write during the transaction. It can start one after commit. `blockedMs` measures the failed synchronous call with a 75 ms busy timeout. `timerMs` measures elapsed time until a concurrent 1 ms timer gets a turn on the same JavaScript event loop. These single observations demonstrate the effect of synchronous contention. They are not latency percentiles.
- An independent process writes one revision and its pending outbox entry in the same transaction with `synchronous=FULL`. It records the database and sidecar sizes and sends itself SIGKILL before or after commit. A timeout or missing boundary record fails the test. A fresh process checks the same file sizes before reopening, requires a clean integrity check, and verifies that the revision and pending count are either both old (`[1,0]`) or both committed (`[2,1]`) at the corresponding boundary. It must also regain the writer lock.

The fixture uses a writable private directory even for the read-only connection. A read-only SQLite connection alone does not demonstrate a hub can operate without filesystem writes. The interruption checks cover process loss on either side of a commit, not power loss, a crash inside commit, body-file durability or recovery of an actual library. These tests do not settle the integrity policy, compare equivalent JSON and indexed workloads, qualify the production archive, or authorize a library format change.

## Linux results on 27 December 2026

Both binaries passed all three checks for both modes, including all eight interruption cases. The [raw observations](linux-2026-12-27.jsonl) include the full floating-point values, file sizes at the interruption boundaries and archive digest. Each elapsed time below is a single observation rounded to the nearest microsecond.

| Node | SQLite | Journal | Busy call in ms | 1 ms timer fired after |
| --- | --- | --- | ---: | ---: |
| 24.19.0 | 3.53.3 | DELETE | 77.311 | 77.604 ms |
| 24.19.0 | 3.53.3 | WAL | 77.573 | 77.867 ms |
| 26.15.1 | 3.54.1 | DELETE | 78.175 | 78.377 ms |
| 26.15.1 | 3.54.1 | WAL | 77.587 | 77.901 ms |

Both reported FTS5 compiled in. The ncc 0.44.1 package used for both installs had SHA-512 `303b8747f7768e3f27f71fd1493f4bde6a09074e2400f408885ba9478d9588bfafd0e5da796980df8bf82e016f8c701e5831b0fe4bbbda9de393e6d78bdf63f0`.

The 75 ms synchronous busy wait delayed even a 1 ms timer for over 77 ms in every case. Avoid that wait on a viewer or worker event loop with short deadlines. Evaluate an isolated database owner or immediate busy refusal with bounded asynchronous retry before adoption.

After the committed interruption in WAL mode, the main file was still 12,288 bytes alongside a 539,752-byte WAL and a 32,768-byte shared-memory file. In DELETE mode the committed database was 536,576 bytes with no remaining journal. Before commit the interrupted DELETE case needed recovery with a 13,832-byte rollback journal beside a 520,192-byte database. Use a consistent backup procedure and prove restore for each supported mode before considering migration. These observations do not establish safe copying of an open database.
