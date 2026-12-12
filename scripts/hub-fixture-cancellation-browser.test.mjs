import assert from "node:assert/strict";
import { rm, stat } from "node:fs/promises";
import { test } from "node:test";
import { createHubBrowserFixture } from "./hub-browser-fixture.mjs";

test("hub fixture teardown joins pending source preparation and stops the next launch", async (t) => {
  const diagnostics = [];
  let teardown;
  const context = {
    after(callback) { teardown = callback; },
    diagnostic(message) { diagnostics.push(message); },
    signal: t.signal,
  };

  let publishRoot;
  const rootReady = new Promise((resolve) => { publishRoot = resolve; });
  let finishPreparation;
  const preparation = new Promise((resolve) => { finishPreparation = resolve; });
  const setup = createHubBrowserFixture(context, "html-inbox-cancelled-", "Cancelled", (root) => {
    publishRoot(root);
    return preparation;
  });

  const root = await rootReady;
  t.after(() => rm(root, { recursive: true, force: true }));
  let closed = false;
  const closing = teardown().then(() => { closed = true; });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(closed, false);

  finishPreparation([]);
  await assert.rejects(setup, /Hub fixture is closing/);
  await closing;
  assert.equal((await stat(root)).isDirectory(), true);
  assert(diagnostics.some((line) => line.includes(`evidence retained at ${root}`)));
});
