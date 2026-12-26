import { fork } from "node:child_process";
import { lstat, mkdir, readdir, rmdir } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { USAGE_SENDER } from "./cli-entrypoints";
import { CLI_USAGE_HOST } from "./cli-telemetry-config";
import { optionalStat } from "./sync-files";
import { PRIVATE_DIRECTORY_MODE } from "./private-storage";

const weekMs = 7 * 24 * 60 * 60 * 1000;

export function utcMonday(now: number): string {
  const date = new Date(now);
  date.setUTCDate(date.getUTCDate() - (date.getUTCDay() + 6) % 7);

  return date.toISOString().slice(0, 10);
}

function isExcluded(env: NodeJS.ProcessEnv) {
  return Boolean(env.HTML_INBOX_TELEMETRY_DISABLED || env.DO_NOT_TRACK ||
    env.CI || env.CONTINUOUS_INTEGRATION || env.GITHUB_ACTIONS || env.GITLAB_CI ||
    env.BUILDKITE || env.JENKINS_URL || env.TF_BUILD || env.CIRCLECI ||
    env.TRAVIS || env.APPVEYOR || env.BITBUCKET_BUILD_NUMBER || env.TEAMCITY_VERSION ||
    env.NODE_ENV === "test" || env.NODE_TEST_CONTEXT || env.JEST_WORKER_ID || env.VITEST ||
    env.npm_lifecycle_event?.startsWith("test") || env.npm_config_offline === "true");
}

async function isDisabled(home: string) {
  return !path.isAbsolute(home) || Boolean(await optionalStat(path.join(home, ".html-inbox-telemetry-disabled")));
}

async function usageDirectory(home: string) {
  if (await isDisabled(home) || !(await lstat(home)).isDirectory()) {
    return;
  }

  const directory = path.join(home, ".html-inbox-usage");
  await mkdir(directory, { recursive: true, mode: PRIVATE_DIRECTORY_MODE });
  const info = await lstat(directory);

  if (!info.isDirectory() || (process.getuid && (info.uid !== process.getuid() || (info.mode & 0o077) !== 0))) {
    return;
  }

  return directory;
}

export function recordCliSave(): void {
  if (!CLI_USAGE_HOST || isExcluded(process.env)) {
    return;
  }

  // No failure here can turn a committed save into a failed command.
  void claimWeek(utcMonday(Date.now())).catch(() => {});
}

async function claimWeek(week: string) {
  const home = homedir();
  const directory = await usageDirectory(home);

  if (!directory) {
    return;
  }

  // Exclusive creation consumes the attempt even if the sender crashes or is offline.
  await mkdir(path.join(directory, week), { mode: PRIVATE_DIRECTORY_MODE });

  const child = fork(path.join(__dirname, "index.js"), [USAGE_SENDER], {
    detached: true,
    stdio: "ignore",
    execArgv: [],
    env: { HOME: home, USERPROFILE: home, SystemRoot: process.env.SystemRoot },
  });
  child.on("error", () => {});
  child.unref();
  child.send(week);
  child.disconnect();
}

export async function sendUsage(week: unknown) {
  const now = Date.now();

  if (!CLI_USAGE_HOST || isExcluded(process.env) || typeof week !== "string" || week !== utcMonday(now)) {
    return;
  }

  const home = homedir();
  const directory = await usageDirectory(home);

  if (!directory || !(await lstat(path.join(directory, week))).isDirectory()) {
    return;
  }

  const weeks = (await readdir(directory)).filter((entry) => /^\d{4}-\d{2}-\d{2}$/.test(entry));

  // A clock rollback could revisit a week whose marker was already pruned.
  if (weeks.some((entry) => entry > week)) {
    return;
  }

  const previous = utcMonday(now - weekMs);
  const previousWeek = (await optionalStat(path.join(directory, previous)))?.isDirectory() ?? false;

  for (const entry of weeks) {
    if (entry < previous) {
      await rmdir(path.join(directory, entry)).catch(() => {});
    }
  }

  if (await isDisabled(home)) {
    return;
  }

  const { request } = await import("node:https");
  const body = JSON.stringify({ week, previousWeek });
  const post = request({
    hostname: CLI_USAGE_HOST,
    path: "/v1/cli-save",
    method: "POST",
    agent: false,
    headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body) },
  }, (response) => response.destroy());

  post.on("error", () => {});
  post.end(body);
}
