import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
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
  const context = await browser.newContext({ offline: true, reducedMotion: "reduce" });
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
        // The real tag reads cookies during its opt-out check, before sending a view.
        body: `
          document.documentElement.dataset.cookies = document.cookie;
          document.documentElement.id = "tag-loaded";
        `,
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
    assert.equal(await page.locator(".analytics-disclosure").count(), 0);
  }

  assert.deepEqual(external, []);
  await assert.rejects(buildSite("unused", 'G-"><script>'), /GA4_MEASUREMENT_ID/);
});

test("Search Console verification is independent of GA4 and scoped to the homepage", async t => {
  const output = await mkdtemp(join(tmpdir(), "site-verification-"));
  t.after(() => rm(output, { recursive: true, force: true }));
  const homepage = join(output, "index.html");
  const guide = join(output, "docs/index.html");
  const token = "test_123-ABC";
  const tag = `<meta name="google-site-verification" content="${token}" />`;

  await buildSite(output, "", token);
  const html = await readFile(homepage, "utf8");
  assert.ok(html.split("</head>")[0].includes(tag));
  assert.doesNotMatch(html, /analytics\.js/);
  assert.doesNotMatch(await readFile(guide, "utf8"), /google-site-verification/);

  await buildSite(output, testId, token);
  const combined = await readFile(homepage, "utf8");
  assert.ok(combined.includes(tag));
  assert.equal(combined.match(/google-site-verification/g).length, 1);
  assert.match(combined, /analytics\.js/);

  await assert.rejects(buildSite(output, "", '"><script>'), /GOOGLE_SITE_VERIFICATION/);
  assert.equal(await readFile(homepage, "utf8"), combined);
});

test("Bing verification works alone or alongside Google verification on the homepage", async t => {
  const output = await mkdtemp(join(tmpdir(), "site-bing-"));
  t.after(() => rm(output, { recursive: true, force: true }));
  const homepage = join(output, "index.html");
  const token = "0123ABcd".repeat(4);
  const tag = `<meta name="msvalidate.01" content="${token}" />`;

  await buildSite(output, "", "", token);
  const html = await readFile(homepage, "utf8");
  assert.ok(html.split("</head>")[0].includes(tag));
  assert.doesNotMatch(html, /analytics\.js|google-site-verification/);
  assert.doesNotMatch(await readFile(join(output, "docs/index.html"), "utf8"), /msvalidate/);

  await buildSite(output, testId, "google-token", token);
  const combined = await readFile(homepage, "utf8");
  assert.ok(combined.includes(tag));
  assert.match(combined, /google-site-verification/);
  assert.match(combined, /analytics\.js/);

  await assert.rejects(buildSite(output, "", "", '"><script>'), /BING_SITE_VERIFICATION/);
  assert.equal(await readFile(homepage, "utf8"), combined);

  await buildSite(output, "");
  assert.doesNotMatch(await readFile(homepage, "utf8"), /msvalidate/);
});

test("configured builds reject missing or duplicate head endings and identify the page", async t => {
  const cwd = await mkdtemp(join(tmpdir(), "site-head-"));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  const build = fileURLToPath(new URL("./build-site.mjs", import.meta.url));
  const runBuild = env => promisify(execFile)(process.execPath, [build], { cwd, env });
  const homepage = join(cwd, "site/index.html");
  const start = "<!doctype html><html><head><title>Example</title>";
  const end = "<body></body></html>";

  await mkdir(join(cwd, "site/docs"), { recursive: true });
  await writeFile(homepage, start + "<!-- </head> -->" + end);
  await assert.rejects(runBuild({ GOOGLE_SITE_VERIFICATION: "test-token" }), /index\.html:.*<\/head>/);

  await mkdir(join(cwd, "scripts"));
  await mkdir(join(cwd, "site/assets"));
  await writeFile(join(cwd, "scripts/site-pageview.html"), "");
  await writeFile(homepage, start + "</head>" + end);
  await writeFile(join(cwd, "site/docs/guide.html"), start + "</head></head>" + end);
  await assert.rejects(runBuild({ GA4_MEASUREMENT_ID: testId }), /guide\.html:.*end-tag/);
});

test("rebuilding clears previous tags, removed pages and the analytics frame", async t => {
  const output = await mkdtemp(join(tmpdir(), "site-rebuild-"));
  t.after(() => rm(output, { recursive: true, force: true }));
  await buildSite(output, testId, "old-token");
  const removedGuide = join(output, "docs/removed.html");
  await writeFile(removedGuide, "old guide");

  await buildSite(output, "");
  assert.equal(await readFile(join(output, "index.html"), "utf8"), await readFile("site/index.html", "utf8"));
  await assert.rejects(readFile(removedGuide), { code: "ENOENT" });
  await assert.rejects(readFile(join(output, "assets/pageview.html")), { code: "ENOENT" });
});

test("each public page queues one cookieless, canonical view by default", { timeout: 60_000 }, async t => {
  const { page, external } = await openSite(t);
  const guides = (await readdir("site/docs")).filter(name => name.endsWith(".html"));
  const paths = ["", "index.html", "docs/", ...guides.map(name => `docs/${name}`)];

  for (const [index, path] of paths.entries()) {
    await page.goto(root + path + "?q=private-query#private-fragment", {
      referer: root + "?token=private-referrer",
    });

    const disclosure = page.locator(".site-footer .analytics-disclosure");
    assert.match(await disclosure.textContent(), /Google Analytics/);
    assert.equal(await disclosure.locator("button, input, select").count(), 0);
    assert.equal(await page.locator(".analytics-choice, .analytics-settings, dialog[open]").count(), 0);
    const isHomepage = path === "" || path === "index.html";
    const dialogs = await page.locator("dialog").evaluateAll(nodes => nodes.map(node => node.id).sort());
    assert.deepEqual(dialogs, isHomepage ? ["chats", "library"] : [], path);
    assert.equal(await page.evaluate(() => localStorage.getItem("html-inbox-site-analytics")), null);

    const frame = page.frameLocator('iframe[src$="/pageview.html"]');
    const view = await frame.locator("#tag-loaded").evaluate(() => ({
      origin: window.origin,
      url: location.href,
      referrer: document.referrer,
      commands: window.dataLayer.map(command => [...command]),
    }));
    const canonical = await page.locator('link[rel="canonical"]').getAttribute("href");

    assert.equal(view.origin, "null");
    assert.equal(view.url, root + "assets/pageview.html");
    assert.equal(view.referrer, "");
    assert.equal(view.commands.length, 5);
    assert.deepEqual(view.commands[0], ["consent", "default", {
      analytics_storage: "denied",
      ad_storage: "denied",
      ad_user_data: "denied",
      ad_personalization: "denied",
    }]);
    assert.deepEqual(view.commands[1], ["set", "ads_data_redaction", true]);
    assert.deepEqual(view.commands[2], ["set", {
      allow_google_signals: false,
      allow_ad_personalization_signals: false,
      page_location: canonical,
      page_title: new URL(canonical).pathname,
      page_referrer: "",
    }]);
    assert.equal(view.commands[3][0], "js");
    assert.deepEqual(view.commands[4], ["config", testId, { send_page_view: true }]);
    assert.equal(external.length, index + 1, path);
    assert.deepEqual(external.at(-1), [tagUrl, undefined]);
  }

  assert.deepEqual(await page.context().cookies(), []);
});

test("the tag can check cookies without receiving access to storage or the parent", async t => {
  const { page } = await openSite(t);
  await page.context().addCookies([{ url: root, name: "private", value: "parent-only" }]);
  await page.goto(root);

  const frame = page.locator('iframe[src$="/pageview.html"]');
  assert.equal(await frame.getAttribute("sandbox"), "allow-scripts");
  assert.equal(await frame.getAttribute("credentialless"), "");
  assert.equal(await frame.getAttribute("referrerpolicy"), "no-referrer");

  const access = await frame.contentFrame().locator("#tag-loaded").evaluate(element => {
    function isBlocked(read) {
      try {
        read();

        return false;
      } catch (error) {
        return error.name === "SecurityError";
      }
    }

    return {
      cookies: element.dataset.cookies,
      canWrite: Reflect.set(document, "cookie", "test=1"),
      nativeCookiesBlocked: isBlocked(() => Reflect.get(Document.prototype, "cookie", document)),
      storageBlocked: isBlocked(() => localStorage),
      parentBlocked: isBlocked(() => parent.document),
    };
  });

  assert.deepEqual(access, {
    cookies: "",
    canWrite: false,
    nativeCookiesBlocked: true,
    storageBlocked: true,
    parentBlocked: true,
  });
  assert.equal(await page.evaluate(() => document.cookie), "private=parent-only");
});

test("the parent honors Google opt-outs before loading the sandboxed tag", async t => {
  const { page, external } = await openSite(t);

  for (const signal of ["disable", "extension", "unavailable", "blocked", "amp"]) {
    const tab = await page.context().newPage();
    await tab.addInitScript(({ signal, testId }) => {
      if (window !== top) {
        return;
      }

      if (signal === "disable") {
        window["ga-disable-" + testId] = true;
      } else if (signal === "extension") {
        window._gaUserPrefs = { ioo: () => true };
      } else if (signal === "unavailable") {
        Object.defineProperty(window, "cookieStore", { value: undefined });
      } else if (signal === "blocked") {
        window.cookieStore.get = async () => { throw new Error("blocked"); };
      } else {
        document.cookie = "AMP_TOKEN=%24OPT_OUT; path=/";
      }
    }, { signal, testId });

    await tab.goto(root);
    await tab.locator("iframe").waitFor({ state: "detached", timeout: 2000 });
    assert.deepEqual(external, [], signal);
    await tab.close();
  }
});

test("prior declines, browser privacy signals and inaccessible preferences block the tag", async t => {
  const { page, external } = await openSite(t);

  for (const signal of ["decline", "gpc", "dnt", "legacy-dnt", "blocked"]) {
    const tab = await page.context().newPage();
    await tab.addInitScript(signal => {
      if (window !== top) {
        return;
      }

      localStorage.setItem("html-inbox-site-analytics", signal === "decline" ? "decline" : "allow");

      if (signal === "gpc") {
        Object.defineProperty(navigator, "globalPrivacyControl", { value: true });
      } else if (signal === "dnt") {
        Object.defineProperty(navigator, "doNotTrack", { value: "1" });
      } else if (signal === "legacy-dnt") {
        Object.defineProperty(window, "doNotTrack", { value: "yes" });
      } else if (signal === "blocked") {
        Storage.prototype.getItem = () => { throw new Error("blocked"); };
      }
    }, signal);

    await tab.goto(root + "docs/");
    assert.equal(await tab.locator("iframe").count(), 0, signal);
    assert.deepEqual(external, [], signal);
    await tab.close();
  }
});

test("a prior allow never grants storage and a decline from an older tab stops measurement", async t => {
  const { page, external } = await openSite(t);
  await page.goto(root + "assets/pageview.html");
  assert.deepEqual(external, []);
  await page.evaluate(() => localStorage.setItem("html-inbox-site-analytics", "allow"));

  const tab = await page.context().newPage();
  await tab.goto(root);
  const frame = tab.frameLocator("iframe");
  const consent = await frame.locator("#tag-loaded").evaluate(() => window.dataLayer[0][2]);
  assert.equal(consent.analytics_storage, "denied");

  await tab.evaluate(() => { location.hash = "demo"; });
  await page.evaluate(() => localStorage.setItem("html-inbox-site-analytics", "decline"));
  await tab.locator("iframe").waitFor({ state: "detached", timeout: 5000 });
  await tab.reload();
  assert.equal(await tab.locator("iframe").count(), 0);
  assert.equal(await tab.evaluate(() => localStorage.getItem("html-inbox-site-analytics")), "decline");
  assert.deepEqual(external, [[tagUrl, undefined]]);
});

test("previews and unrelated paths stay off even with a configured build", async t => {
  const { page, external } = await openSite(t);

  for (const url of previewRoots) {
    await page.goto(url);
    assert.equal(await page.locator(".analytics-disclosure, iframe").count(), 0);
  }

  assert.deepEqual(external, []);
});
