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

The lost errors and unrepaired replacements violate #92's acceptance
criteria. The tests force one interval and tell us nothing about how often
it occurs in practice. A later change can undo the repair. The tests do
not cover symlink swaps. If the original mode matched,
skipping `chmod` would avoid following a symlink inserted after inspection.
That advantage in a different interleaving does not restore the lost behavior.

During [listing](https://github.com/deveshsangwan/html-inbox/blob/74a843d6425ab50fd95ad926fd9a3d318946ce82/packages/cli/src/backend.ts#L267-L298),
losing the directory's `ENOENT` can turn a silent missing document into an
incomplete-document warning when the subsequent file checks fail.

Even on a stable path, the shortcut hides any error the skipped
[`chmod`](https://man7.org/linux/man-pages/man2/chmod.2.html) would have
raised. Examples include `EPERM` for a caller without authority over a
foreign-owned file and `EROFS` on a read-only filesystem. We did not test
either condition.

The POSIX replacement tests skip Windows, where `chmod` does not enforce
owner-only ACLs. Carry the tests forward while the path contract applies.
Neither 0.7.x nor 1.x gets this shortcut. A change to the contract would
require separate 1.x approval and a measured benefit. One possibility to
investigate is avoiding updates to the
[file status change timestamp (`ctime`)](https://man7.org/linux/man-pages/man3/chmod.3p.html).
We measured neither metadata writes nor their cost. A descriptor or no-follow
design would need to specify which object to repair after a rename or unlink.

## Evidence

On Linux at `39549d75a6ae6ffc2777fad083c851a24bb99119`, Node 20.20.2 and
24.19.0 each passed all four baseline cases and failed all four with the
shortcut, for the reasons above. Only `private-storage.js` changed in the
candidate build. Restoring the source reproduced all 398 baseline build files
byte for byte. The observed behavior ruled out this shortcut before timing
or counting calls. [November receipt](https://github.com/deveshsangwan/html-inbox/blob/f2865f20668429462a8888a175fe866cd922bb1a/scripts/bench/evidence/permission-92/november-24/outcome.json)

Both runtimes reproduced all four outcomes after the tests began
[sharing setup at `9214c98`](https://github.com/deveshsangwan/html-inbox/tree/4972b23f82282700b5836fef06810a2a5388a9f2/scripts/bench/evidence/permission-92/december-12)
and after the fixture began [allowing reinspection at `e6d94ef`](https://github.com/deveshsangwan/html-inbox/tree/1e538bd29450aef06883826a30a3b2d5e9aaa07b/scripts/bench/evidence/permission-92/reinspection-e6d94ef).
Both runs restored all 398 files. The comparison ran locally on Linux.
Hosted CI runs the tests against the current helpers only.

The [evidence archive](permission-92.tar.xz) is self-contained. Its
`SHA256SUMS` lists each file under the full revision that supplied it.

| Revision | Contents |
| --- | --- |
| `39549d7` | Comparison runner |
| `f2865f2` | November qualification, outcome and extracted verifier |
| `4972b23`, `1e538bd` | December replay and reinspection archives |
| `e1b7034`, `f2faaf7`, `d8e433c` | TAP, commands, build hashes, reinspection and cleanup receipts |

## Reproduce the comparison

Run from the root of a clean disposable Linux Git checkout with matching
dependencies installed. A depth-one clone suffices. Put Python 3.11 or
later, Node 24.19.0 and pnpm 11.7.0 on PATH. Set `NODE20` and `NODE24` to
the absolute paths of the two Node versions above. The [pinned runner](https://github.com/deveshsangwan/html-inbox/blob/39549d75a6ae6ffc2777fad083c851a24bb99119/scripts/bench/permissions.py)
temporarily edits the source and replaces `packages/cli/dist`. Keep other
builds and Git writes out of that checkout. Discard it after a timeout.

The runner requires the exact `private-storage.ts` bytes from `39549d7`.
The digest covers all three builds, including compiled tests. Even an
unrelated test change can alter it. Compare only with the receipt for
your exact commit under [December 12 checks](https://github.com/deveshsangwan/html-inbox/pull/118#december-12-checks).

```sh
set -eu
scratch=$(mktemp -d)
archive=scripts/bench/evidence/permission-92.tar.xz
echo "770bb36e308d7bda03ca8ec998b854de1a6af16069dc0de6e6f07a3dae17167e  $archive" | sha256sum --quiet -c -
tar -xJf "$archive" -C "$scratch"
(cd "$scratch" && sha256sum --quiet -c SHA256SUMS)
runner="$scratch/39549d75a6ae6ffc2777fad083c851a24bb99119/permissions.py"
verifier="$scratch/f2865f20668429462a8888a175fe866cd922bb1a/verify.py"
python3 - "$runner" "$scratch/comparison" "$NODE20" "$NODE24" <<'PY'
from pathlib import Path
import runpy
import sys

runner, output, node20, node24 = sys.argv[1:]
compare = runpy.run_path(runner)["compare"]
compare(Path.cwd(), Path(output), node20, node24)
PY
python3 "$verifier" "$scratch"
sha256sum "$scratch/comparison/fingerprints.json"
```

After verifying the lockfile, workspace and compiler, we used private
dependency copies with `pnpm_config_verify_deps_before_run=warn`. pnpm
reported "Your node_modules are out of sync with your lockfile. The workspace
structure has changed since last install". The archive includes the failed
offline install.

Preserve the historical links by keeping `f2865f2`, `4972b23` and `1e538bd`
in merge history. Check each with `git merge-base --is-ancestor <commit> HEAD`
in a full clone. The recipe above needs only the checked-out files.
[Historical report](https://github.com/deveshsangwan/html-inbox/blob/f2865f20668429462a8888a175fe866cd922bb1a/scripts/bench/evidence/permission-92.md) · [Raw evidence](https://github.com/deveshsangwan/html-inbox/tree/f2865f20668429462a8888a175fe866cd922bb1a/scripts/bench/evidence/permission-92)
