# Older clients and the managed format barrier

This experiment for [#105](https://github.com/deveshsangwan/html-inbox/issues/105) checks how released CLIs handle a disposable home selected directly by `HTML_INBOX_HOME`. Run it on POSIX. Use trusted extracted CLI bundles from integrity-checked archives. The first argument after the script is the 0.7.x CLI that constructs the fixture. All subsequent arguments are clients to measure. For example, with each archive extracted under a versioned directory in `$archives`:

```sh
node --test scripts/compat/legacy-refusal.test.mjs
node scripts/compat/legacy-refusal.mjs \
  "$archives/0.7.3/package/bundle/index.js" \
  "$archives/0.2.2/package/bundle/index.js" \
  "$archives/0.5.0/package/bundle/index.js" \
  "$archives/0.6.2/package/bundle/index.js" \
  "$archives/0.7.1/package/bundle/index.js" \
  "$archives/0.7.3/package/bundle/index.js" \
  "$archives/0.7.4/package/bundle/index.js" > observations.json
node scripts/compat/check-refusal.mjs observations.json
```

The program creates a private temporary directory, writes a single ordinary report, enrolls it with the seed CLI and checks its ID. Each operation starts from a fresh copy of the fixture contents **inside the same home directory**, preserving the path and inode in the managed ownership anchor. Probe commands use an empty catalog separate from the seed catalog. They run one at a time and do not start viewers, hubs or resident workers.

## Reading the report

- `ordinary` checks that each client can list the report, write preferences and delete the document. `managed` checks the same operations on the enrolled library for 0.6.2 and 0.7.x clients. Failed positive controls, signals, timeouts or unexpected result shapes stop the run.
- `missing-ledger`, `unknown-schema` (schema 999), `truncated-ledger`, `interrupted-enrollment` (phase changed to enrolling), `unknown-barrier` (synthetic v3 text) and `missing-barrier` change one condition in the enrolled fixture. `both-missing` removes the ledger and the documents barrier while leaving the remaining managed artifacts. `ordinary-over-unknown` places an ordinary report tree at the barrier path alongside an unknown ledger. These are constructed states, not crashes injected into a migrating process.
- `listed`, `empty`, `saved` and `deleted` denote what the client reported on success. An `error` includes an excerpt from stderr. Verify the actual diagnostic before treating an error as evidence of format rejection.
- `changed` includes paths added, removed, replaced or changed in file bytes, mode or link count inside the library. `touched` reports other paths where mtime or ctime changed. Neither captures all transient activity. A failing command may still change files. An empty list is a misleading success when the seeded report should still exist.

Exit zero from the probe means the experiment completed. The separate checker requires all six versions. It verifies the healthy controls, the four managed-capable clients’ refusals and the legacy outcomes in the table, including changes to `preferences.json`. Review the observations before approving any barrier. A legacy writer that can mutate the proposed layout or return an empty library rules out using that layout as the only protection. Catalog-selected clients, skills, publish, viewers, hubs, resident workers, real crash recovery and backup restoration still require independent coverage before a format migration.

## Linux results on 27 December 2026

The checker accepts new JSON reports and gzip-compressed copies of the original bytes. The [raw reports](results/) and [archive hashes](results/archives.sha512) identify this historical run. Verify the archives from the directory containing the version folders with `sha512sum -c /path/to/archives.sha512`. Replay each report with `node scripts/compat/check-refusal.mjs scripts/compat/results/probe-24.19.0.json.gz`, substituting the matching runtime filename.

The matrix used the public npm archives through 0.7.3 and the #161 candidate at 337f7563. Node 20.20.2, 24.19.0 and 26.15.1 each ran all six executables against ten layouts with three operations per layout. Each run used 0.7.3 to enroll the library. The seven observer and checker tests available at the time passed on each runtime. A preliminary setup failed the healthy managed control because directory copies had lost their private modes. All results below use explicit mode preservation and the original home inode.

| Layout | 0.2.2 and 0.5.0 | 0.6.2, 0.7.1, 0.7.3 and candidate 0.7.4 |
| --- | --- | --- |
| Ordinary | Listed the report, saved preferences, deleted the report | Same |
| Healthy managed | List and delete failed with the barrier present. Preferences were saved | Listed the report, saved preferences, deleted the report |
| Missing, unknown or truncated ledger, interrupted enrollment or unknown barrier | List and delete failed. Preferences were saved | All commands failed without observed library changes |
| Missing barrier, with or without the ledger | Listed an empty library and created ordinary directories. Preferences were saved. Even the failed deletion created directories | All commands failed without observed library changes |
| Ordinary documents beside an unknown ledger | Listed, saved preferences and deleted the report | All commands failed without observed library changes |

The 288 negative cases for the four managed-capable clients showed no changed or touched paths. These results concern this specific selection and three commands. A refusal may be a filesystem or parse error. No single error string establishes that an old client understands a new format.

## Runtime floor experiment

Run the following command from the repository root on Linux with the extracted candidate package and three trusted Node executables.

```sh
node scripts/compat/probe-runtime.mjs "$archives/0.7.4/package" /path/to/node20 /path/to/node24.19.0 /path/to/node26
```

The probe inserts a candidate guard and a marker immediately after the shebang in a disposable copy of the packed CLI. The original stays unchanged. It checks eight version strings and eight real invocations on Node 20 including the internal helper arguments, before any bundled code can run. The marker must appear on the two supported runtimes. These invocations check ordering at the shared entry point only. They do not establish that the proposed guard ships in the executable or test a live IPC exchange.

The unchanged 0.7.4 candidate separately passed the 0.7.3 upgrade and installed-package smoke on Node 26.15.1 with npm 11.17.0, including both installed skill resolvers, ordinary and managed reports, static export replacement, simulated Tailscale and worker lifecycle. This is compatibility evidence for the patch, not qualification of an activated 1.0 binary.

On Linux the prototype passed all eight simulated versions and refused all eight entry checks on Node 20.20.2. Both Node 24.19.0 and 26.15.1 reached the marker and printed the expected version.
