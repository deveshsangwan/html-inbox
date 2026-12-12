// Match npm's SemVer limits without installing dependencies in the publishing job.
const maxVersionLength = 256;
const stableVersionPattern = /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/;
const maxMetadataBytes = 1024 * 1024;

export class RegistryUnavailableError extends Error {}

export function isStableVersion(value) {
  return typeof value === "string" && value.length <= maxVersionLength &&
    stableVersionPattern.test(value) && value.split(".").every(part => Number.isSafeInteger(Number(part)));
}

// Unrelated tags may point to prereleases or builds. The selected release must still be stable.
function isRegistryVersion(value) {
  if (typeof value !== "string" || value.length > maxVersionLength) {
    return false;
  }

  const match = /^([0-9.]+)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/.exec(value);
  if (!match || !isStableVersion(match[1])) {
    return false;
  }

  return !match[2]?.split(".").some(part => /^0[0-9]+$/.test(part));
}

async function requestRegistry(path, signal) {
  try {
    return await fetch(`https://registry.npmjs.org${path}`, { cache: "no-store", redirect: "manual", signal });
  } catch (cause) {
    throw new RegistryUnavailableError(`npm lookup for ${path} failed: ${cause.message}`, { cause });
  }
}

export async function assertVersionUnpublished(version, tags, signal) {
  if (Object.values(tags).includes(version)) {
    throw new Error(`An npm tag already points to html-inbox@${version}`);
  }

  // The version may exist even if no dist-tag currently references it.
  const response = await requestRegistry(`/html-inbox/${version}`, signal);
  await response.body?.cancel().catch(() => {});
  if (response.status !== 404) {
    throw new Error(`Cannot confirm html-inbox@${version} is unpublished (HTTP ${response.status}); inspect npm before publishing`);
  }
}

export async function readNpmRegistryJson(path, signal) {
  const response = await requestRegistry(path, signal);
  if (!response.ok) {
    // A reset during cleanup must not override the HTTP status we already received.
    await response.body?.cancel().catch(() => {});
    const { status } = response;
    const message = `npm lookup for ${path} failed: HTTP ${status}`;
    if ([404, 408, 429].includes(status) || status >= 500) {
      throw new RegistryUnavailableError(message);
    }

    throw new Error(message);
  }

  const reader = response.body?.getReader();
  if (!reader) {
    throw new Error(`Empty npm response at ${path}`);
  }

  // Fetch decompresses before handing us bytes. Content-Length can be smaller or absent.
  const body = Buffer.alloc(maxMetadataBytes);
  let length = 0;
  while (true) {
    const { done, value } = await reader.read().catch(cause => {
      throw new RegistryUnavailableError(`npm response for ${path} was interrupted`, { cause });
    });
    if (done) {
      break;
    }

    if (length + value.byteLength > maxMetadataBytes) {
      await reader.cancel().catch(() => {});
      throw new Error(`npm response at ${path} exceeds ${maxMetadataBytes} decoded bytes`);
    }

    body.set(value, length);
    length += value.byteLength;
  }

  try {
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(body.subarray(0, length)));
  } catch (cause) {
    throw new SyntaxError(`Malformed npm JSON at ${path}`, { cause });
  }
}

export async function readNpmDistTags(signal = AbortSignal.timeout(30_000)) {
  const tags = await readNpmRegistryJson("/-/package/html-inbox/dist-tags", signal);
  if (typeof tags !== "object" || tags === null || Array.isArray(tags)) {
    throw new Error("npm dist-tag lookup returned a value that is not a tag object");
  }

  // npm can strip a star anywhere in a range. We never use literal stars in tag names.
  const rangePattern = /^~?v*(?:[0-9]+|[xX])(?:\.(?:[0-9]+|[xX])(?:\.(?:[0-9]+|[xX])(?:-[0-9A-Za-z.-]+)?)?)?$/;
  for (const [name, value] of Object.entries(tags)) {
    if (!name || name.includes("*") || encodeURIComponent(name) !== name || rangePattern.test(name) || !isRegistryVersion(value)) {
      throw new Error("npm dist-tag lookup returned a malformed tag map");
    }
  }

  return tags;
}

export function isVersionOlder(version, current) {
  const parts = version.split(".").map(Number);
  const previous = current.split(".").map(Number);
  const index = parts.findIndex((part, i) => part !== previous[i]);

  return index !== -1 && parts[index] < previous[index];
}
