import { appendFileSync, readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

const stableVersionPattern = /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/;

// Enable only with 0.7 package evidence on Node 20 and 24. Both skills must then
// dispatch the installed CLI in the resolver matrix.
export const isCompatibilityMinorQualified = false;

export class RegistryUnavailableError extends Error {}

export function isStableVersion(value) {
  return typeof value === "string" && stableVersionPattern.test(value);
}

// Unrelated tags may point to prereleases or builds. The selected release must still be stable.
function isRegistryVersion(value) {
  if (typeof value !== "string") {
    return false;
  }

  const match = /^([0-9.]+)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/.exec(value);
  if (!match || !isStableVersion(match[1])) {
    return false;
  }

  return !match[2]?.split(".").some(part => /^0[0-9]+$/.test(part));
}

// Node fetch keeps no local npm cache. Keep the signal attached through the body read.
export async function readNpmRegistryJson(path, signal) {
  let response;
  try {
    response = await fetch(`https://registry.npmjs.org${path}`, { cache: "no-store", redirect: "manual", signal });
  } catch (cause) {
    throw new RegistryUnavailableError(`npm lookup for ${path} failed: ${cause.message}`, { cause });
  }

  if (!response.ok) {
    await response.body?.cancel();
    const { status } = response;
    const message = `npm lookup for ${path} failed: HTTP ${status}`;
    if ([404, 408, 429].includes(status) || status >= 500) {
      throw new RegistryUnavailableError(message);
    }

    throw new Error(message);
  }

  let body;
  try {
    body = await response.text();
  } catch (cause) {
    throw new RegistryUnavailableError(`npm response for ${path} was interrupted`, { cause });
  }

  try {
    return JSON.parse(body);
  } catch (cause) {
    throw new SyntaxError(`Malformed npm JSON at ${path}`, { cause });
  }
}

export async function readNpmDistTags(signal = AbortSignal.timeout(30_000)) {
  const tags = await readNpmRegistryJson("/-/package/html-inbox/dist-tags", signal);
  if (typeof tags !== "object" || tags === null || Array.isArray(tags)) {
    throw new Error("npm dist-tag lookup returned a value that is not a tag object");
  }

  // Reject version-like keys, including npm wildcard ranges, even on unrelated tags.
  const rangePattern = /^~?v*(?:[0-9]+|[xX*])(?:\.(?:[0-9]+|[xX*])(?:\.(?:[0-9]+|[xX*])(?:-[0-9A-Za-z.-]+)?)?)?$/;
  for (const [name, value] of Object.entries(tags)) {
    if (!name || encodeURIComponent(name) !== name || rangePattern.test(name) || !isRegistryVersion(value)) {
      throw new Error("npm dist-tag lookup returned a malformed tag map");
    }
  }

  return tags;
}

export function isVersionOlder(version, current) {
  const parts = version.split(".").map(BigInt);
  const previous = current.split(".").map(BigInt);
  const index = parts.findIndex((part, i) => part !== previous[i]);

  return index !== -1 && parts[index] < previous[index];
}

// Release-branch publication stays off until a release administrator protects the release
// branches and binds npm trusted publishing to an approval-gated environment. Enabling it
// takes a reviewed change to the entry point below.
export function verifyReleasePolicy({
  version, engines, requestedVersion, ref, tag, latestVersion, node20Version,
  isReleaseBranchApproved = false, isCompatibilityMinorQualified: isMinorQualified = isCompatibilityMinorQualified,
}) {
  if (!isStableVersion(version) || version !== requestedVersion) {
    throw new Error("Requested version must match the package's stable semantic version");
  }

  if (!isStableVersion(latestVersion)) {
    throw new Error("Read a stable npm latest version before choosing a release tag");
  }

  const [major, minor] = version.split(".").map(BigInt);

  if (major >= 1n) {
    // Modern publication stays blocked until the candidate's driver and package gates exist.
    throw new Error("Modern release activation is pending the 1.x runtime, storage and package qualification PR");
  }

  if (minor !== 6n && minor !== 7n) {
    throw new Error("Before 1.x activation, publish only 0.6.x or 0.7.x compatibility releases");
  }

  const hasModernLatest = !latestVersion.startsWith("0.");

  if (tag === "latest" && isVersionOlder(version, latestVersion)) {
    throw new Error("A release must not move npm latest backward");
  }

  if (engines?.node !== ">=20") {
    throw new Error('Compatibility package engines.node must be exactly ">=20"');
  }

  // Keep 0.6 patch releases possible from main until the unpublished 0.7 line is ready.
  if (minor === 6n && ref !== "refs/heads/main") {
    throw new Error("Publish 0.6.x releases only from main");
  }

  if (minor === 7n && ref !== "refs/heads/main" && ref !== "refs/heads/release/0.7") {
    throw new Error("Publish 0.7.x releases from main or the approved release/0.7 branch");
  }

  if (ref === "refs/heads/release/0.7" && !isReleaseBranchApproved) {
    throw new Error("Publication from release/0.7 waits for branch protection and an approval-gated npm environment");
  }

  // Explicit tag selection is a maintainer-approved double check before publication.
  const expectedTag = hasModernLatest ? "node20" : "latest";
  if (tag !== expectedTag) {
    throw new Error(`Compatibility releases require npm tag ${expectedTag}`);
  }

  if (hasModernLatest && (minor !== 7n || ref !== "refs/heads/release/0.7")) {
    throw new Error("After 1.0, compatibility maintenance publishes only from release/0.7");
  }

  if (minor === 7n && !isMinorQualified) {
    throw new Error("0.7.x publication waits for both skills and compatibility package qualification");
  }

  if (tag === "node20" && node20Version !== undefined) {
    if (!isStableVersion(node20Version) || !node20Version.startsWith("0.7.")) {
      throw new Error("Existing npm node20 tag must point to a stable 0.7.x release");
    }

    if (isVersionOlder(version, node20Version)) {
      throw new Error("A release must not move npm node20 backward");
    }
  }

  return { version, tag };
}

// Compare real paths so a symlinked invocation still runs the check instead of exiting silently.
if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  const { version, engines } = JSON.parse(readFileSync("packages/cli/package.json", "utf8"));
  const tags = await readNpmDistTags();
  const release = verifyReleasePolicy({
    version,
    engines,
    requestedVersion: process.env.EXPECTED_VERSION,
    ref: process.env.GITHUB_REF,
    tag: process.env.RELEASE_TAG,
    latestVersion: tags.latest,
    node20Version: tags.node20,
  });

  appendFileSync(process.env.GITHUB_OUTPUT, `version=${release.version}\ntag=${release.tag}\n`);
}
