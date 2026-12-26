import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { realpath, writeFile } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";
import { renderSyncSupervisor, type SyncSupervisorDefinition } from "./sync-supervisor";
import { temporaryHome } from "./test-fixtures";

const runFile = promisify(execFile);

function definition(): SyncSupervisorDefinition {
  return { schemaVersion: 1, platform: "systemd", inboxId: randomUUID(), home: "/synthetic/home $cash%name", user: "fixture", nodePath: "/synthetic/node $binary", cliPath: "/synthetic/cli $entry.js" };
}

test("supervisor templates escape literal dollar/percent paths, reject control characters, and expose no credential values", () => {
  const value = definition();
  const systemd = renderSyncSupervisor(value);
  const lines = systemd.split("\n");
  assert(lines.includes("WorkingDirectory=/synthetic/home $cash%%name"));
  assert(lines.includes('Environment="HOME=/synthetic/home $cash%%name"'));
  assert(lines.includes('Environment="HTML_INBOX_HOME=/synthetic/home $cash%%name"'));
  assert(lines.includes('ExecStart="/synthetic/node $$binary" "/synthetic/cli $$entry.js" "sync" "worker" "start" "--foreground" "--home" "/synthetic/home $$cash%%name"'));

  assert(systemd.includes("UMask=0077"));
  assert(systemd.includes("WantedBy=multi-user.target"));
  const launchd = renderSyncSupervisor({ ...value, platform: "launchd" });
  assert(launchd.includes("<key>RunAtLoad</key><true/>"));
  assert(launchd.includes("<key>UserName</key><string>fixture</string>"));
  assert(launchd.includes("<key>SuccessfulExit</key><false/>"));
  for (const key of ["home", "nodePath", "cliPath"]) {
    assert.throws(() => renderSyncSupervisor({ ...value, [key]: "/synthetic/path\nExecStart=/unsafe" }), /control characters/);
  }
});

test("systemd working directories preserve literal quotes, backslashes and trailing spaces", () => {
  for (const [home, expected] of [
    ['/synthetic/"inbox"\\files', '/synthetic/"inbox"\\files'],
    ["/synthetic/inbox\\", "/synthetic/inbox\\/"],
    ["/synthetic/inbox ", "/synthetic/inbox /"],
  ]) {
    const unit = renderSyncSupervisor({ ...definition(), home });

    assert(unit.split("\n").includes("WorkingDirectory=" + expected));
  }
});

test("systemd accepts the rendered sync service", { skip: !existsSync("/usr/bin/systemd-analyze") }, async (t) => {
  const root = await temporaryHome(t);
  const service = path.join(root, "html-inbox-sync.service");
  const unit = renderSyncSupervisor({ ...definition(), nodePath: process.execPath, cliPath: path.join(__dirname, "index.js") });

  // Supply the required target locally so verification never loads host units.
  await writeFile(path.join(root, "sysinit.target"), "[Unit]\nDescription=Test sysinit\n");
  await writeFile(service, unit);

  await runFile("/usr/bin/systemd-analyze", ["verify", "--generators=no", "--man=no", service], {
    env: { SYSTEMD_UNIT_PATH: root },
    timeout: 5000,
  });
});

test("public root-owned supervisor definition uses its checked handle and refuses shared write permissions", { skip: process.platform === "win32" }, async (t) => {
  const root = await realpath(await temporaryHome(t));
  const file = path.join(root, "synthetic.service");
  await writeFile(file, "public definition bytes", { mode: 0o644 });
  const script = `
    const assert = require("node:assert/strict");
    const fs = require("node:fs/promises");
    const [modulePath, target] = process.argv.slice(1);
    const perform = fs.open;
    let hits = 0;
    let unsafe = false;
    fs.open = async (...args) => {
      const file = await perform(...args);
      const stat = file.stat.bind(file);
      file.stat = async () => {
        const info = await stat();
        Object.defineProperty(info, "uid", { value: 0 });
        if (unsafe) Object.defineProperty(info, "mode", { value: info.mode | 0o002 });
        hits += 1;
        return info;
      };
      return file;
    };
    (async () => {
      const { readPublicSyncDefinition } = require(modulePath);
      assert.equal(await readPublicSyncDefinition(target), "public definition bytes");
      unsafe = true;
      await assert.rejects(readPublicSyncDefinition(target), /without shared write/);
      assert.equal(hits, 2);
      process.stdout.write(JSON.stringify({ rootOwnedChecks: hits }));
    })().catch(error => { console.error(error); process.exitCode = 1; });
  `;
  const result = await runFile(process.execPath, ["-e", script, path.join(__dirname, "sync-public-definition.js"), file], { timeout: 5000 });
  assert.deepEqual(JSON.parse(result.stdout), { rootOwnedChecks: 2 });
});

test("supervision requires exact current definition and owned PID, with no drop-ins or pending daemon reload", { skip: process.platform === "win32" }, async (t) => {
  const home = await realpath(await temporaryHome(t));
  const script = `
    const assert = require("node:assert/strict");
    const path = require("node:path");
    const [directory, home] = process.argv.slice(1);
    (async () => {
      const store = new (require(path.join(directory, "sync-store.js")).ManagedSyncStore)(home);
      await store.enroll();
      await store.setWorkerEnabled(true);
      const runtime = await require(path.join(directory, "sync-worker.js")).startOwnedSyncWorker(home);
      const { createSyncSupervisorDefinition, renderSyncSupervisor, inspectSyncSupervisor } = require(path.join(directory, "sync-supervisor.js"));
      const definition = await createSyncSupervisorDefinition(home, "systemd", "fixture", path.join(directory, "index.js"));
      const expectedPath = "/etc/systemd/system/html-inbox-sync-" + definition.inboxId + ".service";
      let contents = renderSyncSupervisor(definition);
      let reads = 0;
      require(path.join(directory, "sync-public-definition.js")).readPublicSyncDefinition = async file => {
        assert.equal(file, expectedPath);
        reads += 1;
        return contents;
      };
      let calls = 0;
      let dropIns = "";
      let reload = "no";
      const runner = { async run(invocation) {
        calls += 1;
        assert.equal(invocation.command, "/usr/bin/systemctl");
        assert(invocation.args.some(arg => arg.includes("DropInPaths,NeedDaemonReload")));
        return { code: 0, signal: null, stderr: "", stdout: "UnitFileState=enabled\\nActiveState=active\\nMainPID=" + process.pid + "\\nFragmentPath=" + expectedPath + "\\nDropInPaths=" + dropIns + "\\nNeedDaemonReload=" + reload + "\\n" };
      } };
      try {
        assert.equal((await inspectSyncSupervisor(home, expectedPath, runner)).bootSupervised, true);
        dropIns = "/synthetic/override.conf";
        assert.equal((await inspectSyncSupervisor(home, expectedPath, runner)).bootSupervised, false);
        dropIns = "";
        reload = "yes";
        assert.equal((await inspectSyncSupervisor(home, expectedPath, runner)).bootSupervised, false);

        contents = contents.replace(/^WorkingDirectory=(.*)$/m, 'WorkingDirectory="$1"');
        await assert.rejects(inspectSyncSupervisor(home, expectedPath, runner), /definition content or inbox binding changed/);
        assert.equal(calls, 3);
        assert.equal(reads, 4);
      } finally {
        await runtime.close();
      }
      process.stdout.write(JSON.stringify({ recordingCalls: calls, liveManagerCalls: 0 }));
    })().catch(error => { console.error(error); process.exitCode = 1; });
  `;
  const result = await runFile(process.execPath, ["-e", script, __dirname, home], { timeout: 5000 });
  assert.deepEqual(JSON.parse(result.stdout), { recordingCalls: 3, liveManagerCalls: 0 });
});
