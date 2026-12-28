import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";

const landingPage = pathToFileURL("site/index.html").href;

async function openLanding(t, options = {}, address = landingPage) {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, ...options });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(address);

  return { page, errors };
}

function centerStep(page, index) {
  return page.locator(".story-step").nth(index).evaluate((step) => {
    step.scrollIntoView({ block: "center", behavior: "instant" });
  });
}

test("both demos stay inline, captioned and ready for manual playback", async (t) => {
  const { page } = await openLanding(t, { javaScriptEnabled: false });
  assert.equal(await page.locator("video").count(), 2);

  for (const [section, file] of [["#find-it-again", "find-it-again"], ["#demo", "demo"]]) {
    const video = page.locator(section).locator("video");
    assert.equal(await video.getAttribute("src"), `assets/${file}.mp4`);
    assert.ok(await video.getAttribute("poster"));
    assert.ok(await video.getAttribute("aria-label"));
    assert.ok(await video.evaluate(element =>
      element.controls && element.playsInline && !element.autoplay && element.preload === "none"
    ));
    assert.equal(await video.locator('track[kind="captions"][srclang="en"]').count(), 1);

    for (const width of [1440, 390, 320]) {
      await page.setViewportSize({ width, height: 844 });
      const bounds = await video.boundingBox();

      assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= width, section);
      assert.ok(Math.abs(bounds.height - bounds.width * 9 / 16) < 1, section);
    }

    await page.locator(section).locator("summary").click();
    assert.ok(await page.locator(section).locator("details p").isVisible());
  }
});

test("the pinned scene follows the steps down the page and back up", { timeout: 30_000 }, async (t) => {
  const { page, errors } = await openLanding(t);
  const scene = page.locator(".scene");
  const library = scene.locator("[data-scene-count]");
  assert.equal(await scene.count(), 1);

  await centerStep(page, 0);
  await page.waitForFunction(() => document.querySelector("[data-scene-typed]").textContent.endsWith("--type report"));
  assert.equal(await library.textContent(), "14 documents");

  await centerStep(page, 1);
  await page.waitForFunction(() => document.querySelector("[data-scene-count]").textContent === "15 documents");

  await centerStep(page, 3);
  await page.waitForFunction(() => {
    const width = document.querySelector(".scene").clientWidth;
    return Math.abs(document.querySelector("[data-scene-paper]").offsetWidth - width) < 2;
  });
  const bounds = await scene.boundingBox();
  assert.ok(bounds.y >= 0 && bounds.y + bounds.height <= 900, "the open page fits on screen");

  await centerStep(page, 0);
  await page.waitForFunction(() => document.querySelector("[data-scene-count]").textContent === "14 documents");
  assert.deepEqual(errors, []);
});

test("small screens and reduced motion give every step its own picture", { timeout: 30_000 }, async (t) => {
  const { page, errors } = await openLanding(t, { reducedMotion: "reduce" });
  assert.equal(await page.locator(".story-step .scene").count(), 4);
  assert.equal(await page.locator("[data-loupe]").isVisible(), true);

  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.waitForFunction(() => document.querySelectorAll(".scene").length === 1);

  for (const width of [820, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await page.waitForFunction(() => document.querySelectorAll(".story-step .scene").length === 4);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `${width}px`);
  }

  assert.deepEqual(errors, []);
});

test("a short screen still plays scenes taller than itself", { timeout: 30_000 }, async (t) => {
  const { page, errors } = await openLanding(t, { viewport: { width: 600, height: 240 } });
  const scene = page.locator(".scene").nth(1);
  assert.ok((await scene.boundingBox()).height * 0.45 > 240, "the scene cannot show 45% of itself");

  await scene.evaluate((element) => element.scrollIntoView({ block: "center", behavior: "instant" }));
  await page.waitForFunction(() => document.querySelectorAll("[data-scene-count]")[1].textContent === "15 documents");

  await page.locator("[data-arena]").evaluate((element) => element.scrollIntoView({ block: "center", behavior: "instant" }));
  await page.waitForFunction(() => document.querySelector("[data-escape-result]").textContent.startsWith("Stopped"));
  assert.deepEqual(errors, []);
});

test("the install link reaches both commands, also without scripts", { timeout: 30_000 }, async (t) => {
  for (const javaScriptEnabled of [true, false]) {
    const { page } = await openLanding(t, { javaScriptEnabled }, `${landingPage}#install`);

    for (const id of ["install-command", "publish-command"]) {
      const bounds = await page.locator(`#${id}`).boundingBox();
      assert.ok(bounds.y >= 0 && bounds.y + bounds.height <= 900, `${id} is on screen`);
    }
  }
});

test("each reach option lights only the devices it opens the library to", { timeout: 30_000 }, async (t) => {
  const { page } = await openLanding(t, { reducedMotion: "reduce" });
  const isLit = (device) =>
    page.locator(`.${device} .screen img`).evaluate((image) => getComputedStyle(image).transform === "none");
  const expected = {
    "This machine": [true, false, false],
    "Your network": [true, true, false],
    "Your tailnet": [true, false, true],
  };

  for (const [option, devices] of Object.entries(expected)) {
    await page.getByRole("radio", { name: option }).check();
    assert.deepEqual(await Promise.all(["laptop", "desktop", "phone"].map(isLit)), devices, option);
  }
});

test("every escape attempt stops inside the frame and says so", { timeout: 30_000 }, async (t) => {
  const { page, errors } = await openLanding(t);
  const result = page.locator("[data-escape-result]");

  for (const [name, message] of [
    ["Read your library", "cannot see the rest of your library"],
    ["Submit a form", "cannot send a form"],
    ["Fetch data", "cannot fetch data"],
  ]) {
    await page.getByRole("button", { name }).click();
    assert.match(await result.textContent(), new RegExp(`^Stopped\\..*${message}`));
    await page.locator(".token").evaluate((token) => Promise.all(token.getAnimations().map((run) => run.finished)));
    const isInside = await page.locator(".token").evaluate((token) => {
      const inner = token.getBoundingClientRect();
      const outer = document.querySelector("[data-arena]").getBoundingClientRect();
      return inner.left >= outer.left && inner.right <= outer.right && inner.top >= outer.top && inner.bottom <= outer.bottom;
    });
    assert.equal(isInside, true, name);
  }

  assert.equal(await page.locator(".scuff").count(), 3);
  assert.deepEqual(errors, []);
});

test("agent installers match the README and copy complete shell commands", { timeout: 30_000 }, async (t) => {
  const readme = (await readFile("README.md", "utf8")).replaceAll("\r\n", "\n");
  const commands = {
    skill: "npx skills add deveshsangwan/html-inbox --skill html-inbox -g",
    claude: "claude plugin install html-inbox --marketplace deveshsangwan/html-inbox#plugin-directory",
    codex: "codex plugin marketplace add deveshsangwan/html-inbox@plugin-directory\ncodex plugin add html-inbox@html-inbox-plugins",
  };
  const { page, errors } = await openLanding(t, { viewport: { width: 320, height: 800 } });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: async (text) => { window.copied = text; } },
    });
  });
  await page.reload();

  for (const [id, command] of Object.entries(commands)) {
    await page.locator(`label[for="use-${id}"]`).click();
    assert.equal(await page.locator(".installer code:visible").textContent(), command);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.locator(".installer button:visible").click();
    assert.equal(await page.evaluate(() => window.copied), command);
  }

  await page.locator(".installer legend a").click();
  assert.ok(page.url().endsWith("/docs/agent-setup.html#plugins"));

  for (const [id, command] of Object.entries({
    ...commands,
    "claude-remote": "claude plugin install html-inbox-remote@html-inbox-plugins",
    "codex-remote": "codex plugin add html-inbox-remote@html-inbox-plugins",
  })) {
    assert.ok(readme.includes("\n" + command + "\n"), id);
    await page.locator(`[data-copy-target="${id}-command"]`).click();
    assert.equal(await page.evaluate(() => window.copied), command);
  }

  assert.deepEqual(errors, []);
});

test("agent install commands remain selectable without JavaScript", async (t) => {
  const { page } = await openLanding(t, { javaScriptEnabled: false });

  for (const id of ["claude", "codex", "skill"]) {
    await page.locator(`label[for="use-${id}"]`).click();
    assert.equal(await page.locator(".installer code:visible").getAttribute("id"), id + "-command");
    assert.equal(await page.locator(".installer button:visible").count(), 0);
  }
});
