import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import vm from "node:vm";

const [source, oldNode, floorNode, newNode] = process.argv.slice(2);
assert(source && oldNode && floorNode && newNode, "Pass an extracted 0.7.4 package directory and Node 20, 24.19.0 and 26 binaries");
const banner = readFileSync(new URL("runtime-floor.cjs", import.meta.url), "utf8");
const diagnostic = "html-inbox: Node.js 24.19.0 or newer is required. For Node 20 use html-inbox@0.7.\n";

// Test the exact banner text, including the patch boundary and prerelease policy.
for (const [version, supported] of [
  ["20.20.2", false], ["23.99.99", false], ["24.18.99", false], ["24.19.0-rc.1", false],
  ["24.19.0", true], ["24.19.1", true], ["25.0.0", true], ["26.0.0", true],
]) {
  let exitCode;
  let stderr = "";
  const process = {
    versions: { node: version },
    stderr: { write: message => { stderr += message; } },
    exit: code => { exitCode = code; },
  };

  vm.runInNewContext(banner, { process });
  assert.equal(exitCode, supported ? undefined : 1);
  assert.equal(stderr, supported ? "" : diagnostic);
}

const root = mkdtempSync(path.join(tmpdir(), "runtime-floor-"));
const bundle = path.join(root, "bundle");
const entry = path.join(bundle, "index.js");

function run(runtime, args) {
  const child = spawnSync(path.resolve(runtime), args, {
    cwd: root, timeout: 5000, killSignal: "SIGKILL", encoding: "utf8",
    env: { HOME: root, TMPDIR: root, HTML_INBOX_HOME: path.join(root, "library"),
      HTML_INBOX_CATALOG_HOME: path.join(root, "catalog") },
  });

  if (child.error) throw child.error;
  assert.equal(child.signal, null);
  return child;
}

try {
  const manifest = JSON.parse(readFileSync(path.resolve(source, "package.json"), "utf8"));
  assert.equal(manifest.name, "html-inbox");
  assert.equal(manifest.version, "0.7.4");
  cpSync(path.resolve(source, "bundle"), bundle, { recursive: true });
  writeFileSync(path.join(root, "package.json"), JSON.stringify(manifest));

  const original = readFileSync(entry, "utf8");
  const shebang = "#!/usr/bin/env node\n";
  assert(original.startsWith(shebang));
  const instrumented = shebang + banner + 'require("node:fs").writeFileSync("entered", "yes");\n' + original.slice(shebang.length);
  writeFileSync(entry, instrumented);

  const version = runtime => run(runtime, ["--version"]).stdout.trim();
  assert.match(version(oldNode), /^v20\./);
  assert.equal(version(floorNode), "v24.19.0");
  assert.match(version(newNode), /^v26\./);

  const invocations = [
    ["--version"], ["--help"], ["list", "--json"], ["preferences", "--appearance", "dark"],
    ["--internal-viewer-owner-preflight", "{}"], ["__delete-document"],
    ["sync", "worker", "start", "--foreground"], ["viewer", "--foreground"],
  ];
  for (const args of invocations) {
    const child = run(oldNode, [entry, ...args]);
    assert.equal(child.status, 1);
    assert.equal(child.stdout, "");
    assert.equal(child.stderr, diagnostic);
    assert.deepEqual(readdirSync(root).sort(), ["bundle", "package.json"]);
  }

  for (const node of [floorNode, newNode]) {
    const child = run(node, [entry, "--version"]);
    assert.equal(child.status, 0, child.stderr);
    assert.equal(child.stdout.trim(), manifest.version);
    assert.equal(readFileSync(path.join(root, "entered"), "utf8"), "yes");
    rmSync(path.join(root, "entered"));
  }

  console.log("Runtime prototype passed", [oldNode, floorNode, newNode].map(version), invocations.length, "unsupported entry checks");
} finally {
  rmSync(root, { recursive: true, force: true });
}
