import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { setImmediate } from "node:timers/promises";
import { LocalDocumentBackend } from "./backend";
import * as storage from "./private-storage";
import { temporaryHome } from "./test-fixtures";

function gate() {
  let release = () => {};
  const promise = new Promise<void>((resolve) => { release = resolve; });

  return { promise, release };
}

// Leave time before the outer test timeout to release gates and join the workers.
async function waitForGate<T>(pending: Promise<T>, signal: AbortSignal, label: string) {
  signal.throwIfAborted();

  let onAbort = () => {};
  let timer: NodeJS.Timeout | undefined;
  const interrupted = new Promise<never>((_, reject) => {
    onAbort = () => reject(signal.reason);
    signal.addEventListener("abort", onAbort, { once: true });
    timer = setTimeout(() => reject(new Error(`Listing test gate did not open: ${label}`)), 5_000);
  });

  try {
    return await Promise.race([pending, interrupted]);
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", onAbort);
  }
}

async function seed(home: string, count: number) {
  const metadata = [];

  for (let index = 0; index < count; index += 1) {
    const id = `document-${String(index).padStart(3, "0")}`;
    const directory = path.join(home, "documents", id);
    const record = {
      schemaVersion: 1,
      id,
      title: id,
      type: "report",
      sourceFileName: "fixture.html",
      createdAt: index % 2 ? "2026-11-07T00:00:00.000Z" : "2026-11-06T00:00:00.000Z",
    };

    await fs.mkdir(directory, { recursive: true });
    await fs.writeFile(path.join(directory, "metadata.json"), JSON.stringify(record));
    await fs.writeFile(path.join(directory, "index.html"), "<html>fixture</html>");

    metadata.push(record);
  }

  return metadata.sort((left, right) => right.createdAt.localeCompare(left.createdAt));
}

// Neither ascending nor descending, so tied records cannot match by ID order alone.
function interleaveByThree(names: string[]) {
  const sorted = [...names].sort();

  return [2, 0, 1].flatMap((remainder) => sorted.filter((_, index) => index % 3 === remainder));
}

async function enumerateInOrder(readdir: typeof fs.readdir, directory: string, enumeration: string[]) {
  const storageEntries = (await readdir(directory)).filter((name) => !enumeration.includes(name));

  return [...enumeration, ...storageEntries];
}

function inEnumerationOrder<T extends { id: string; createdAt: string }>(records: T[], enumeration: string[]) {
  return [...records]
    .sort((left, right) => enumeration.indexOf(left.id) - enumeration.indexOf(right.id))
    .sort((left, right) => right.createdAt.localeCompare(left.createdAt));
}

test("ordinary listings share a read limit across instances and keep enumeration order for ties", { timeout: 10_000 }, async (t) => {
  const home = await temporaryHome(t);
  const records = await seed(home, 96);
  const documentsDirectory = path.join(home, "documents");
  const enumeration = interleaveByThree(records.map((record) => record.id));
  const expected = inEnumerationOrder(records, enumeration);
  const createdAtById = new Map(records.map((record) => [record.id, record.createdAt]));
  const tiedPartnerId = enumeration.slice(1).find((id) => createdAtById.get(id) === createdAtById.get(enumeration[0]));
  assert.ok(tiedPartnerId);
  const delayedFile = path.join(documentsDirectory, enumeration[0], "metadata.json");
  const tiedPartnerFile = path.join(documentsDirectory, tiedPartnerId, "metadata.json");
  const listingCount = 3;
  const readdir = fs.readdir;
  const readFile = fs.readFile;
  let activeReads = 0;
  let peakReads = 0;
  let tiedPartnerReads = 0;
  const { promise: tiedPartnerReadEverywhere, release: releaseDelayedReads } = gate();

  t.mock.method(fs, "readdir", async (...args: Parameters<typeof fs.readdir>) => {
    return String(args[0]) === documentsDirectory ? enumerateInOrder(readdir, documentsDirectory, enumeration) : readdir(...args);
  });

  t.mock.method(fs, "readFile", async (...args: Parameters<typeof fs.readFile>) => {
    const file = String(args[0]);

    if (!file.endsWith("metadata.json")) {
      return readFile(...args);
    }

    activeReads += 1;
    peakReads = Math.max(peakReads, activeReads);

    try {
      await setImmediate();
      const bytes = await readFile(...args);

      if (file === tiedPartnerFile) {
        tiedPartnerReads += 1;

        if (tiedPartnerReads === listingCount) {
          releaseDelayedReads();
        }
      }

      // Each listing reads the partner once, so in every listing a later tied record finishes before the first one.
      if (file === delayedFile) {
        await tiedPartnerReadEverywhere;
      }

      return bytes;
    } finally {
      activeReads -= 1;
    }
  });

  const backends = Array.from({ length: listingCount }, () => new LocalDocumentBackend(home));
  const listings = backends.map((backend) => backend.listDocuments());
  try {
    const results = await waitForGate(Promise.all(listings), t.signal, "tied listings completed");

    for (const result of results) {
      assert.deepEqual(result, expected);
    }

    assert.ok(peakReads > 1);
    assert.ok(peakReads <= 8, `aggregate active reads: ${peakReads}`);
    assert.equal(activeReads, 0);
  } finally {
    releaseDelayedReads();
    await Promise.allSettled(listings);
  }
});

test("a failed listing keeps its first error and skips queued reads while a waiting listing completes", { timeout: 10_000 }, async (t) => {
  const failingHome = await temporaryHome(t);
  const healthyHome = await temporaryHome(t);
  const failingRecords = await seed(failingHome, 24);
  const failingEnumeration = failingRecords.map((record) => record.id).sort();
  const failingDocuments = path.join(failingHome, "documents");
  const healthyRecords = await seed(healthyHome, 48);
  const healthyEnumeration = interleaveByThree(healthyRecords.map((record) => record.id));
  const expected = inEnumerationOrder(healthyRecords, healthyEnumeration);
  const healthyDocuments = path.join(healthyHome, "documents");
  const readdir = fs.readdir;
  const readFile = fs.readFile;
  const harden = storage.hardenPrivateDirectory;
  const heldReads: Array<(error?: Error) => void> = [];
  let isHoldingReads = true;
  let failingAdmissions = 0;
  let failingReads = 0;
  let activeFailingReads = 0;
  let healthyAdmissions = 0;
  let activeHealthyReads = 0;
  const { promise: eightHeld, release: reportEightHeld } = gate();
  const { promise: healthyEnumerated, release: reportHealthyEnumerated } = gate();
  const { promise: healthyGate, release: releaseHealthyWorkers } = gate();
  const firstHandoff = gate();
  const allHandedOff = gate();

  // The failing home lists a real record ninth, so a worker that ignores the failure would make a counted read.
  t.mock.method(fs, "readdir", async (...args: Parameters<typeof fs.readdir>) => {
    if (String(args[0]) === failingDocuments) {
      return enumerateInOrder(readdir, failingDocuments, failingEnumeration);
    }

    if (String(args[0]) !== healthyDocuments) {
      return readdir(...args);
    }

    const entries = await enumerateInOrder(readdir, healthyDocuments, healthyEnumeration);
    reportHealthyEnumerated();
    return entries;
  });

  // Count admission before any directory I/O, even if the worker never reads metadata.
  t.mock.method(storage, "hardenPrivateDirectory", async (file: string) => {
    if (path.dirname(file) === failingDocuments && failingEnumeration.includes(path.basename(file))) {
      failingAdmissions += 1;
    }

    if (path.dirname(file) === healthyDocuments && healthyEnumeration.includes(path.basename(file))) {
      healthyAdmissions += 1;
      firstHandoff.release();
      if (healthyAdmissions === 8) {
        allHandedOff.release();
      }

      await healthyGate;
    }

    return harden(file);
  });

  t.mock.method(fs, "readFile", async (...args: Parameters<typeof fs.readFile>) => {
    const file = String(args[0]);

    if (!file.endsWith("metadata.json")) {
      return readFile(...args);
    }

    if (file.startsWith(failingHome + path.sep)) {
      failingReads += 1;
      activeFailingReads += 1;

      try {
        const bytes = await readFile(...args);

        // Only the first eight reads are held; later ones would come from a worker that ignored the failure.
        if (isHoldingReads && heldReads.length < 8) {
          const error = await new Promise<Error | undefined>((resolve) => {
            heldReads.push(resolve);

            if (heldReads.length === 8) {
              reportEightHeld();
            }
          });

          if (error) {
            throw error;
          }
        }

        return bytes;
      } finally {
        activeFailingReads -= 1;
      }
    }

    activeHealthyReads += 1;

    try {
      await setImmediate();
      return await readFile(...args);
    } finally {
      activeHealthyReads -= 1;
    }
  });

  let activeFailingReadsAtSettlement = -1;
  const failing = new LocalDocumentBackend(failingHome).listDocuments().then(() => undefined, (error: unknown) => error)
    .finally(() => { activeFailingReadsAtSettlement = activeFailingReads; });
  let isHealthySettled = false;
  const pending: Promise<unknown>[] = [failing];

  try {
    await waitForGate(eightHeld, t.signal, "eight reads held on failing home");

    const healthy = new LocalDocumentBackend(healthyHome).listDocuments().finally(() => { isHealthySettled = true; });
    pending.push(healthy);
    await waitForGate(healthyEnumerated, t.signal, "healthy listing enumerated");
    await setImmediate();
    assert.equal(healthyAdmissions, 0, "the second listing waits while the first holds all eight permits");
    assert.equal(isHealthySettled, false);

    // This worker finishes, claims another record and queues behind the waiting listing.
    heldReads[7]();
    await waitForGate(firstHandoff.promise, t.signal, "first permit transferred to the healthy listing");
    await setImmediate();
    assert.equal(healthyAdmissions, 1);

    const firstError = Object.assign(new Error("first synthetic failure"), { code: "EACCES" });
    heldReads[0](firstError);
    await setImmediate();
    heldReads[1](Object.assign(new Error("sibling synthetic failure"), { code: "EACCES" }));

    for (const release of heldReads.slice(2, 7)) {
      release();
    }

    // All eight permits went to the healthy listing. The worker that claimed record nine
    // must still receive a permit before it can skip that record and finish draining.
    await waitForGate(allHandedOff.promise, t.signal, "all permits transferred to the healthy listing");
    await setImmediate();
    assert.equal(healthyAdmissions, 8);
    assert.equal(activeFailingReads, 0);
    assert.equal(activeFailingReadsAtSettlement, -1);
    releaseHealthyWorkers();

    assert.equal(await failing, firstError);
    assert.equal(activeFailingReadsAtSettlement, 0, "the failed listing drains its own reads before rejecting");
    assert.equal(failingAdmissions, 8, "the queued worker never starts hardening record nine");
    assert.equal(failingReads, 8, "the queued worker skips its read after receiving a permit");
    assert.deepEqual(await healthy, expected);
    assert.equal(activeHealthyReads, 0);
  } finally {
    isHoldingReads = false;
    releaseHealthyWorkers();

    for (const release of heldReads) {
      release();
    }

    await Promise.allSettled(pending);
    t.mock.restoreAll();
  }

  // Check the same module immediately after failure, even when running this test in isolation.
  await t.test("exactly eight permits are available after the failure", async (recovery) => {
    const bothEnumerated = gate();
    const admissionsCounted = gate();
    let enumerations = 0;
    let admittedRecords = 0;

    recovery.mock.method(fs, "readdir", async (...args: Parameters<typeof fs.readdir>) => {
      if (String(args[0]) !== healthyDocuments) {
        return readdir(...args);
      }

      const entries = await enumerateInOrder(readdir, healthyDocuments, healthyEnumeration);
      enumerations += 1;
      if (enumerations === 2) {
        bothEnumerated.release();
      }

      await bothEnumerated.promise;
      return entries;
    });

    recovery.mock.method(storage, "hardenPrivateDirectory", async (file: string) => {
      if (path.dirname(file) === healthyDocuments && healthyEnumeration.includes(path.basename(file))) {
        admittedRecords += 1;
        await admissionsCounted.promise;
      }

      return harden(file);
    });

    // Sixteen workers ask in one turn. A leaked permit admits fewer than eight, a double release more.
    const concurrent = [0, 1].map(() => new LocalDocumentBackend(healthyHome).listDocuments());
    try {
      await waitForGate(bothEnumerated.promise, recovery.signal, "both recovery listings enumerated");
      await setImmediate();
      assert.equal(admittedRecords, 8);

      admissionsCounted.release();
      assert.deepEqual(await Promise.all(concurrent), [expected, expected]);
    } finally {
      bothEnumerated.release();
      admissionsCounted.release();
      await Promise.allSettled(concurrent);
    }
  });
});

test("waiting listings receive released permits in arrival order", { timeout: 10_000 }, async (t) => {
  const holdingHome = await temporaryHome(t);
  const firstHome = await temporaryHome(t);
  const secondHome = await temporaryHome(t);
  const holdingRecords = await seed(holdingHome, 8);
  const holdingEnumeration = holdingRecords.map((record) => record.id).sort();
  const holdingDocuments = path.join(holdingHome, "documents");
  const firstExpected = await seed(firstHome, 1);
  const secondExpected = await seed(secondHome, 1);
  const readdir = fs.readdir;
  const readFile = fs.readFile;
  const heldReads: Array<() => void> = [];
  let isHoldingReads = true;
  const enumerationSignals = new Map<string, () => void>();
  const harden = storage.hardenPrivateDirectory;
  const waitingRecords = new Map([
    [path.join(firstHome, "documents", firstExpected[0].id), "first"],
    [path.join(secondHome, "documents", secondExpected[0].id), "second"],
  ]);
  const admissions: string[] = [];
  const { promise: firstAdmission, release: reportAdmission } = gate();
  const { promise: admissionGate, release: releaseAdmission } = gate();
  const { promise: eightHeld, release: reportEightHeld } = gate();

  t.mock.method(storage, "hardenPrivateDirectory", async (file: string) => {
    const waiter = waitingRecords.get(file);
    if (waiter) {
      admissions.push(waiter);
      reportAdmission();
      await admissionGate;
    }

    return harden(file);
  });

  // Records come before storage directories, so the holding listing's eight workers all read real records.
  t.mock.method(fs, "readdir", async (...args: Parameters<typeof fs.readdir>) => {
    const directory = String(args[0]);
    const entries = directory === holdingDocuments
      ? await enumerateInOrder(readdir, holdingDocuments, holdingEnumeration)
      : await readdir(...args);

    enumerationSignals.get(directory)?.();
    return entries;
  });

  t.mock.method(fs, "readFile", async (...args: Parameters<typeof fs.readFile>) => {
    const bytes = await readFile(...args);
    const file = String(args[0]);

    if (isHoldingReads && file.startsWith(holdingDocuments + path.sep) && file.endsWith("metadata.json")) {
      await new Promise<void>((resolve) => {
        heldReads.push(resolve);

        if (heldReads.length === 8) {
          reportEightHeld();
        }
      });
    }

    return bytes;
  });

  const holding = new LocalDocumentBackend(holdingHome).listDocuments();
  const pending = [holding];

  const startWaitingListing = async (home: string) => {
    const enumerated = new Promise<void>((resolve) => { enumerationSignals.set(path.join(home, "documents"), resolve); });
    const listing = new LocalDocumentBackend(home).listDocuments();

    pending.push(listing);
    await waitForGate(enumerated, t.signal, `waiting listing enumerated at ${home}`);
    await setImmediate();
    return { listing };
  };

  try {
    await waitForGate(eightHeld, t.signal, "eight reads held before FIFO handoff");

    const first = await startWaitingListing(firstHome);
    const second = await startWaitingListing(secondHome);

    // One permit circulates: every waiter of the earlier listing is served before any waiter of the later one.
    assert.deepEqual(admissions, []);
    heldReads[0]();
    await waitForGate(firstAdmission, t.signal, "first FIFO admission");
    assert.deepEqual(admissions, ["first"]);

    releaseAdmission();
    assert.deepEqual(await Promise.all([first.listing, second.listing]), [firstExpected, secondExpected]);
    assert.deepEqual(admissions, ["first", "second"]);
  } finally {
    isHoldingReads = false;
    releaseAdmission();
    for (const release of heldReads) {
      release();
    }

    await Promise.allSettled(pending);
  }

  assert.equal((await holding).length, 8);
});

test("a malformed metadata warning preserves an undefined rejection", { timeout: 10_000 }, async (t) => {
  const home = await temporaryHome(t);
  await seed(home, 3);
  await fs.writeFile(path.join(home, "documents", "document-001", "metadata.json"), "{");
  const backend = new LocalDocumentBackend(home, () => {
    throw undefined;
  });

  let rejection: unknown = "not rejected";
  await backend.listDocuments().catch((error: unknown) => { rejection = error; });
  assert.equal(rejection, undefined);
});

test("ordinary listing retains corruption diagnostics, unsafe-entry handling and permission hardening", { timeout: 10_000 }, async (t) => {
  const home = await temporaryHome(t);
  const expected = await seed(home, 8);
  const directory = (index: number) => path.join(home, "documents", `document-00${index}`);
  await fs.writeFile(path.join(directory(1), "metadata.json"), "{");
  await fs.rm(path.join(directory(2), "index.html"));
  await fs.rm(directory(3), { recursive: true });
  await fs.symlink(directory(0), directory(3));
  await fs.rm(path.join(directory(4), "metadata.json"));
  await fs.symlink(path.join(directory(0), "metadata.json"), path.join(directory(4), "metadata.json"));
  const mismatched = JSON.parse(await fs.readFile(path.join(directory(6), "metadata.json"), "utf8"));
  await fs.writeFile(path.join(directory(6), "metadata.json"), JSON.stringify({ ...mismatched, id: "document-999" }));
  await fs.rm(path.join(directory(7), "index.html"));
  await fs.symlink(path.join(directory(0), "index.html"), path.join(directory(7), "index.html"));
  await fs.mkdir(path.join(home, "documents", "unsafe name"));
  await fs.chmod(directory(0), 0o755);
  await fs.chmod(path.join(directory(0), "metadata.json"), 0o644);
  const warnings: string[] = [];
  const backend = new LocalDocumentBackend(home, (message) => warnings.push(message));

  assert.deepEqual(await backend.listDocuments(), expected.filter((record) => ["document-000", "document-005"].includes(record.id)));
  assert.equal(warnings.length, 6);

  for (const id of [1, 2, 3, 4, 6, 7]) {
    assert.ok(warnings.some((message) => message.includes(`skipping corrupt document document-00${id}:`)));
  }

  if (process.platform !== "win32") {
    assert.equal((await fs.stat(directory(0))).mode & 0o777, 0o700);
    assert.equal((await fs.stat(path.join(directory(0), "metadata.json"))).mode & 0o777, 0o600);
  }

  await fs.rm(directory(5), { recursive: true });
  assert.equal(await backend.getDocumentMetadata("document-005"), null);
});

function testSiblingDrain(method: "listDocuments" | "getDocumentMetadata" | "getDocument", code: "EACCES" | "ENOENT") {
  test(`${method} hardening drains its sibling before reporting ${code}`, { timeout: 10_000 }, async (t) => {
    const home = await temporaryHome(t);
    await seed(home, 1);

    const warnings: string[] = [];
    const htmlStarted = gate();
    const { promise: htmlGate, release: releaseHtml } = gate();
    const { promise: failureStarted, release: reportFailure } = gate();
    const failure = Object.assign(new Error("synthetic chmod failure"), { code });
    const chmod = fs.chmod;

    t.mock.method(fs, "chmod", async (...args: Parameters<typeof chmod>) => {
      if (String(args[0]).endsWith("index.html")) {
        await chmod(...args);
        htmlStarted.release();
        return htmlGate;
      }

      if (String(args[0]).endsWith("metadata.json")) {
        reportFailure();
        throw failure;
      }

      return chmod(...args);
    });

    let hasSettled = false;
    const backend = new LocalDocumentBackend(home, (message) => warnings.push(message));
    const read = method === "listDocuments" ? backend.listDocuments() : backend[method]("document-000");
    const outcome = Promise.allSettled([read])
      .finally(() => { hasSettled = true; });

    try {
      await waitForGate(Promise.all([htmlStarted.promise, failureStarted]), t.signal, `${method} sibling chmods (${code})`);
      await setImmediate();
      assert.equal(hasSettled, false);
      assert.deepEqual(warnings, []);
    } finally {
      releaseHtml();
      await outcome;
    }

    const [result] = await outcome;
    if (code === "ENOENT") {
      assert.equal(result.status, "fulfilled");
      assert.deepEqual(result.value, method === "listDocuments" ? [] : null);
      assert.deepEqual(warnings, ["skipping corrupt document document-000: document files are incomplete"]);
    } else {
      assert.equal(result.status, "rejected");
      assert.equal(result.reason, failure);
      assert.deepEqual(warnings, []);
    }
  });
}

for (const method of ["listDocuments", "getDocumentMetadata", "getDocument"] as const) {
  testSiblingDrain(method, "EACCES");
  testSiblingDrain(method, "ENOENT");
}

test("a record removed after enumeration remains a silent missing record", { timeout: 10_000 }, async (t) => {
  const home = await temporaryHome(t);
  const expected = await seed(home, 2);
  const missingDirectory = path.join(home, "documents", "document-000");
  const lstat = fs.lstat;
  const warnings: string[] = [];

  t.mock.method(fs, "lstat", async (...args: Parameters<typeof fs.lstat>) => {
    if (String(args[0]) === missingDirectory) {
      await fs.rm(missingDirectory, { recursive: true, force: true });
    }

    return lstat(...args);
  });

  assert.deepEqual(await new LocalDocumentBackend(home, (message) => warnings.push(message)).listDocuments(),
    expected.filter((record) => record.id !== "document-000"));
  assert.deepEqual(warnings, []);
});

test("cancelling an ordinary listing stops new metadata work and releases read permits", { timeout: 10_000 }, async t => {
  const home = await temporaryHome(t);
  const records = await seed(home, 24);
  const backend = new LocalDocumentBackend(home);
  const controller = new AbortController();
  const readFile = fs.readFile;
  let started = 0;

  const read = t.mock.method(fs, "readFile", async (...args: Parameters<typeof fs.readFile>) => {
    if (String(args[0]).endsWith("metadata.json")) {
      started++;
      controller.abort();
    }

    return readFile(...args);
  });

  await assert.rejects(backend.listDocuments(controller.signal), { name: "AbortError" });
  assert.ok(started > 0 && started <= 8);

  read.mock.restore();
  assert.equal((await backend.listDocuments()).length, records.length);
});
