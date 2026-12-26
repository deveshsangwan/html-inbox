import http from "node:http";
import { strict as assert } from "node:assert";
import { spawn } from "node:child_process";
import { type TestContext } from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

export async function temporaryHome(t: TestContext): Promise<string> {
  const home = await mkdtemp(path.join(tmpdir(), "html-inbox-test-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  return home;
}

export async function availablePort(): Promise<number> {
  const server = http.createServer();
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  assert(address && typeof address !== "string");
  await new Promise<void>((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  );
  return address.port;
}

export function preserveEnvironmentVariable(t: TestContext, name: string): void {
  const previous = process.env[name];

  t.after(() => {
    if (previous === undefined) {
      delete process.env[name];
      return;
    }

    process.env[name] = previous;
  });
}

export async function assertPortReleased(port: number) {
  const server = http.createServer();

  try {
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(port, "127.0.0.1", resolve);
    });
  } finally {
    if (server.listening) {
      await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    }
  }
}

export function assertSecurityHeaders(headers: http.IncomingHttpHeaders, cacheControl = "no-store"): void {
  assert.equal(headers["cache-control"], cacheControl);
  assert.equal(headers["referrer-policy"], "no-referrer");
  assert.equal(headers["x-content-type-options"], "nosniff");
}

export async function runCli(
  home: string,
  args: string[],
  { env, timeout = 20_000 }: { env?: NodeJS.ProcessEnv; timeout?: number } = {},
) {
  return new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(__dirname, "index.js"), ...args], {
      env: { ...process.env, ...env, HTML_INBOX_HOME: home },
      stdio: ["ignore", "pipe", "pipe"],
      timeout,
    });

    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => { stdout += chunk; });
    child.stderr.on("data", (chunk: string) => { stderr += chunk; });

    child.once("error", reject);
    child.once("close", (code) => resolve({ code, stdout, stderr }));
  });
}
