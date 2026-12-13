import assert from "node:assert/strict";
import { rm, stat } from "node:fs/promises";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";
import { createHubBrowserFixture } from "./hub-browser-fixture.mjs";

const cases = [
  { stage: "sources", launches: ["sources"], closed: [], reason: /Hub fixture is closing/ },
  { stage: "hub", launches: ["sources", "hub"], closed: ["hub"], reason: /Test cancelled/ },
  { stage: "browser", launches: ["sources", "hub", "browser"], closed: ["browser", "hub"], reason: /Test cancelled/ },
  { stage: "browser", launches: ["sources", "hub", "browser"], closed: ["hub"], reason: /Late launch rejection/, rejects: true },
];

for (const expected of cases) {
  const { stage, reason, rejects } = expected;
  test(`teardown joins pending ${stage} ${rejects ? "rejection" : "setup"} and disposes late handles`, { timeout: 10_000 }, async (t) => {
    const controller = new AbortController();
    const diagnostics = [];
    let teardown;
    const context = {
      after(callback) { teardown = callback; },
      diagnostic(message) { diagnostics.push(message); },
      signal: controller.signal,
    };

    let announce;
    const pending = new Promise((resolve) => { announce = resolve; });
    let resume;
    const paused = new Promise((resolve) => { resume = resolve; });
    const launches = [];
    const closed = [];
    let root;

    async function acquire(name, handle) {
      launches.push(name);
      if (name === stage) {
        announce();
        await paused;
        if (rejects) {
          throw new Error("Late launch rejection");
        }
      }

      return handle;
    }

    const setup = createHubBrowserFixture(context, "html-inbox-cancelled-", "Cancelled", (directory) => {
      root = directory;
      return acquire("sources", []);
    }, {
      start: () => acquire("hub", { urls: ["http://127.0.0.1:1"], close() { closed.push("hub"); } }),
      browserType: { launch: () => acquire("browser", { close() { closed.push("browser"); } }) },
    });
    t.after(async () => {
      if (root) await rm(root, { recursive: true, force: true });
    });

    await Promise.race([pending, setup]);
    // Source preparation exercises teardown alone, even if the test signal is still live.
    if (stage !== "sources") {
      controller.abort(new Error("Test cancelled"));
    }

    const closing = teardown().then(() => closed.push("finished"));
    await setImmediate();
    const earlyCloses = [...closed];
    resume();

    await Promise.all([assert.rejects(setup, reason), closing]);
    assert.deepEqual(earlyCloses, []);
    assert.deepEqual(launches, expected.launches);
    assert.deepEqual(closed, [...expected.closed, "finished"]);
    assert((await stat(root)).isDirectory());
    assert(diagnostics.some((line) => line.includes(`evidence retained at ${root}`) && reason.test(line)));
  });
}
