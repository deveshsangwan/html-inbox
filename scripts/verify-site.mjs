import { readFile, readdir, stat } from "node:fs/promises";
import path from "node:path";
import { parse } from "parse5";

const siteDirectory = path.resolve(process.argv[2] ?? "site");
const siteOrigin = "https://deveshsangwan.github.io";
const sitePrefix = "/html-inbox/";
const pages = new Map();
const failures = [];

function canonicalUrl(page) {
  return siteOrigin + sitePrefix + (page === "index.html" ? "" : page);
}

async function collectPages(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  for (const entry of entries) {
    const filename = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      await collectPages(filename);
      continue;
    }

    if (!entry.isFile() || !entry.name.endsWith(".html")) {
      continue;
    }

    const relative = path.relative(siteDirectory, filename).split(path.sep).join("/");

    // The production build can include a sandboxed iframe, outside the public guide set.
    if (relative === "assets/pageview.html") {
      continue;
    }

    const errors = [];
    const document = parse(await readFile(filename, "utf8"), {
      onParseError: error => errors.push(error.code),
    });
    const elements = [];
    const anchors = new Set();
    visitElements(document, elements, anchors);

    const ids = new Set();
    for (const element of elements) {
      const id = attribute(element, "id");
      if (id && ids.has(id)) {
        failures.push(`${relative}: duplicate ID ${id}`);
      }

      if (id) {
        ids.add(id);
      }
    }

    if (errors.length) {
      failures.push(`${relative}: HTML parse errors: ${errors.join(", ")}`);
    }

    for (const tag of ["title", "h1", "main"]) {
      if (elements.filter(element => element.tagName === tag).length !== 1) {
        failures.push(`${relative}: expected one ${tag} element`);
      }
    }

    const html = elements.find(element => element.tagName === "html");
    if (!html || !attribute(html, "lang")) {
      failures.push(`${relative}: missing document language`);
    }

    if (!elements.some(element => element.tagName === "meta" && attribute(element, "name") === "viewport")) {
      failures.push(`${relative}: missing viewport metadata`);
    }

    pages.set(relative, { elements, ids, anchors, links: new Set() });
  }
}

function visitElements(node, elements, anchors) {
  if (node.tagName) {
    elements.push(node);
  }

  if (node.tagName === "a") {
    anchors?.add(node);
  }

  for (const child of node.childNodes ?? []) {
    visitElements(child, elements, anchors);
  }

  if (node.content) {
    // Check assets inside templates without treating inert links as navigation.
    visitElements(node.content, elements);
  }
}

function attribute(element, name) {
  return element.attrs.find(item => item.name === name)?.value;
}

function hasRel(element, relation) {
  return attribute(element, "rel")?.toLowerCase().split(/\s+/).includes(relation) ?? false;
}

async function verifyReference(page, reference, anchor) {
  if (!reference || /^(?:mailto:|tel:|data:)/i.test(reference)) {
    return;
  }

  const url = new URL(reference, canonicalUrl(page));
  if (url.origin !== siteOrigin && /^https?:/i.test(reference)) {
    return;
  }

  if (url.origin !== siteOrigin || !url.pathname.startsWith(sitePrefix)) {
    failures.push(`${page}: reference escapes the GitHub Pages project path: ${reference}`);
    return;
  }

  const relative = decodeURIComponent(url.pathname.slice(sitePrefix.length));
  const target = relative.endsWith("/") || !relative ? `${relative}index.html` : relative;
  const filename = path.resolve(siteDirectory, target);
  if (!filename.startsWith(`${siteDirectory}${path.sep}`)) {
    failures.push(`${page}: reference escapes the website directory: ${reference}`);
    return;
  }

  try {
    if (!(await stat(filename)).isFile()) {
      failures.push(`${page}: reference is not a file: ${reference}`);
      return;
    }
  } catch (error) {
    if (error.code !== "ENOENT") {
      throw error;
    }

    failures.push(`${page}: missing reference: ${reference}`);
    return;
  }

  if (url.hash && pages.has(target) && !pages.get(target).ids.has(decodeURIComponent(url.hash.slice(1)))) {
    failures.push(`${page}: missing fragment: ${reference}`);
  }

  if (!anchor || !pages.has(target)) {
    return;
  }

  const expected = canonicalUrl(target);

  if (url.origin + url.pathname !== expected) {
    failures.push(`${page}: link ${reference} should use ${expected}${url.search}${url.hash}`);
  }

  if (!hasRel(anchor, "nofollow")) {
    pages.get(page).links.add(target);
  }
}

function verifyReachability() {
  if (!pages.has("index.html")) {
    failures.push("index.html: missing homepage");
    return;
  }

  const reachable = new Set(["index.html"]);

  for (const page of reachable) {
    for (const target of pages.get(page).links) {
      reachable.add(target);
    }
  }

  for (const page of pages.keys()) {
    if (!reachable.has(page)) {
      failures.push(`${page}: unreachable from the homepage through HTML links`);
    }
  }
}

async function verifyDiscoveryMetadata() {
  const locations = [];

  for (const [page, { elements }] of pages) {
    const expected = canonicalUrl(page);
    locations.push(expected);

    const canonicals = elements.filter(element => element.tagName === "link" && hasRel(element, "canonical"));

    if (canonicals.length !== 1 || canonicals[0].parentNode.tagName !== "head" ||
        attribute(canonicals[0], "href") !== expected) {
      failures.push(`${page}: expected one canonical URL in the head pointing to ${expected}`);
    }

    const metadata = elements.filter(element => element.tagName === "meta");
    const descriptions = metadata.filter(element => attribute(element, "name")?.toLowerCase() === "description");

    if (descriptions.length !== 1 || descriptions[0].parentNode.tagName !== "head" ||
        !attribute(descriptions[0], "content")?.trim()) {
      failures.push(`${page}: expected one nonempty description in the head`);
    }

    for (const meta of metadata) {
      const name = attribute(meta, "name")?.toLowerCase();
      const directives = attribute(meta, "content")?.toLowerCase().split(/[\s,]+/);

      if (["robots", "googlebot", "bingbot"].includes(name) &&
          directives?.some(value => ["noindex", "nofollow", "none"].includes(value))) {
        failures.push(`${page}: restrictive ${name} metadata on a sitemap page`);
      }
    }

    const blocks = elements.filter(element => element.tagName === "script" && attribute(element, "type") === "application/ld+json");
    if (page === "index.html" && blocks.length === 0) {
      failures.push("index.html: missing JSON-LD project metadata");
    }

    for (const block of blocks) {
      try {
        JSON.parse(block.childNodes.map(node => node.value).join(""));
      } catch (error) {
        failures.push(`${page}: invalid JSON-LD: ${error.message}`);
      }
    }
  }

  const sitemap = await readFile(path.join(siteDirectory, "sitemap.xml"), "utf8");
  const expectedSitemap = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...locations.sort().map(url => `  <url><loc>${url}</loc></url>`),
    "</urlset>",
  ].join("\n");

  if (sitemap.trim().replaceAll("\r\n", "\n") !== expectedSitemap) {
    failures.push(`sitemap.xml: expected the following sitemap for the current pages:\n${expectedSitemap}`);
  }

  const guide = await readFile(path.join(siteDirectory, "llms.txt"), "utf8");
  for (const [, reference] of guide.matchAll(/\]\(([^)]+)\)/g)) {
    await verifyReference("llms.txt", reference);
  }
}

await collectPages(siteDirectory);
await verifyDiscoveryMetadata();

for (const [page, { elements, anchors }] of pages) {
  for (const element of elements) {
    await verifyReference(page, attribute(element, "href"), anchors.has(element) ? element : undefined);
    await verifyReference(page, attribute(element, "src"));
    await verifyReference(page, attribute(element, "poster"));

    if (element.tagName === "img" && attribute(element, "alt") === undefined) {
      failures.push(`${page}: image missing alt attribute`);
    }
  }
}

verifyReachability();

if (failures.length) {
  console.error(failures.join("\n"));
  process.exitCode = 1;
} else {
  console.log(`Website integrity passed for ${pages.size} HTML pages: headings, language, metadata, IDs, links, fragments, and assets under the GitHub Pages project path.`);
}
