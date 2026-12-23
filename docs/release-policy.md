# Release lines and activation gates

Version 0.7.x keeps Node >=20 and the existing library format. The planned 1.x line covers modern runtime and storage work. The `node20` npm tag is reserved for the 1.0 transition.

## Branches and publication

- `release/0.7` is maintained from this policy's reviewed integration with `main`. Coordinate integration of this policy with an update of the workflow on `release/0.7`. Hold publication until both branches carry the reviewed safeguards. The initial 0.7.0 release uses `main` and the `npm` approval environment. Only one branch can publish qualified 0.7.x releases. Before 1.0 that branch is `main` until a reviewed change designates `release/0.7` after the branch and environment controls below. After 1.0 only an approved `release/0.7` can publish them. Each branch uses its own copy of the workflow.
- Compatible performance changes target `release/0.7`. The 0.7.x package keeps Node >=20 and current storage, wire, validation, permissions and durability behavior.
- Forward-port shared fixes to `main` with separate tests against its implementation. Storage divergence makes an untested cherry-pick unsafe.
- A separate reviewed activation PR changes `main` to 1.0.0, Node >=24.19.0, modern CI and pre-storage runtime rejection together, after driver/minimum qualification. Modern production changes wait for activation; isolated design/prototype PRs may proceed earlier.

Before 1.0, stable releases retain npm `latest`. Once 0.7.0 holds `latest`, no further 0.6.x patch can be published: `latest` cannot move backward, and `node20` is reserved for 0.7.x after 1.0. After 1.0, `latest` belongs to the modern line and `node20` belongs to the latest 0.7.x release from `release/0.7`. The manual publish workflow requires an explicit tag, reads the current stable npm version directly from the registry (not npm's local cache), and rejects wrong branch/engine/tag combinations or moving the selected tag backward before installing or packing. It rereads the registry tags just before publishing and confirms the selected tag afterward. These checks see only the registry state at each read. It blocks all modern publication until activation implements the remaining gates. Registry lookup failure stops publication. npm tags and Git release tags change only during a separately authorized release, never during policy implementation. No automatic merge or publication is authorized here.

## Runtime and library selection

Both skills accept installed stable 0.2.x through 0.7.x CLIs on Node >=20. Both skills retain the independently tested published 0.7.1 npm fallback. The fallback has the managed-sync commands on Linux and macOS. A missing feature requires an authorized compatible upgrade, preserving the selected library and saved exposure.

Node 20 users can install `html-inbox@0.7`, or `html-inbox@node20` after that tag is explicitly published. The automatic fallback is pinned to 0.7.1. Maintaining a Node 20 compatible package does not promise upstream Node 20 maintenance.

The compatibility line supports today's ordinary libraries and the existing managed ownership schema 2 / ledger schema 1 contract with capable coordinated writers and workers. The 0.7.1 fallback can operate enrolled managed libraries. An installed 0.2.x through 0.5.x CLI cannot. The modern library format and driver remain undecided. Before any 1.x library exists, implement and test runtime-and-format-aware resolution in both skills: Node 20 must stop on a modern-only library, and modern users must never silently fall back to a legacy writer for that library. The current shell resolver does not implement that future format gate. Do not use it on a modern prototype library. Stop and report an unsupported format rather than try another writer, library or pin.

Before switching versions or formats, stop viewers, hubs and independent sync workers through their original executable, retaining the same inbox binding. Verify shutdown, including independent workers, before taking a consistent backup. Preserve the old executable until shutdown is proven. Keep a quiescent pre-upgrade backup; an older executable is not a rollback writer for an upgraded library. Restore offline under the documented [migration and rollback rules](named-inboxes.md#upgrade-to-060). Existing storage and private-control checks remain mandatory.

## Activation requirements

- **Release controls.** Protect `main` and `release/0.7` with mandatory review and required Verify checks. Bind npm trusted publishing to a GitHub environment that requires release approval and admits only approved branches. Set the publish job’s `environment` to that same name. Until these controls exist, workflow checks guard against operator mistakes only. A writer could dispatch a modified copy of `publish.yml` on another branch, including for a 0.6.x version. Do not enable publication from `release/0.7` before the controls are in place.
- **0.7.x.** When switching the publishing branch, hold dispatches until both copies of the policy agree on the new branch. Qualify the exact archive on Node 20 and 24 and test both skills with installed stable 0.7.x before enabling publication. The package smoke test verifies that each skill selects the installed archive on both runtimes.
- **Tag transition.** During the separately authorized 1.0 release, record the last stable 0.7.x that held `latest`. After 1.0 takes `latest`, establish and verify `node20` at that recorded release. Maintenance publication requires an existing stable 0.7.x tag and refuses to move it backward.
- **1.x.** Qualify the storage driver and minimum runtime. The offline smoke and consumer installs assume a self-contained package. Revisit both before introducing any runtime dependency. Reject unsupported runtimes before opening storage. Test the exact archive on Node 24.19.0 and Node 26 and test format-aware resolution in both skills. Any later minimum increase requires a deliberate release-policy change.

At activation, align package engines, CI, smoke tests, READMEs, website and both skills. Follow the [release procedure](releasing.md) for verification and recovery.
