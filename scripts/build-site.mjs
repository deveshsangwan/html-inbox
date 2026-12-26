import { copyFile, cp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

export async function buildSite(output, measurementId, verificationToken) {
  if (measurementId && !/^G-[A-Z0-9]{10}$/.test(measurementId)) {
    throw new Error("GA4_MEASUREMENT_ID must be the web stream's G- measurement ID.");
  }

  if (verificationToken && !/^[a-zA-Z0-9_-]+$/.test(verificationToken)) {
    throw new Error("GOOGLE_SITE_VERIFICATION must contain only the verification meta tag's content value.");
  }

  // A previous build may contain removed guides or tags that are no longer enabled.
  await rm(output, { recursive: true, force: true });
  await cp("site", output, { recursive: true });

  if (verificationToken) {
    const homepage = join(output, "index.html");
    const html = await readFile(homepage, "utf8");
    const tag = `<meta name="google-site-verification" content="${verificationToken}" />`;

    await writeFile(homepage, html.replace("</head>", `  ${tag}\n  </head>`));
  }

  if (!measurementId) {
    return;
  }

  await copyFile("scripts/site-pageview.html", join(output, "assets/pageview.html"));

  const docs = await readdir(join(output, "docs"));
  const guides = docs.filter(name => name.endsWith(".html")).map(name => `docs/${name}`);

  for (const page of ["index.html", ...guides]) {
    const filename = join(output, page);
    const html = await readFile(filename, "utf8");
    const assets = page === "index.html" ? "assets" : "../assets";
    const script = `<script defer src="${assets}/analytics.js" data-measurement-id="${measurementId}"></script>`;

    await writeFile(filename, html.replace("</head>", `  ${script}\n  </head>`));
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  await buildSite(
    "dist/site",
    process.env.GA4_MEASUREMENT_ID?.trim(),
    process.env.GOOGLE_SITE_VERIFICATION?.trim(),
  );
}
