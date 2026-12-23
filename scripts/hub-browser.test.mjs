import assert from "node:assert/strict";
import { rename, stat } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import { LocalDocumentBackend } from "../packages/cli/dist/backend.js";
import { getInboxInstanceId } from "../packages/cli/dist/viewer-records.js";
import { isolationHtml } from "./browser-fixtures.mjs";
import { createHubBrowserFixture } from "./hub-browser-fixture.mjs";

test("hub inbox links keep the query and history", { timeout: 30_000 }, async (t) => {
  const { page, context, origin } = await createFilterFixture(t);
  const search = page.getByRole("searchbox", { name: "Search documents" });

  await page.goto(origin);
  await assertFilterResults(page, "", "", ["home note", "home report", "office report"], "3 documents");
  await waitForReload(page, () => chooseInbox(page, "home"));
  await assertFilterResults(page, "home", "", ["home note", "home report"], "2 documents");

  // Changing the inbox also submits text that has not yet been searched.
  await search.fill("report");
  await waitForReload(page, () => chooseInbox(page, "office"));
  await assertFilterResults(page, "office", "report", ["office report"], "1 of 1 documents");
  const sharedUrl = page.url();
  await waitForReload(page, () => chooseInbox(page, "Everything"));
  await assertFilterResults(page, "", "report", ["home report", "office report"], "2 of 3 documents");
  await waitForReload(page, () => chooseInbox(page, "scratch"));
  await assertFilterResults(page, "scratch", "report", [], "0 of 0 documents");
  assert.equal(await page.getByRole("heading", { name: "No matching documents in scratch.", exact: true }).count(), 1);

  await page.goBack();
  await assertFilterResults(page, "", "report", ["home report", "office report"], "2 of 3 documents");
  await page.goBack();
  await assertFilterResults(page, "office", "report", ["office report"], "1 of 1 documents");
  await page.goForward();
  await assertFilterResults(page, "", "report", ["home report", "office report"], "2 of 3 documents");
  await page.reload();
  await assertFilterResults(page, "", "report", ["home report", "office report"], "2 of 3 documents");

  const sharedPage = await context.newPage();
  await sharedPage.goto(sharedUrl);
  await assertFilterResults(sharedPage, "office", "report", ["office report"], "1 of 1 documents");
  await sharedPage.close();

  await waitForReload(page, () => inboxLink(page, "home").press("Enter"));
  await assertFilterResults(page, "home", "report", ["home report"], "1 of 2 documents");
  await search.fill("");
  await waitForReload(page, () => chooseInbox(page, "scratch"));
  await assertFilterResults(page, "scratch", "", [], "0 documents");
  assert.equal(await page.getByRole("heading", { name: "No documents in scratch.", exact: true }).count(), 1);

  const description = await search.evaluate((element) => element.getAttribute("aria-describedby")
    .split(/\s+/).map((id) => document.getElementById(id).textContent).join(" "));
  assert.match(description, /0 documents/);
  assert.match(description, /No documents in scratch\./);

  await search.fill("note");
  await waitForReload(page, () => page.getByRole("button", { name: "Search", exact: true }).click());
  await assertFilterResults(page, "scratch", "note", [], "0 of 0 documents");
  await waitForReload(page, () => chooseInbox(page, "home"));
  await assertFilterResults(page, "home", "note", ["home note"], "1 of 2 documents");
  await search.fill("report");
  await waitForReload(page, () => search.press("Enter"));
  await assertFilterResults(page, "home", "report", ["home report"], "1 of 2 documents");
});

test("a document menu closes when keyboard focus leaves in either direction", { timeout: 30_000 }, async (t) => {
  const { page, origin } = await createFilterFixture(t);
  const menu = page.locator(".doc__actions").first();
  const summary = menu.locator("summary");
  const titles = page.locator(".doc__title");
  await page.goto(`${origin}/?inbox=home`);

  for (const width of [390, 768, 1440]) {
    await page.setViewportSize({ width, height: 700 });
    await summary.press("Enter");
    assert(await menu.evaluate((details) => details.open));
    await page.keyboard.press("Shift+Tab");
    assert(await titles.first().evaluate((link) => link === document.activeElement));
    assert.equal(await menu.evaluate((details) => details.open), false);

    await summary.press("Enter");
    await page.keyboard.press("Tab");
    assert(await menu.getByRole("button").evaluate((button) => button === document.activeElement));
    await page.keyboard.press("Tab");
    assert(await titles.nth(1).evaluate((link) => link === document.activeElement));
    assert.equal(await menu.evaluate((details) => details.open), false);
  }
});

test("the theme switch returns to the device appearance and stays out of the way on a small phone", { timeout: 30_000 }, async (t) => {
  const { page, origin } = await createFilterFixture(t);
  const themeSwitch = page.getByRole("switch", { name: "Dark appearance" });
  const theme = () => page.evaluate(() => document.documentElement.dataset.theme);
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto(origin);
  assert.equal(await themeSwitch.isChecked(), false);

  await themeSwitch.click();
  await page.reload();
  assert.equal(await theme(), "dark");
  assert.equal(await themeSwitch.isChecked(), true);

  await themeSwitch.press("Space");
  assert.equal(await theme(), "light");
  await page.emulateMedia({ colorScheme: "dark" });
  await page.waitForFunction(() => document.documentElement.dataset.theme === "dark");
  assert.equal(await themeSwitch.isChecked(), true);

  await page.setViewportSize({ width: 320, height: 700 });
  await page.reload();
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
});

test("a hub page restored from memory drops an unsent search", { timeout: 30_000 }, async (t) => {
  const { page, origin } = await createFilterFixture(t);
  await page.goto(`${origin}/?inbox=home&q=report`);

  // Playwright disables the back/forward cache by default, so raise its restore event.
  await page.getByRole("searchbox").fill("draft");
  assert.match(await inboxLink(page, "office").getAttribute("href"), /q=draft/);
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })));
  await assertFilterResults(page, "home", "report", ["home report"], "1 of 2 documents");
  assert.match(await inboxLink(page, "office").getAttribute("href"), /q=report/);
});

test("clearing a draft with Escape also takes it out of the inbox links", { timeout: 30_000 }, async (t) => {
  const { page, origin } = await createFilterFixture(t);
  await page.goto(origin);
  const search = page.getByRole("searchbox");

  await search.fill("draft");
  assert.match(await inboxLink(page, "office").getAttribute("href"), /q=draft/);
  await search.press("Escape");
  assert.equal(await search.inputValue(), "");
  assert.doesNotMatch(await inboxLink(page, "office").getAttribute("href"), /q=/);
});

test("pressing a control during an empty search lands on it", { timeout: 30_000 }, async (t) => {
  const { page, origin } = await createFilterFixture(t);

  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 700 });
    await page.goto(origin);
    const fontSize = () => page.locator(".inbox-links").evaluate((links) => parseFloat(getComputedStyle(links).fontSize));
    const headlineSize = await fontSize();
    await page.keyboard.press("/");
    await page.waitForFunction((size) => parseFloat(getComputedStyle(document.querySelector(".inbox-links")).fontSize) < size * 0.8, headlineSize);
    await page.waitForTimeout(250);

    const bounds = await inboxLink(page, "office").boundingBox();
    await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
    await page.mouse.down();
    await page.waitForTimeout(250);
    await waitForReload(page, () => page.mouse.up());
    await assertFilterResults(page, "office", "", ["office report"], "1 document");
  }

  await page.keyboard.press("/");
  await page.keyboard.press("Escape");
  assert.equal(await page.getByRole("searchbox").evaluate((input) => input === document.activeElement), false);

  // The search takes its own row on a phone, so closing it moves every document.
  await page.setViewportSize({ width: 390, height: 700 });
  const menu = page.locator(".doc__actions").first();
  await page.keyboard.press("/");
  const summary = await menu.locator("summary").boundingBox();
  await page.mouse.move(summary.x + summary.width / 2, summary.y + 4);
  await page.mouse.down();
  await page.waitForTimeout(250);
  await page.mouse.up();
  assert(await menu.evaluate((details) => details.open));
  assert(await menu.locator("summary").evaluate((element) => element === document.activeElement));
});

test("hub GET search works with JavaScript disabled through Search and Enter", { timeout: 30_000 }, async (t) => {
  const { page, origin } = await createFilterFixture(t, { javaScriptEnabled: false });
  const search = page.getByRole("searchbox", { name: "Search documents" });

  await page.goto(origin);
  assert.equal(await search.getAttribute("aria-keyshortcuts"), null);
  await waitForReload(page, () => chooseInbox(page, "home"));
  await search.fill("report");
  await waitForReload(page, () => page.getByRole("button", { name: "Search", exact: true }).click());
  await assertFilterResults(page, "home", "report", ["home report"], "1 of 2 documents");

  await waitForReload(page, () => chooseInbox(page, "office"));
  await assertFilterResults(page, "office", "report", ["office report"], "1 of 1 documents");
  await waitForReload(page, () => chooseInbox(page, "Everything"));
  await assertFilterResults(page, "", "report", ["home report", "office report"], "2 of 3 documents");
});

test("hub keyboard focus clears the wrapped header without JavaScript", { timeout: 30_000 }, async (t) => {
  const { page, origin } = await createFilterFixture(t, { javaScriptEnabled: false });
  const links = page.locator(".doc__title");

  // A search moves the inbox names to a row of their own, which makes the header taller.
  for (const [width, query] of [320, 390, 685, 900].flatMap((size) => [[size, ""], [size, "?q=report"]])) {
    await page.setViewportSize({ width, height: 420 });
    await page.goto(`${origin}/${query}`);
    assert.equal(await page.locator(".library__controls > :visible").count(), 0);
    // Three compact rows fit on the screen, so extend the page to make it scroll.
    await page.locator(".document-list").evaluate((list) => {
      list.style.paddingBottom = "10rem";
    });
    await links.last().focus();
    await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));

    const layout = await page.evaluate(() => ({
      scrollY,
      padding: parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop),
      header: document.querySelector(".library__bar").getBoundingClientRect().height,
    }));
    assert(layout.scrollY > 0, "The fixture must scroll beneath the sticky bar");
    assert(layout.padding >= layout.header, `Sticky header exceeds scroll padding at ${width}px ${query}: ${layout.header} over ${layout.padding}`);

    const stepsToFirst = (await links.count() - 1) * 2;

    for (let index = 0; index < stepsToFirst; index += 1) {
      await page.keyboard.press("Shift+Tab");
      const visible = await page.evaluate(() => {
        const focused = document.activeElement.getBoundingClientRect();
        const bar = document.querySelector(".library__bar").getBoundingClientRect();

        return focused.top >= bar.bottom && focused.bottom <= innerHeight;
      });
      assert(visible, `Sticky header obscured reverse keyboard navigation at ${width}px`);
    }

    assert(await links.first().evaluate((link) => link === document.activeElement));
  }
});

test("short hub viewports let the wrapped search bar scroll away", { timeout: 30_000 }, async (t) => {
  const { page, origin } = await createFilterFixture(t);
  await page.goto(origin);

  for (const width of [390, 685]) {
    await page.setViewportSize({ width, height: 360 });
    await page.locator(".doc__title").last().focus();
    await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
    const layout = await page.evaluate(() => ({
      top: document.querySelector(".library__bar").getBoundingClientRect().top,
      padding: getComputedStyle(document.documentElement).scrollPaddingTop,
    }));
    assert(layout.top < 0, `The wrapped header stayed pinned at ${width}px`);
    assert.equal(layout.padding, "0px");

    await page.keyboard.press("/");
    assert(await page.getByRole("searchbox").evaluate((input) =>
      input === document.activeElement && input.getBoundingClientRect().top >= 0,
    ));
  }
});

test("the hub publish command fits a maximum-length inbox without automatic sizing", { timeout: 30_000 }, async (t) => {
  const name = "a".repeat(63);
  const { page, origin } = await createFilterFixture(t, {}, name);
  await page.goto(`${origin}/?inbox=${name}`);
  const command = page.getByRole("textbox", { name: "Publish command" });
  const expected = `html-inbox publish ./document.html --inbox ${name} --title "My document" --type report`;

  // Exercise the rows fallback on browsers that support field-sizing too.
  await command.evaluate((element) => element.style.setProperty("field-sizing", "fixed"));

  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 700 });
    const fits = await command.evaluate((element) =>
      element.scrollWidth <= element.clientWidth && element.scrollHeight <= element.clientHeight);
    assert(fits, `Publish command is clipped at ${width}px`);

    await page.getByRole("searchbox").focus();
    await page.keyboard.press("Tab");
    assert(await command.evaluate((element) => element === document.activeElement));
    assert.equal(await command.evaluate((element) => element.value.slice(element.selectionStart, element.selectionEnd)), expected);
  }
});

test("hub keyboard search and clear preserve the selected inbox on a narrow screen", { timeout: 30_000 }, async (t) => {
  const { page, origin } = await createFilterFixture(t, { viewport: { width: 390, height: 700 } });
  const search = page.getByRole("searchbox", { name: "Search documents" });
  await page.goto(`${origin}/?inbox=home&q=report`);
  await assertFilterResults(page, "home", "report", ["home report"], "1 of 2 documents");
  const clearUrl = await page.locator(".search__clear").evaluate((link) => link.href);
  assert.equal(await search.getAttribute("aria-keyshortcuts"), "/");

  for (const width of [320, 513, 685, 768, 930, 390]) {
    await page.setViewportSize({ width, height: 700 });
    const inputWidth = await search.evaluate((element) => element.getBoundingClientRect().width);
    assert(inputWidth >= 120, `Search field is only ${inputWidth}px wide at ${width}px`);
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  }

  await page.keyboard.press("/");
  assert.equal(await search.evaluate((element) => element === document.activeElement), true);
  assert.deepEqual(await search.evaluate((element) => [element.selectionStart, element.selectionEnd]), [0, 6]);
  const result = page.getByRole("link", { name: /^home report/ });
  await search.press("ArrowDown");
  assert.equal(await result.evaluate((element) => element === document.activeElement), true);
  await page.keyboard.press("ArrowDown");
  assert.equal(await result.evaluate((element) => element === document.activeElement), true);
  await page.keyboard.press("ArrowUp");
  assert.equal(await search.evaluate((element) => element === document.activeElement), true);

  await waitForReload(page, () => search.press("Escape"));
  await assertFilterResults(page, "home", "", ["home note", "home report"], "2 documents");
  assert.equal(page.url(), clearUrl);
  assert.equal(await search.evaluate((element) => element === document.activeElement), true);

  const query = "x".repeat(200);
  await search.fill(query);
  await waitForReload(page, () => search.press("Enter"));
  await assertFilterResults(page, "home", query, [], "0 of 2 documents");
  const empty = page.locator(".empty-state");
  assert.match(await empty.innerText(), /Nothing matches/);
  const description = await search.evaluate((element) => element.getAttribute("aria-describedby")
    .split(/\s+/).map((id) => document.getElementById(id).textContent).join(" "));
  assert.match(description, /0 of 2 documents/);
  assert.match(description, /No matching documents in home\./);
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  assert(await empty.evaluate((element) => element.getBoundingClientRect().right <= innerWidth));
  await search.press("ArrowDown");
  assert.equal(await search.evaluate((element) => element === document.activeElement), true);

  const clear = page.getByRole("link", { name: "Clear search", exact: true });
  assert.equal(await clear.getAttribute("href"), "/?inbox=home#document-search");
  await waitForReload(page, () => clear.click());
  await assertFilterResults(page, "home", "", ["home note", "home report"], "2 documents");
  assert(await search.evaluate((element) => element === document.activeElement));

  const row = page.locator(".doc").filter({ has: page.getByRole("link", { name: /^home report/ }) });
  await row.locator(".doc__actions > summary").click();
  await row.getByRole("button", { name: "Delete home report", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Delete document?", exact: true });
  await dialog.waitFor();
  await page.keyboard.press("/");
  assert.equal(await dialog.evaluate((element) => element.contains(document.activeElement)), true);
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  await assertFilterResults(page, "home", "", ["home note", "home report"], "2 documents");
});

function inboxLink(page, name) {
  return page.locator(".inbox-link").filter({ has: page.getByText(name, { exact: true }) });
}

async function chooseInbox(page, name) {
  await inboxLink(page, name).click();
}

async function waitForReload(page, change) {
  await Promise.all([page.waitForEvent("load"), change()]);
}

async function assertFilterResults(page, inbox, query, titles, count) {
  assert.equal(await page.locator(".inbox-link[aria-current] .inbox-link__name").textContent(), inbox || "Everything");
  assert.equal(await page.getByRole("searchbox", { name: "Search documents" }).inputValue(), query);
  assert.equal(new URL(page.url()).searchParams.get("inbox") ?? "", inbox);
  assert.equal(new URL(page.url()).searchParams.get("q") ?? "", query);
  const actualTitles = await page.locator(".doc__title").evaluateAll((links) => links.map((link) => {
    const title = link.cloneNode(true);
    title.querySelectorAll(".inbox-badge").forEach((badge) => badge.remove());

    return title.textContent.trim();
  }));
  assert.deepEqual(actualTitles.sort(), titles);
  assert.equal(await page.locator("[data-document-count]").textContent(), count);
}

async function createFilterFixture(t, contextOptions = {}, emptyInbox = "scratch") {
  const { browser, origin } = await createHubBrowserFixture(t, "html-inbox-filter-browser-", "Filter test", (root) => createFilterSources(root, emptyInbox));
  const context = await browser.newContext(contextOptions);
  const page = await context.newPage();
  page.setDefaultTimeout(5_000);

  return { page, context, origin };
}

async function createFilterSources(root, emptyInbox) {
  const sources = [];
  for (const name of ["home", "office", emptyInbox]) {
    const home = path.join(root, name);
    const instanceId = await getInboxInstanceId(home);
    const backend = new LocalDocumentBackend(home);

    for (const type of name === "home" ? ["report", "note"] : name === "office" ? ["report"] : []) {
      await backend.publish({
        originalBytes: Buffer.from("<!doctype html><html><body>Document</body></html>"),
        title: `${name} ${type}`, type, sourceFileName: `${type}.html`,
      });
    }

    sources.push({ name, home, instanceId });
  }

  return sources;
}

test("hub reads colliding source IDs with search, filters, isolation and partial failure", { timeout: 30_000 }, async (t) => {
  const hubName = "Development ".repeat(16).trim();
  const { root, sources, origin, browser } = await createHubBrowserFixture(t, "html-inbox-hub-browser-", hubName, createCollidingSources);
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await page.addInitScript(() => {
    if (window !== window.top) {
      return;
    }

    window.copyWrites = [];
    Object.defineProperty(navigator, "clipboard", { value: {
      writeText(text) { window.copyWrites.push(text); return Promise.resolve(); },
    } });
  });
  page.setDefaultTimeout(10_000);
  await page.goto(origin);
  assert.equal(await page.getByRole("heading", { name: hubName, exact: true }).count(), 1);
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  assert.equal(await page.getByRole("link", { name: /^home report/ }).count(), 1);
  assert.equal(await page.getByRole("link", { name: /^office report/ }).count(), 1);
  assert.equal(await page.getByRole("link", { name: /^home report/ }).getAttribute("href"), "/sources/home/documents/same-id");
  assert.equal(await page.getByRole("link", { name: /^office report/ }).getAttribute("href"), "/sources/office/documents/same-id");

  await page.goto(`${origin}/?q=office`);
  assert.equal(await page.getByRole("link", { name: /^office report/ }).count(), 1);
  assert.equal(await page.getByRole("link", { name: /^home report/ }).count(), 0);
  await page.setViewportSize({ width: 1280, height: 800 });
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${origin}/?inbox=home`);
  assert.equal(await page.getByRole("link", { name: /^home report/ }).count(), 1);
  assert.equal(await page.getByRole("link", { name: /^office report/ }).count(), 0);

  await page.getByRole("link", { name: /^home report/ }).click();
  const frame = page.frameLocator("[data-document-frame]");
  await frame.locator("#isolation").getByText("isolated", { exact: true }).waitFor();
  await frame.locator("#network").getByText("network blocked", { exact: true }).waitFor();
  assert.equal(await page.locator("[data-document-frame]").getAttribute("sandbox"), "allow-scripts");
  assert.equal(await page.locator("html").getAttribute("data-compromised"), null);
  assert.equal(await page.locator("[data-document-frame]").getAttribute("src"), "/sources/home/documents/same-id/content");
  await assertScopedCopy(page, "/sources/home/documents/same-id/copy.json", "Quarterly results\nloading\nloading");
  await page.getByRole("link", { name: "Back to inbox" }).click();
  assert.equal(new URL(page.url()).pathname, "/");
  await page.goto(origin);
  await page.getByRole("link", { name: /^office report/ }).click();
  await frame.getByRole("heading", { name: "Office content" }).waitFor();
  await assertScopedCopy(page, "/sources/office/documents/same-id/copy.json", "Office content\n  office();\n\treturn;  \n");
  await page.getByLabel("Viewer options", { exact: true }).click();
  await page.getByRole("button", { name: "Copy content...", exact: true }).click();
  await page.locator("[data-copy-content]:visible").waitFor();
  await page.getByLabel("Format", { exact: true }).selectOption("code");
  await page.getByRole("button", { name: "Copy code block 1", exact: true }).click();
  await page.waitForFunction(() => document.querySelector("[data-copy-status]").textContent === "Copied.");
  assert.deepEqual(await page.evaluate(() => window.copyWrites), ["Office content\n  office();\n\treturn;  \n", "Office", "  office();\n\treturn;  \n"]);
  await page.getByRole("button", { name: "Close", exact: true }).click();

  await rename(sources[1].home, path.join(root, "office-offline"));
  await page.getByLabel("Viewer options", { exact: true }).click();
  await page.getByRole("button", { name: "Copy content...", exact: true }).click();
  await page.waitForFunction(() => document.querySelector("[data-copy-status]").textContent.includes("Could not prepare content."));
  assert.equal(await page.locator("[data-copy-content]").isVisible(), false);
  assert.equal(await page.locator("[data-copy-preview]").inputValue(), "");
  assert.equal(await page.getByRole("button", { name: "Retry", exact: true }).isVisible(), true);
  await page.goto(origin);
  assert.match(await page.locator("body").innerText(), /incomplete/i);
  assert.equal(await page.getByRole("link", { name: /^home report/ }).count(), 1);
  assert.equal(await page.getByRole("link", { name: /^office report/ }).count(), 0);
  assert.equal((await page.locator("body").innerText()).includes(root), false);
  await assert.rejects(stat(sources[1].home), { code: "ENOENT" });
  await page.getByRole("link", { name: /^home report/ }).click();
  await assertScopedCopy(page, "/sources/home/documents/same-id/copy.json", "Quarterly results\nloading\nloading");
});

async function createCollidingSources(root) {
  const sources = [];
  for (const name of ["home", "office"]) {
    const home = path.join(root, name);
    await new LocalDocumentBackend(home, undefined, () => "same-id").publish({
      originalBytes: Buffer.from(name === "home" ? isolationHtml : "<!doctype html><html><body><h1>Office content</h1><pre><code>  office();\n\treturn;  \n</code></pre></body></html>"),
      title: `${name} report`, type: "report", sourceFileName: `${name}.html`,
    });
    sources.push({ name, home, instanceId: await getInboxInstanceId(home) });
  }

  return sources;
}

async function assertScopedCopy(page, copyUrl, expected) {
  assert.equal(await page.locator("[data-copy-dialog]").getAttribute("data-copy-url"), copyUrl);
  await page.getByLabel("Viewer options", { exact: true }).click();
  await page.getByRole("button", { name: "Copy content...", exact: true }).click();
  await page.locator("[data-copy-content]:visible").waitFor();
  assert.equal(await page.locator("[data-copy-preview]").inputValue(), expected);
  assert.deepEqual(await page.evaluate(() => window.copyWrites), []);
  await page.getByRole("button", { name: "Copy all", exact: true }).click();
  await page.waitForFunction(() => document.querySelector("[data-copy-status]").textContent === "Copied.");
  assert.deepEqual(await page.evaluate(() => window.copyWrites), [expected]);
  await page.locator("[data-copy-preview]").evaluate((element) => {
    element.focus();
    element.setSelectionRange(0, 6);
  });
  await page.locator("[data-copy-selection]:not(:disabled)").waitFor();
  await page.getByRole("button", { name: "Copy selection", exact: true }).click();
  await page.waitForFunction(() => document.querySelector("[data-copy-status]").textContent === "Copied.");
  assert.deepEqual(await page.evaluate(() => window.copyWrites), [expected, expected.slice(0, 6)]);
  await page.getByRole("button", { name: "Close", exact: true }).click();
}
