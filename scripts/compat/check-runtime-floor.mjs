import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";

const diagnostic = "html-inbox: Node.js 24.19.0 or newer is required. For Node 20 use html-inbox@0.7.\n";
const invocations = [
  ["--version"], ["--help"], ["list", "--json"], ["preferences", "--appearance", "dark"],
  ["--internal-viewer-owner-preflight", "{}"], ["__delete-document"],
  ["sync", "worker", "start", "--foreground"], ["viewer", "--foreground"],
];

async function invoke(node, args, root, ipc = false) {
  const child = spawn(node, args, {
    cwd: root,
    env: {
      SystemRoot: process.env.SystemRoot,
      HOME: root, USERPROFILE: root, TMPDIR: root, TEMP: root, TMP: root,
      HTML_INBOX_HOME: path.join(root, "library"),
      HTML_INBOX_CATALOG_HOME: path.join(root, "catalog"),
    },
    stdio: ipc ? ["ignore", "pipe", "pipe", "ipc"] : ["ignore", "pipe", "pipe"],
    timeout: 10_000,
    killSignal: "SIGKILL",
  });
  let stdout = "";
  let stderr = "";
  child.stdout.setEncoding("utf8").on("data", text => { stdout += text; });
  child.stderr.setEncoding("utf8").on("data", text => { stderr += text; });
  const [code, signal] = await once(child, "close");
  assert.equal(signal, null, args.join(" "));

  return { code, stdout, stderr };
}

// Every package smoke simulates the patch just below the floor. The standalone
// command exercises the same installed entry with an actual Node 20 binary.
export async function checkRuntimeFloor(entry, node20) {
  const root = await mkdtemp(path.join(tmpdir(), "runtime-refusal-"));
  const preload = path.join(root, "preload.cjs");

  try {
    if (node20) {
      const version = await invoke(node20, ["--version"], root);
      assert.equal(version.code, 0);
      assert.match(version.stdout.trim(), /^v20\./);
    }

    await writeFile(preload, `
${node20 ? "" : 'Object.defineProperty(process.versions, "node", { value: "24.18.99" });'}
const Module = require("node:module");
const load = Module._load;
Module._load = function (request, ...args) {
  if (/\\.index\\.js$/.test(request) || /^(node:)?(child_process|http|https|net|tls)$/.test(request)) {
    throw new Error("Unexpected module before runtime refusal: " + request);
  }
  return load.call(this, request, ...args);
};
`);

    for (const args of invocations) {
      const ipc = args[0] === "__delete-document";
      const result = await invoke(node20 ?? process.execPath, ["--require", preload, entry, ...args], root, ipc);
      assert.deepEqual(result, { code: 1, stdout: "", stderr: diagnostic }, args.join(" "));
      assert.deepEqual(await readdir(root), ["preload.cjs"]);
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }

  console.log("Runtime refusal passed", node20 ? "on Node 20" : "with simulated Node 24.18.99", invocations.length, "entry checks");
}

if (process.argv[1] && pathToFileURL(realpathSync(process.argv[1])).href === import.meta.url) {
  assert.equal(process.argv.length, 4, "Expected the installed bundle/index.js and Node 20 paths");
  await checkRuntimeFloor(path.resolve(process.argv[2]), path.resolve(process.argv[3]));
}
