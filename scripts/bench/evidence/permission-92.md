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

Issue #92 requires preserving path replacement and error behavior. These
tests characterize one interval. A later change can undo the repair. The
tests do not cover symlink swaps. Path-based `chmod` can follow a symlink
inserted after inspection. The shortcut skips that call if the original
mode matched.

During [listing](https://github.com/deveshsangwan/html-inbox/blob/74a843d6425ab50fd95ad926fd9a3d318946ce82/packages/cli/src/backend.ts#L267-L298),
losing the directory's `ENOENT` can turn a silent missing document into an
incomplete-document warning when the subsequent file checks fail.

Ownership can change the result even with a stable path. If a caller can
inspect a foreign-owned private file and `chmod` would reject with `EPERM`,
the mode-only shortcut deterministically hides that error. This follows from
the skipped call. We did not run a foreign-owner experiment.

The POSIX replacement tests skip Windows, where `chmod` does not enforce
owner-only ACLs. Carry the tests forward while the path contract applies.
Neither 0.7.x nor 1.x gets this shortcut. Changing the contract would require
separate approval and a measured benefit. Descriptor-based hardening also
needs a decision about which object to change after a rename or unlink.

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

Run from the root of a clean disposable Linux checkout with full history
and matching dependencies already installed. Put Python 3.11 or
later, Node 24.19.0 and pnpm 11.7.0 on PATH. Set `NODE20` and `NODE24` to
the absolute paths of the two Node versions above. The [pinned runner](https://github.com/deveshsangwan/html-inbox/blob/39549d75a6ae6ffc2777fad083c851a24bb99119/scripts/bench/permissions.py)
temporarily edits the source and replaces `packages/cli/dist`. Keep other
builds and Git writes out of that checkout. Discard it after a timeout.

The runner refuses any change to `private-storage.ts` since `39549d7`, even
formatting. The final digest covers every compiled file, including tests.
Compare it only with the [receipt for the same commit](https://github.com/deveshsangwan/html-inbox/pull/118).

```sh
set -eu
scratch=$(mktemp -d)
git show 39549d75a6ae6ffc2777fad083c851a24bb99119:scripts/bench/permissions.py > "$scratch/permissions.py"
python3 - "$scratch" "$NODE20" "$NODE24" <<'PY'
from pathlib import Path
import runpy
import sys

out = Path(sys.argv[1])
compare = runpy.run_path(str(out / "permissions.py"))["compare"]
compare(Path.cwd(), out / "comparison", sys.argv[2], sys.argv[3])
PY
git show f2865f20668429462a8888a175fe866cd922bb1a:scripts/bench/evidence/permission-92/november-24/qualification.tar.gz |
  tar -xzOf - comparison-39549d7-astra/verify.py > "$scratch/verify.py"
python3 "$scratch/verify.py" "$scratch"
sha256sum "$scratch/comparison/fingerprints.json"
```

After verifying the lockfile, workspace and compiler, we used private
dependency copies with `pnpm_config_verify_deps_before_run=warn`. pnpm
reported "Your node_modules are out of sync with your lockfile. The workspace
structure has changed since last install". The archive includes the failed
offline install.

Preserve both archive commits in every integration merge. Verify each with
`git merge-base --is-ancestor <commit> HEAD` using `f2865f2` and `4972b23`.
[Historical report](https://github.com/deveshsangwan/html-inbox/blob/f2865f20668429462a8888a175fe866cd922bb1a/scripts/bench/evidence/permission-92.md) · [Raw evidence](https://github.com/deveshsangwan/html-inbox/tree/f2865f20668429462a8888a175fe866cd922bb1a/scripts/bench/evidence/permission-92)
