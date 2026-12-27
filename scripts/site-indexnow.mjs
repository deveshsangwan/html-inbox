import { execFileSync } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

const site = new URL("https://deveshsangwan.github.io/html-inbox/");

export function changedPages(files) {
  const urls = new Set();

  for (const file of files) {
    if (file === "site/index.html") {
      urls.add(site.href);
    } else if (/^site\/docs\/[a-z0-9-]+\.html$/.test(file)) {
      urls.add(new URL(file.slice("site/".length), site).href);
    }
  }

  return [...urls];
}

export async function submitChanges(key, files, send = fetch) {
  const urlList = changedPages(files);

  if (!urlList.length) {
    return;
  }

  const response = await send("https://api.indexnow.org/indexnow", {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(15_000),
    headers: { "Content-Type": "application/json; charset=utf-8" },
    body: JSON.stringify({
      host: site.hostname,
      key,
      keyLocation: new URL(`${key}.txt`, site).href,
      urlList,
    }),
  });

  if (response.status !== 200 && response.status !== 202) {
    throw new Error(`IndexNow returned HTTP ${response.status}.`);
  }

  console.log(`IndexNow returned HTTP ${response.status} for ${urlList.length} changed page(s).`);
}

async function run(action, key, before) {
  if (!key) {
    console.log("IndexNow is disabled.");
    return;
  }

  if (!/^[a-zA-Z0-9-]{8,128}$/.test(key)) {
    throw new Error("Invalid INDEXNOW_KEY. Use 8–128 letters, digits or hyphens.");
  }

  if (action === "prepare") {
    await writeFile(`dist/site/${key}.txt`, key, { flag: "wx" });
    return;
  }

  if (action !== "submit" || !/^[0-9a-f]{40}$/.test(before)) {
    throw new Error("Submitting changes requires a valid previous commit.");
  }

  // Include both the old and new URLs when a guide moves.
  const changes = execFileSync("git", ["diff", "--name-only", "--no-renames", "-z", before, "HEAD", "--", "site"], { encoding: "utf8" });
  await submitChanges(key, changes.split("\0"));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await run(process.argv[2], process.env.INDEXNOW_KEY, process.env.BEFORE_SHA);
}
