import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { copyFile, cp, mkdir, readFile, readdir, realpath, rm, writeFile } from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import { utcMonday } from "./cli-telemetry";
import { CLI_USAGE_HOST } from "./cli-telemetry-config";
import { createInbox } from "./inbox-catalog";
import { defaultRuntimeConfig } from "./sync-runtime-config";
import { ManagedSyncStore } from "./sync-store";
import { temporaryHome } from "./test-fixtures";

const execute = promisify(execFile);

test("UTC weeks start at Monday midnight across calendar years", () => {
  assert.equal(utcMonday(Date.parse("2027-01-03T23:59:59.999Z")), "2026-12-28");
  assert.equal(utcMonday(Date.parse("2027-01-04T00:00:00.000Z")), "2027-01-04");
});

async function fixture(t: TestContext) {
  const root = await realpath(await temporaryHome(t));
  const home = path.join(root, "user profile");
  const catalog = path.join(root, "catalog");
  const state = path.join(home, ".html-inbox-usage");
  const disabled = path.join(home, ".html-inbox-telemetry-disabled");
  const source = path.join(root, "private.html");
  await mkdir(home);
  await writeFile(source, "<!doctype html><html><body>Private synthetic content</body></html>");

  const requests: { method?: string; path?: string; headers: http.IncomingHttpHeaders; body: string }[] = [];
  const server = http.createServer((request, response) => {
    let body = "";
    request.setEncoding("utf8");
    request.on("data", (chunk) => { body += chunk; });
    request.on("end", () => {
      requests.push({ method: request.method, path: request.url, headers: request.headers, body });
      response.writeHead(307, { Location: "/must-not-follow" }).end();
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  t.after(() => { if (server.listening) server.close(); });
  const address = server.address();
  assert(address && typeof address !== "string");
  const port = address.port;

  // Only a disposable build can send. Intercept HTTPS in both processes and force
  // the destination to loopback without a runtime endpoint or test-mode switch.
  const dist = path.join(root, "dist");
  await cp(__dirname, dist, { recursive: true, filter: (file) => file === __dirname || file.endsWith(".js") && !file.endsWith(".test.js") });
  await copyFile(path.join(__dirname, "../package.json"), path.join(root, "package.json"));
  const config = path.join(dist, "cli-telemetry-config.js");
  await writeFile(config, `
    exports.CLI_USAGE_HOST = "127.0.0.1";
    require("node:https").request = (options, callback) =>
      require("node:http").request({ ...options, hostname: "127.0.0.1", port: ${port} }, callback);
    require("node:module").syncBuiltinESMExports();
  `);

  const modulePath = path.join(dist, "cli-telemetry.js");
  const original = await readFile(modulePath, "utf8");
  await writeFile(modulePath, `
    const Date = class extends globalThis.Date {
      static now() {
        return Date.parse(require("node:fs").readFileSync(${JSON.stringify(path.join(root, "clock"))}, "utf8"));
      }
    };
    ${original}
  `);

  const setDate = (date: string) => writeFile(path.join(root, "clock"), date);
  await setDate("2026-12-28");
  const stub = path.join(root, "viewer.cjs");
  await writeFile(stub, `
    require("./dist/viewer-server.js").ensureViewer = async () => {
      if (process.env.FAIL_VIEWER) throw new Error("Synthetic failure");
      return { url: "http://127.0.0.1:3217" };
    };
  `);

  function run(args: string[], overrides: NodeJS.ProcessEnv = {}) {
    const env = {
      HOME: home, USERPROFILE: home, SystemRoot: process.env.SystemRoot, PATH: process.env.PATH,
      NODE_PATH: path.resolve(__dirname, "../../../node_modules"),
      HTML_INBOX_CATALOG_HOME: catalog, HTML_INBOX_HOME: path.join(root, "inbox"), ...overrides,
    };

    return execute(process.execPath, ["-r", stub, path.join(dist, "index.js"), ...args], { env, timeout: 10_000 });
  }

  const args = ["publish", source, "--title", "Private title", "--type", "report", "--json"];
  const publish = (env?: NodeJS.ProcessEnv) => run(args, env);

  async function expectPost(count: number, week: string, previousWeek: boolean) {
    const deadline = Date.now() + 5000;
    while (requests.length < count && Date.now() < deadline) {
      await delay(20);
    }

    assert.equal(requests.length, count);
    assert.deepEqual(requests[count - 1], {
      method: "POST", path: "/v1/cli-save", body: JSON.stringify({ week, previousWeek }),
      headers: {
        host: `127.0.0.1:${port}`, connection: "close", "content-type": "application/json",
        "content-length": String(Buffer.byteLength(JSON.stringify({ week, previousWeek }))),
      },
    });
  }

  return { root, home, catalog, state, disabled, run, publish, args, requests, setDate, expectPost, server };
}

test("an unconfigured build ignores environment destinations and creates no usage state", async (t) => {
  assert.equal(CLI_USAGE_HOST, "", "The real CLI must have no usage collector");

  const root = await realpath(await temporaryHome(t));
  const home = path.join(root, "user profile");
  const source = path.join(root, "private.html");
  const cli = path.join(__dirname, "index.js");
  const env = {
    HOME: home, USERPROFILE: home, SystemRoot: process.env.SystemRoot, PATH: process.env.PATH,
    HTML_INBOX_CATALOG_HOME: path.join(root, "catalog"), HTML_INBOX_HOME: path.join(root, "inbox"),
    HTML_INBOX_TELEMETRY_URL: "https://127.0.0.1", CLI_USAGE_HOST: "127.0.0.1",
  };
  await mkdir(home);
  await writeFile(source, "<!doctype html><html><body>Test</body></html>");

  const help = await execute(process.execPath, [cli, "--help"], { env, timeout: 10_000 });
  assert.match(help.stdout, /No collector is configured in this build\./);

  // Exercise the real CLI with no opt-out. Fail before any unexpected sender can start.
  const guard = path.join(root, "guard.cjs");
  await writeFile(guard, `
    require("node:child_process").fork = () => process.exit(1);
    require("node:https").request = () => process.exit(1);
    require("node:module").syncBuiltinESMExports();
    require(${JSON.stringify(path.join(__dirname, "viewer-server.js"))}).ensureViewer =
      async () => ({ url: "http://127.0.0.1:3217" });
  `);
  const args = ["-r", guard, cli, "publish", source, "--title", "Test", "--type", "report", "--json"];
  const result = await execute(process.execPath, args, { env, timeout: 10_000 });

  assert.match(JSON.parse(result.stdout).url, /\/documents\//);
  assert.deepEqual(await readdir(home), []);
});

test("default-on saves share one claim across concurrent inboxes, agents and npx, even after a redirect", async (t) => {
  const f = await fixture(t);
  const results = await Promise.all(["one", "two", "three"].map((inbox) =>
    f.publish({ HTML_INBOX_HOME: path.join(f.root, inbox), npm_command: "exec", CODEX_THREAD_ID: "synthetic" })));

  for (const result of results) {
    assert.equal(result.stderr, "");
    assert.deepEqual(Object.keys(JSON.parse(result.stdout)), ["url", "inbox", "home"]);
  }

  await f.expectPost(1, "2026-12-28", false);
  await f.publish();
  await f.setDate("2027-01-04");
  await f.publish();
  await f.expectPost(2, "2027-01-04", true);

  await f.setDate("2027-01-18");
  await f.publish();
  await f.expectPost(3, "2027-01-18", false);
  assert.deepEqual(await readdir(f.state), ["2027-01-18"]);

  await f.setDate("2026-12-28");
  await f.publish();
  await f.setDate("2027-01-25");
  await f.publish();
  await f.expectPost(4, "2027-01-25", true);
});

test("opt-outs before first save, CI, tests and offline mode leave no state or backfill", async (t) => {
  const f = await fixture(t);

  for (const env of [{ HTML_INBOX_TELEMETRY_DISABLED: "1" }, { DO_NOT_TRACK: "1" }, { CI: "true" },
    { GITHUB_ACTIONS: "true" }, { NODE_TEST_CONTEXT: "child-v8" }, { NODE_ENV: "test" }, { npm_config_offline: "true" }]) {
    await f.publish(env);
  }

  await writeFile(f.disabled, "");
  await f.publish({ HTML_INBOX_TELEMETRY_DISABLED: "", npm_command: "exec", HTML_INBOX_CATALOG_HOME: path.join(f.root, "other") });
  await f.publish({ HTML_INBOX_HOME: path.join(f.root, "another") });
  assert.deepEqual(await readdir(f.home), [".html-inbox-telemetry-disabled"]);
  assert.deepEqual(f.requests, []);

  await rm(f.disabled);
  await f.setDate("2027-01-04");
  await f.publish();
  await f.expectPost(1, "2027-01-04", false);
});

test("help, probes, reads, exports and failures do not claim a week, and broken state cannot fail a save", async (t) => {
  const f = await fixture(t);
  assert.match((await f.run(["--help"])).stdout, /HTML_INBOX_TELEMETRY_DISABLED/);
  await f.run(["--version"]);
  await f.run(["list", "--json"]);
  await f.run(["viewer", "status", "--json"]);
  await f.run(["export", "--out", path.join(f.root, "export"), "--json"]);
  await assert.rejects(f.publish({ FAIL_VIEWER: "1" }), /Synthetic failure/);
  await assert.rejects(f.run(["publish", path.join(f.root, "missing.html"), "--type", "report", "--title", "Missing"]));
  assert.deepEqual(await readdir(f.home), []);

  await writeFile(f.state, "unrelated file");
  const result = await f.publish();
  assert.match(JSON.parse(result.stdout).url, /\/documents\//);
  assert.equal(result.stderr, "");
  assert.equal(await readFile(f.state, "utf8"), "unrelated file");
  assert.deepEqual(f.requests, []);
});

test("an unreachable collector consumes the week without retrying or changing output", async (t) => {
  const f = await fixture(t);
  await new Promise<void>((resolve) => f.server.close(() => resolve()));

  for (let index = 0; index < 2; index++) {
    const result = await f.publish();
    assert.equal(result.stderr, "");
    assert.match(JSON.parse(result.stdout).url, /\/documents\//);
  }

  assert.deepEqual(await readdir(f.state), ["2026-12-28"]);
});

test("managed save counts even when the viewer fails and delivery is blocked", { skip: process.platform === "win32" }, async (t) => {
  const f = await fixture(t);
  const entry = await createInbox("private-inbox", path.join(f.root, "managed"), f.catalog);
  const store = new ManagedSyncStore(entry.home);
  await store.enroll();
  const peerId = "a4b36c8e-d784-4c34-98cc-bb527031fcf2";
  await store.configureRuntime({ ...defaultRuntimeConfig(), intendedTarget: { peerId, destinationInboxId: peerId } });

  await assert.rejects(f.run([...f.args, "--inbox", entry.name], { FAIL_VIEWER: "1" }), (error: unknown) => {
    assert(error instanceof Error && "code" in error && "stdout" in error && typeof error.stdout === "string");
    assert.equal(error.code, 3);
    const result = JSON.parse(error.stdout);
    assert.equal(result.local.durable, true);
    assert.equal(result.delivery.state, "blocked");
    assert.equal(result.viewer.state, "failed");

    return true;
  });
  await f.expectPost(1, "2026-12-28", false);
});
