import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { chromium, firefox, webkit } from "playwright";
import {
  createBrowserFixture as createFixture,
  installCdnFixtures,
  isolationHtml,
  publishBrowserDocument,
  publishLibraryFixtures,
} from "./browser-fixtures.mjs";

const browserName = process.env.HTML_INBOX_VIEWER_BROWSER ?? "chromium";
const browserType = { chromium, firefox, webkit }[browserName];
assert(browserType?.launch, `Unknown viewer browser: ${browserName}`);

function createBrowserFixture(t, mode, publish, options) {
  return createFixture(t, mode, publish, { ...options, browserType });
}

async function publishReports(backend) {
  return [
    await publishBrowserDocument(backend, "Quarterly Report", "results.html", isolationHtml),
    await publishBrowserDocument(
      backend,
      "Deployment notes",
      "operations.html",
      "<!doctype html><html><body><h1>Deployment checklist</h1></body></html>",
      "note",
    ),
  ];
}

for (const mode of ["local", "static"]) {
  test(`${mode} inbox preserves themes and isolates routed documents`, { timeout: 30_000 }, async (t) => {
    const fixture = await createBrowserFixture(t, mode, publishReports);
    const { page, inboxUrl, documents, requests } = fixture;
    const response = await page.goto(inboxUrl);
    assert.equal(response.status(), 200);
    await assertTheme(page, "dark");

    for (const document of documents) {
      const link = page.getByRole("link", { name: document.title, exact: true });
      const row = page.locator(".doc").filter({ has: link });
      assert.equal(await row.locator("time").count(), 1);
      assert.equal(await row.locator("time[data-local-date]").getAttribute("datetime"), document.createdAt);
    }

    await chooseAppearance(page, "Light");
    await page.reload();
    await assertTheme(page, "light");
    await chooseAppearance(page, "Dark");
    await page.reload();
    await assertTheme(page, "dark");
    await chooseAppearance(page, "System");
    await page.emulateMedia({ colorScheme: "light" });
    await assertTheme(page, "light");
    await page.emulateMedia({ colorScheme: "dark" });
    await assertTheme(page, "dark");
    await chooseAppearance(page, "Light");

    const documentPath = `${new URL(inboxUrl).pathname}documents/${documents[0].id}${mode === "static" ? "/" : ""}`;
    await page.getByRole("link", { name: "Quarterly Report", exact: true }).click();
    assert.equal(new URL(page.url()).pathname, documentPath);
    await page.getByRole("heading", { name: "Quarterly Report", exact: true }).waitFor();
    await assertTheme(page, "light");
    assert.equal(await page.locator("[data-document-frame]").getAttribute("sandbox"), "allow-scripts");
    assert.equal(await page.locator("[data-document-frame]").getAttribute("src"), `${documentPath.replace(/\/$/, "")}/content${mode === "static" ? "/" : ""}`);

    const frame = page.frameLocator("[data-document-frame]");
    await frame.getByRole("heading", { name: "Quarterly results", exact: true }).waitFor();
    await frame.locator("#isolation").getByText("isolated", { exact: true }).waitFor();
    await frame.locator("#network").getByText("network blocked", { exact: true }).waitFor();
    assert.equal(await page.locator("html").getAttribute("data-compromised"), null);
    await page.reload();
    await frame.locator("#isolation").getByText("isolated", { exact: true }).waitFor();

    await page.getByRole("link", { name: "Back to inbox" }).click();
    assert.equal(page.url(), inboxUrl);
    await page.waitForLoadState("domcontentloaded");
    assert.equal(await page.locator("[data-search-text]").count(), 2);
    await assertTheme(page, "light");
    await page.getByRole("link", { name: "Deployment notes", exact: true }).click();
    await frame.getByRole("heading", { name: "Deployment checklist", exact: true }).waitFor();

    if (mode === "static") {
      assert(requests.includes(documentPath));
      assert(requests.includes(`${documentPath}content/`));
      assert.equal(requests.includes("/health"), false);
      const rootResponse = await page.goto(fixture.origin);
      assert.equal(rootResponse.status(), 200);
      assert.equal(await page.getByRole("link").count(), 0);
      assert.equal(await page.getByText("Quarterly Report", { exact: true }).count(), 0);
    }
  });
}

for (const mode of ["local", "static"]) {
  for (const viewport of [{ width: 390, height: 844 }, { width: 1440, height: 1000 }]) {
    test(`${mode} compact viewer preserves document state and appearance at ${viewport.width}px`, { timeout: 30_000 }, async (t) => {
      const { page, inboxUrl, documents } = await createBrowserFixture(t, mode, publishAppearanceDocument);
      await page.setViewportSize(viewport);
      await page.goto(inboxUrl);
      await assertTheme(page, "dark");
      assert.equal(await page.locator("[data-hide-frame], [data-show-frame]").count(), 0);
      await assertNoOuterOverflow(page);

      await page.getByRole("link", { name: documents[0].title, exact: true }).click();
      const documentFrame = page.locator("[data-document-frame]");
      const frame = page.frameLocator("[data-document-frame]");
      await frame.getByRole("heading", { name: "Theme-aware document" }).waitFor();
      await assertDocumentTheme(frame, "dark");
      assert.equal(await page.locator("time[data-local-date]").count(), 1, "the reader shell must expose one publish timestamp");
      assert.equal(await page.locator(".document-details time[data-local-date]").getAttribute("datetime"), documents[0].createdAt);
      assert.equal(await page.locator("body").getAttribute("data-frame-hidden"), null);
      assert.equal(await page.getByText("document-appearance.html", { exact: true }).isVisible(), false);
      assert.equal(await page.getByRole("button", { name: "Hide frame", exact: true }).isVisible(), true);
      const compactBounds = await documentFrame.boundingBox();
      assert(compactBounds.y <= 80, `Compact toolbar uses ${compactBounds.y}px above document`);
      assert(compactBounds.height >= viewport.height * 0.85, "Document should occupy at least 85% of the viewport");
      await assertNoOuterOverflow(page);

      const fallbackBackground = await documentFrame.evaluate((element) => getComputedStyle(element).backgroundColor);
      const fallbackChannels = fallbackBackground.match(/[\d.]+/g).map(Number);
      assert(fallbackChannels.slice(0, 3).every((channel) => channel < 128), `Dark canvas must not be white: ${fallbackBackground}`);
      assert.equal(fallbackChannels.length < 4 || fallbackChannels[3] > 0, true, "Document needs an opaque canvas fallback");
      assert.equal(await frame.locator("body").evaluate((element) => getComputedStyle(element).backgroundColor), "rgba(0, 0, 0, 0)");
      assert.equal(await frame.locator("body").evaluate((element) => getComputedStyle(element).color), "rgb(231, 233, 239)");
      assert.deepEqual(await frame.locator("#paper").evaluate((element) => {
        const style = getComputedStyle(element);

        return { background: style.backgroundColor, color: style.color };
      }), { background: "rgb(255, 255, 255)", color: "rgb(17, 17, 17)" });

      const originalFrame = await documentFrame.elementHandle();
      await frame.getByRole("button", { name: "Increment" }).click();
      const viewerMenu = page.locator("details[data-viewer-menu]");
      const menuToggle = viewerMenu.locator("summary");
      await menuToggle.click();
      await frame.getByRole("heading", { name: "Theme-aware document" }).click({ position: { x: 2, y: 2 } });
      await page.locator("details[data-viewer-menu]:not([open])").waitFor();
      assert.equal(await documentFrame.evaluate((element, original) => element === original, originalFrame), true);
      assert.equal(await frame.locator("#counter").textContent(), "1");
      assert.equal(await documentFrame.getAttribute("sandbox"), "allow-scripts");

      await menuToggle.click();
      await page.getByRole("radio", { name: "System", exact: true }).focus();
      await page.keyboard.press("Escape");
      assert.equal(await viewerMenu.getAttribute("open"), null);
      assert.equal(await menuToggle.evaluate((element) => element === document.activeElement), true);

      await frame.locator("body").evaluate(() => scrollTo(0, 350));
      const initialScroll = await frame.locator("body").evaluate(() => scrollY);
      assert(initialScroll >= 350);
      await page.getByRole("button", { name: "Hide frame", exact: true }).click();
      await page.locator("body[data-frame-hidden]").waitFor();
      assert.equal(await page.getByRole("button", { name: "Show frame", exact: true }).evaluate((element) => element === document.activeElement), true);
      const hiddenBounds = await documentFrame.boundingBox();
      assert.deepEqual(hiddenBounds, { x: 0, y: 0, width: viewport.width, height: viewport.height });
      assert.equal(await documentFrame.evaluate((element, original) => element === original, originalFrame), true);
      assert.equal(await frame.locator("#counter").textContent(), "1");
      assert.equal(await frame.locator("body").evaluate(() => scrollY), initialScroll);
      await assertNoOuterOverflow(page);

      await page.getByRole("button", { name: "Show frame", exact: true }).click();
      assert.equal(await page.locator("body").getAttribute("data-frame-hidden"), null);
      assert.equal(await page.getByRole("button", { name: "Hide frame", exact: true }).evaluate((element) => element === document.activeElement), true);
      assert.equal(await documentFrame.evaluate((element, original) => element === original, originalFrame), true);
      assert.equal(await frame.locator("#counter").textContent(), "1");
      assert.equal(await frame.locator("body").evaluate(() => scrollY), initialScroll);

      // Playwright's forced media preference bypasses iframe color-scheme inheritance.
      await page.emulateMedia({ colorScheme: null });
      await chooseAppearance(page, "Light");
      await assertTheme(page, "light");
      await assertDocumentTheme(frame, "light");
      await page.reload();
      await assertTheme(page, "light");
      await assertDocumentTheme(frame, "light");
      await chooseAppearance(page, "System");
      await page.emulateMedia({ colorScheme: "dark" });
      await assertDocumentTheme(frame, "dark");
      await page.emulateMedia({ colorScheme: "light" });
      await assertTheme(page, "light");
      await assertDocumentTheme(frame, "light");
      await page.emulateMedia({ colorScheme: null });
      await chooseAppearance(page, "Dark");
      await assertTheme(page, "dark");
      await assertDocumentTheme(frame, "dark");
      await page.getByRole("link", { name: "Back to inbox" }).click();
      await assertTheme(page, "dark");
      assert.equal(await page.locator("[data-hide-frame], [data-show-frame]").count(), 0);
      await assertNoOuterOverflow(page);
    });
  }

  test(`${mode} dates use the browser locale and timezone in index and document shells`, { timeout: 30_000 }, async (t) => {
    const { context, inboxUrl, documents } = await createBrowserFixture(t, mode, publishReports);

    for (const [locale, timezoneId] of [["en-US", "America/New_York"], ["fr-FR", "Asia/Kolkata"]]) {
      const localizedContext = await context.browser().newContext({ locale, timezoneId });

      try {
        const page = await localizedContext.newPage();
        await page.goto(inboxUrl);
        await assertLocalizedDates(page, documents.length);
        await page.getByRole("link", { name: documents[0].title, exact: true }).click();
        // The client localizes dates on DOMContentLoaded; waitForURL waits for the shell's load event.
        await page.waitForURL((url) => url.pathname.includes(`/documents/${documents[0].id}`));
        await assertLocalizedDates(page, 1);
      } finally {
        await localizedContext.close();
      }
    }
  });

  test(`${mode} setup appearance is the default until this browser overrides it`, { timeout: 30_000 }, async (t) => {
    const { page, inboxUrl, documents } = await createBrowserFixture(t, mode, publishAppearanceDocument, { appearance: "dark" });
    await page.emulateMedia({ colorScheme: null });
    await page.goto(inboxUrl);
    await assertTheme(page, "dark");
    await page.getByRole("link", { name: documents[0].title, exact: true }).click();
    await assertDocumentTheme(page.frameLocator("[data-document-frame]"), "dark");
    await chooseAppearance(page, "Light");
    await page.reload();
    await assertTheme(page, "light");
    await page.getByRole("link", { name: "Back to inbox" }).click();
    await assertTheme(page, "light");
    await chooseAppearance(page, "System");
    await page.emulateMedia({ colorScheme: "light" });
    await assertTheme(page, "light");
    await page.reload();
    await assertTheme(page, "light");
    await page.emulateMedia({ colorScheme: "dark" });
    await assertTheme(page, "dark");
  });
}

async function publishAppearanceDocument(backend) {
  const html = await readFile(new URL("./fixtures/document-appearance.html", import.meta.url), "utf8");
  const title = "A long document title that should leave room for controls on every phone and desktop screen";

  return [await publishBrowserDocument(backend, title, "document-appearance.html", html)];
}

async function chooseAppearance(page, appearance) {
  const themeSwitch = page.getByRole("switch", { name: "Dark appearance" });

  if (await themeSwitch.count() > 0) {
    const deviceTheme = await page.evaluate(() => matchMedia("(prefers-color-scheme: dark)").matches ? "Dark" : "Light");

    if (appearance === "System") {
      // Switching back to the device's own theme clears an explicit choice.
      await themeSwitch.setChecked(deviceTheme === "Light");
      await themeSwitch.setChecked(deviceTheme === "Dark");
    } else {
      await themeSwitch.setChecked(appearance === "Dark");
    }

    return;
  }

  const menu = page.locator("details[data-viewer-menu]").filter({ has: page.locator("[data-theme-option]") });

  if (await menu.getAttribute("open") === null) {
    await menu.locator("summary").click();
  }

  await page.getByText(appearance, { exact: true }).click();

  if (await menu.getAttribute("open") !== null) {
    await menu.locator("summary").click();
  }
}

async function assertDocumentTheme(frame, theme) {
  await frame.locator(`html[data-native-theme="${theme}"][data-bridge-theme="${theme}"]`).waitFor();
}

async function assertNoOuterOverflow(page) {
  const dimensions = await page.evaluate(() => ({
    width: innerWidth,
    height: innerHeight,
    scrollWidth: document.documentElement.scrollWidth,
    scrollHeight: document.documentElement.scrollHeight,
  }));
  assert(dimensions.scrollWidth <= dimensions.width, `Horizontal overflow: ${JSON.stringify(dimensions)}`);
  assert(dimensions.scrollHeight <= dimensions.height, `Outer page scrolls: ${JSON.stringify(dimensions)}`);
}

// Previews load documents in their own frames. Search must add no request from the page itself.
function recordPageRequests(page) {
  const urls = [];
  page.on("request", (request) => {
    if (request.frame() === page.mainFrame()) {
      urls.push(request.url());
    }
  });

  return urls;
}

test("static inbox restores the URL search after returning from a document", { timeout: 30_000 }, async (t) => {
  const { page, inboxUrl } = await createBrowserFixture(t, "static", publishReports);
  await page.goto(inboxUrl);
  const search = page.getByRole("searchbox");
  const result = page.getByRole("link", { name: "Deployment notes", exact: true });
  await search.fill("operations.html");
  await result.click();
  await page.locator("[data-document-frame]").waitFor();
  await page.goBack();

  assert.equal(await search.inputValue(), "operations.html");
  assert.equal(await result.isVisible(), true);
  assert.equal(await page.locator("[data-document-count]").textContent(), "1 of 2 documents");

  // Exercise persisted restoration even when Back loaded a fresh document.
  await page.evaluate(() => {
    document.querySelector("[data-client-search]").reset();
    window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
  });
  assert.equal(await search.inputValue(), "operations.html");
  assert.equal(await page.locator("[data-search-text]:visible").count(), 1);
  assert.equal(await result.isVisible(), true);
  assert.equal(await page.locator("[data-search-clear]").isVisible(), true);
  assert.equal(new URL(page.url()).searchParams.get("q"), "operations.html");
});

test("static search follows Back and Forward across the skip link", { timeout: 30_000 }, async (t) => {
  const { page, inboxUrl } = await createBrowserFixture(t, "static", publishReports);
  const pageRequests = recordPageRequests(page);
  await page.goto(inboxUrl);
  await page.waitForLoadState("networkidle");
  const requestCount = pageRequests.length;
  const search = page.getByRole("searchbox");
  await search.fill("note");
  await page.getByRole("link", { name: "Skip to content" }).press("Enter");
  await page.waitForURL((url) => url.hash === "#main-content");
  await search.fill("missing");

  await page.goBack();
  assert.equal(await search.inputValue(), "note");
  assert.equal(await page.getByRole("link", { name: "Deployment notes" }).isVisible(), true);
  assert.equal(await page.locator("[data-document-count]").textContent(), "1 of 2 documents");

  await page.goForward();
  assert.equal(await search.inputValue(), "missing");
  assert.match(await page.locator("[data-client-empty]").innerText(), /Nothing matches "missing"/);
  assert.equal(await page.locator("[data-search-text]:visible").count(), 0);
  assert.equal(pageRequests.length, requestCount);
});

test("generated static inbox searches title, type, and file without server queries", { timeout: 30_000 }, async (t) => {
  const { page, inboxUrl } = await createBrowserFixture(t, "static", publishReports);
  const pageRequests = recordPageRequests(page);
  await page.goto(`${inboxUrl}?q=REPORT%20REPORT`);
  assert.equal(await page.locator("[data-search-text]:visible").count(), 1);
  assert.equal(await page.getByRole("link", { name: "Quarterly Report", exact: true }).isVisible(), true);
  const search = page.getByRole("searchbox", { name: "Search documents" });
  assert.equal(await search.inputValue(), "REPORT REPORT");
  await page.waitForLoadState("networkidle");
  const requestCount = pageRequests.length;

  for (const [query, title] of [["qUaRtErLy", "Quarterly Report"], ["note", "Deployment notes"], ["operations.html", "Deployment notes"]]) {
    await search.fill(query);
    assert.equal(await page.locator("[data-search-text]:visible").count(), 1);
    assert.equal(await page.getByRole("link", { name: title, exact: true }).isVisible(), true);
    assert.equal(await page.locator("[data-document-count]").textContent(), "1 of 2 documents");
    assert.equal(new URL(page.url()).searchParams.get("q"), query);
  }

  await search.fill("missing");
  await search.press("Enter");
  assert.equal(await page.locator("[data-search-text]:visible").count(), 0);
  assert.equal(await page.locator("[data-client-empty]").isVisible(), true);
  assert.equal(new URL(page.url()).searchParams.get("q"), "missing");
  await page.locator("[data-search-clear]").click();
  assert.equal(await page.locator("[data-search-text]:visible").count(), 2);
  assert.equal(await page.locator("[data-client-empty]").isVisible(), false);
  assert.equal(new URL(page.url()).searchParams.has("q"), false);
  assert.equal(await search.inputValue(), "");
  assert.equal(pageRequests.length, requestCount);

  await search.fill("operations.html");
  await page.waitForURL(`${inboxUrl}?q=operations.html`);
  await page.reload();
  assert.equal(await search.inputValue(), "operations.html");
  assert.equal(await page.locator("[data-search-text]:visible").count(), 1);
});

for (const mode of ["local", "static"]) {
  test(`${mode} inbox search is reachable and operable from the keyboard`, { timeout: 30_000 }, async (t) => {
    const { page, inboxUrl } = await createBrowserFixture(t, mode, publishReports);
    await page.goto(inboxUrl);
    const search = page.getByRole("searchbox", { name: "Search documents" });

    await page.keyboard.press("/");
    assert.equal(await search.evaluate((element) => element === document.activeElement), true);
    assert.equal(await search.inputValue(), "", "the shortcut key must not be typed into the field");

    await search.press("/");
    assert.equal(await search.inputValue(), "/", "typing in search must not trigger its shortcut");
    await search.press("Shift+ArrowDown");
    assert.equal(await search.evaluate((element) => element === document.activeElement), true);
    await search.press("Escape");
    assert.equal(await search.inputValue(), "");
    assert.equal(page.url(), inboxUrl, "clearing a draft must not submit a new query");

    await page.getByRole("switch", { name: "Dark appearance" }).focus();
    await page.keyboard.press("/");
    assert.equal(await search.evaluate((element) => element === document.activeElement), true);
    await search.fill("missing");

    if (mode === "local") {
      await search.press("Enter");
      await page.waitForURL((url) => url.searchParams.get("q") === "missing");
    }

    assert.match(await page.locator(".empty-state:visible").innerText(), /Nothing matches "missing"/);
    await page.getByRole(mode === "local" ? "link" : "button", { name: "Clear search", exact: true }).click();
    assert.equal(await search.evaluate((element) => element === document.activeElement), true);
    assert.equal(await search.inputValue(), "");
    assert.equal(await page.locator("[data-search-text]:visible").count(), 2);

    await search.fill("report");

    if (mode === "local") {
      await search.press("Enter");
      await page.waitForURL((url) => url.searchParams.get("q") === "report");
      await search.fill("");
    }

    await search.press("Escape");

    if (mode === "local") {
      await page.waitForURL((url) => !url.searchParams.get("q"));
    }

    assert.equal(await search.inputValue(), "");
    assert.equal(await search.evaluate((element) => element === document.activeElement), true);
    assert.equal(await page.locator("[data-search-text]:visible").count(), 2);

    for (const query of ["report", "operations.html"]) {
      await search.fill(query);

      if (mode === "local") {
        await Promise.all([page.waitForEvent("load"), search.press("Enter")]);
      }

      assert.equal(await page.locator("[data-search-text]:visible").count(), 1);
      const count = await page.locator("[data-document-count]").evaluate((element) => [element.textContent, element.clientWidth > 1]);
      assert.deepEqual(count, ["1 of 2 documents", true], "a search shows how many documents it found");
      const visibleLink = page.locator(".doc:not([hidden]) > .doc__title");
      await search.press("ArrowDown");
      assert.equal(await visibleLink.evaluate((element) => element === document.activeElement), true);
      await page.keyboard.press("ArrowDown");
      assert.equal(await visibleLink.evaluate((element) => element === document.activeElement), true);
      await page.keyboard.press("ArrowUp");
      assert.equal(await search.evaluate((element) => element === document.activeElement), true);

      if (mode === "local") {
        await Promise.all([page.waitForEvent("load"), search.press("Escape")]);
      } else {
        await search.press("Escape");
      }

      assert.equal(await page.locator("[data-search-text]:visible").count(), 2);
    }

    await search.press("ArrowDown");
    const links = page.locator(".doc:not([hidden]) > .doc__title");
    assert.equal(await links.nth(0).evaluate((element) => element === document.activeElement), true);
    await page.keyboard.press("ArrowDown");
    assert.equal(await links.nth(1).evaluate((element) => element === document.activeElement), true);
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("ArrowUp");
    assert.equal(await search.evaluate((element) => element === document.activeElement), true);
  });
}

for (const mode of ["local", "static"]) {
  test(`${mode} empty inbox keeps search usable and its publish command selectable on a phone`, { timeout: 30_000 }, async (t) => {
    const { page, inboxUrl } = await createBrowserFixture(t, mode, async () => []);
    await page.setViewportSize({ width: 390, height: 700 });
    await page.goto(inboxUrl);
    assert.equal(await page.getByRole("heading", { name: "No documents yet", exact: true }).count(), 1);
    assert.equal(await page.locator("[data-document-count]").textContent(), "0 documents");
    assert.equal(await page.locator("[data-search-text]").count(), 0);

    const search = page.getByRole("searchbox", { name: "Search documents" });
    await page.keyboard.press("/");
    await search.press("ArrowDown");
    assert.equal(await search.evaluate((element) => element === document.activeElement), true);
    await search.press("Escape");
    assert.equal(await search.inputValue(), "");

    const command = page.getByRole("textbox", { name: "Publish command" });
    const selectedText = () => command.evaluate((element) => element.value.slice(element.selectionStart, element.selectionEnd));
    const expected = 'html-inbox publish ./document.html --title "My document" --type report';
    assert.equal(await command.isEditable(), false);
    assert(await command.evaluate((element) =>
      element.scrollWidth <= element.clientWidth && element.scrollHeight <= element.clientHeight));
    await search.focus();
    await page.keyboard.press("Tab");
    assert.equal(await command.evaluate((element) => element === document.activeElement), true);
    assert.equal(await selectedText(), expected);
    await command.click();
    assert.equal(await selectedText(), expected);

    await command.evaluate((element) => element.setSelectionRange(3, 3));
    await command.press("Shift");
    assert.equal(await selectedText(), "", "Only Tab should restore a collapsed selection on key release");
    await command.click();
    assert.equal(await selectedText(), expected);
    await search.focus();
    await command.click();
    assert.equal(await command.evaluate((element) => element === document.activeElement), true);
    assert.equal(await selectedText(), expected);
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));

    await search.fill("missing");

    if (mode === "local") {
      await Promise.all([page.waitForEvent("load"), search.press("Enter")]);
    }

    assert.equal(await command.isVisible(), false);
    assert.equal(await page.locator(".empty-state:visible").count(), 1);
    assert.match(await page.locator(".empty-state:visible").innerText(), /Nothing matches "missing"/);
    await page.getByRole(mode === "local" ? "link" : "button", { name: "Clear search", exact: true }).click();
    assert.equal(await command.isVisible(), true);
    assert.equal(await page.locator("[data-document-count]").textContent(), "0 documents");
  });
}

for (const mode of ["local", "static"]) {
  test(`${mode} no-results state wraps an unbroken long query on a narrow screen`, { timeout: 30_000 }, async (t) => {
    const { page, inboxUrl } = await createBrowserFixture(t, mode, publishReports);
    const query = "x".repeat(200);
    await page.setViewportSize({ width: 390, height: 700 });

    if (mode === "local") {
      await page.goto(`${inboxUrl}?q=${query}`);
    } else {
      await page.goto(inboxUrl);
      await page.getByRole("searchbox", { name: "Search documents" }).fill(query);
    }

    const emptyState = page.locator(".empty-state:visible");
    assert.match(await emptyState.innerText(), /Nothing matches/);

    const dimensions = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth,
      emptyRight: document.querySelector(".empty-state:not([hidden])").getBoundingClientRect().right,
    }));

    assert.ok(dimensions.scrollWidth <= dimensions.innerWidth, `Horizontal overflow: ${JSON.stringify(dimensions)}`);
    assert.ok(dimensions.emptyRight <= dimensions.innerWidth, `Empty state overflows: ${JSON.stringify(dimensions)}`);
  });
}

async function publishLongList(backend) {
  const documents = [];

  for (let index = 0; index < 24; index += 1) {
    documents.push(await publishBrowserDocument(backend, `Report ${index}`, `report-${index}.html`, isolationHtml));
  }

  return documents;
}

test("static search shows the first results when filtering from deep in the list", { timeout: 30_000 }, async (t) => {
  const { page, inboxUrl } = await createBrowserFixture(t, "static", publishLongList);
  await page.setViewportSize({ width: 390, height: 700 });
  await page.goto(inboxUrl);
  const search = page.getByRole("searchbox");
  const count = page.locator("[data-document-count]");

  for (const action of ["input", "submit", "clear"]) {
    await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
    assert(await page.evaluate(() => scrollY > innerHeight));

    if (action === "input") {
      await search.fill("report");
    } else if (action === "submit") {
      await search.press("Enter");
    } else {
      await page.locator("[data-search-clear]").click();
    }

    assert.equal(await count.textContent(), action === "clear" ? "24 documents" : "24 of 24 documents");
    assert(await count.evaluate((element) =>
      element.getBoundingClientRect().top >= document.querySelector(".library__bar").getBoundingClientRect().bottom,
    ), `The result count remained under the sticky bar after ${action}`);
    assert(await search.evaluate((input) => input === document.activeElement));
  }
});

for (const mode of ["local", "static"]) {
  test(`${mode} sticky inbox controls keep keyboard focus visible on phones and desktops`, { timeout: 30_000 }, async (t) => {
    const { page, inboxUrl } = await createBrowserFixture(t, mode, publishLongList);

    for (const width of [390, 1440]) {
      await page.setViewportSize({ width, height: 700 });
      await page.goto(inboxUrl);
      await page.locator(".doc__title").last().focus();

      for (let index = 0; index < 23; index += 1) {
        await page.keyboard.press("ArrowUp");
        const hasVisibleFocus = await page.evaluate(() =>
          document.activeElement.getBoundingClientRect().top >= document.querySelector(".library__bar").getBoundingClientRect().bottom,
        );

        assert.equal(hasVisibleFocus, true, `Sticky header covered keyboard focus at ${width}px`);
      }

      if (mode === "local") {
        await page.locator(".doc__actions").nth(10).locator("summary").click();
        await page.evaluate(() => {
          const panel = document.querySelector(".doc__actions[open] .viewer-menu__panel").getBoundingClientRect();
          scrollBy(0, panel.top - 20);
        });
        const hasUnobstructedHeader = await page.evaluate(() => {
          const panel = document.querySelector(".doc__actions[open] .viewer-menu__panel").getBoundingClientRect();

          return Boolean(document.elementFromPoint(panel.right - 10, 30)?.closest(".library__bar"));
        });

        assert.equal(hasUnobstructedHeader, true, `A row menu covered sticky controls at ${width}px`);
      }
    }
  });
}

test("local inbox searches stored reports with server rendering", { timeout: 30_000 }, async (t) => {
  const { page, inboxUrl } = await createBrowserFixture(t, "local", publishReports);
  await page.goto(`${inboxUrl}?q=REPORT%20REPORT`);
  assert.equal(await page.locator("[data-search-text]").count(), 1);
  const search = page.getByRole("searchbox", { name: "Search documents" });
  await search.fill("operations.html");
  await Promise.all([
    page.waitForURL(`${inboxUrl}?q=operations.html`),
    page.getByRole("button", { name: "Search", exact: true }).click(),
  ]);
  assert.equal(await page.locator("[data-search-text]").count(), 1);
  assert.equal(await page.getByRole("link", { name: "Deployment notes", exact: true }).isVisible(), true);
});

for (const mode of ["local", "static"]) {
  test(`${mode} document allows supported CDN entry points and Mermaid module imports with fixtures`, { timeout: 60_000 }, async (t) => {
    await assertLibraryRendering(t, mode, false);
  });
}

test("live CDN Tailwind and Mermaid rendering", {
  skip: process.env.HTML_INBOX_LIVE_CDN !== "1" ? "Set HTML_INBOX_LIVE_CDN=1 for current upstream library checks" : false,
  timeout: 180_000,
}, async (t) => {
  for (const mode of ["local", "static"]) {
    await t.test(mode, async (subtest) => {
      await assertLibraryRendering(subtest, mode, true);
    });
  }
});

async function assertTheme(page, theme) {
  await page.locator(`html[data-theme="${theme}"]`).waitFor();
  assert.equal(await page.locator("html").getAttribute("data-theme"), theme);
}

async function assertLibraryRendering(t, mode, useLiveCdn) {
  const { page, context, inboxUrl, documents } = await createBrowserFixture(t, mode, publishLibraryFixtures);
  const cdn = useLiveCdn ? null : await installCdnFixtures(context);
  const pageErrors = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  page.setDefaultTimeout(useLiveCdn ? 45_000 : 10_000);

  for (const document of documents) {
    const documentUrl = `${inboxUrl}documents/${document.id}${mode === "static" ? "/" : ""}`;
    await page.goto(documentUrl);
    const frame = page.frameLocator("[data-document-frame]");
    await frame.locator("#mermaid-result").getByText("rendered", { exact: true }).waitFor();
    await frame.locator(".mermaid svg").waitFor();
    assert.match(await frame.locator(".mermaid svg").textContent(), /Stored/);
    assert.match(await frame.locator(".mermaid svg").textContent(), /Rendered/);
    await frame.locator("#tailwind-result").evaluate((element) => new Promise((resolve, reject) => {
      const deadline = performance.now() + 10_000;
      const checkStyle = () => {
        const style = getComputedStyle(element);

        if (style.paddingTop === "16px" && style.fontWeight === "700") {
          resolve();
          return;
        }

        if (performance.now() >= deadline) {
          reject(new Error(`Tailwind utilities did not apply: padding=${style.paddingTop}, weight=${style.fontWeight}`));
          return;
        }

        requestAnimationFrame(checkStyle);
      };

      checkStyle();
    }));
    const style = await frame.locator("#tailwind-result").evaluate((element) => {
      const computed = getComputedStyle(element);

      return { padding: computed.paddingTop, weight: computed.fontWeight };
    });
    assert.deepEqual(style, { padding: "16px", weight: "700" });
  }

  assert.deepEqual(pageErrors, []);

  if (cdn) {
    for (const document of documents) {
      assert(cdn.requestedUrls.includes(new URL(document.entryPoint).href), `Entry point was not requested: ${document.entryPoint}`);
    }

    assert(cdn.requestedUrls.includes("https://cdn.jsdelivr.net/npm/mermaid@11/dist/mermaid.esm.min.mjs"));
    assert(cdn.requestedUrls.includes("https://cdn.jsdelivr.net/npm/mermaid@11/dist/chunks/fixture-render.mjs"));
    assert.deepEqual(cdn.unexpectedUrls, []);
  }
}

async function assertLocalizedDates(page, count) {
  const dates = await page.locator("time[data-local-date]").evaluateAll((elements) => {
    const formatter = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

    return elements.map((element) => ({
      actual: element.textContent,
      expected: formatter.format(new Date(element.dateTime)),
    }));
  });
  assert.equal(dates.length, count);

  for (const date of dates) {
    assert.equal(date.actual, date.expected);
  }
}

test("paged live reader reaches older results and returns to the selected page", { timeout: 60_000 }, async (t) => {
  const { page, inboxUrl } = await createBrowserFixture(t, "local", async (backend) => {
    const documents = [];
    for (let index = 0; index < 51; index++) {
      documents.push(await publishBrowserDocument(backend, `Page ${index}`, `item-${index}.html`, isolationHtml));
    }

    return documents;
  });

  await page.goto(`${inboxUrl}?page=1`);
  const rows = page.locator("[data-search-text]");
  assert.equal(await rows.count(), 50);

  await Promise.all([
    page.waitForURL(`${inboxUrl}?page=2`),
    page.locator(".library-pages a[rel=next]").click(),
  ]);
  assert.equal(await rows.count(), 1);
  const filename = await rows.locator(".doc__source").innerText();
  await rows.locator(".doc__title").click();
  await page.getByRole("navigation", { name: "Nearby documents" }).waitFor();
  await Promise.all([
    page.waitForURL(`${inboxUrl}?page=2`),
    page.getByRole("link", { name: "Back to inbox" }).click(),
  ]);

  await page.locator(".library-pages a[rel=prev]").click();
  await page.waitForURL(`${inboxUrl}?page=1`);
  assert.equal((await rows.locator(".doc__source").allInnerTexts()).includes(filename), false);
  await page.getByRole("searchbox").fill(filename);
  await Promise.all([
    page.waitForURL(url => url.searchParams.get("q") === filename && url.searchParams.get("page") === "1"),
    page.getByRole("button", { name: "Search", exact: true }).click(),
  ]);
  assert.equal(await rows.count(), 1);
  assert.equal(await rows.locator(".doc__source").innerText(), filename);
});
