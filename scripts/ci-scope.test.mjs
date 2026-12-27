import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { planChecks, planForEvent, workflowOutputs } from "./ci-scope.mjs";

const all = { source: true, skills: true, browser: true, tests: [] };
const site = { source: false, skills: false, browser: false, tests: [] };
const changed = (...paths) => planChecks(paths.map((path) => ({ path, status: "M" })));

test("pushes, incomplete input, shared files and unknown paths select all groups", () => {
  assert.deepEqual(planForEvent("push", "a".repeat(40)), all);
  assert.deepEqual(planForEvent("pull_request", "missing"), all);
  assert.deepEqual(changed(), all);

  for (const file of ["package.json", "pnpm-lock.yaml", "scripts/package-tailscale-fixture.mjs",
    ".github/workflows/verify.yml", "scripts/ci-scope.mjs", "new/path",
    "scripts/verify-site.mjs", "scripts/site-theme.test.mjs"]) {
    assert.deepEqual(changed("README.md", file), all);
  }
});

test("independent checks combine across files and product edits override focused tests", () => {
  assert.deepEqual(changed("docs/adr/design.md", "site/index.html", "SECURITY.md"), site);
  assert.deepEqual(changed("skills/html-inbox/SKILL.md"), { ...site, skills: true });
  assert.deepEqual(changed("scripts/viewer-browser.test.mjs"), { ...site, browser: true });
  assert.deepEqual(changed("scripts/browser-fixtures.mjs", "scripts/skill-cli-fixtures.mjs"),
    { ...site, skills: true, browser: true });

  const standalone = workflowOutputs(changed("skills/html-inbox/SKILL.md"), false);
  const shared = workflowOutputs(all, false);
  assert.deepEqual(standalone.skillsMatrix, [...shared.skillsMatrix, { os: "macos-latest", node: 26 }]);
  assert.deepEqual(shared.skillsMatrix.map(({ os, node }) => `${os} ${node}`),
    ["ubuntu-latest 20", "ubuntu-latest 24.19.0", "ubuntu-latest 26", "windows-latest 24.19.0"]);

  const file = "packages/cli/src/a.test.ts";
  assert.deepEqual(changed(file, "README.md"), { ...site, source: true, tests: ["a.test.js"] });
  assert.deepEqual(changed(file, "scripts/bench/run.py"), { ...site, source: true });
  assert.deepEqual(changed(file, "packages/cli/src/a.ts"), { ...all, skills: false });
  assert.deepEqual(planChecks([{ path: file, status: "D" }]), { ...all, skills: false });
  assert.deepEqual(changed(...Array.from({ length: 7 }, (_, i) => "packages/cli/src/a" + i + ".test.ts")),
    { ...site, source: true });
});

test("Verify requires the shared macOS skill check when both groups run", { skip: process.platform === "win32" }, () => {
  const workflow = readFileSync(new URL("../.github/workflows/verify.yml", import.meta.url), "utf8");
  const [native, verify] = workflow.split("\n  browser-native:\n")[1].split("\n  verify:\n");
  const standalone = workflowOutputs({ ...site, skills: true }, false);
  const mac = standalone.skillsMatrix.find(({ os }) => os === "macos-latest");
  assert.equal(native.match(/- os: macos-latest\s+node: (\S+)/)?.[1], String(mac.node));
  assert.ok(native.includes("macosSkills: ${{ steps.macos_skills.outputs.result }}"));
  assert.ok(verify.includes("MACOS_SKILLS: ${{ needs.browser-native.outputs.macosSkills }}"));

  const guard = verify.split("        run: |\n")[1];
  function check(skills, browser, result) {
    const selected = value => value ? "true:success" : "false:skipped";
    execFileSync("bash", ["-ec", guard], {
      env: {
        PATH: process.env.PATH, PLAN: "success", PREVIEW: "false", SOURCE: selected(false),
        SKILLS: selected(skills), LINUX: selected(browser), NATIVE: selected(browser), MACOS_SKILLS: result,
      },
    });
  }

  check(true, false, "");
  check(false, true, "");
  check(true, true, "success");
  for (const result of ["", "skipped", "failure"]) {
    assert.throws(() => check(true, true, result), { status: 1 });
  }
});

test("the merge diff includes earlier commits and the old side of a rename", (t) => {
  const cwd = mkdtempSync(path.join(tmpdir(), "verify-plan-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));

  const git = (...args) => execFileSync("git", ["-c", "user.name=Fixture", "-c", "user.email=ci@example.invalid",
    "-c", "commit.gpgSign=false", ...args], { cwd, encoding: "utf8" }).trim();
  git("init", "-q", "-b", "base");
  mkdirSync(path.join(cwd, "skills"));
  writeFileSync(path.join(cwd, "skills", "old.md"), "fixture");
  git("add", ".");
  git("commit", "-qm", "base");
  const base = git("rev-parse", "HEAD");
  assert.deepEqual(planForEvent("pull_request", base, cwd), all);

  git("switch", "-qc", "topic");
  git("mv", "skills/old.md", "README.md");
  git("commit", "-qm", "move");
  mkdirSync(path.join(cwd, "docs"));
  const filename = process.platform === "win32" ? "two words.md" : "two\nlines.md";
  writeFileSync(path.join(cwd, "docs", filename), "example");
  git("add", ".");
  git("commit", "-qm", "docs");
  const topic = git("rev-parse", "HEAD");
  git("switch", "-q", "base");
  writeFileSync(path.join(cwd, "package.json"), "{}");
  git("add", ".");
  git("commit", "-qm", "base advances independently");
  git("merge", "-q", "--no-ff", "-m", "merge", "topic");

  assert.deepEqual(planForEvent("pull_request", topic, cwd), { ...site, skills: true });
  assert.deepEqual(planForEvent("pull_request", base, cwd), all);
});

test("the source matrix runs each group once and keeps timing-sensitive suites off general runners", () => {
  const source = changed("packages/cli/src/index.ts");
  const focused = changed("packages/cli/src/index.test.ts");

  for (const [plan, draft, preview] of [
    [all, true, false], [source, false, false], [source, true, true],
    [focused, true, false], [focused, false, false],
  ]) {
    const outputs = workflowOutputs(plan, draft);
    assert.equal(outputs.preview, preview);

    const actual = outputs.matrix.map(({ os, node, shard }) => `${os} ${node} ${shard}`);
    const expected = ["windows-latest 24.19.0 1/1"];
    for (const platform of preview ? ["ubuntu-latest 24.19.0"] : ["ubuntu-latest 26", "ubuntu-latest 24.19.0", "macos-latest 26"]) {
      const groups = plan === focused ? ["1/1"] : ["1/2", "2/2", "general"];
      expected.push(...groups.map((name) => `${platform} ${name}`));
    }

    assert.deepEqual(actual.sort(), expected.sort());
  }
});

test("only broad source drafts without skills can use shortened feedback", () => {
  for (const plan of [all, site, changed(".github/workflows/verify.yml"), changed("unknown"),
    changed("packages/cli/src/a.test.ts"), changed("packages/cli/src/index.ts", "skills/x.md")]) {
    assert.equal(workflowOutputs(plan, true).preview, false);
  }
});
