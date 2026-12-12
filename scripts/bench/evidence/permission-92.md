# Keep path-based permission repair

[Issue #92](https://github.com/deveshsangwan/html-inbox/issues/92) asks whether
the file and directory helpers can skip a redundant `chmod` while preserving
repair and error behavior. **Reject the tested shortcut.** It checked the
earlier `lstat` mode, including special bits (`0o7777`), and skipped the POSIX
`chmod` when that mode already matched. A different object can occupy the path
by the time the helper acts.

The [four characterization tests](../../../packages/cli/src/private-storage.test.ts)
change a private fixture after the real `lstat` and before the helper resumes.

| Change after inspection | Current helper | Tested shortcut |
| --- | --- | --- |
| Remove the file or directory | Rejects with `ENOENT` | Returns success |
| Replace the file with a `0777` file | Repairs to `0600` | Leaves `0777` |
| Replace the directory with a `0777` directory | Repairs to `0700` | Leaves `0777` |

These observations apply to those interleavings. They give no lasting
permission or path-identity guarantee. The replacement assertions use POSIX
mode semantics and are skipped on Windows. Windows ACLs and foreign-owner
`EPERM` behavior were outside the experiment. A descriptor-based design would
need a separate decision about which object to harden after a rename or unlink.

## Evidence and reproduction

On Linux at `39549d75a6ae6ffc2777fad083c851a24bb99119`, Node 20.20.2 and
24.19.0 each passed all four baseline cases and failed all four with the
shortcut, for the reasons above. Only `private-storage.js` changed in the
candidate build. Restoring the source reproduced all 398 baseline build files
byte for byte. The correctness difference ended the experiment before any speed
or syscall measurement. [Integrated comparison receipt](https://github.com/deveshsangwan/html-inbox/blob/f2865f20668429462a8888a175fe866cd922bb1a/scripts/bench/evidence/permission-92/november-24/outcome.json)

To repeat the historical comparison, use a fresh disposable POSIX checkout at
the measured SHA with its frozen dependencies, Node 24.19.0 and pnpm 11.7.0
on PATH. Supply the absolute paths to both Node binaries and a fresh output
directory. The runner temporarily edits the fixture checkout's source and
rebuilds its dist directory. Keep concurrent builds and Git writes out of that
checkout. [Pinned runner and operating limits](https://github.com/deveshsangwan/html-inbox/blob/39549d75a6ae6ffc2777fad083c851a24bb99119/scripts/bench/permissions.py)

```sh
python3 scripts/bench/permissions.py --out "$OUT" --node20 "$NODE20" --node24 "$NODE24"
```

The archive preserves the full report, earlier comparisons, review dispositions,
interrupted runs and restoration checks. The November 24 archive also contains
the failed offline-install attempt and the successful no-install run with its
raw TAP, commands and fingerprints. [Historical report](https://github.com/deveshsangwan/html-inbox/blob/f2865f20668429462a8888a175fe866cd922bb1a/scripts/bench/evidence/permission-92.md) · [Raw evidence](https://github.com/deveshsangwan/html-inbox/tree/f2865f20668429462a8888a175fe866cd922bb1a/scripts/bench/evidence/permission-92)
