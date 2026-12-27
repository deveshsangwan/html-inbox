# Releasing HTML Inbox

This checkout builds the **unpublished 1.0 candidate** with Node.js 24.19.0 or newer, Corepack and the pinned pnpm lockfile. The [candidate checks](performance/131-candidate.md) run without publishing. Release policy still rejects 1.x. Use the matching 0.7 checkout for all 0.7 release procedures below. The published 0.7 `html-inbox` CLI supports Node.js 20 or newer and ships an ncc entry point and its lazily loaded chunks with no runtime package dependencies. Publish `packages/cli`, never the private workspace root.

## Prepare 0.7.4

Before merging the 1.0 candidate, publish the approved 0.7.4 patch on `main` with tag `latest` or complete the [maintenance handoff](performance/131-candidate.md#before-merging-or-publishing) first. Use only the branch designated by release policy. Keep both skill fallbacks at 0.7.1. Include the [upgrade notes](../CHANGELOG.md#upgrade-to-074) and replace the unreleased heading with the release date when cutting the patch.

Coordinate the merge with the release owner. Merging these site changes into `main` triggers [GitHub Pages](../.github/workflows/pages.yml), so the CLI reference can show 0.7.4 while npm still serves 0.7.3. Wait for Verify on the merge commit and confirm that the `npm` environment requires approval before dispatching [Publish npm release](#publish-with-github-actions).

Before dispatch, check an upgrade from the published 0.7.3 archive. In a clean checkout with pinned dependencies installed, run the following from the repository root on Linux with Node 24. Set `NODE20_BIN` to the absolute directory containing Node 20 and its npm. The checksum pins the previous release to the bytes recorded by npm.

```bash
set -euo pipefail
: "${NODE20_BIN:?Set NODE20_BIN to the Node 20 bin directory}"
test "$(node -p 'process.versions.node.split(".")[0]')" = 24
test "$("$NODE20_BIN/node" -p 'process.versions.node.split(".")[0]')" = 20
archives=$(mktemp -d)
previous="$archives/html-inbox-0.7.3.tgz"
candidate="$archives/html-inbox-0.7.4.tgz"
curl -fsS https://registry.npmjs.org/html-inbox/-/html-inbox-0.7.3.tgz -o "$previous"
echo "8f3bef357bd2722ca2a4df10f22a7226066eb1938ac27ce278a46132eaf2172456f26ab89196825824100064526820170966bcf5bf96f257ed97a02a6dde27c9  $previous" | sha512sum -c -
(cd ./packages/cli && npm pack --ignore-scripts=false --pack-destination "$archives")
sha512sum "$candidate" > "$candidate.sha512"
node scripts/package-smoke.mjs "$candidate" --upgrade-from "$previous"
sha512sum -c "$candidate.sha512"
PATH="$NODE20_BIN:$PATH" node scripts/package-smoke.mjs "$candidate" --upgrade-from "$previous"
sha512sum -c "$candidate.sha512"
```

The optional second archive must be the preceding stable patch. The check installs both archives offline, creates disposable named libraries and stops the previous viewer before opening the same library with the candidate. It checks original and new report bytes in the replacement export, appearance, export ownership and managed document identity. The managed case uses local-only delivery on POSIX. Follow the [mixed-version HTTPS check](../scripts/patch-upgrade-network.md) with these same archives before discarding them. Installed service upgrades require separate checks. Retain the candidate digest with the release evidence and compare it with the artifact from the approved build.

**Before approving the `npm` deployment**, download the `html-inbox-v0.7.4` artifact from that Publish npm release run and extract it into an empty directory. Compare the SHA-512 of the extracted `html-inbox-0.7.4.tgz` with the local digest in `$candidate.sha512`. The workflow runs the ordinary smoke checks on Node 24 and 20 without `--upgrade-from`.

If the digests differ, hold approval and investigate. From the dispatched commit, set `candidate` to the absolute path of the extracted tarball and repeat the last five commands above. Approve only after accounting for the difference, passing both upgrade checks and the mixed-version HTTPS check against the verified 0.7.3 archive, and confirming the workflow tarball stayed unchanged. Record both digests and the results with the release evidence.

## Prepare 0.7.2

This patch release accepts a changed device number for an otherwise unchanged managed inbox and replaces the library's toolbar. Use `main`, version `0.7.2` and tag `latest`. It keeps the 0.7.1 commands, viewer protocol 3, managed ledger schema 1 and ownership schema 2. Both skill fallbacks stay pinned to the published 0.7.1. Include the [0.7.2 upgrade notes](../CHANGELOG.md#upgrade-to-072).

## Prepare 0.7.1

This patch release redesigns the library, reader, website and documentation, and gives the skill new design guidance. Use `main`, version `0.7.1` and tag `latest`. It keeps the 0.7.0 commands, viewer protocol 3, managed ledger schema 1 and ownership schema 2. The version stays in the 0.7 line because installed skills accept only 0.2.x through 0.7.x. Those skills would ignore an installed 0.8.0 and run their pinned fallback. Include the [0.7.1 upgrade notes](../CHANGELOG.md#upgrade-to-071).

Merging deploys the website and makes the new skill available to `npx skills` before npm has 0.7.1. Publish soon after the merge commit passes Verify.

Both skill fallbacks stayed at 0.5.0 until npm served 0.7.1, because pinning an unpublished version would break every skill user without a CLI. A separate change then moved them to 0.7.1. Follow the same order when moving the pin again. `pnpm test:skills:package` downloads the fallback, so it cannot pass before publication.

## Prepare 0.7.0

Use `main`, version `0.7.0` and tag `latest`. Retain Node >=20 and leave the `node20` tag for the 1.0 transition. Include the [0.7.0 upgrade notes](../CHANGELOG.md#upgrade-to-070). The hub filtering work originally prepared for 0.6.3 ships in this minor release.

Check both branches carry the same publishing safeguards. Confirm the approved release commit passed Verify. The protected `npm` environment must admit only the designated branch. The workflow installs the same tarball on Node 20 and 24 and checks that both skills select it. Keep the 0.5.0 fallback restricted to compatible libraries.

## Prepare 0.6.2

This patch release contains the explicit offline ownership/quarantine repair from PR #126. It retains viewer protocol 3, managed ledger schema 1 and ownership schema 2. The private maintenance claim supports interrupted recovery; it does not establish original ownership or migrate legacy anchors. Keep the published 0.5.0 skill fallbacks unchanged; installed stable 0.6.x is already accepted.

Follow the general preparation, main-only publishing and public-release verification steps below with version `0.6.2`, checking that npm has not accepted it before dispatch. Include the [0.6.2 upgrade notes](../CHANGELOG.md#upgrade-to-062), [ownership recovery limits](phase2-sync/ownership-recovery.md) and [0.6.0 migration/rollback limits](named-inboxes.md#upgrade-to-060). Quarantine disables signing and clears saved exposure/control state; a fork creates a new identity and needs peer coordination. Neither operation nor an installed-CLI update is part of package publication. Native macOS reboot/remount safety remains unproven.

## Prepare 0.6.1

This patch release contains the runtime fixes and CI improvements from PRs #82 through #85. It retains the 0.6.0 CLI and managed-format contracts, viewer protocol 3, managed ledger schema 1, and ownership schema 2. Keep both skill fallbacks pinned to published 0.5.0; stable installed 0.6.x versions are already accepted.

Follow the general preparation, main-only publishing, and public-release verification steps below with version `0.6.1`. Verify that npm has not accepted that version before dispatch. Include the [0.6.1 restart guidance](../CHANGELOG.md#upgrade-to-061) and existing [0.6.0 migration and rollback limits](named-inboxes.md#upgrade-to-060) in release notes. Publication itself does not update running viewers, hubs, workers, or services.

## Prepare 0.6.0

This is a stable minor release, not a prerelease. Check that exact `html-inbox@0.6.0` is unused before publication and again immediately before dispatch. Keep both independently installed skills pinned to the already-published, verified 0.5.0 fallback. It supports copying, named inboxes and live-reader deletion but has no managed sync. Explicitly accept and test installed stable 0.6.x separately; an unavailable sync capability must preserve the intended inbox and stop the dependent operation. Preparation must never select unpublished 0.6.0 as its fallback.

Installation does not enroll an inbox. Managed sync is a separate POSIX-only per-inbox format upgrade with explicit routes, credentials and TLS, and an independent worker. Ordinary Windows libraries remain supported. Before enrollment, stop older writers and readers using their original executable; a consistent backup also requires the worker and mounted hubs to settle. Coordinate ownership schema 2 and managed ledger schema 1 across all runtimes. Viewer protocol 3 compatibility is not proof of managed-format compatibility. There is no in-place downgrade or unenroll command; retain an offline pre-enrollment backup for a deliberate rollback and document restore quarantine/fork limits.

Carry forward the 0.5.0 live-reader permission change for older installations: every reachable viewer/hub reader retains deletion authority regardless of source filters or standalone exposure. Managed originals sign terminal deletion for authorized copies on reconnection; imported deletion is local suppression. Bodies remain retained, with no disk reclamation or secure-erasure guarantee. Ordinary unenrolled deletion still purges saved files. Public static/cloud exports include eligible local originals only, excluding synced imports, detached imports and fork-inherited originals.

Include the [0.6.0 migration and rollback limits](named-inboxes.md#upgrade-to-060) and [earlier permission change](named-inboxes.md#upgrade-to-050) in release notes. Explain managed multiline/JSON publication and its durable-pending, blocked and cancelled nonzero outcomes. Preserve saved reports, intended targets and retry obligations; automation must not duplicate-publish merely because delivery is nonzero.

Audit the final candidate's root and actual packed/installed READMEs, changelog, current security/threat/architecture/self-hosting/named/remote/upgrade guides, every site guide, CLI help/parser, both skills, resolvers and Windows dispatchers. Record audited paths and hashes, corrected findings, exact command/help and website/link checks, intentional historical/pinned references, package-versus-installed README comparison, and remaining gaps. The documentation gate stays open while any mandatory gap remains. Preserve historical investigations and failed/interrupted receipts. Copy fallback, MIME, upload-file counts, frozen membership, source identity, ownership/CSP and all existing deadlines remain in force.

Run complete verification and focused installed-package/skill checks on the final frozen candidate using owned disk-backed temporary storage when shared `/tmp` is full. Close every owned test process and listener. Obtain independent final standards/spec and documentation confirmation with all prior findings and responses, then push normally and require green exact-head CI. Merge normally pinned to that reviewed head. Verify merge parents/tree and exact resulting-main checks before dispatching the reviewed main-only publish workflow once with version `0.6.0`.

If npm accepts the version but verification lags, inspect the registry and preserve the accepted upload; never republish it. Match public version/latest, tested/workflow/public archive bytes and SHA-512 integrity. Perform a fresh isolated public-registry install, version/help/README checks and meaningful ordinary/opt-in sync smoke using disposable inputs only. Verify annotated `v0.6.0` at the actual release commit, a GitHub release containing the exact verified archive, and successful matching tag Package workflow. Keep provenance claims limited to their actual declaration. Publication does not change installed CLIs, viewers, sync workers, services, exposure, credentials or saved user configuration.

## Prepare a version

1. Update `packages/cli/package.json` and `CHANGELOG.md` together. Never reuse a version that npm has accepted.
2. Tell users about upgrade requirements. For 0.2.0, stop viewers started by 0.1.0 with the old CLI before upgrading. The private process-control protocol changed; stored documents remain intact.
   Version 0.2.2 keeps the 0.2.x CLI and control protocol unchanged; restart an existing viewer after updating to load the new diagnostics.
   For 0.3.0, migrate automation to explicit `--json` on viewer/service inspections and explicit library selection when named entries exist. Catalog, picker, and hub inspection do not repair source permissions or create missing roots. The private control protocol remains compatible with 0.2.x; restart existing viewers to load the new code. See the [0.3.0 upgrade notes](../CHANGELOG.md#upgrade-to-030) and [named inbox guide](named-inboxes.md).
   Version 0.4.0 keeps the 0.3.x CLI and private protocol unchanged. Restart verified live viewers after an authorized update to load copy controls; existing static readers require owner-controlled regeneration and publication. New snapshots add one copy JSON file per document.
   Audit the root and packed READMEs, changelog, relevant guides, website, CLI help, and skill instructions against the exact candidate. Correct stale live claims and record the audit and validation results. Preserve explicitly historical evidence and keep any preparation fallback pinned to a published package.
3. From a clean checkout, run:

   ```sh
   corepack pnpm install --frozen-lockfile
   corepack pnpm exec playwright install chromium
   corepack pnpm verify
   ```

4. Review the change, commit it, and record the exact release commit. Keep the website guides consistent with the released commands.
5. Inspect the packed files. Compare the tarball inventory with the clean ncc build. It must contain `bundle/index.js` and every emitted chunk alongside it, plus `README.md`, `LICENSE`, `BARLOW-LICENSE.txt`, and `package.json`. Reject missing chunks, leftover output, runtime dependencies, credentials, inbox documents, and source tests. Install the inspected tarball in a fresh consumer and exercise both `--help` and an ordinary command that loads chunks.

On hosts where zsh startup adds Node to the resolver tests' restricted PATH, run verification with `ZDOTDIR` set to an empty temporary directory, then remove that directory. This isolates shell configuration without weakening the tests or changing the user's shell files.

## Publish locally

The normal release path is the [GitHub publishing workflow](#publish-with-github-actions). Both paths use `main` for 0.7.x until the approved handoff to `release/0.7`. Under the [release policy](release-policy.md), 0.6.x and 0.7.x compatibility releases use npm tag `latest` before 1.0, and after 1.0 0.7.x maintenance publishes only from `release/0.7` with tag `node20`, once that branch's release-control gate is complete. Local publication is an alternative for an authenticated package owner.

The explicit empty `--scope=` clears any default npm scope whose registry mapping could override the public registry for this unscoped package. Keep it on the authentication, publishing and verification commands. Authenticate the package owner on the machine that will publish. Run `npm login --registry=https://registry.npmjs.org/ --scope=` yourself, complete its browser sign-in, and check `npm whoami --registry=https://registry.npmjs.org/ --scope=`. A 401 means the publishing session needs to be restored. Keep tokens, passwords, and recovery codes out of repository files and chat.

Run the following procedure in Bash. It builds, smoke-tests and publishes the same archive from a fresh clone at the reviewed commit. Start with Node 24 on your path. Both Bash procedures below require an absolute `TMPDIR` if set. They clear `CDPATH` so another checkout cannot redirect the build. Supply these five inputs before running the procedure.
- the full SHA of the reviewed commit on which every Verify job passed
- the expected stable version from the approved release plan
- the release branch
- the absolute directory containing the Node 20 and npm executables
- the policy tag, `latest` or `node20` only for 0.7.x maintenance after 1.0

The subshell uses `set -e`, and every check whose failure matters runs as its own command. The procedure:

1. Clones the canonical repository into a private temporary directory, checks out the reviewed commit, and confirms that it is the branch's current tip.
2. Runs that commit's policy, which reads the current npm `latest` itself.
3. Installs the locked dependencies, packs, and records the archive's SHA-512.
4. Smoke-tests the same archive on Node 24 and 20, rechecks its digest after each run, performs a dry run, then shows the commit, version and tag and waits for your confirmation.
5. Repeats the tip and policy checks, confirms the archive still has its recorded digest, and prints the release details before uploading. It verifies the public package from the same build directory.

```sh
inbox_release_commit=<reviewed full commit SHA>
inbox_release_version=<expected stable version>
inbox_release_branch=main
inbox_node20_bin=<absolute path to the Node 20 bin directory>
inbox_release_tag=<latest or node20>
(
  set -eu
  unset CDPATH
  [[ ${TMPDIR:-/tmp} = /* ]] || { echo 'TMPDIR must be absolute' >&2; exit 1; }
  build_directory=$(mktemp -d "${TMPDIR:-/tmp}/html-inbox-release.XXXXXXXX")
  git clone --quiet --no-checkout https://github.com/deveshsangwan/html-inbox.git "$build_directory/source"
  cd "$build_directory/source"
  git checkout --quiet --detach "$inbox_release_commit"
  check_release_source() {
    current_commit=$(git rev-parse HEAD)
    test "$current_commit" = "$inbox_release_commit"
    git fetch --quiet origin "refs/heads/$inbox_release_branch"
    upstream_commit=$(git rev-parse FETCH_HEAD)
    test "$upstream_commit" = "$inbox_release_commit"
    EXPECTED_VERSION="$inbox_release_version" RELEASE_TAG="$inbox_release_tag" GITHUB_REF="refs/heads/$inbox_release_branch" \
      GITHUB_OUTPUT=/dev/null node scripts/release-policy.mjs
  }
  archive_digest() {
    node -e 'process.stdout.write(require("node:crypto").createHash("sha512").update(require("node:fs").readFileSync(process.argv[1])).digest("base64"))' "$archive"
  }
  version="$inbox_release_version"
  check_release_source
  without_npm_session() (
    unset NODE_AUTH_TOKEN NPM_TOKEN NPM_CONFIG_USERCONFIG
    export npm_config_userconfig=/dev/null
    "$@"
  )
  without_npm_session corepack pnpm install --frozen-lockfile
  (
    cd "$build_directory/source/packages/cli"
    without_npm_session npm pack --pack-destination "$build_directory"
  )
  archive="$build_directory/html-inbox-${version}.tgz"
  tested_digest=$(archive_digest)
  smoke_archive() (
    actual_major=$(node -p 'process.versions.node.split(".")[0]')
    test "$actual_major" = "$1"
    without_npm_session node scripts/package-smoke.mjs "$archive"
    smoke_digest=$(archive_digest)
    test "$smoke_digest" = "$tested_digest"
  )
  smoke_archive 24
  PATH="$inbox_node20_bin:$PATH" smoke_archive 20
  without_npm_session npm publish "$archive" --dry-run --ignore-scripts --fetch-retries=0 --access public --tag "$inbox_release_tag" --registry=https://registry.npmjs.org/ --scope=
  printf 'Type publish to release %s as %s from %s: ' "$version" "$inbox_release_tag" "$inbox_release_commit"
  read -r confirmation
  test "$confirmation" = publish
  check_release_source
  publish_digest=$(archive_digest)
  test "$publish_digest" = "$tested_digest"
  printf 'Commit %s, html-inbox@%s, tag %s\nArchive %s\nIntegrity sha512-%s\n' \
    "$inbox_release_commit" "$version" "$inbox_release_tag" "$archive" "$tested_digest"
  echo 'If upload or verification fails, inspect this version on npm before retrying publication.'
  npm publish "$archive" --ignore-scripts --fetch-retries=0 --access public --tag "$inbox_release_tag" --registry=https://registry.npmjs.org/ --scope=
  cd "$build_directory"
  publish_digest=$(archive_digest)
  test "$publish_digest" = "$tested_digest"
  RELEASE_VERSION="$version" RELEASE_TAG="$inbox_release_tag" node source/scripts/verify-published-release.mjs
)
```

For install, pack, smoke and the dry run, the procedure redirects npm’s user configuration to `/dev/null` and clears `NODE_AUTH_TOKEN` and `NPM_TOKEN`. pnpm can still use its own `auth.ini`, alternate auth files and registry-specific environment settings. Lifecycle scripts can read files accessible to the publishing account, including `~/.npmrc`. Prefer the separate hosted jobs. Use the local path only when you trust the build and its dependencies with that access.

Keep the printed archive and digest if the upload result is uncertain. From the directory containing that archive, use the printed version and tag to repeat only the verifier command above. Confirm the saved archive still has the printed digest before using it for recovery. After verification and archival, remove the temporary clone and build directory.

Complete any npm authentication or 2FA challenge. Local publication does not claim GitHub provenance. A dry run validates the archive; it does not prove that npm will authorize the real publish.

## Publish with GitHub Actions

The [Publish npm release workflow](../.github/workflows/publish.yml) verifies source and browser tests, builds a tarball, runs installed-package smoke against that exact tarball, uploads it as an artifact, and publishes it through npm's trusted-publishing identity. The build job installs dependencies and runs tests without permission to request an identity token. It smoke-tests the same archive on Node 24 and Node 20 and checks its digest after each run. A separate publishing job on a fresh GitHub-hosted Linux runner uses Node.js 24 and `id-token: write`. It fetches the public branch tip without saving checkout credentials. It downloads the archive outside the checkout and compares its SHA-512 to the build job’s pre-smoke digest before publishing with scripts disabled. It needs no npm token secret.

Local fixtures use a recording substitute for publication. Never dispatch this workflow as a test.

The package owner must configure a trusted publisher once in [html-inbox package settings](https://www.npmjs.com/package/html-inbox/access). Use these exact values:

| Setting | Value |
| --- | --- |
| Publisher | GitHub Actions |
| Organization or user | `deveshsangwan` |
| Repository | `html-inbox` |
| Workflow filename | `publish.yml` |
| Environment name | `npm` (protected, restricted to the approved 0.7.x branch) |
| Allowed actions | Enable direct `npm publish` |

The workflow file must already exist on GitHub. New trusted-publisher configurations can allow staged publishing alone; this workflow uses direct publishing, so select its permission explicitly. See the [current npm trusted-publisher documentation](https://docs.npmjs.com/trusted-publishers/).

With npm 11.15.0 or newer, the authenticated owner can configure the same relationship through the [npm trust command](https://docs.npmjs.com/cli/v11/commands/npm-trust/):

```sh
npm trust list html-inbox --registry=https://registry.npmjs.org/ --scope=
npm trust github html-inbox --repo deveshsangwan/html-inbox --file publish.yml --environment npm \
  --allow-publish --yes --registry=https://registry.npmjs.org/ --scope=
```

Complete the browser 2FA challenge. Inspect existing relationships first; preserve unrelated configurations and do not revoke one simply to retry setup. Once the matching relationship is configured, no repeated setup is needed for subsequent releases.

Complete the first successful publish within two days of creating the connection. Otherwise npm marks it expired and disables editing; delete that expired connection, recreate it with the values above, and publish before the new deadline.

For each release, merge the reviewed version change into the branch selected by the release policy and confirm that every Verify job passed on that exact merge commit. Until branch protection enforces this, the release owner checks the results manually. Confirm the exact-archive checks passed for both skills and runtimes. Switching 0.7.x publication to `release/0.7` requires the branch and environment controls in the [release policy](release-policy.md) and disables 0.7.x publication from `main`.

Open Actions, choose **Publish npm release**, select **Run workflow** on the designated branch, enter the exact package version and choose the npm tag. The default, `choose`, fails the policy so that the tag is always an explicit selection.

Before building and again before uploading, the policy reads the public npm tags directly and requires HTTP 404 for the exact version. Any tag can reveal a duplicate during propagation, so a malformed entry anywhere in the map stops the release. Inspect unexpected tags before proceeding. The policy also refuses a non-stable version, a wrong branch, engine or tag, and any backward tag move. A missing version during propagation cannot rule out a recent upload. Concurrent registry or branch changes remain possible after each check.

The workflow checks the branch tip and archive digest before upload and verifies the public package and selected tag afterward. Only a manual dispatch starts publication. Trusted publishing normally enables provenance for this public repository. Inspect the provenance attached to the exact npm release before claiming it.

The existing [Package release artifact workflow](../.github/workflows/package.yml) still creates verified archives on `v<version>` tags or manual runs and never publishes to npm. Website deployment, package artifact generation, and npm publication are separate workflows.

## Verify the public release

Use the exact version from the pre-upload receipt or the workflow input for these checks. Inspect the registry response and confirm integrity before exercising the public package.

```sh
inbox_release_version=<version from the release receipt>
npm view "html-inbox@${inbox_release_version}" version dist.integrity --registry=https://registry.npmjs.org/ --scope=
npm view html-inbox dist-tags --json --registry=https://registry.npmjs.org/ --scope=
```

Compare `dist.integrity` with the tested archive's SHA-512 integrity. Confirm that the selected tag (`latest`, or `node20` for 0.7.x maintenance after 1.0) points to the intended stable version. Stop on any mismatch.

Use an empty consumer and a fresh cache so a matching package in your checkout cannot satisfy the public install. Supply the tested archive's integrity from the local pre-upload receipt, including the `sha512-` prefix. For a hosted release, convert the logged 128-character SHA-512 hex digest with `node -e 'console.log("sha512-" + Buffer.from(process.argv[1], "hex").toString("base64"))' "$digest"`. In Bash, download the exact public version, verify its bytes, and run only the freshly installed executable.

```sh
inbox_release_integrity=<tested sha512 integrity>
(
  set -eu
  unset CDPATH
  [[ ${TMPDIR:-/tmp} = /* ]] || { echo 'TMPDIR must be absolute' >&2; exit 1; }
  consumer=$(mktemp -d "${TMPDIR:-/tmp}/html-inbox-consumer.XXXXXXXX")
  trap 'rm -rf -- "$consumer"' EXIT
  cd "$consumer"
  consumer_config=(--cache="$consumer/cache" --userconfig=/dev/null)
  printf '%s\n' '{"private":true}' > package.json
  npm pack --ignore-scripts "html-inbox@${inbox_release_version}" --pack-destination="$consumer" --registry=https://registry.npmjs.org/ --scope= "${consumer_config[@]}"
  archive="./html-inbox-${inbox_release_version}.tgz"
  integrity=$(node -e 'process.stdout.write("sha512-" + require("node:crypto").createHash("sha512").update(require("node:fs").readFileSync(process.argv[1])).digest("base64"))' "$archive")
  test "$integrity" = "$inbox_release_integrity"
  npm install --no-global --location=project --prefix=. --offline --ignore-scripts --no-audit --no-fund "${consumer_config[@]}" "$archive"
  installed_version=$(./node_modules/.bin/html-inbox --version)
  test "$installed_version" = "$inbox_release_version"
)
```

Record a matching `v<version>` Git tag at the reviewed release commit and attach the tested archive to release notes when creating a GitHub release.

Both upload commands disable npm transport retries with `--fetch-retries=0`. If publication fails, inspect the original npm error first. An identity exchange failure or an authorization denial can occur before any upload. The hosted verifier still checks for the version for up to five minutes because starting npm does not prove whether it sent the package. A timeout cannot resolve that question. The original failed step remains visible.

Cancellation or a job timeout can skip automatic verification entirely. If npm might have started, treat the upload as unresolved and check the exact version, integrity and tag manually.

For hosted recovery, save the dispatch inputs, commit SHA and logged archive SHA-512. Before the run’s artifacts expire, download `html-inbox-v<version>` from that run and extract it into an empty directory. Compare the SHA-512 of `html-inbox-<version>.tgz` there with the logged hex digest. Stop if the artifact or digest is unavailable or differs. From that directory, set `RELEASE_VERSION` and `RELEASE_TAG` to the original inputs and run `RELEASE_VERSION="$RELEASE_VERSION" RELEASE_TAG="$RELEASE_TAG" node /path/to/reviewed-checkout/scripts/verify-published-release.mjs` using a clean checkout at the dispatch commit.

Avoid **Re-run failed jobs** after a possible upload. Preserve the tested archive and command output and repeat only the read-only verification. Resolve the original upload status before any retry. A published version cannot be overwritten. If the branch has advanced, the tip check blocks the old run. Any new publication requires a reviewed current tip with passing checks.

npm may accept the upload before the version becomes publicly available. A missing version or tag, an older tag, a transport interruption, HTTP 408/429 or a server error can justify waiting for propagation. A redirect, denied request, malformed response, tag already ahead of the release, or mismatched package stops verification. Both metadata endpoints reject responses over 1 MiB after decompression. Each verification attempt allows up to 30 seconds for the manifest and tag responses, including their bodies. The publish workflow allows five minutes in total for all attempts and retry waits. It compares the public package name, version and SHA-512 integrity with the verified archive and checks the selected dist-tag's exact version string. If verification times out after a successful upload, check the registry again; do not rerun publication just to repeat verification.
