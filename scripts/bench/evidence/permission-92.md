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

Issue #92 requires preserving path replacement and error behavior. These cases
pin what the helpers observe at a specific point. A change after `chmod` can
still undo the repair. In [listing](../../../packages/cli/src/backend.ts),
losing the directory's `ENOENT` can turn a silent missing document into an
incomplete-document warning when the subsequent file checks fail.

Ownership can change the result even with a stable path. If a caller can
inspect a foreign-owned private file and `chmod` would reject with `EPERM`,
the mode-only shortcut deterministically hides that error. This follows from
the skipped call. We did not run a foreign-owner experiment.

The POSIX replacement tests skip Windows, where `chmod` does not enforce
owner-only ACLs. Carry the tests forward while the path contract applies.
Descriptor-based hardening needs separate review of which object to change
after a rename or unlink.

## Evidence and reproduction

On Linux at `39549d75a6ae6ffc2777fad083c851a24bb99119`, Node 20.20.2 and
24.19.0 each passed all four baseline cases and failed all four with the
shortcut, for the reasons above. Only `private-storage.js` changed in the
candidate build. Restoring the source reproduced all 398 baseline build files
byte for byte. The observed behavior ruled out this shortcut before timing
or counting calls. [November receipt](https://github.com/deveshsangwan/html-inbox/blob/f2865f20668429462a8888a175fe866cd922bb1a/scripts/bench/evidence/permission-92/november-24/outcome.json)

After the tests began sharing fixture setup, the December 12 comparison at
`9214c98e49d940ccd260f64de032e29a90ebea65` reproduced all four outcomes on
both runtimes and restored all 398 files. [December TAP, candidate diff and verification](https://github.com/deveshsangwan/html-inbox/tree/4972b23f82282700b5836fef06810a2a5388a9f2/scripts/bench/evidence/permission-92/december-12)

To repeat the November comparison, use a fresh disposable POSIX checkout at
`39549d7` with its frozen dependencies, Node 24.19.0 and pnpm 11.7.0
on PATH. Supply the absolute paths to both Node binaries and a fresh output
directory. The runner temporarily edits the fixture checkout's source and
rebuilds its dist directory. Keep concurrent builds and Git writes out of that
checkout. [Pinned runner and operating limits](https://github.com/deveshsangwan/html-inbox/blob/39549d75a6ae6ffc2777fad083c851a24bb99119/scripts/bench/permissions.py)

```sh
python3 scripts/bench/permissions.py --out "$OUT" --node20 "$NODE20" --node24 "$NODE24"
```

The November offline install lacked an NCC tarball. The successful runs used
private copies of installed dependencies with a matching lockfile. pnpm warned
about the relocated workspace. The archive includes both attempts, earlier
reviews and raw evidence. Preserve the archive commits in the ancestry of
each integration merge so these links remain usable. [Historical report](https://github.com/deveshsangwan/html-inbox/blob/f2865f20668429462a8888a175fe866cd922bb1a/scripts/bench/evidence/permission-92.md) · [Raw evidence](https://github.com/deveshsangwan/html-inbox/tree/f2865f20668429462a8888a175fe866cd922bb1a/scripts/bench/evidence/permission-92)
