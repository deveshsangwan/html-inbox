import assert from "node:assert/strict";
import test from "node:test";
import { PNG } from "pngjs";
import { optimizePreviewImage } from "../packages/cli/dist/preview-images.js";
import { createBrowserFixture, publishBrowserDocument } from "./browser-fixtures.mjs";

test("scrolling back reuses a nearby preview but releases large and distant frames", { timeout: 30_000 }, async (t) => {
  const { page, inboxUrl } = await createBrowserFixture(t, "local", async (backend) => {
    const documents = [];

    for (let index = 0; index < 30; index++) {
      const padding = index === 28 ? "x".repeat(1024 * 1024) : "";
      const html = `<!doctype html><h1>Report ${index}</h1><!--${padding}-->`;
      documents.push(await publishBrowserDocument(backend, `Report ${index}`, "report.html", html));
    }

    return documents;
  });

  await page.setViewportSize({ width: 900, height: 600 });
  await page.goto(inboxUrl);

  // The two most recent documents share the first row and leave the preload region together.
  const previews = page.locator(".doc__preview");
  const first = previews.first().locator("iframe");
  const large = previews.nth(1).locator("iframe");
  await page.waitForFunction(() => [...document.querySelectorAll(".doc__preview")]
    .slice(0, 2).every((preview) => preview.hasAttribute("data-loaded")));
  const original = await first.elementHandle();

  // Stay between the 1.5-screen preload boundary and the 2-screen retention boundary.
  await previews.first().evaluate((preview) => {
    window.scrollBy(0, preview.getBoundingClientRect().bottom + window.innerHeight * 1.75);
  });
  await large.waitFor({ state: "detached" });

  await page.evaluate(() => window.scrollTo(0, 0));
  await large.waitFor();
  assert.equal(await first.evaluate((frame, saved) => frame === saved, original), true);

  await previews.last().scrollIntoViewIfNeeded();
  await first.waitFor({ state: "detached" });
});

test("a reduced PNG paints at the original dimensions inside the preview sandbox", { timeout: 30_000 }, async (t) => {
  const image = new PNG({ width: 720, height: 96 });
  image.data.fill(255);

  for (let offset = 0; offset < image.data.length; offset += 4) {
    image.data[offset] = 0;
  }

  // Warm the worker first so the response does not depend on its cold start time.
  const source = "data:image/png;base64," + PNG.sync.write(image, { deflateLevel: 0 }).toString("base64");
  const thumbnail = await optimizePreviewImage(source);
  assert.ok(thumbnail.length < source.length);

  const { page, inboxUrl } = await createBrowserFixture(t, "local", async (backend) => [
    await publishBrowserDocument(backend, "Chart", "chart.html", `<!doctype html><body><img src="${source}"></body>`),
  ]);
  await page.goto(inboxUrl);

  const preview = page.frameLocator(".doc__preview iframe").locator("img");
  const actual = await preview.evaluate(async (img) => {
    await img.decode();
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d");
    context.drawImage(img, 0, 0);

    return {
      width: img.naturalWidth,
      height: img.naturalHeight,
      pixel: [...context.getImageData(10, 10, 1, 1).data],
      source: img.getAttribute("src"),
    };
  });

  assert.deepEqual(actual, { width: 720, height: 96, pixel: [0, 255, 255, 255], source: thumbnail });
});

test("skimming a long preview restores the full layout before scrolling to the last item", { timeout: 30_000 }, async (t) => {
  const items = "<li>A short item</li>".repeat(800);
  const html = `<!doctype html><style>li { line-height: 24px }</style><ol>${items}</ol>`;
  const { page, inboxUrl } = await createBrowserFixture(t, "local", async (backend) => [
    await publishBrowserDocument(backend, "Long list", "list.html", html),
  ]);
  await page.goto(inboxUrl);

  const preview = page.frameLocator(".doc__preview iframe");
  const last = preview.locator("li").last();
  assert.equal(await last.evaluate((item) => getComputedStyle(item).contentVisibility), "auto");

  const bounds = await page.locator(".doc__preview").boundingBox();
  await page.mouse.move(bounds.x + 20, bounds.y + bounds.height * 0.9);
  await preview.locator("li:last-child:visible").evaluate((item) => new Promise((resolve) => {
    function check() {
      if (getComputedStyle(item).contentVisibility === "visible" && item.getBoundingClientRect().bottom <= innerHeight) {
        resolve();
        return;
      }

      requestAnimationFrame(check);
    }

    check();
  }));
});
