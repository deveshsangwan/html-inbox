import { copyFile, cp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { parse } from "parse5";

async function insertHeadTag(filename, tag) {
  const html = await readFile(filename, "utf8");
  const document = parse(html, {
    sourceCodeLocationInfo: true,
    onParseError(error) {
      throw new Error(`${filename}: ${error.code} at line ${error.startLine}`);
    },
  });
  const root = document.childNodes.find(node => node.tagName === "html");
  const head = root?.childNodes.find(node => node.tagName === "head");
  const end = head?.sourceCodeLocation?.endTag;

  if (!end) {
    throw new Error(`${filename}: expected an explicit </head> before inserting site tags`);
  }

  const offset = end.startOffset;
  await writeFile(filename, `${html.slice(0, offset)}  ${tag}\n  ${html.slice(offset)}`);
}

export async function buildSite(output, measurementId, verificationToken, bingVerificationToken) {
  if (measurementId && !/^G-[A-Z0-9]{10}$/.test(measurementId)) {
    throw new Error("GA4_MEASUREMENT_ID must be the web stream's G- measurement ID.");
  }

  if (verificationToken && !/^[a-zA-Z0-9_-]+$/.test(verificationToken)) {
    throw new Error("GOOGLE_SITE_VERIFICATION must contain only the verification meta tag's content value.");
  }

  if (bingVerificationToken && !/^[a-fA-F0-9]{32}$/.test(bingVerificationToken)) {
    throw new Error("BING_SITE_VERIFICATION must contain only the 32 hexadecimal characters from the msvalidate.01 tag.");
  }

  // A previous build may contain removed guides or tags that are no longer enabled.
  await rm(output, { recursive: true, force: true });
  await cp("site", output, { recursive: true });

  if (verificationToken) {
    const tag = `<meta name="google-site-verification" content="${verificationToken}" />`;

    await insertHeadTag(join(output, "index.html"), tag);
  }

  if (bingVerificationToken) {
    const tag = `<meta name="msvalidate.01" content="${bingVerificationToken}" />`;

    await insertHeadTag(join(output, "index.html"), tag);
  }

  if (!measurementId) {
    return;
  }

  await copyFile("scripts/site-pageview.html", join(output, "assets/pageview.html"));

  const docs = await readdir(join(output, "docs"));
  const guides = docs.filter(name => name.endsWith(".html")).map(name => `docs/${name}`);

  for (const page of ["index.html", ...guides]) {
    const assets = page === "index.html" ? "assets" : "../assets";
    const script = `<script defer src="${assets}/analytics.js" data-measurement-id="${measurementId}"></script>`;

    await insertHeadTag(join(output, page), script);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await buildSite(
    "dist/site",
    process.env.GA4_MEASUREMENT_ID?.trim(),
    process.env.GOOGLE_SITE_VERIFICATION?.trim(),
    process.env.BING_SITE_VERIFICATION?.trim(),
  );
}
