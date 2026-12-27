import assert from "node:assert/strict";
import { chmodSync, lstatSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { checkRefusal } from "./check-refusal.mjs";
import { changes, copyTree, observe, snapshot } from "./legacy-refusal.mjs";

test("an empty library is a successful read, even if the CLI emitted a warning", () => {
  const result = { status: 0, stdout: "[]", stderr: "warning" };
  assert.deepEqual(observe("list", result, "/fixture"), { outcome: "empty" });
  assert.throws(() => observe("list", { ...result, stdout: "{}" }, "/fixture"));
  assert.throws(() => observe("list", { ...result, stdout: '[{"id":"unexpected"}]' }, "/fixture"));
});

test("a CLI error is recorded without calling it a safe refusal", () => {
  const failed = { status: 1, stdout: "", stderr: "cannot open /fixture/library/12345678-aaaa-4000-8000-aabbccddeeff\nignored detail" };
  assert.deepEqual(observe("delete", failed, "/fixture"), {
    outcome: "error", diagnostic: "cannot open <fixture>/library/<uuid>",
  });
  assert.throws(() => observe("list", { ...failed, stderr: "" }, "/fixture"));
});

test("success exits with unrelated writer output fail the measurement", () => {
  const result = { status: 0, stdout: '{"appearance":"system","metadata":{"id":"other"}}' };
  assert.throws(() => observe("preferences", result, "/fixture"));
  assert.throws(() => observe("delete", result, "/fixture"));
});

test("identify new, replaced, edited, permission-changed and deleted paths", { skip: process.platform === "win32" }, (t) => {
  const root = mkdtempSync(join(tmpdir(), "refusal-observer-"));
  t.after(() => rmSync(root, { recursive: true }));
  for (const name of ["replace", "edit", "chmod", "remove", "stable"]) {
    writeFileSync(join(root, name), "a", { mode: 0o600 });
  }
  const before = snapshot(root);

  writeFileSync(join(root, "new"), "a");
  writeFileSync(join(root, "replacement"), "a", { mode: 0o600 });
  renameSync(join(root, "replacement"), join(root, "replace"));
  writeFileSync(join(root, "edit"), "b");
  chmodSync(join(root, "chmod"), 0o400);
  rmSync(join(root, "remove"));

  assert.deepEqual(changes(before, snapshot(root)).changed, ["chmod", "edit", "new", "remove", "replace"]);
});

test("a timestamp change stays visible separately from content or identity changes", () => {
  const before = new Map([[".", { identity: "same", times: "a" }]]);
  const after = new Map([[".", { identity: "same", times: "b" }]]);

  assert.deepEqual(changes(before, after), { changed: [], touched: ["."] });
});

test("restoring the fixture keeps the anchor and private modes", { skip: process.platform === "win32" }, (t) => {
  const root = mkdtempSync(join(tmpdir(), "refusal-restore-"));
  t.after(() => rmSync(root, { recursive: true }));
  const source = join(root, "source");
  const target = join(root, "target");
  mkdirSync(join(source, "sync"), { mode: 0o700, recursive: true });
  writeFileSync(join(source, "sync", "ledger.json"), "{}", { mode: 0o600 });
  mkdirSync(target);
  chmodSync(target, 0o755);
  const anchor = lstatSync(target).ino;

  copyTree(source, target);

  assert.equal(lstatSync(target).ino, anchor);
  assert.equal(lstatSync(target).mode & 0o777, 0o700);
  assert.equal(lstatSync(join(target, "sync")).mode & 0o777, 0o700);
  assert.equal(lstatSync(join(target, "sync", "ledger.json")).mode & 0o777, 0o600);
});

test("a refusal must cover every command and leave the fixture intact", () => {
  const observations = Object.fromEntries([
    "missing-ledger", "unknown-schema", "truncated-ledger", "interrupted-enrollment",
    "unknown-barrier", "missing-barrier", "both-missing", "ordinary-over-unknown",
  ].map(name => [name, ["list", "preferences", "delete"].map(command => ({
    command, outcome: "error", exit: 1, diagnostic: "unknown format", changed: [], touched: [],
  }))]));
  const result = { version: "0.7.4", observations };
  checkRefusal(result);

  for (const mutation of [{ outcome: "empty", exit: 0 }, { changed: ["documents"] }, { touched: ["."] }]) {
    const copy = structuredClone(result);
    Object.assign(copy.observations["missing-barrier"][0], mutation);
    assert.throws(() => checkRefusal(copy), /missing-barrier list/);
  }

  observations["unknown-schema"].pop();
  assert.throws(() => checkRefusal(result), /unknown-schema/);
});
