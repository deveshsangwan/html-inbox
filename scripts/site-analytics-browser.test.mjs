import assert from "node:assert/strict";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { buildSite } from "./build-site.mjs";

const root = "https://deveshsangwan.github.io/html-inbox/";
const testId = "G-" + "0".repeat(10);
const tagUrl = `https://www.googletagmanager.com/gtag/js?id=${testId}`;

const previewRoots = [
  "http://localhost:8080/html-inbox/",
  "https://preview.example/html-inbox/",
  "https://deveshsangwan.github.io/other/",
  "http://deveshsangwan.github.io/html-inbox/",
];

async function openSite(t, id = testId) {
  const output = await mkdtemp(join(tmpdir(), "site-analytics-"));
  t.after(() => rm(output, { recursive: true, force: true }));
  await buildSite(output, id);

  const browser = await chromium.launch();
  t.after(() => browser.close());
  const context = await browser.newContext({ serviceWorkers: "block", reducedMotion: "reduce" });
  const external = [];
  const errors = [];
  context.on("weberror", error => errors.push(error.error().message));
  t.after(() => assert.deepEqual(errors, []));

  // Never contact the live site or Google, including from frames and new tabs.
  await context.route("**/*", async route => {
    const request = route.request();
    const url = new URL(request.url());

    if (url.href === tagUrl) {
      external.push([url.href, request.headers().referer]);
      return route.fulfill({
        contentType: "application/javascript",
        body: 'document.documentElement.id = "tag-loaded"',
      });
    }

    const base = [root, ...previewRoots].find(prefix => url.href.startsWith(prefix));

    if (!base) {
      external.push([url.href]);
      return route.abort();
    }

    const relative = url.pathname.slice(new URL(base).pathname.length);
    const file = relative === "" || relative.endsWith("/") ? relative + "index.html" : relative;

    return route.fulfill({ path: join(output, file) });
  });

  const page = await context.newPage();
  page.setDefaultTimeout(5000);

  return { page, external };
}

test("unset and invalid build values never enable analytics", async t => {
  const { page, external } = await openSite(t, "");

  for (const path of ["", "docs/"]) {
    await page.goto(root + path);
    assert.equal(await page.locator('script[src$="analytics.js"]').count(), 0);
    assert.equal(await page.locator(".analytics-choice").count(), 0);
  }

  assert.deepEqual(external, []);
  await assert.rejects(buildSite("unused", 'G-"><script>'), /GA4_MEASUREMENT_ID/);
});

test("each public page sends one canonical view after opt-in", { timeout: 60_000 }, async t => {
  const { page, external } = await openSite(t);
  const guides = (await readdir("site/docs")).filter(name => name.endsWith(".html"));
  const paths = ["", "index.html", "docs/", ...guides.map(name => `docs/${name}`)];

  for (const [index, path] of paths.entries()) {
    await page.goto(root + path + "?q=private-query#private-fragment", {
      referer: root + "?token=private-referrer",
    });

    if (index === 0) {
      assert.deepEqual(external, []);
      assert.equal(await page.locator("iframe").count(), 0);
      await page.getByRole("button", { name: "Allow", exact: true }).click();
    }

    const frame = page.frameLocator('iframe[src$="/pageview.html"]');
    const view = await frame.locator("#tag-loaded").evaluate(() => ({
      url: location.href,
      referrer: document.referrer,
      commands: window.dataLayer.map(command => [...command]),
    }));

    assert.equal(view.url, root + "assets/pageview.html");
    assert.equal(view.referrer, "");
    assert.equal(view.commands.length, 3);
    assert.deepEqual(view.commands[0], ["consent", "default", {
      analytics_storage: "granted",
      ad_storage: "denied",
      ad_user_data: "denied",
      ad_personalization: "denied",
    }]);
    assert.deepEqual(view.commands[2], ["config", testId, {
      allow_google_signals: false,
      allow_ad_personalization_signals: false,
      cookie_expires: 0,
      cookie_prefix: "html_inbox_site",
      cookie_path: "/html-inbox/",
      page_location: await page.locator('link[rel="canonical"]').getAttribute("href"),
      page_title: await page.title(),
      page_referrer: "",
      send_page_view: true,
    }]);
    assert.equal(external.length, index + 1, path);
    assert.deepEqual(external.at(-1), [tagUrl, undefined]);
  }
});

test("decline persists and changing consent stops collection without double counting", async t => {
  const { page, external } = await openSite(t);
  const settings = page.getByRole("button", { name: "Analytics settings" });
  const decline = page.getByRole("button", { name: "Decline" });
  const allow = page.getByRole("button", { name: "Allow", exact: true });

  await page.goto(root);
  await decline.click();
  await page.goto(root + "docs/");
  assert.equal(await allow.isVisible(), false);
  assert.deepEqual(external, []);

  await settings.click();
  await allow.click();
  await page.frameLocator("iframe").locator("#tag-loaded").waitFor({ state: "attached" });

  const otherTab = await page.context().newPage();
  await otherTab.goto(root);
  assert.equal(await otherTab.locator("iframe").count(), 1);

  await page.evaluate(() => {
    document.cookie = "html_inbox_site_ga=sample; Path=/html-inbox/";
    document.cookie = "other=keep; Path=/";
    location.hash = "install";
  });

  await settings.click();
  await allow.click();
  await settings.click();
  await decline.click();
  assert.equal(await page.locator("iframe").count(), 0);
  await otherTab.locator("iframe").waitFor({ state: "detached", timeout: 5000 });
  assert.equal(await page.evaluate(() => document.cookie), "other=keep");
  await page.reload();
  assert.equal(await allow.isVisible(), false);
  assert.deepEqual(external, [[tagUrl, undefined], [tagUrl, undefined]]);
});

test("previews, unrelated paths and blocked storage stay off even with a configured build", async t => {
  const { page, external } = await openSite(t);
  await page.addInitScript(() => localStorage.setItem("html-inbox-site-analytics", "allow"));

  for (const url of previewRoots) {
    await page.goto(url);
    assert.equal(await page.locator(".analytics-choice").count(), 0);
  }

  await page.addInitScript(() => {
    Storage.prototype.getItem = () => { throw new Error("blocked"); };
  });
  await page.goto(root);
  assert.deepEqual(external, []);
});
