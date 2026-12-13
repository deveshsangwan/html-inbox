import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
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
    ".github/workflows/verify.yml", "scripts/ci-scope.mjs", "new/path"]) {
    assert.deepEqual(changed("README.md", file), all);
  }
});

test("independent checks combine across files and product edits override focused tests", () => {
  assert.deepEqual(changed("docs/adr/design.md", "site/index.html", "SECURITY.md"), site);
  assert.deepEqual(changed("skills/html-inbox/SKILL.md"), { ...site, skills: true });
  assert.deepEqual(changed("scripts/viewer-browser.test.mjs"), { ...site, browser: true });
  assert.deepEqual(changed("scripts/browser-fixtures.mjs", "scripts/skill-cli-fixtures.mjs"),
    { ...site, skills: true, browser: true });

  const file = "packages/cli/src/a.test.ts";
  assert.deepEqual(changed(file, "README.md"), { ...site, source: true, tests: ["a.test.js"] });
  assert.deepEqual(changed(file, "scripts/bench/run.py"), { ...site, source: true });
  assert.deepEqual(changed(file, "packages/cli/src/a.ts"), { ...all, skills: false });
  assert.deepEqual(planChecks([{ path: file, status: "D" }]), { ...all, skills: false });
  assert.deepEqual(changed(...Array.from({ length: 7 }, (_, i) => "packages/cli/src/a" + i + ".test.ts")),
    { ...site, source: true });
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

  git("switch", "-qc", "topic");
  git("mv", "skills/old.md", "README.md");
  git("commit", "-qm", "move");
  mkdirSync(path.join(cwd, "docs"));
  writeFileSync(path.join(cwd, "docs", "two\nlines.md"), "example");
  git("add", ".");
  git("commit", "-qm", "docs");
  const topic = git("rev-parse", "HEAD");
  git("switch", "-q", "base");
  git("merge", "-q", "--no-ff", "-m", "merge", "topic");

  assert.deepEqual(planForEvent("pull_request", base, cwd), { ...site, skills: true });
  assert.deepEqual(planForEvent("pull_request", topic, cwd), all);
});

test("draft source feedback expands on review and never narrows shared or unknown changes", () => {
  const source = changed("packages/cli/src/index.ts");
  const draft = workflowOutputs(source, true);

  assert.equal(draft.preview, true);
  assert.deepEqual(draft.nodes, [24]);
  assert.deepEqual(draft.shards, ["1/2", "2/2", "general"]);
  assert.deepEqual(workflowOutputs(source, false), { ...draft, preview: false, nodes: [20, 24] });

  for (const plan of [all, site, changed(".github/workflows/verify.yml"), changed("unknown"),
    changed("packages/cli/src/a.test.ts"), changed("packages/cli/src/index.ts", "skills/x.md")]) {
    assert.equal(workflowOutputs(plan, true).preview, false);
    assert.deepEqual(workflowOutputs(plan, true).nodes, [20, 24]);
  }
});
