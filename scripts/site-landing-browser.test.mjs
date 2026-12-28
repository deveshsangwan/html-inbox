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
  return page
    .locator(".story-step")
    .nth(index)
    .evaluate((step) => {
      step.scrollIntoView({ block: "center", behavior: "instant" });
    });
}

test("both demos stay inline, captioned and ready for manual playback", async (t) => {
  const { page } = await openLanding(t, { javaScriptEnabled: false });
  assert.equal(await page.locator("video").count(), 2);

  for (const [section, file] of [
    ["#find-it-again", "find-it-again"],
    ["#demo", "demo"],
  ]) {
    const video = page.locator(section).locator("video");
    assert.equal(await video.getAttribute("src"), `assets/${file}.mp4`);
    assert.ok(await video.getAttribute("poster"));
    assert.ok(await video.getAttribute("aria-label"));
    assert.ok(
      await video.evaluate(
        (element) =>
          element.controls && element.playsInline && !element.autoplay && element.preload === "none",
      ),
    );
    assert.equal(await video.locator('track[kind="captions"][srclang="en"]').count(), 1);

    for (const width of [1440, 390, 320]) {
      await page.setViewportSize({ width, height: 844 });
      const bounds = await video.boundingBox();

      assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= width, section);
      assert.ok(Math.abs(bounds.height - (bounds.width * 9) / 16) < 1, section);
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
  await page.waitForFunction(() =>
    document.querySelector("[data-scene-typed]").textContent.endsWith("--type report"),
  );
  assert.equal(await library.textContent(), "14 documents");

  await centerStep(page, 1);
  await page.waitForFunction(
    () => document.querySelector("[data-scene-count]").textContent === "15 documents",
  );

  await centerStep(page, 3);
  await page.waitForFunction(() => {
    const width = document.querySelector(".scene").clientWidth;
    return Math.abs(document.querySelector("[data-scene-paper]").offsetWidth - width) < 2;
  });
  const bounds = await scene.boundingBox();
  assert.ok(bounds.y >= 0 && bounds.y + bounds.height <= 900, "the open page fits on screen");

  await centerStep(page, 0);
  await page.waitForFunction(
    () => document.querySelector("[data-scene-count]").textContent === "14 documents",
  );
  assert.deepEqual(errors, []);
});

test(
  "phones pin the illustration above the text and reveal the index at the final step",
  { timeout: 30000 },
  async (t) => {
    const { page, errors } = await openLanding(t, { viewport: { width: 390, height: 844 }, hasTouch: true });
    await page
      .locator(".story-step")
      .last()
      .evaluate((step) => {
        step.scrollIntoView({ block: "center" });
        scrollBy(0, -document.querySelector(".story-stage").clientHeight / 2);
      });
    await page.waitForFunction(() => {
      const paper = document.querySelector("[data-scene-paper]").getBoundingClientRect();
      const image = document.querySelector("[data-scene-image]").getBoundingClientRect();
      const fix = image.top + image.height * 0.68;
      return paper.width > 300 && fix > paper.top && fix < paper.bottom;
    });
    assert.equal(await page.locator(".scene").count(), 1);
    assert.equal(await page.locator(".touch-tip").isVisible(), true);
    assert.equal(await page.locator(".pointer-tip").isVisible(), false);

    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.waitForFunction(() => document.querySelectorAll(".story-step .scene").length === 4);
    assert.equal(
      await page
        .locator(".story-step")
        .last()
        .locator("[data-scene-image]")
        .evaluate((img) => img.getBoundingClientRect().y < img.parentElement.getBoundingClientRect().y),
      true,
    );
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.waitForFunction(() => document.querySelectorAll(".scene").length === 1);
    assert.deepEqual(errors, []);
  },
);

test("short windows stack the four scenes, and the new report appears even when scrolling is limited", async (t) => {
  const { page, errors } = await openLanding(t, { viewport: { width: 600, height: 240 } });
  assert.equal(await page.locator(".scene").count(), 4);
  assert.equal(await page.locator("[data-scene-count]").nth(1).textContent(), "15 documents");
  assert.deepEqual(errors, []);
});

test("replay draws new frames when the viewport is shorter than the illustration", async (t) => {
  const { page, errors } = await openLanding(t, {
    viewport: { width: 800, height: 240 },
    reducedMotion: "reduce",
  });
  const canvas = page.locator(".hero canvas");
  await canvas.waitFor({ state: "visible" });

  // Cross 50% visibility first, then fill the window without ever reaching 72%.
  await canvas.evaluate(async (element) => {
    const top = element.getBoundingClientRect().top + scrollY;
    scrollTo(0, top - 52);
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    element.scrollIntoView({ block: "end" });
  });

  await canvas.evaluate((element) => {
    const context = element.getContext("2d");
    const drawImage = context.drawImage.bind(context);
    context.drawImage = (...args) => {
      drawImage(...args);
      element.dataset.replayed = "true";
      context.drawImage = drawImage;
    };
  });
  await page.locator(".hero .motion").click();
  await page.locator(".hero canvas[data-replayed]").waitFor({ timeout: 5_000 });
  assert.deepEqual(errors, []);
});

test("both examples work with keyboard input and return to the same step", { timeout: 30000 }, async (t) => {
  for (const width of [1440, 390]) {
    const { page, errors } = await openLanding(t, { viewport: { width, height: 844 } });
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "clipboard", {
        value: {
          writeText: async (text) => {
            window.copied = text;
          },
        },
      });
    });
    await page.reload();

    for (const name of ["chats", "library"]) {
      const link = page.locator(`[data-example="${name}"]`);
      await link.evaluate((el) => el.scrollIntoView({ block: "center" }));
      await link.focus();
      const before = await page.evaluate(() => scrollY);
      await link.press("Enter");
      const panel = page.locator("#" + name);
      assert.ok(await panel.isVisible());
      assert.ok(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth));

      if (name === "chats") {
        for (const id of ["first-chat", "second-chat"]) {
          await panel.locator(`[data-copy-target="${id}"]`).click();
          const copied = await page.evaluate(() => window.copied);
          assert.match(copied, /Slow query audit/);
          assert.match(copied, /document ID/);
          assert.doesNotMatch(copied, /\n/);
        }
        await panel.getByRole("button", { name: "Close" }).click();
      } else {
        const search = panel.getByRole("searchbox");
        assert.ok(await search.evaluate((el) => document.activeElement === el));
        await search.fill("not found");
        assert.match(await panel.locator("#match-count").innerText(), /No reports/);
        await search.fill(" QUERY ");
        const sample = panel.getByRole("button", { name: "Slow query audit" });
        assert.equal(await panel.locator(".samples button:visible").count(), 1);
        await sample.click();
        assert.match(await panel.locator("#reader").innerText(), /customer_id/);
        await panel.locator("#back").click();
        assert.ok(await sample.evaluate((el) => document.activeElement === el));
        await panel.locator("#clear-search").click();
        assert.equal(await panel.locator(".samples button:visible").count(), 6);
        await page.keyboard.press("Escape");
      }

      await panel.waitFor({ state: "hidden" });
      assert.equal(await page.evaluate(() => scrollY), before);
      assert.ok(await link.evaluate((el) => document.activeElement === el));
    }

    assert.deepEqual(errors, []);
  }
});

test("anchor navigation moves keyboard focus and illustrations give way to the requested videos", async (t) => {
  const { page, errors } = await openLanding(t, { reducedMotion: "reduce" });
  for (const [link, target] of [
    [".closing .primary", "#install"],
    [".shortcuts a[href='#demo']", "#demo"],
  ]) {
    await page.locator(link).press("Enter");
    assert.ok(await page.locator(target).evaluate((el) => el === document.activeElement));
    await page.keyboard.press("Tab");
    assert.ok(await page.locator(target).evaluate((el) => el.contains(document.activeElement)));
  }

  for (const film of await page.locator(".media").all()) {
    const control = film.locator(".movie");
    await control.waitFor({ state: "visible" });
    assert.equal(await film.locator(".motion").getAttribute("aria-label"), "Replay animation");
    await control.click();
    assert.ok(await film.locator("video").isVisible());
    await control.click();
    assert.ok(await film.locator("canvas").isVisible());
    assert.ok(await film.locator("video").evaluate((video) => video.paused));
  }
  assert.deepEqual(errors, []);
});

test("CLI installation, publishing and guide fallbacks work without scripts", async (t) => {
  const { page } = await openLanding(t, { javaScriptEnabled: false }, landingPage + "#install");
  await page.locator('label[for="use-npm"]').click();
  assert.equal(
    await page.locator(".installer code:visible").textContent(),
    "npm install --global html-inbox",
  );
  await page.locator(".story summary").click();
  assert.equal(
    (await page.locator("#publish-command").innerText()).replaceAll("\r", ""),
    String.raw`html-inbox publish ./report.html \
  --title "Slow query audit" \
  --type report`,
  );
  assert.equal(await page.locator("[data-example=chats]").getAttribute("href"), "docs/saved-reviews.html");
  assert.equal(await page.locator("[data-example=library]").getAttribute("href"), "docs/viewer.html#library");
});

test("agent installers match the README and copy complete shell commands", { timeout: 30_000 }, async (t) => {
  const readme = (await readFile("README.md", "utf8")).replaceAll("\r\n", "\n");
  const commands = {
    skill: "npx skills add deveshsangwan/html-inbox --skill html-inbox -g",
    claude: "claude plugin install html-inbox --marketplace deveshsangwan/html-inbox#plugin-directory",
    codex:
      "codex plugin marketplace add deveshsangwan/html-inbox@plugin-directory\ncodex plugin add html-inbox@html-inbox-plugins",
  };
  const { page, errors } = await openLanding(t, { viewport: { width: 320, height: 800 } });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: async (text) => {
          window.copied = text;
        },
      },
    });
  });
  await page.reload();

  for (const [id, command] of Object.entries({ ...commands, npm: "npm install --global html-inbox" })) {
    await page.locator(`label[for="use-${id}"]`).click();
    assert.equal(await page.locator(".installer code:visible").textContent(), command);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.locator(".installer button:visible").click();
    assert.equal(await page.evaluate(() => window.copied), command);
  }

  await page.locator('.shortcuts a[href*="agent-setup"]').click();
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
