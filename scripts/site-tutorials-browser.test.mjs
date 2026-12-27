import assert from "node:assert/strict";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";

const docs = pathToFileURL("site/docs/index.html");
const tutorials = ["saved-reviews.html", "phone-reading.html", "personal-sync.html"];

test("tutorials are reachable from the docs index and both navigation menus", async (t) => {
  const browser = await chromium.launch();
  t.after(() => browser.close());

  const page = await browser.newPage({ offline: true });
  await page.goto(docs.href);

  for (const tutorial of tutorials) {
    await page.locator(`#tutorials + ul a[href="${tutorial}"]`).click();
    assert.equal(page.url(), new URL(tutorial, docs).href);

    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 844 });

      if (width === 390) {
        await page.locator(".docs-mobile-nav summary").click();
      }

      const menu = page.locator(".docs-nav:visible");
      assert.equal(await menu.locator('[aria-current="page"]').getAttribute("href"), tutorial);

      for (const destination of tutorials) {
        assert.ok(await menu.locator(`a[href="${destination}"]`).isVisible(), destination);
      }

      await page.evaluate(() => document.fonts.ready);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${tutorial} at ${width}px`);
    }

    for (const image of await page.locator("main img").all()) {
      await image.scrollIntoViewIfNeeded();
      await image.evaluate((element) => element.decode());
      assert.ok((await image.getAttribute("alt"))?.trim(), tutorial);
    }

    await page.goto(docs.href);
  }
});
