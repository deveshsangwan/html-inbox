import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { verifyReleasePolicy } from "./release-policy.mjs";

const execFileAsync = promisify(execFile);

const compatibilityRelease = {
  version: "0.7.0",
  requestedVersion: "0.7.0",
  engines: { node: ">=20" },
  ref: "refs/heads/main",
  tag: "latest",
  latestVersion: "0.6.1",
  isMinorQualified: true,
};

test("only one branch can publish qualified 0.7 releases to latest", () => {
  const releaseBranch = { ...compatibilityRelease, ref: "refs/heads/release/0.7" };
  assert.deepEqual(verifyReleasePolicy(compatibilityRelease), { version: "0.7.0", tag: "latest" });
  assert.deepEqual(verifyReleasePolicy({ ...releaseBranch, isBranchApproved: true }), { version: "0.7.0", tag: "latest" });
  assert.throws(() => verifyReleasePolicy({ ...compatibilityRelease, isMinorQualified: false }), /waits for both skills/);
  assert.throws(() => verifyReleasePolicy(releaseBranch), /waits for branch protection/);
  assert.throws(() => verifyReleasePolicy({ ...compatibilityRelease, isBranchApproved: true }), /only from release\/0\.7/);
  assert.throws(() => verifyReleasePolicy({ ...releaseBranch, isBranchApproved: true, isMinorQualified: false }), /waits for both skills/);

  assert.deepEqual(verifyReleasePolicy({
    ...compatibilityRelease, version: "0.6.1", requestedVersion: "0.6.1", ref: "refs/heads/main",
  }), { version: "0.6.1", tag: "latest" });
});

test("modern latest routes compatibility maintenance exclusively to node20", () => {
  const release = {
    ...compatibilityRelease, ref: "refs/heads/release/0.7", isBranchApproved: true,
    version: "0.7.2", requestedVersion: "0.7.2", latestVersion: "1.0.0", tag: "node20", node20Version: "0.7.1",
  };
  assert.equal(verifyReleasePolicy(release).tag, "node20");
  assert.equal(verifyReleasePolicy({ ...release, node20Version: release.version }).tag, "node20");

  for (const [change, message] of [
    [{ node20Version: "0.7.10" }, /must not move npm node20 backward/],
    [{ node20Version: undefined }, /node20 tag must point/],
    [{ node20Version: null }, /node20 tag must point/],
    [{ node20Version: "1.0.0" }, /node20 tag must point/],
    [{ tag: "latest" }, /must not move npm latest backward/],
    [{ ref: "refs/heads/main" }, /After 1.0/],
    [{ ref: "refs/heads/main", version: "0.6.4", requestedVersion: "0.6.4" }, /After 1.0/],
    [{ version: "0.6.2", requestedVersion: "0.6.2" }, /0.6.x releases only from main/],
  ]) {
    assert.throws(() => verifyReleasePolicy({ ...release, ...change }), message);
  }
});

test("reject invalid versions, refs, engines and premature tags before publication", () => {
  for (const [change, message] of [
    [{ requestedVersion: "0.7.1" }, /stable semantic version/],
    [{ version: "0.7.0-rc.1", requestedVersion: "0.7.0-rc.1" }, /stable semantic version/],
    [{ latestVersion: "" }, /Read a stable npm latest/],
    [{ latestVersion: "1.0.0-rc.1" }, /Read a stable npm latest/],
    [{ latestVersion: ["0.6.3"] }, /Read a stable npm latest/],
    [{ latestVersion: "0.6.3\n" }, /Read a stable npm latest/],
    [{ latestVersion: "0.5.9007199254740992" }, /Read a stable npm latest/],
    [{ version: "0.7.9007199254740992", requestedVersion: "0.7.9007199254740992" }, /stable semantic version/],
    [{ latestVersion: undefined }, /Read a stable npm latest/],
    [{ latestVersion: "0.6.3\n1.0.0" }, /Read a stable npm latest/],
    [{ version: "0.5.1", requestedVersion: "0.5.1", latestVersion: "0.6.3" }, /only 0.6.x or 0.7.x/],
    [{ version: "0.6.4", requestedVersion: "0.6.4", ref: "refs/heads/release/0.7" }, /0.6.x releases only from main/],
    [{ version: "0.8.0", requestedVersion: "0.8.0" }, /only 0.6.x or 0.7.x/],
    [{ ref: "refs/heads/feature" }, /0.7.x releases only from main/],
    [{ ref: "refs/tags/v0.7.0" }, /0.7.x releases only from main/],
    [{ engines: { node: ">=24.19.0" } }, /must be exactly/],
    [{ engines: {} }, /must be exactly/],
    [{ tag: "node20" }, /require npm tag latest/],
    [{ tag: "next" }, /require npm tag latest/],
    [{ tag: "choose" }, /require npm tag latest/],
    [{ version: "1.0.0", requestedVersion: "1.0.0", engines: { node: ">=24.19.0" } }, /Modern release activation is pending/],
  ]) {
    assert.throws(() => verifyReleasePolicy({ ...compatibilityRelease, ...change }), message);
  }
});

test("latest cannot move backward across minor or patch versions", () => {
  for (const [version, latestVersion] of [["0.6.2", "0.7.3"], ["0.7.2", "0.7.10"]]) {
    assert.throws(() => verifyReleasePolicy({
      ...compatibilityRelease, version, requestedVersion: version, latestVersion, ref: "refs/heads/main",
    }), /must not move npm latest backward/);
  }

  assert.equal(verifyReleasePolicy({
    ...compatibilityRelease, version: "0.7.10", requestedVersion: "0.7.10", latestVersion: "0.7.9",
  }).tag, "latest");
});

// The child loads this preload before the policy, so only the test process sees a local registry.
const loopbackRegistryPreload = `data:text/javascript,${encodeURIComponent(`
  const publicFetch = globalThis.fetch;
  globalThis.fetch = (url, init) =>
    publicFetch(String(url).replace("https://registry.npmjs.org", process.env.RELEASE_POLICY_TEST_REGISTRY), init);
`)}`;

test("the workflow entry point reads npm latest itself and writes outputs only on acceptance", async t => {
  const directory = mkdtempSync(path.join(tmpdir(), "html-inbox-release-policy-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));

  const outputPath = path.join(directory, "output");
  const policyScript = fileURLToPath(new URL("./release-policy.mjs", import.meta.url));

  function checkout(version) {
    const root = path.join(directory, version);
    mkdirSync(path.join(root, "packages/cli"), { recursive: true });
    writeFileSync(path.join(root, "packages/cli/package.json"), JSON.stringify({ version, engines: { node: ">=20" } }));
    return root;
  }

  const version = "0.6.3";
  const patchCheckout = checkout(version);
  const compatibilityCheckout = checkout("0.7.0");

  const tagsPath = "/-/package/html-inbox/dist-tags";
  const versionPath = `/html-inbox/${version}`;
  const previousTags = JSON.stringify({ latest: "0.6.2" });

  async function run({
    tag = "latest", ref = "refs/heads/main", script = policyScript, cwd = patchCheckout, expectedVersion = version,
    tags = previousTags, tagsStatus = 200, versionStatus = 404,
  } = {}) {
    const requests = [];
    const registry = createServer((request, response) => {
      requests.push(request.url);
      if (request.url === `/html-inbox/${expectedVersion}`) {
        response.writeHead(versionStatus).end();
        return;
      }

      response.writeHead(tagsStatus, { "content-type": "application/json" }).end(tags);
    });
    await new Promise(resolve => registry.listen(0, "127.0.0.1", resolve));

    try {
      const registryUrl = `http://127.0.0.1:${registry.address().port}`;
      await execFileAsync(process.execPath, ["--import", loopbackRegistryPreload, script], {
        cwd,
        env: { ...process.env, EXPECTED_VERSION: expectedVersion, GITHUB_REF: ref, RELEASE_TAG: tag, GITHUB_OUTPUT: outputPath, RELEASE_POLICY_TEST_REGISTRY: registryUrl },
      });
      return { requests, code: 0 };
    } catch (error) {
      return { requests, code: error.code, stderr: error.stderr };
    } finally {
      await new Promise(resolve => registry.close(resolve));
    }
  }

  const minor = { cwd: compatibilityCheckout, expectedVersion: "0.7.0" };
  const branch = { ...minor, ref: "refs/heads/release/0.7" };
  const maintenanceTags = JSON.stringify({ latest: "1.0.0", node20: "0.7.1" });

  async function assertRefused(inputs, diagnostic, paths) {
    const result = await run(inputs);
    assert.equal(result.code, 1, result.stderr);
    assert.match(result.stderr, diagnostic);
    assert.deepEqual(result.requests, paths);
    assert.throws(() => readFileSync(outputPath), { code: "ENOENT" });
  }

  for (const [name, inputs, diagnostic] of [
    ["premature maintenance tag", { tag: "node20" }, /require npm tag latest/],
    ["wrong expected version", { expectedVersion: "0.6.4" }, /must match the package/],
    ["unapproved release branch", branch, /waits for branch protection/],
    ["unavailable registry", { tagsStatus: 503 }, /dist-tags failed: HTTP 503/],
    ["malformed JSON", { tags: "<html>not dist-tags</html>" }, /SyntaxError: Malformed npm JSON at \/-\/package\/html-inbox\/dist-tags/],
    ["invalid tag object", { tags: "null" }, /not a tag object/],
    ["later latest", { tags: JSON.stringify({ latest: "0.6.4" }) }, /must not move npm latest backward/],
    ["unapproved maintenance", { ...branch, tag: "node20", tags: maintenanceTags }, /waits for branch protection/],
    ["published version", { tags: JSON.stringify({ latest: version }) }, /tag already points to html-inbox@0\.6\.3/],
    ["duplicate on another tag before version propagation", { tags: JSON.stringify({ latest: "0.6.2", next: version }) }, /tag already points to html-inbox@0\.6\.3/],
  ]) {
    await t.test(name, () => assertRefused(inputs, diagnostic, [tagsPath]));
  }

  for (const versionStatus of [200, 302, 403, 503]) {
    const diagnostic = new RegExp(`Cannot confirm html-inbox@0.6.3 is unpublished .*HTTP ${versionStatus}`);
    await t.test(`version lookup returned HTTP ${versionStatus}`, () =>
      assertRefused({ versionStatus }, diagnostic, [tagsPath, versionPath]));
  }

  async function assertAccepted(script, inputs = {}) {
    const expectedVersion = inputs.expectedVersion ?? version;
    const result = await run({ script, ...inputs });
    assert.equal(result.code, 0, result.stderr);
    assert.deepEqual(result.requests, [tagsPath, `/html-inbox/${expectedVersion}`]);
    assert.equal(readFileSync(outputPath, "utf8"), `version=${expectedVersion}\ntag=latest\n`);
    rmSync(outputPath);
  }

  await assertAccepted(policyScript);
  await assertAccepted(policyScript, minor);

  await t.test("a symlinked entry point still enforces policy", async symlinkTest => {
    const linkedScript = path.join(directory, "linked-release-policy.mjs");
    try {
      symlinkSync(policyScript, linkedScript);
    } catch (error) {
      if (process.platform === "win32" && error.code === "EPERM") {
        symlinkTest.skip("File symlink privilege unavailable");
        return;
      }

      throw error;
    }

    await assertAccepted(linkedScript);
  });
});

// Step titles are editorial. Check the lines that bind inputs, artifacts and commands instead.
function workflowSteps(job) {
  return job.replaceAll("\r\n", "\n").split(/\n +-[ \t]+name:[^\n]*\n/).slice(1);
}

test("the publish workflow checks the tested archive, tip and tag in order", () => {
  const workflow = readFileSync(new URL("../.github/workflows/publish.yml", import.meta.url), "utf8");
  const [build, publish] = workflow.split(/\n +publish:\r?\n/);
  assert.doesNotMatch(build, /id-token: write/);
  assert.match(publish, /needs: build/);
  assert.match(publish, /^    environment: npm\r?$/m);
  assert.match(publish, /id-token: write/);
  assert.doesNotMatch(publish, /pnpm|npm install|package-smoke/);

  for (const job of [build, publish]) {
    assert.match(job, /uses: actions\/checkout@[^\n]+\n +with:\r?\n +persist-credentials: false/);
  }

  function checkSteps(job, expected) {
    const steps = workflowSteps(job).map(step =>
      step.split("\n").map(line => line.trim().replace(/ +# .*/, "")));
    let next = 0;
    for (const commands of expected) {
      const index = steps.findIndex((lines, i) => i >= next && lines.includes(commands[0]));
      assert.notEqual(index, -1, `Missing or out of order: ${commands[0]}`);
      next = index + 1;

      let offset = 0;
      for (const command of commands) {
        const line = steps[index].indexOf(command, offset);
        assert.notEqual(line, -1, `Step containing ${commands[0]} missing or out of order: ${command}`);
        offset = line + 1;
      }
    }
  }

  assert.ok(build.includes("sha512: ${{ steps.smoke.outputs.sha512 }}"));
  const version = "RELEASE_VERSION: ${{ steps.release.outputs.version }}";
  const tag = "RELEASE_TAG: ${{ steps.release.outputs.tag }}";
  const digestCheck = 'sha512sum --strict --check "$RUNNER_TEMP/release.sha512"';
  const policy = ["id: release", "EXPECTED_VERSION: ${{ inputs.version }}", "RELEASE_TAG: ${{ inputs.tag }}", "run: node scripts/release-policy.mjs"];
  checkSteps(build, [
    policy,
    ["run: pnpm install --frozen-lockfile"],
    ["working-directory: packages/cli", "run: npm pack --pack-destination ../.."],
    ["id: smoke", version,
      'archive="html-inbox-${RELEASE_VERSION}.tgz"',
      'sha512sum "$archive" > "$RUNNER_TEMP/release.sha512"',
      'echo "sha512=$digest" >> "$GITHUB_OUTPUT"',
      "bash scripts/smoke-release.sh", digestCheck],
    ["node-version: 20"],
    [version, "bash scripts/smoke-release.sh", digestCheck],
    ["uses: actions/upload-artifact@b7c566a772e6b6bfb58ed0dc250532a479d7789f",
      "name: html-inbox-v${{ steps.release.outputs.version }}", "path: html-inbox-${{ steps.release.outputs.version }}.tgz"],
  ]);

  const smoke = readFileSync(new URL("./smoke-release.sh", import.meta.url), "utf8");
  assert.ok(smoke.includes('archive="html-inbox-${RELEASE_VERSION:?}.tgz"'));
  assert.ok(smoke.includes('exec node scripts/package-smoke.mjs "$archive"'));
  const pin = smoke.indexOf("sha512sum --strict --check -");
  assert.ok(pin >= 0 && smoke.indexOf('node scripts/package-smoke.mjs "$archive" --upgrade-from "$previous"') > pin);
  assert.ok(smoke.indexOf('node scripts/patch-upgrade-network.mjs "$work/previous/package/bundle/index.js" "$work/candidate/package/bundle/index.js"') >
    smoke.indexOf('node scripts/package-smoke.mjs "$archive" --upgrade-from "$previous"'));
  assert.doesNotMatch(publish, /smoke-release/);

  checkSteps(publish, [
    ["uses: actions/download-artifact@018cc2cf5baa6db3ef3c5f8a56943fffe632ef53",
      "name: html-inbox-v${{ inputs.version }}", "path: ${{ runner.temp }}/download"],
    policy,
    ["id: upload", version, tag,
      "EXPECTED_SHA512: ${{ needs.build.outputs.sha512 }}",
      'cp -- "$RUNNER_TEMP/download/$archive" "$archive"',
      'git fetch --no-tags --depth=1 origin "$GITHUB_REF"',
      'tip=$(git rev-parse FETCH_HEAD)',
      'if [[ "$tip" != "$GITHUB_SHA" ]]; then', digestCheck,
      'echo "attempted=true" >> "$GITHUB_OUTPUT"',
      'npm publish "./$archive" --ignore-scripts --fetch-retries=0 --access public --tag "$RELEASE_TAG" --registry=https://registry.npmjs.org/ --scope='],
    ["if: ${{ success() || (failure() && steps.upload.outputs.attempted == 'true') }}",
      version, tag, digestCheck, "node scripts/verify-published-release.mjs"],
  ]);
  assert.equal(workflow.match(/\bnpm publish /g)?.length, 1);
});

test("public npm commands clear private scope mappings and constrain consumer installs", {
  skip: process.platform === "win32",
}, async t => {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "html-inbox-npm-config-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));

  const consumer = path.join(root, "consumer");
  const otherPrefix = path.join(root, "global");
  const config = path.join(root, ".npmrc");
  mkdirSync(consumer);
  mkdirSync(otherPrefix);
  writeFileSync(path.join(otherPrefix, "sentinel"), "untouched");
  writeFileSync(path.join(consumer, "package.json"), '{"private":true}');
  writeFileSync(config, "scope=@private\n@private:registry=https://private.invalid/\n");

  const options = {
    cwd: consumer, timeout: 10_000,
    env: {
      PATH: process.env.PATH, HOME: root, npm_config_userconfig: config,
      npm_config_cache: path.join(root, "cache"), npm_config_offline: "true", npm_config_update_notifier: "false",
      npm_config_global: "true", npm_config_location: "global", npm_config_prefix: otherPrefix,
    },
  };

  const docs = readFileSync(new URL("../docs/releasing.md", import.meta.url), "utf8");
  const registryFlags = "--registry=https://registry.npmjs.org/ --scope=";
  for (const command of ["login", "whoami", 'view "html-inbox@', "view html-inbox dist-tags"]) {
    const line = docs.split("\n").find(line => line.includes(`npm ${command}`));
    assert.ok(line?.split(`npm ${command}`)[1].split("`")[0].includes(registryFlags), command);
  }

  const localFlags = "--no-global --location=project --prefix=.";
  assert.ok(docs.includes(`npm install ${localFlags} --offline`));
  const getConfig = (...flags) => execFileAsync("npm", [
    "config", "get", "scope", "registry", "global", "location", "prefix", ...flags,
  ], options);
  const inherited = await getConfig();
  assert.match(inherited.stdout, /^scope=@private$/m);
  assert.ok(inherited.stdout.includes(`global=true\nlocation=global\nprefix=${otherPrefix}`));

  const publicRegistry = await getConfig(...registryFlags.split(" "));
  assert.match(publicRegistry.stdout, /^scope=\nregistry=https:\/\/registry\.npmjs\.org\/\n/);

  const fixture = path.join(root, "fixture");
  mkdirSync(fixture);
  const manifest = '{"name":"local-install-probe","version":"1.0.0"}';
  writeFileSync(path.join(fixture, "package.json"), manifest);
  const archive = "local-install-probe-1.0.0.tgz";
  const retained = path.join(root, archive);
  writeFileSync(retained, "retained archive");
  options.env.npm_config_pack_destination = root;

  // npm normalizes both spellings. The consumer's command-line settings must win either way.
  options.env.npm_config_userconfig = "/dev/null";
  options.env.NPM_CONFIG_CACHE = path.join(root, "alternate-cache");
  options.env.NPM_CONFIG_USERCONFIG = config;
  const consumerFlags = [`--cache=${path.join(consumer, "cache")}`, "--userconfig=/dev/null"];
  const effective = await execFileAsync("npm", ["config", "get", "cache", "userconfig", ...consumerFlags], options);
  assert.equal(effective.stdout.trim(), `cache=${path.join(consumer, "cache")}\nuserconfig=/dev/null`);

  await execFileAsync("npm", ["pack", "--ignore-scripts", fixture, `--pack-destination=${consumer}`, ...registryFlags.split(" "), ...consumerFlags], options);
  assert.equal(readFileSync(retained, "utf8"), "retained archive");

  await execFileAsync("npm", ["install", ...localFlags.split(" "), "--offline", "--ignore-scripts", "--no-audit", "--no-fund", ...consumerFlags, `./${archive}`], options);
  assert.equal(existsSync(options.env.NPM_CONFIG_CACHE), false);
  const installed = readFileSync(path.join(consumer, "node_modules/local-install-probe/package.json"), "utf8");
  assert.deepEqual(JSON.parse(installed), JSON.parse(manifest));
  assert.deepEqual(readdirSync(otherPrefix), ["sentinel"]);
  assert.equal(readFileSync(path.join(otherPrefix, "sentinel"), "utf8"), "untouched");
});

test("the local release recipe keeps the reviewed version and prints recovery details before upload", {
  skip: process.platform === "win32",
}, async t => {
  const docs = readFileSync(new URL("../docs/releasing.md", import.meta.url), "utf8");
  const recipe = /inbox_release_tag=<latest or node20>\n([\s\S]+?)\n```/.exec(docs.replaceAll("\r\n", "\n"))[1];
  const directory = mkdtempSync(path.join(tmpdir(), "html-inbox-release-recipe-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  mkdirSync(path.join(directory, "source/packages/cli"), { recursive: true });
  mkdirSync(path.join(directory, "other/packages/cli"), { recursive: true });

  // Empty PATH keeps every external operation inside these shell fixtures.
  const fixtures = `
    inbox_release_commit=reviewed
    inbox_release_version=0.6.3
    if [ "$scenario" = wrong-version ]; then inbox_release_version=0.6.4; fi
    inbox_release_branch=main
    inbox_node20_bin="$fixture/node20"
    inbox_release_tag=latest
    mktemp() {
      test -z "\${CDPATH-}" || return 20
      test "$2" = "$TMPDIR/html-inbox-release.XXXXXXXX" || return 21
      echo "$fixture"
    }
    git() {
      if [ "$1" = rev-parse ]; then
        if [ "$scenario" = stale ] && [ "$2" = FETCH_HEAD ]; then
          echo stale
        elif [ "$scenario" = moved ] && [ "$2" = FETCH_HEAD ] && [ -n "\${confirmation-}" ]; then
          echo advanced
        else
          echo reviewed
        fi
      fi
    }
    runtime_major() {
      if [[ "$PATH" == "$inbox_node20_bin:"* ]] && [ "$scenario" != wrong-runtime ]; then
        echo 20
      else
        echo 24
      fi
    }
    check_build_environment() {
      test "$npm_config_userconfig" = /dev/null
      test -z "\${NODE_AUTH_TOKEN-}\${NPM_TOKEN-}\${NPM_CONFIG_USERCONFIG-}"
    }
    corepack() { check_build_environment; echo build; }
    node() {
      case "$1" in
        -p)
          test "$PWD" = "$fixture/source"
          if [[ "$2" == process.versions.node* ]]; then runtime_major; else echo 0.6.3; fi ;;
        -e)
          if [ "$scenario" = changed ] && [ -n "\${confirmation-}" ]; then echo changed; else echo digest; fi ;;
        scripts/release-policy.mjs)
          if [ "$EXPECTED_VERSION" != 0.6.3 ]; then return 18; fi
          test "$RELEASE_TAG" = latest
          test "$GITHUB_REF" = refs/heads/main
          if [ "$scenario" = unqualified ]; then return 19; fi
          if [ "$scenario" = denied ] && [ -n "\${confirmation-}" ]; then return 19; fi ;;
        scripts/package-smoke.mjs)
          check_build_environment
          test "$2" = "$fixture/html-inbox-0.6.3.tgz"
          echo "smoke $(runtime_major)" ;;
        source/scripts/verify-published-release.mjs)
          test "$PWD" = "$fixture"
          echo "verify $RELEASE_VERSION $RELEASE_TAG" ;;
        *) exit 2 ;;
      esac
    }
    npm() {
      if [ "$1" = pack ]; then
        check_build_environment
        test "$PWD" = "$fixture/source/packages/cli"
        test "$*" = "pack --pack-destination $fixture"
        return
      fi
      [[ " $* " == *" --ignore-scripts --fetch-retries=0 "* ]]
      [[ "$*" == *" --registry=https://registry.npmjs.org/ --scope=" ]]
      if [ "$3" = --dry-run ]; then
        check_build_environment
        return
      fi
      test "$NPM_CONFIG_USERCONFIG" = fixture
      echo "upload $2"
      return "$upload_status"
    }
  `;
  const run = (scenario, uploadStatus = 0) => execFileAsync("/bin/bash", ["-c", `${fixtures}\n${recipe} <<<"$answer"`], {
    cwd: directory,
    env: {
      PATH: directory, fixture: realpathSync(directory), upload_status: String(uploadStatus),
      CDPATH: path.join(directory, "other"), TMPDIR: scenario === "relative" ? "relative" : realpathSync(directory),
      scenario, answer: scenario === "declined" ? "no" : "publish",
      NODE_AUTH_TOKEN: "fixture", NPM_TOKEN: "fixture", NPM_CONFIG_USERCONFIG: "fixture",
    },
    timeout: 10_000,
  });

  const { stdout } = await run("accepted");
  assert.match(stdout, /smoke 24\nsmoke 20\n/);
  assert.match(stdout, /upload .*html-inbox-0\.6\.3\.tgz\nverify 0\.6\.3 latest/);
  await assert.rejects(() => run("relative"), error => error.code === 1 && !error.stdout && /TMPDIR must be absolute/.test(error.stderr));

  for (const [scenario, code] of [["stale", 1], ["wrong-version", 18], ["unqualified", 19]]) {
    await assert.rejects(() => run(scenario), error => {
      assert.equal(error.code, code);
      assert.equal(error.stdout, "");
      return true;
    }, scenario);
  }

  for (const scenario of ["moved", "changed", "denied", "declined", "wrong-runtime"]) {
    await assert.rejects(() => run(scenario), error => {
      assert.equal(error.code, scenario === "denied" ? 19 : 1);
      assert.match(error.stdout, scenario === "wrong-runtime" ? /^build\nsmoke 24\n$/ : /smoke 20\nType publish/);
      assert.doesNotMatch(error.stdout, /upload |verify 0\.6\.3/);
      return true;
    }, scenario);
  }

  await assert.rejects(() => run("upload-error", 17), error => {
    assert.equal(error.code, 17);
    assert.match(error.stdout, /Commit reviewed, html-inbox@0\.6\.3, tag latest\nArchive .*\.tgz\nIntegrity sha512-digest\n.*inspect this version.*\nupload /);
    assert.doesNotMatch(error.stdout, /verify 0\.6\.3/);
    return true;
  });
});

test("the public consumer recipe checks downloaded bytes before an isolated install", {
  skip: process.platform === "win32",
}, async t => {
  const docs = readFileSync(new URL("../docs/releasing.md", import.meta.url), "utf8");
  const recipe = /inbox_release_integrity=<tested sha512 integrity>\n([\s\S]+?)\n```/.exec(docs.replaceAll("\r\n", "\n"))[1];
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "html-inbox-consumer-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  symlinkSync(process.execPath, path.join(root, "node"));

  // No real npm on PATH. The recipe runs the real digest check and the fixture binary.
  const commands = `
    mktemp() {
      test -z "\${CDPATH-}" || return 20
      test "$2" = "$TMPDIR/html-inbox-consumer.XXXXXXXX" || return 21
      /bin/mkdir "$consumer_root"
      echo "$consumer_root"
    }
    rm() { test "$3" = "$consumer_root" && /bin/rm -rf -- "$consumer_root"; }
    npm() {
      test "$PWD" = "$consumer_root"
      case "$1" in
        pack)
          test "$*" = "pack --ignore-scripts html-inbox@0.6.3 --pack-destination=$consumer_root --registry=https://registry.npmjs.org/ --scope= --cache=$consumer_root/cache --userconfig=/dev/null"
          test ! -e node_modules
          printf verified > html-inbox-0.6.3.tgz
          echo downloaded ;;
        install)
          test "$*" = "install --no-global --location=project --prefix=. --offline --ignore-scripts --no-audit --no-fund --cache=$consumer_root/cache --userconfig=/dev/null ./html-inbox-0.6.3.tgz"
          /bin/mkdir -p node_modules/.bin
          printf '%s\\n' '#!/bin/bash' 'echo executed >&2' 'echo 0.6.3' > node_modules/.bin/html-inbox
          /bin/chmod +x node_modules/.bin/html-inbox
          echo installed ;;
        *) exit 2 ;;
      esac
    }
  `;
  const consumer = path.join(root, "consumer");
  const run = (integrity, temp = root) => execFileAsync("/bin/bash", ["-ec", commands + recipe], {
    cwd: root,
    env: {
      HOME: root, PATH: root, consumer_root: consumer, CDPATH: root, TMPDIR: temp,
      inbox_release_version: "0.6.3", inbox_release_integrity: integrity,
    },
    timeout: 10_000,
  });

  const result = await run("sha512-" + createHash("sha512").update("verified").digest("base64"));
  assert.equal(result.stdout, "downloaded\ninstalled\n");
  assert.equal(result.stderr, "executed\n");
  assert.equal(existsSync(consumer), false);
  await assert.rejects(() => run("sha512-wrong"), error => error.code === 1 && error.stdout === "downloaded\n" && !error.stderr);
  assert.equal(existsSync(consumer), false);
  await assert.rejects(() => run("unused", "relative"), error => error.code === 1 && !error.stdout && /TMPDIR must be absolute/.test(error.stderr));
  assert.equal(existsSync(consumer), false);
});

test("the hosted publish shell refuses changed bytes and a moved Git tip", {
  skip: process.platform !== "linux",
}, async t => {
  const workflow = readFileSync(new URL("../.github/workflows/publish.yml", import.meta.url), "utf8");
  const step = workflowSteps(workflow).find(step => /^ +id: upload$/m.test(step));
  const publish = step.split(/^ +run: \|$/m)[1];
  assert.match(publish, /npm publish/);

  const directory = mkdtempSync(path.join(tmpdir(), "html-inbox-publish-step-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const env = {
    HOME: directory, RUNNER_TEMP: directory, PATH: "/usr/bin:/bin",
    GITHUB_OUTPUT: path.join(directory, "output"),
    GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null", GIT_TERMINAL_PROMPT: "0",
    GITHUB_REF: "refs/heads/main",
    RELEASE_VERSION: "0.6.3", RELEASE_TAG: "latest",
  };
  const options = { cwd: directory, env, timeout: 10_000 };
  const git = (...args) => execFileAsync("git", args, options);
  await git("init", "-q", "-b", "main", "origin");
  const advance = () => git("-C", "origin", "-c", "user.name=Fixture", "-c", "user.email=test@example.invalid",
    "commit", "--allow-empty", "-q", "-m", "fixture");
  await advance();
  env.GITHUB_SHA = (await git("-C", "origin", "rev-parse", "HEAD")).stdout.trim();
  await git("init", "-q", "checkout");
  await git("-C", "checkout", "remote", "add", "origin", path.join(directory, "origin"));
  const config = await git("-C", "checkout", "config", "--list", "--name-only");
  assert.doesNotMatch(config.stdout, /extraheader|credential/i);

  mkdirSync(path.join(directory, "download"));
  const archive = path.join(directory, "download", "html-inbox-0.6.3.tgz");
  writeFileSync(archive, "smoke-tested bytes");
  env.EXPECTED_SHA512 = (await execFileAsync("sha512sum", [archive], options)).stdout.split(" ")[0];

  // Only the local Git origin and checksum tools are real. Never invoke npm.
  const run = (digest = env.EXPECTED_SHA512, uploadStatus = 0) => execFileAsync("/bin/bash", ["-e", "-c", `
    npm() { echo "recorded $*"; return ${uploadStatus}; }
    ${publish}
  `], { ...options, env: { ...env, EXPECTED_SHA512: digest }, cwd: path.join(directory, "checkout") });
  const { stdout } = await run();
  assert.equal((await git("-C", "checkout", "rev-parse", "FETCH_HEAD")).stdout.trim(), env.GITHUB_SHA);
  assert.match(stdout, /recorded publish \.\/html-inbox-0\.6\.3\.tgz --ignore-scripts --fetch-retries=0 --access public --tag latest --registry=https:\/\/registry\.npmjs\.org\/ --scope=$/m);
  assert.equal(readFileSync(env.GITHUB_OUTPUT, "utf8"), "attempted=true\n");
  rmSync(env.GITHUB_OUTPUT);

  await assert.rejects(() => run(env.EXPECTED_SHA512, 17), error => error.code === 17);
  assert.equal(readFileSync(env.GITHUB_OUTPUT, "utf8"), "attempted=true\n");
  rmSync(env.GITHUB_OUTPUT);

  function assertRefusal(diagnostic, digest) {
    return assert.rejects(() => run(digest), error => {
      assert.equal(error.code, 1);
      assert.match(error.stdout + error.stderr, diagnostic);
      assert.doesNotMatch(error.stdout, /recorded publish/);
      assert.throws(() => readFileSync(env.GITHUB_OUTPUT), { code: "ENOENT" });
      return true;
    });
  }

  for (const digest of ["", "not-a-digest"]) {
    await assertRefusal(/Missing or invalid build SHA-512/, digest);
  }

  writeFileSync(archive, "changed bytes");
  await assertRefusal(/html-inbox-0\.6\.3\.tgz: FAILED/);

  writeFileSync(archive, "smoke-tested bytes");
  await advance();
  const tip = (await git("-C", "origin", "rev-parse", "HEAD")).stdout.trim();
  await assertRefusal(new RegExp(`Branch refs/heads/main moved from ${env.GITHUB_SHA} to ${tip}`));
});
