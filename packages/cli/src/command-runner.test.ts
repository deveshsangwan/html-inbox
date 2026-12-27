import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { strict as assert } from "node:assert";
import { once } from "node:events";
import { createServer, type Socket } from "node:net";
import { readFile } from "node:fs/promises";
import path from "node:path";
import {
  NodeCommandRunner,
  createWranglerInvocation,
  parseWranglerDeployUrls,
} from "./cloudflare-pages";
import { temporaryHome } from "./test-fixtures";

test("command execution separates stdout from diagnostic stderr", async () => {
  const commandResult = await new NodeCommandRunner().run({
    command: process.execPath,
    args: [
      "-e",
      'process.stdout.write(process.env.HTML_INBOX_RUNNER_TEST || ""); process.stderr.write(" stderr")',
    ],
    cwd: process.cwd(),
    env: { HTML_INBOX_RUNNER_TEST: "runner-ok" },
    timeoutMs: 5_000,
  });
  assert.equal(commandResult.code, 0);
  assert.equal(commandResult.stdout, "runner-ok");
  assert.equal(commandResult.stderr, " stderr");
});

test("Windows Wrangler invocation uses npm through Node", () => {
  const windowsInvocation = createWranglerInvocation(
    [],
    process.cwd(),
    "A".repeat(32),
    5_000,
    "win32",
    "C:\\Program Files\\nodejs\\node.exe",
  );
  assert.equal(
    windowsInvocation.command,
    "C:\\Program Files\\nodejs\\node.exe",
  );
  assert.equal(
    windowsInvocation.args[0],
    "C:\\Program Files\\nodejs\\node_modules\\npm\\bin\\npx-cli.js",
  );
});

test("Wrangler deployment URLs retain assigned hostnames", () => {
  assert.deepEqual(
    parseWranglerDeployUrls(
      "\u001b[32mDeployment: https://abc123.assigned-project.pages.dev\u001b[0m",
    ),
    {
      deploymentUrl: "https://abc123.assigned-project.pages.dev",
      projectUrl: "https://assigned-project.pages.dev",
    },
  );
});

test("Wrangler accepts an exclamation mark after a deployment URL", () => {
  const urls = parseWranglerDeployUrls("Deployment: https://abc123.demo.pages.dev!");

  assert.equal(urls.deploymentUrl, "https://abc123.demo.pages.dev");
});

test("Wrangler rejects longer authorities that begin with a Pages hostname", () => {
  for (const suffix of ["X", ".example.org", "@example.org", ":8443", ")@example.org", "!@example.org", "'@example.org"]) {
    assert.throws(
      () => parseWranglerDeployUrls(`https://abc123.project.pages.dev${suffix}/`),
      /without returning/,
      suffix,
    );
  }
});

test("Wrangler skips lookalike hosts and accepts a punctuated deployment URL", () => {
  const urls = parseWranglerDeployUrls(
    "https://nothex.demo.pages.devX/ https://abc123.demo.pages.dev)@example.org/ (https://deadbeef.demo.pages.dev/).",
  );

  assert.equal(urls.deploymentUrl, "https://deadbeef.demo.pages.dev");
  assert.equal(urls.projectUrl, "https://demo.pages.dev");
});

test("Wrangler deployment output without a URL is rejected", () => {
  assert.throws(
    () => parseWranglerDeployUrls("deployment finished without a URL"),
    /without returning/,
  );
});

test("command timeout stops descendant processes", { timeout: 15_000 }, async (t) => {
  const runnerHome = await temporaryHome(t);
  const server = createServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => { server.close(); });

  const address = server.address();
  assert(address && typeof address === "object");

  // Only the grandchild holds this connection. Its lifetime is independent
  // of the command's pipes and the time Windows takes to start taskkill.
  const descendant = `require("node:net").connect(${address.port}, "127.0.0.1")`;
  const parent = `require("node:child_process").spawn(process.execPath, ["-e", ${JSON.stringify(descendant)}], { stdio: "ignore" }); setInterval(() => {}, 1000)`;
  const deadline = AbortSignal.timeout(5_000);
  const connected = once(server, "connection", { signal: deadline });

  // Advance the command deadline only once a live descendant is observed.
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const command = new NodeCommandRunner().run({
    command: process.execPath,
    args: ["-e", parent],
    cwd: runnerHome,
    env: {},
    timeoutMs: 50,
  });
  const rejected = assert.rejects(command, /did not finish within 50ms/);

  try {
    const socket: Socket = (await connected)[0];
    t.after(() => { socket.destroy(); });
    socket.on("error", (error: NodeJS.ErrnoException) => {
      assert.equal(error.code, "ECONNRESET");
    });
    const closed = new Promise<void>(resolve => socket.once("close", () => resolve()));
    assert.equal(socket.destroyed, false);
    t.mock.timers.tick(50);

    await rejected;
    const stopped = await Promise.race([closed.then(() => true), once(AbortSignal.timeout(2_000), "abort").then(() => false)]);
    assert(stopped, "Descendant retained its connection after command shutdown");
  } finally {
    // Also reap the parent if the child never reached the readiness barrier.
    t.mock.timers.tick(2_050);
    t.mock.timers.reset();
    await rejected;
  }
});

test("failed commands stop SIGTERM-resistant descendants after the parent closes", {
  skip: process.platform === "win32" ? "POSIX process-group signals" : false,
}, async (t) => {
  const runnerHome = await temporaryHome(t);
  const readyMarker = path.join(runnerHome, "ready.txt");
  const lateMarker = path.join(runnerHome, "late.txt");
  const descendantScript = [
    'process.on("SIGTERM", () => {});',
    'process.once("disconnect", () => {',
    `  setTimeout(() => require("node:fs").writeFileSync(${JSON.stringify(lateMarker)}, "late"), 300);`,
    '});',
    `require("node:fs").writeFileSync(${JSON.stringify(readyMarker)}, "ready");`,
    'process.send("ready");',
  ].join("\n");
  // IPC readiness establishes the signal handler before output triggers failure.
  const parentScript = `const child = require("node:child_process").spawn(process.execPath, ["-e", ${JSON.stringify(descendantScript)}], { stdio: ["ignore", "ignore", "ignore", "ipc"] }); child.once("message", () => process.stdout.write("x".repeat(1024 * 1024 + 1)));`;

  await assert.rejects(
    new NodeCommandRunner().run({
      command: process.execPath,
      args: ["-e", parentScript],
      cwd: runnerHome,
      env: {},
      timeoutMs: 5_000,
    }),
    /more than 1 MiB/,
  );
  assert.equal(await readFile(readyMarker, "utf8"), "ready");

  await delay(400);
  await assert.rejects(readFile(lateMarker), /ENOENT/);
});
