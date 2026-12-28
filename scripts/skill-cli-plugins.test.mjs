import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { test } from "node:test";
import { selectSkillFiles } from "./build-plugins.mjs";

const git = (...args) => execFileSync("git", args, { cwd: new URL("../", import.meta.url), encoding: "utf8" });
const tracked = git("ls-tree", "-r", "--name-only", "-z", "HEAD", "--", "skills").split("\0").filter(Boolean);
const guide = "skills/html-inbox/references/managed-sync.md";
const helper = "skills/html-inbox-remote/scripts/remote.cjs";
const original = tracked.filter(file => file !== guide && file !== helper);

test("every committed skill resource is explicitly packaged", () => {
  const files = selectSkillFiles(tracked, file => git("cat-file", "blob", "HEAD:" + file));
  assert.deepEqual(files.sort(), tracked.toSorted());
});

test("include the managed sync guide and remote helper together or neither", () => {
  const read = () => "";
  const pair = [...original, guide, helper];

  assert.deepEqual(selectSkillFiles(original, read).sort(), original.toSorted());
  assert.deepEqual(selectSkillFiles([...pair, "skills/html-inbox/.env"], read).sort(), pair.toSorted());
  assert.throws(() => selectSkillFiles([...original, guide], read), /Missing plugin resource: .*remote.cjs/);
  assert.throws(() => selectSkillFiles([...original, helper], read), /Missing plugin resource: .*managed-sync.md/);
});

test("reject missing local references even when both optional resources are absent", () => {
  const read = file => file === "skills/html-inbox/SKILL.md" ? "[guide](./references/managed-sync.md)" : "";
  assert.throws(() => selectSkillFiles(original, read), /unpackaged resource: .*managed-sync.md/);
});
