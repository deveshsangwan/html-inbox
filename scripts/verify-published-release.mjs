import { createHash } from "node:crypto";
import { readFileSync, realpathSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { isStableVersion, isVersionOlder, readNpmDistTags, readNpmRegistryJson, RegistryUnavailableError } from "./npm-registry.mjs";

function assertReleaseInputs(version, tag) {
  if (!isStableVersion(version) || !["latest", "node20"].includes(tag)) {
    throw new Error("Set RELEASE_VERSION to a stable version and RELEASE_TAG to latest or node20");
  }
}

export async function verifyPublishedRelease({
  version, tag, expectedIntegrity, budgetMs = 300_000, retryMs = 15_000, attemptMs = 30_000,
}) {
  assertReleaseInputs(version, tag);

  if (typeof expectedIntegrity !== "string" || !expectedIntegrity.trim()) {
    throw new Error("Expected archive integrity is required before registry verification");
  }

  const signal = AbortSignal.timeout(budgetMs);
  let lastObservation = "no registry response";

  while (!signal.aborted) {
    // Node 20's AbortSignal.any holds its sources weakly. Keep the attempt
    // controller alive through the timer until both response bodies finish.
    const controller = attemptMs < budgetMs ? new AbortController() : undefined;
    const attempt = controller ? AbortSignal.any([signal, controller.signal]) : signal;
    const timer = controller && setTimeout(() => controller.abort(), attemptMs).unref();

    try {
      const manifest = await readNpmRegistryJson(`/html-inbox/${version}`, attempt);
      if (manifest?.name !== "html-inbox" || manifest.version !== version || manifest.dist?.integrity !== expectedIntegrity) {
        throw new Error("Published package identity or integrity differs from the verified archive");
      }

      const tags = await readNpmDistTags(attempt);
      const observed = tags[tag];
      if (observed === version) {
        return;
      }

      if (observed !== undefined && !isStableVersion(observed)) {
        throw new Error(`npm returned an invalid stable version for the ${tag} tag`);
      }

      if (observed !== undefined && isVersionOlder(version, observed)) {
        throw new Error(`npm tag ${tag} already points past ${version}; inspect npm before retrying publication`);
      }

      lastObservation = observed === undefined ? `missing ${tag}` : `${tag} still points to ${observed}`;
    } catch (error) {
      if (!(error instanceof RegistryUnavailableError)) {
        throw error;
      }

      lastObservation = error.message;
    } finally {
      clearTimeout(timer);
    }

    try {
      await delay(retryMs, undefined, { signal });
    } catch (error) {
      if (error.name !== "AbortError" || !signal.aborted) {
        throw error;
      }
    }
  }

  throw new Error(`Published version or its ${tag} tag is still unconfirmed after ${budgetMs} ms (${lastObservation}); inspect npm before retrying publication`);
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  const { RELEASE_VERSION: version, RELEASE_TAG: tag } = process.env;
  assertReleaseInputs(version, tag);

  try {
    const archive = readFileSync(`html-inbox-${version}.tgz`);
    const expectedIntegrity = `sha512-${createHash("sha512").update(archive).digest("base64")}`;

    await verifyPublishedRelease({ version, tag, expectedIntegrity });
    console.log(`Verified html-inbox@${version} as ${tag}: ${expectedIntegrity}`);
  } catch (cause) {
    throw new Error(`Upload may have completed. Inspect html-inbox@${version} and ${tag} on npm before retrying publication.`, { cause });
  }
}
