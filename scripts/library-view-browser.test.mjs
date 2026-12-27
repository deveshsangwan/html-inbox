import assert from "node:assert/strict";
import test from "node:test";
import { chromium } from "playwright";
import { createBrowserFixture, publishBrowserDocument } from "./browser-fixtures.mjs";

const readKey = "html-inbox-read-documents";

async function publishRepeatedReports(backend) {
  const documents = [];

  for (const [title, color] of [["Status report", "red"], ["Status report", "green"], ["Release notes", "blue"]]) {
    documents.push(await publishBrowserDocument(backend, title, "report.html", `<!doctype html><html><head><style>body{margin:0;background:${color}}main{height:4000px}</style></head>
      <body><main><h1>${title}</h1></main><script>document.documentElement.dataset.ran = "yes"; parent.postMessage("document ran", "*");</script></body></html>`));
  }

  return documents;
}

async function openLibrary(page, url) {
  await page.goto(url);
  await page.locator(".document-list").waitFor();
}

for (const mode of ["local", "static"]) {
  test(`${mode} inbox and reader can load their own icon under the page policy`, async (t) => {
    const { page, inboxUrl } = await createBrowserFixture(t, mode, publishRepeatedReports);
    await openLibrary(page, inboxUrl);

    for (const url of [inboxUrl, await page.locator(".doc__title").first().evaluate(link => link.href)]) {
      await page.goto(url);
      const icon = page.locator('link[rel="icon"]');
      const href = await icon.getAttribute("href");

      if (mode === "static") {
        assert.match(href, /^data:image\/svg\+xml,/);
      } else {
        assert.equal(new URL(href, url).href, new URL("assets/favicon.png", inboxUrl).href);
        assert.equal(await page.locator('link[rel="apple-touch-icon"]').getAttribute("href"), href);
      }

      assert.equal(await icon.evaluate(async link => {
        const image = new Image();
        image.src = link.href;
        await image.decode();

        return image.naturalWidth;
      }), 192);
    }
  });

  test(`${mode} library previews render without running document scripts`, { timeout: 30_000 }, async (t) => {
    const { page, inboxUrl } = await createBrowserFixture(t, mode, publishRepeatedReports);
    await page.addInitScript(() => {
      globalThis.receivedMessages = [];
      addEventListener("message", (event) => globalThis.receivedMessages.push(event.data));
    });
    await openLibrary(page, inboxUrl);

    await page.waitForFunction(() => document.querySelectorAll(".doc__preview[data-loaded]").length === 2);
    const frames = page.locator(".doc__preview iframe");
    assert.deepEqual(await frames.evaluateAll((elements) => elements.map((frame) => ({
      sandbox: frame.getAttribute("sandbox"), tabIndex: frame.tabIndex, isInert: frame.inert, isIsolated: frame.contentDocument === null,
    }))), Array(2).fill({ sandbox: mode === "local" ? "allow-scripts" : "", tabIndex: -1, isInert: true, isIsolated: true }));

    const preview = page.frameLocator(".doc__preview iframe").first();
    await preview.locator("h1").waitFor();
    assert.equal(await page.evaluate(() => globalThis.receivedMessages.length), 0);

    if (mode === "local") {
      assert.equal(await preview.locator("html").getAttribute("data-ran"), null);
      const bounds = await page.locator(".doc__preview").first().boundingBox();
      await page.mouse.move(bounds.x + 20, bounds.y + bounds.height * 0.9);
      await page.waitForFunction(() => document.querySelector(".doc__preview").dataset.skimming === "");
      await preview.locator("html").evaluate((root) => new Promise((resolve) => {
        const check = () => root.scrollTop > 2000 ? resolve() : requestAnimationFrame(check);
        check();
      }));
    }
  });
}

test("the size slider ends in a list, survives a reload and unloads previews", { timeout: 30_000 }, async (t) => {
  const { page, inboxUrl } = await createBrowserFixture(t, "local", publishRepeatedReports);
  await openLibrary(page, inboxUrl);

  const slider = page.getByRole("slider", { name: "Preview size" });
  assert.equal(await slider.getAttribute("aria-valuetext"), "Medium previews");
  await page.locator(".doc__preview iframe").first().waitFor();

  await slider.press("Home");
  assert.equal(await slider.getAttribute("aria-valuetext"), "List");
  assert.equal(await page.locator(".doc__preview:visible").count(), 0);
  await page.waitForFunction(() => document.querySelectorAll(".doc__preview iframe").length === 0);

  await page.reload();
  assert.equal(await slider.getAttribute("aria-valuetext"), "List");
  assert.equal(await page.locator(".doc__source:visible").count(), 2);
  assert.equal(await page.locator(".doc__preview:visible").count(), 0);
});

test("documents with the same title fold behind the newest and unfold for a search", { timeout: 30_000 }, async (t) => {
  const { page, inboxUrl, documents } = await createBrowserFixture(t, "static", publishRepeatedReports);
  await openLibrary(page, inboxUrl);

  const reports = page.getByRole("link", { name: "Status report", exact: true });
  const earlier = page.getByRole("button", { name: "1 earlier with the title Status report" });
  assert.equal(await page.locator("[data-document-count]").textContent(), "3 documents");
  assert.equal(await reports.count(), 1);
  assert.match(await reports.getAttribute("href"), new RegExp(documents[1].id));
  assert.equal(await earlier.getAttribute("aria-expanded"), "false");

  await earlier.click();
  assert.equal(await earlier.getAttribute("aria-expanded"), "true");
  assert.equal(await reports.count(), 2);
  await earlier.click();
  assert.equal(await reports.count(), 1);

  const search = page.getByRole("searchbox", { name: "Search documents" });
  await search.fill("status");
  assert.equal(await reports.count(), 2);
  assert.equal(await earlier.isVisible(), false);
  assert.equal(await page.locator(".doc__day").count(), 0);

  await search.fill("");
  assert.equal(await reports.count(), 1);
  assert.deepEqual(await page.locator(".doc__day").allTextContents(), ["Today"]);
});

test("only documents that arrive after the first visit are marked new", { timeout: 30_000 }, async (t) => {
  const { page, inboxUrl, documents } = await createBrowserFixture(t, "local", publishRepeatedReports);

  // Opening a link before the library must not mark everything else as new.
  await page.goto(`${inboxUrl}documents/${documents[0].id}`);
  await openLibrary(page, inboxUrl);
  assert.equal(await page.locator(".doc__new").count(), 0);
  assert.equal(await page.locator("[data-unread-summary]").isVisible(), false);

  await page.evaluate(([key, ids]) => localStorage.setItem(key, JSON.stringify(ids)), [readKey, [documents[0].id]]);
  await page.reload();
  assert.equal(await page.locator(".doc__new").count(), 2);
  assert.equal(await page.locator("[data-unread-count]").textContent(), "2 new");

  await page.getByRole("link", { name: "Release notes", exact: true }).click();
  await page.waitForURL(/documents/);
  await page.goto(inboxUrl);
  assert.equal(await page.locator("[data-unread-count]").textContent(), "1 new");

  await page.getByRole("button", { name: "Mark all as seen" }).click();
  assert.equal(await page.locator("[data-unread]").count(), 0);
  await page.reload();
  assert.equal(await page.locator(".doc__new").count(), 0);
});

test("paged unread counts include new arrivals when all seen documents are on another page", { timeout: 60_000 }, async (t) => {
  const { page, inboxUrl, documents } = await createBrowserFixture(t, "local", async (backend) => {
    const documents = [];

    for (let index = 0; index < 52; index += 1) {
      documents.push(await publishBrowserDocument(backend, `Report ${index}`, "report.html", "<!doctype html><html><body>Report</body></html>"));
    }

    return documents;
  });

  await openLibrary(page, `${inboxUrl}?page=1`);
  assert.equal(await page.evaluate(key => localStorage.getItem(key), readKey), null);
  await page.evaluate(([key, id]) => localStorage.setItem(key, JSON.stringify([id])), [readKey, documents[0].id]);
  await page.reload();

  assert.equal(await page.locator("[data-unread-count]").textContent(), "50 new");
  assert.equal(await page.locator(".doc[data-unread]").count(), 50);
  await page.getByRole("button", { name: "Mark page as seen" }).click();
  assert.equal(await page.locator(".doc[data-unread]").count(), 0);

  await openLibrary(page, `${inboxUrl}?page=2`);
  assert.equal(await page.locator("[data-unread-count]").textContent(), "1 new");
  assert.equal(await page.locator(".doc[data-unread]").getAttribute("data-document-key"), documents[1].id);
});

test("marking all as seen moves focus to something the search still shows", { timeout: 30_000 }, async (t) => {
  const { page, inboxUrl } = await createBrowserFixture(t, "static", publishRepeatedReports);
  const search = page.getByRole("searchbox", { name: "Search documents" });
  await openLibrary(page, inboxUrl);
  const firstTitle = await page.locator(".doc__title").first().textContent();
  const otherTitle = firstTitle === "Release notes" ? "Status report" : "Release notes";

  for (const [query, expected] of [[otherTitle, otherTitle], ["missing", null]]) {
    await page.evaluate((key) => {
      localStorage.setItem(key, JSON.stringify(JSON.parse(localStorage.getItem(key)).slice(0, 1)));
    }, readKey);
    await openLibrary(page, `${inboxUrl}?q=${encodeURIComponent(query)}`);
    await page.getByRole("button", { name: "Mark all as seen" }).click();

    if (expected) {
      assert.equal(await page.evaluate(() => document.activeElement.textContent), expected);
    } else {
      assert.equal(await search.evaluate((input) => input === document.activeElement), true);
    }
  }
});

test("the reader offers the documents around the one opened from the library", { timeout: 30_000 }, async (t) => {
  const { page, inboxUrl, documents } = await createBrowserFixture(t, "local", publishRepeatedReports);
  await page.goto(`${inboxUrl}documents/${documents[0].id}`);
  assert.equal(await page.locator(".filmstrip").count(), 0);

  await openLibrary(page, inboxUrl);
  await page.getByRole("link", { name: "Release notes", exact: true }).click();
  const strip = page.getByRole("navigation", { name: "Nearby documents" });
  await strip.waitFor();
  assert.equal(await strip.locator("[aria-current]").getAttribute("title"), "Release notes");
  assert.equal(await strip.locator(".filmstrip__frames > a").count(), 2);

  await strip.getByRole("link", { name: "Next Status report" }).click();
  await page.waitForURL(`**/documents/${documents[1].id}`);
  await page.waitForFunction(() => document.querySelectorAll(".filmstrip__frames > a").length === 3);

  await page.getByRole("button", { name: "Hide frame" }).click();
  assert.equal(await strip.isVisible(), false);
});

for (const mode of ["local", "static"]) {
  test(`${mode} reader returns to the opened document's place in the library`, { timeout: 60_000 }, async (t) => {
    const { page, inboxUrl } = await createBrowserFixture(t, mode, async (backend) => {
      const titles = [
        ...Array.from({ length: 24 }, (_, index) => `${index % 2 ? "Audit" : "Plan"} ${index}`),
        ...Array(3).fill("Weekly status"),
      ];
      const documents = [];

      for (const title of titles) {
        documents.push(await publishBrowserDocument(backend, title, "page.html", "<!doctype html><html><body>Page</body></html>"));
      }

      return documents;
    });
    await page.setViewportSize({ width: 390, height: 844 });
    const backLink = page.getByRole("link", { name: "Back to inbox" });
    const title = (name) => page.locator(".doc__title").filter({ hasText: new RegExp(`^${name}$`) }).filter({ visible: true });
    const topOf = async (name) => (await title(name).boundingBox()).y;

    const waitForLibrary = async () => {
      await page.locator(".document-list").waitFor();
      await page.waitForFunction(() => document.readyState === "complete" && document.fonts.status === "loaded");
    };

    const waitForReader = async () => {
      await page.locator("[data-open-document]").waitFor();
      await page.waitForFunction(() => document.readyState !== "loading" && document.querySelector(".filmstrip"));
    };

    const openFrom = async (name) => {
      await waitForLibrary();
      await title(name).evaluate((link) => window.scrollBy(0, link.getBoundingClientRect().top - 400));
      const place = await topOf(name);
      await title(name).click();
      await waitForReader();

      return place;
    };

    const assertPlace = async (name, place) => {
      await waitForLibrary();
      assert.ok(Math.abs(await topOf(name) - place) < 2, `${name} returned to its place: ${await topOf(name)} instead of ${place}`);
    };

    await openLibrary(page, inboxUrl);
    let place = await openFrom("Plan 6");
    assert.ok(await page.evaluate(() => window.history.length) > 1);
    await backLink.click();
    await assertPlace("Plan 6", place);

    // A later visit to the library starts at the top again.
    await openLibrary(page, inboxUrl);
    assert.equal(await page.evaluate(() => window.scrollY), 0);

    place = await openFrom("Plan 6");
    await page.goBack();
    await assertPlace("Plan 6", place);

    await openLibrary(page, inboxUrl);
    await openFrom("Plan 12");
    let lastTitle;

    for (let step = 0; step < 5; step += 1) {
      const next = page.locator(".filmstrip").getByRole("link", { name: /^Next/ });
      lastTitle = await next.locator("strong").textContent();
      await next.click();
      await page.getByRole("heading", { name: lastTitle, exact: true }).waitFor();
      await waitForReader();
    }

    await backLink.click();
    await waitForLibrary();
    const lastTop = await topOf(lastTitle);
    assert.ok(lastTop > 0 && lastTop < 844, "the last document read is on screen");

    await openLibrary(page, `${inboxUrl}?q=audit`);
    place = await openFrom("Audit 7");
    await backLink.click();
    await assertPlace("Audit 7", place);
    assert.equal(new URL(page.url()).searchParams.get("q"), "audit");

    await openLibrary(page, inboxUrl);
    await page.locator(".doc__earlier").click();
    const earlier = page.locator(".doc[data-earlier] .doc__title").last();
    await earlier.click();
    await waitForReader();
    await backLink.click();
    await earlier.waitFor({ state: "visible" });
  });
}

test("a library opened with a search does not animate its heading", { timeout: 30_000 }, async (t) => {
  const { page, inboxUrl } = await createBrowserFixture(t, "static", publishRepeatedReports);
  await page.addInitScript(() => {
    window.transitions = 0;
    document.addEventListener("transitionrun", () => {
      window.transitions += 1;
    });
  });
  const countTransitions = async () => {
    await page.waitForLoadState();
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));

    return page.evaluate(() => window.transitions);
  };

  await openLibrary(page, `${inboxUrl}?q=audit`);
  assert.equal(await countTransitions(), 0);

  await openLibrary(page, inboxUrl);
  await page.keyboard.press("/");
  assert.ok(await countTransitions() > 0, "opening the search still animates");
});

test("a return holds its place while the page settles and gives way to the reader", { timeout: 30_000 }, async (t) => {
  const { page, inboxUrl } = await createBrowserFixture(t, "static", async (backend) => {
    const documents = [];

    for (let index = 0; index < 24; index += 1) {
      documents.push(await publishBrowserDocument(backend, `Plan ${index}`, "page.html", "<!doctype html><html><body>Page</body></html>"));
    }

    return documents;
  });
  await page.setViewportSize({ width: 390, height: 844 });
  // Stands in for a late typeface and a browser that restores its own offset late.
  await page.addInitScript(() => window.addEventListener("load", () => window.setTimeout(() => {
    const list = document.querySelector(".document-list");

    if (list) {
      list.style.marginTop = "60px";
      window.setTimeout(() => window.scrollBy(0, -200), 50);
      window.setTimeout(() => {
        window.isSettled = true;
      }, 200);
    }
  }, 50)));
  const link = page.getByRole("link", { name: "Plan 6", exact: true });
  const settle = () => page.waitForFunction(() => window.isSettled);
  const top = async () => (await link.boundingBox()).y;

  await openLibrary(page, inboxUrl);
  await settle();
  await link.evaluate((element) => window.scrollBy(0, element.getBoundingClientRect().top - 400));
  let place = await top();
  await link.click();

  // The second return comes back to where the reader had scrolled on to.
  for (const goBack of [() => page.getByRole("link", { name: "Back to inbox" }).click(), () => page.goBack()]) {
    await page.locator(".filmstrip").waitFor();
    await goBack();
    await settle();
    assert.ok(Math.abs(await top() - place) < 2, `Plan 6 returned to ${await top()}, not ${place}`);

    place -= 150;
    await page.mouse.wheel(0, 150);
    await page.waitForFunction((expected) => {
      const row = Array.from(document.querySelectorAll(".doc__title")).find((title) => title.textContent === "Plan 6");

      return Math.abs(row.getBoundingClientRect().top - expected) < 2;
    }, place);
    await page.goForward();
  }
});

test("going back to a deleted document keeps the browser's own place", { timeout: 30_000 }, async (t) => {
  let backend;
  const { page, documents, inboxUrl } = await createBrowserFixture(t, "local", async (localBackend) => {
    backend = localBackend;
    const documents = [];

    for (let index = 0; index < 24; index += 1) {
      documents.push(await publishBrowserDocument(backend, `Plan ${index}`, "page.html", "<!doctype html><html><body>Page</body></html>"));
    }

    return documents;
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await openLibrary(page, inboxUrl);
  const link = page.getByRole("link", { name: "Plan 6", exact: true });
  await link.evaluate((element) => window.scrollBy(0, element.getBoundingClientRect().top - 400));
  await link.click();
  await page.locator(".filmstrip").waitFor();

  await backend.deleteDocument(documents[6].id);
  // Let the cached list discover the deletion before its fonts finish loading.
  await page.addInitScript(() => {
    if (performance.getEntriesByType("navigation")[0]?.type === "back_forward") {
      Object.defineProperty(document.fonts, "ready", { value: new Promise(() => {}) });
    }
  });

  await page.goBack();
  await page.locator(".document-list").waitFor();
  // The browser can show its own copy of the list first, until the page notices the change and reloads.
  await link.waitFor({ state: "detached" });
  await page.waitForFunction(() => window.scrollY > 400, undefined, { timeout: 5_000 });
});

// The browser may apply its saved offset at any point during load. Record even a
// temporary takeover by the app instead of sampling a browser-dependent offset.
async function trackScrollRestoration(page) {
  await page.addInitScript(() => {
    const { get, set } = Object.getOwnPropertyDescriptor(History.prototype, "scrollRestoration");
    window.tookScrollControl = false;
    Object.defineProperty(history, "scrollRestoration", {
      get,
      set(mode) {
        if (mode === "manual") window.tookScrollControl = true;

        set.call(this, mode);
      },
    });
  });
}

test("a fresh list leaves scroll restoration to the browser when the opened row is gone", { timeout: 30_000 }, async (t) => {
  let backend;
  const { page, documents, inboxUrl } = await createBrowserFixture(t, "local", async (localBackend) => {
    backend = localBackend;

    return publishRepeatedReports(backend);
  });
  await trackScrollRestoration(page);
  // Force a fresh listing on Back. The cached listing exercises a separate reload path below.
  await page.route(inboxUrl, route => route.continue());
  await openLibrary(page, inboxUrl);
  const link = page.getByRole("link", { name: "Release notes", exact: true });
  await link.click();
  await page.locator(".filmstrip").waitFor();
  await backend.deleteDocument(documents[2].id);

  await page.goBack();
  await page.locator(".document-list").waitFor();
  assert.equal(await link.count(), 0);
  assert.equal(await page.evaluate(() => window.tookScrollControl), false);
});

// Playwright turns the back/forward cache off, and its headless shell has none.
const cachedChromium = {
  launch: (options) => chromium.launch({ ...options, channel: "chromium", ignoreDefaultArgs: ["--disable-back-forward-cache"] }),
};

test("going back refreshes same-title filmstrip neighbors across a page boundary", { timeout: 60_000 }, async (t) => {
  let backend;
  const publish = () => publishBrowserDocument(backend, "Report", "report.html", "<!doctype html><html><body>Report</body></html>");
  const { page, documents, inboxUrl } = await createBrowserFixture(t, "local", async (localBackend) => {
    backend = localBackend;
    const documents = [];

    for (let index = 0; index < 51; index += 1) {
      documents.push(await publish());
    }

    return documents;
  }, { browserType: cachedChromium });

  const search = "?page=2&q=Report";
  const row = page.locator(".doc__title");
  const previous = page.getByRole("link", { name: "Previous Report" });
  await openLibrary(page, inboxUrl + search);
  await row.click();
  await previous.waitFor();
  const previousPath = `/documents/${documents[1].id}`;
  assert.equal(await previous.getAttribute("href"), previousPath + search);

  // Reading this preview hardens file permissions and can change ctime during deletion.
  await page.locator(`.filmstrip [data-preview-src="${previousPath}/preview"][data-loaded]`).waitFor({ state: "attached" });

  // Page two still has the same single row. Only its off-page neighbors change.
  await backend.deleteDocument(documents[1].id);
  await publish();
  await page.goBack({ waitUntil: "commit" });
  await page.locator(`[data-neighbor="before"][data-key="${documents[2].id}"]:last-child`).waitFor({ state: "attached" });
  assert.equal(await row.getAttribute("href"), `/documents/${documents[0].id}${search}`);

  await row.click();
  await previous.click();
  await page.waitForURL(`${inboxUrl}documents/${documents[2].id}${search}`);
});

test("going back shows the library kept in memory until its documents change", { timeout: 60_000 }, async (t) => {
  let backend;
  const publish = (title) => publishBrowserDocument(backend, title, "page.html", "<!doctype html><html><body>Page</body></html>");
  const { page, documents, inboxUrl } = await createBrowserFixture(t, "local", async (localBackend) => {
    backend = localBackend;
    const documents = [];

    for (let index = 0; index < 24; index += 1) {
      documents.push(await publish(`Plan ${index}`));
    }

    documents.push(await publish("Plan 3"));

    return documents;
  }, { browserType: cachedChromium });
  await trackScrollRestoration(page);
  await page.setViewportSize({ width: 390, height: 844 });
  const title = (name) => page.getByRole("link", { name, exact: true });
  const backLink = page.getByRole("link", { name: "Back to inbox" });
  const isKept = () => page.evaluate(() => window.keptInMemory === true);

  const openFrom = async (name, link = title(name)) => {
    // Opened at once, so some previews are still loading.
    await link.evaluate((element) => window.scrollBy(0, element.getBoundingClientRect().top - 400));
    const { y } = await link.boundingBox();
    await link.click();
    await page.locator(".filmstrip").waitFor();

    return y;
  };

  await openLibrary(page, inboxUrl);
  await page.evaluate(() => {
    window.keptInMemory = true;
  });

  await openFrom("Plan 12");
  const theme = await page.evaluate(() => {
    window.localStorage.setItem("html-inbox-theme", document.documentElement.dataset.theme === "dark" ? "light" : "dark");

    return window.localStorage.getItem("html-inbox-theme");
  });
  await backLink.click();
  await page.locator(".document-list").waitFor();
  assert.equal(await isKept(), true, "the page's own link");
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), theme);
  await page.waitForFunction(() => Array.from(document.querySelectorAll(".doc__preview")).every((preview) => {
    const { top, bottom } = preview.getBoundingClientRect();

    return !preview.checkVisibility() || bottom < 0 || top > window.innerHeight || preview.dataset.loaded === "";
  }));
  assert.ok(Math.abs((await title("Plan 12").boundingBox()).y - 400) < 2);

  await openFrom("Plan 12");
  await page.goBack({ waitUntil: "commit" });
  await page.locator(".document-list").waitFor();
  assert.equal(await isKept(), true, "the browser's Back button");

  await openFrom("Plan 12");

  for (const next of ["Plan 11", "Plan 10", "Plan 9", "Plan 8", "Plan 7"]) {
    await page.locator(".filmstrip").getByRole("link", { name: /^Next/ }).click();
    await page.getByRole("heading", { name: next, exact: true }).waitFor();
    await page.locator(".filmstrip").waitFor();
  }

  await backLink.click();
  await page.locator(".document-list").waitFor();
  assert.equal(await isKept(), true, "the link after the strip");
  const lastTop = (await title("Plan 7").boundingBox()).y;
  assert.ok(lastTop > 0 && lastTop < 844, "the last document read is on screen");

  // Labels are worked out again, because a day can end while the page is kept.
  await page.evaluate(() => {
    const tomorrow = Date.now() + 24 * 60 * 60 * 1000;

    window.Date = class extends Date {
      constructor(...values) {
        super(...(values.length > 0 ? values : [tomorrow]));
      }
    };
  });
  await openFrom("Plan 12");
  await backLink.click();
  await page.waitForFunction(() => document.querySelector(".doc__day").textContent === "Yesterday");
  assert.equal(await isKept(), true, "the link on the next day");

  // Two documents are called Plan 3, so the older one starts folded away.
  const olderPlan = page.locator(`.doc__title[href="/documents/${documents[3].id}"]`);

  for (const goBack of [() => backLink.click(), () => page.goBack({ waitUntil: "commit" })]) {
    await openLibrary(page, inboxUrl);
    assert.equal(await olderPlan.isVisible(), false);
    await page.locator(".doc__earlier").click();
    const openedAt = await openFrom("Plan 3", olderPlan);
    assert.equal(new URL(page.url()).pathname, `/documents/${documents[3].id}`);
    const arrival = `Arrived ${await page.evaluate(() => crypto.randomUUID())}`;
    await publish(arrival);
    await goBack();
    await title(arrival).waitFor();
    await page.waitForFunction(() => document.readyState === "complete" && document.fonts.status === "loaded");
    assert.equal(await page.evaluate(() => window.tookScrollControl), true);
    const { y } = await olderPlan.boundingBox();
    assert.ok(Math.abs(y - openedAt) < 2, `The older Plan 3 returned to ${openedAt} after the reload, not ${y}`);
  }

  // A cached list must drop a deleted row even if it was the anchor for this visit.
  await openLibrary(page, inboxUrl);
  await openFrom("Plan 6");
  await backend.deleteDocument(documents[6].id);
  await page.goBack({ waitUntil: "commit" });
  await title("Plan 6").waitFor({ state: "detached" });
  await title("Plan 7").waitFor();
  await page.waitForFunction(() => document.readyState === "complete" && document.fonts.status === "loaded");
  assert.equal(await title("Plan 6").count(), 0);
  assert.equal(await page.evaluate(() => window.tookScrollControl), false);
});

test("previews keep the rendering mode of their document", { timeout: 30_000 }, async (t) => {
  const { page, documents, origin, inboxUrl } = await createBrowserFixture(t, "local", async (backend) => [
    await publishBrowserDocument(backend, "Declared", "page.html", "<!report><!doctype html><html><body>Report</body></html>"),
    await publishBrowserDocument(backend, "Quirks", "page.html", "<html><body>Report</body></html>"),
  ]);
  await openLibrary(page, inboxUrl);

  for (const [index, mode] of ["CSS1Compat", "BackCompat"].entries()) {
    for (const resource of ["content", "preview"]) {
      await page.goto(`${origin}/documents/${documents[index].id}/${resource}`);
      assert.equal(await page.evaluate(() => document.compatMode), mode, `${resource} of document ${index}`);
    }
  }
});

test("a long library loads only the previews near the screen", { timeout: 60_000 }, async (t) => {
  const { page, inboxUrl } = await createBrowserFixture(t, "local", async (backend) => {
    const documents = [];

    for (let index = 0; index < 120; index += 1) {
      documents.push(await publishBrowserDocument(backend, `Report ${index}`, "report.html", `<!doctype html><html><body><h1>Report ${index}</h1></body></html>`));
    }

    return documents;
  });
  await openLibrary(page, inboxUrl);
  await page.locator(".doc__preview[data-loaded]").first().waitFor();
  assert((await page.locator(".doc__preview iframe").count()) < 40);

  // Safari can show the top for a moment when it restores a page further down.
  const keepsPreviews = await page.evaluate(async () => {
    const drawFrames = async (count) => {
      for (let frame = 0; frame < count; frame += 1) {
        await new Promise((resolve) => requestAnimationFrame(resolve));
      }
    };
    const first = document.querySelector(".doc__preview iframe");
    window.scrollTo(0, document.documentElement.scrollHeight);
    await drawFrames(5);
    window.scrollTo(0, 0);
    await drawFrames(5);

    return first === document.querySelector(".doc__preview iframe");
  });
  assert.equal(keepsPreviews, true);

  await page.locator(".doc").last().scrollIntoViewIfNeeded();
  await page.waitForFunction(() => {
    const previews = document.querySelectorAll(".doc__preview");
    return previews[previews.length - 1].dataset.loaded === "" && !previews[0].querySelector("iframe");
  });
  assert((await page.locator(".doc__preview iframe").count()) < 40);
});

test("deleting a document reached through the strip returns to the search", { timeout: 30_000 }, async (t) => {
  const { page, inboxUrl } = await createBrowserFixture(t, "local", async (backend) => {
    const documents = [];

    for (const title of ["Audit one", "Audit two", "Audit three", "Release notes"]) {
      documents.push(await publishBrowserDocument(backend, title, "report.html", `<!doctype html><html><body><h1>${title}</h1></body></html>`));
    }

    return documents;
  });
  await openLibrary(page, `${inboxUrl}?q=audit`);
  await page.waitForFunction(() => document.readyState === "complete");
  await page.getByRole("link", { name: "Audit three", exact: true }).click();
  await page.locator(".filmstrip").getByRole("link", { name: /^Next/ }).click();
  await page.getByRole("heading", { name: "Audit two", exact: true }).waitFor();
  await page.locator(".filmstrip__frames > a").last().click();
  await page.getByRole("heading", { name: "Audit one", exact: true }).waitFor();

  await page.waitForFunction(() => document.querySelector("[data-delete-review]")?.getAttribute("href")?.includes("q=audit"));
});

test("a detached copy with earlier versions keeps both labels readable in the list", { timeout: 30_000 }, async (t) => {
  const { page, inboxUrl } = await createBrowserFixture(t, "local", publishRepeatedReports);
  await openLibrary(page, inboxUrl);
  await page.getByRole("slider", { name: "Preview size" }).press("Home");

  const [origin, earlier] = await page.locator(".doc[data-has-earlier]").evaluate((row) => {
    const label = document.createElement("span");
    label.className = "doc__origin";
    label.textContent = "Detached";
    row.querySelector(".doc__meta").append(label);

    return [label, row.querySelector(".doc__earlier")].map((element) => element.getBoundingClientRect().toJSON());
  });
  assert.ok(origin.right <= earlier.left, `Detached ends at ${origin.right}, earlier starts at ${earlier.left}`);
});
