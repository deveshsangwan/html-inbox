import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync, copyFileSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const id = "e880c643-33eb-4098-a877-60032bc782e2";
const commands = {
  list: ["list", "--json"],
  preferences: ["preferences", "--appearance", "dark", "--json"],
  delete: ["delete", id, "--force", "--json"],
};

function run(executable, root, args, catalog = "reader") {
  const result = spawnSync(process.execPath, [executable, ...args], {
    cwd: root,
    env: {
      HOME: root,
      TMPDIR: root,
      PATH: process.env.PATH,
      HTML_INBOX_HOME: join(root, "library"),
      HTML_INBOX_CATALOG_HOME: join(root, catalog),
    },
    encoding: "utf8",
    timeout: 45_000,
    killSignal: "SIGKILL",
  });

  if (result.error) throw result.error;
  assert.equal(result.signal, null, `Unexpected signal running ${args[0]}`);
  assert([0, 1].includes(result.status), `Unexpected exit ${result.status} running ${args[0]}`);

  return result;
}

function requireSuccess(result) {
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}

// Preserve each mode explicitly. A recursive copy can create directories using
// the caller's umask, invalidating the positive control before any format check.
export function copyTree(source, target) {
  const info = lstatSync(source);
  const mode = info.mode & 0o777;

  if (info.isFile()) {
    copyFileSync(source, target);
    chmodSync(target, mode);
    return;
  }

  assert(info.isDirectory(), "Unexpected fixture entry");
  mkdirSync(target, { recursive: true, mode });
  chmodSync(target, mode);

  for (const name of readdirSync(source)) {
    copyTree(join(source, name), join(target, name));
  }
}

function seedLibrary(seed, root) {
  const home = join(root, "library");
  const create = (...args) => requireSuccess(run(seed, root, [...args, "--json"], "seed"));
  create("inbox", "create", "probe", "--home", home);

  const document = join(home, "documents", id);
  mkdirSync(document, { recursive: true, mode: 0o700 });
  writeFileSync(join(document, "metadata.json"), JSON.stringify({
    schemaVersion: 1, id, title: "Probe", type: "report",
    createdAt: "2026-01-01T00:00:00.000Z", sourceFileName: "probe.html",
  }), { mode: 0o600 });
  writeFileSync(join(document, "index.html"), "<!doctype html><html><title>Probe</title><body>probe</body></html>", { mode: 0o600 });
  copyTree(home, join(root, "ordinary"));

  assert.equal(JSON.parse(create("sync", "enroll", "--inbox", "probe", "--yes")).enrolled, true);
  assert.equal(JSON.parse(create("list"))[0].id, id);
  copyTree(home, join(root, "managed"));
}

const layouts = [
  "ordinary", "managed", "missing-ledger", "unknown-schema", "truncated-ledger",
  "interrupted-enrollment", "unknown-barrier", "missing-barrier", "both-missing", "ordinary-over-unknown",
];

function restoreLayout(root, layout) {
  const home = join(root, "library");
  // Preserve the path and inode bound into the real ledger's ownership anchor.
  for (const entry of readdirSync(home)) {
    rmSync(join(home, entry), { recursive: true });
  }

  copyTree(join(root, layout === "ordinary" ? "ordinary" : "managed"), home);
  if (layout === "ordinary" || layout === "managed") return;

  const barrier = join(home, "documents");
  const ledger = join(home, "sync", "ledger.json");
  const value = JSON.parse(readFileSync(ledger, "utf8"));

  if (layout === "missing-ledger" || layout === "both-missing") rmSync(ledger);
  if (layout === "missing-barrier" || layout === "both-missing") rmSync(barrier);
  if (layout === "truncated-ledger") writeFileSync(ledger, '{"schemaVersion":1,');
  if (layout === "unknown-barrier") writeFileSync(barrier, "HTML Inbox managed store v3\n");
  if (layout === "interrupted-enrollment") {
    value.migration.phase = "enrolling";
    writeFileSync(ledger, JSON.stringify(value));
  }

  if (layout === "unknown-schema" || layout === "ordinary-over-unknown") {
    value.schemaVersion = 999;
    writeFileSync(ledger, JSON.stringify(value));
  }

  if (layout === "ordinary-over-unknown") {
    rmSync(barrier);
    copyTree(join(root, "ordinary", "documents"), barrier);
  }
}

export function snapshot(home) {
  const entries = new Map();

  function visit(relative) {
    const path = join(home, relative);
    const info = lstatSync(path, { bigint: true });
    assert(info.isFile() || info.isDirectory(), "Unexpected fixture entry");
    const digest = info.isFile() ? createHash("sha256").update(readFileSync(path)).digest("hex") : "";
    entries.set(relative, {
      identity: [info.dev, info.ino, info.mode, info.nlink, digest].join("/"),
      times: [info.mtimeNs, info.ctimeNs].join("/"),
    });

    if (info.isDirectory()) {
      for (const name of readdirSync(path)) visit(join(relative, name));
    }
  }

  visit(".");
  return entries;
}

export function changes(before, after) {
  const changed = [];
  const touched = [];
  for (const path of [...new Set([...before.keys(), ...after.keys()])].sort()) {
    const old = before.get(path);
    const current = after.get(path);
    if (old?.identity !== current?.identity) {
      changed.push(path);
    } else if (old.times !== current.times) {
      touched.push(path);
    }
  }

  return { changed, touched };
}

export function observe(command, result, root) {
  if (result.status !== 0) {
    assert(result.stderr.trim(), "Error exit without a diagnostic");
    const diagnostic = result.stderr.trim().split("\n")[0]
      .replaceAll(root, "<fixture>")
      .replace(/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}/gi, "<uuid>")
      .slice(0, 300);

    return { outcome: "error", diagnostic };
  }

  const output = JSON.parse(result.stdout);
  if (command === "list") {
    assert(Array.isArray(output));
    if (!output.length) return { outcome: "empty" };
    assert.deepEqual(output.map(document => document.id), [id]);
    return { outcome: "listed" };
  }

  if (command === "delete") {
    assert.equal(output.metadata.id, id);
    return { outcome: "deleted" };
  }

  assert.equal(command, "preferences");
  assert.equal(output.appearance, "dark");
  return { outcome: "saved" };
}

function probe(executable, root, layout, command) {
  restoreLayout(root, layout);
  const home = join(root, "library");
  const before = snapshot(home);
  const result = run(executable, root, commands[command]);
  const delta = changes(before, snapshot(home));

  return { command, exit: result.status, ...observe(command, result, root), ...delta };
}

export function checkControl(version, layout, rows) {
  const context = `Failed ${layout} control for ${version}: ${JSON.stringify(rows)}`;
  assert.deepEqual(rows?.map(row => [row.command, row.exit, row.outcome]), [
    ["list", 0, "listed"], ["preferences", 0, "saved"], ["delete", 0, "deleted"],
  ], context);

  const deletedPath = layout === "managed" ? "sync/ledger.json" : `documents/${id}/metadata.json`;
  assert(rows[1].changed.includes("preferences.json"), context);
  assert(rows[2].changed.includes(deletedPath), context);
}

function probeClient(executable, root) {
  const version = requireSuccess(run(executable, root, ["--version"]));
  const observations = {};
  const supportsManaged = version === "0.6.2" || /^0\.7\./.test(version);

  for (const layout of layouts) {
    const rows = Object.keys(commands).map(command => probe(executable, root, layout, command));

    if (layout === "ordinary" || (layout === "managed" && supportsManaged)) {
      checkControl(version, layout, rows);
    }

    observations[layout] = rows;
  }

  return { version, observations };
}

function main([seedPath, ...clientPaths]) {
  assert(process.platform !== "win32", "Managed fixtures require POSIX");
  assert(seedPath && clientPaths.length, "Pass a seed CLI entry and at least one client CLI entry");
  const seed = realpathSync(seedPath);
  const clients = clientPaths.map(path => realpathSync(path));
  const root = realpathSync(mkdtempSync(join(tmpdir(), "html-inbox-refusal-")));

  try {
    const version = requireSuccess(run(seed, root, ["--version"]));
    seedLibrary(seed, root);
    const results = clients.map(client => probeClient(client, root));
    console.log(JSON.stringify({ node: process.version, platform: process.platform, seed: version, results }, null, 2));
  } finally {
    rmSync(root, { recursive: true });
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  main(process.argv.slice(2));
}
