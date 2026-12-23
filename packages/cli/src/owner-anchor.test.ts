import assert from "node:assert/strict";
import { cp, lstat, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test as platformTest, type TestContext } from "node:test";
import { createDocumentDeleter } from "./document-deletion";
import { findAnchorChanges } from "./owner-anchor";
import { inspectSyncRestore } from "./sync-maintenance";
import { ManagedSyncStore } from "./sync-store";

const test = process.platform === "win32" ? platformTest.skip : platformTest;
const input = { originalBytes: Buffer.from("<!doctype html><html><body>renumbered disk</body></html>"),
  title: "Renumbered", type: "report", sourceFileName: "renumbered.html" };

async function renumberedStore(t: TestContext) {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), "inbox-anchor-")));
  t.after(() => rm(root, { recursive: true, force: true }));
  const home = path.join(root, "home");
  const store = new ManagedSyncStore(home);
  await store.enroll();
  await store.publish(input, "before-restart");

  const ledgerPath = path.join(home, "sync", "ledger.json");
  const ledger = JSON.parse(await readFile(ledgerPath, "utf8"));
  ledger.ownerAnchor.dev += 2;
  await writeFile(ledgerPath, JSON.stringify(ledger));
  return { root, home, ledger, store: new ManagedSyncStore(home) };
}

test("an inbox stays usable after a restart gives its disk another device number", async (t) => {
  const f = await renumberedStore(t);

  await f.store.recover();
  assert.deepEqual((await f.store.getDocument("before-restart"))?.originalBytes, input.originalBytes);
  await f.store.publish(input, "after-restart");

  const ledger = await f.store.snapshot();
  assert.equal(ledger.inboxId, f.ledger.inboxId);
  assert.equal(ledger.storageIncarnation, f.ledger.storageIncarnation);
  assert.equal(Object.keys(ledger.records).length, 2);
  assert.equal((await inspectSyncRestore(f.home)).anchorMatches, true);
});

test("a document can be deleted after its disk is renumbered", async (t) => {
  const f = await renumberedStore(t);
  const deleter = await createDocumentDeleter({ home: f.home, instanceId: f.ledger.inboxId });

  await deleter("before-restart");
  assert.equal(await f.store.getDocument("before-restart"), null);
});

test("a copied inbox is still refused when the original disk was renumbered", async (t) => {
  const f = await renumberedStore(t);
  const copiedHome = path.join(f.root, "copy");
  await cp(f.home, copiedHome, { recursive: true });

  await assert.rejects(new ManagedSyncStore(copiedHome).listDocuments(), /ownership anchor changed \(home, dev, ino\)/);

  await rm(f.home, { recursive: true });
  await cp(copiedHome, f.home, { recursive: true });
  const ino = (await lstat(f.home)).ino;
  // Some filesystems hand the replacement directory the inode that was just released.
  if (ino !== f.ledger.ownerAnchor.ino) {
    await assert.rejects(f.store.listDocuments(), /ownership anchor changed \(dev, ino\)/);
  }
});

test("a renumbered mount root stays unproven because every volume root shares its inode", async (t) => {
  // /dev is normally a separate mounted filesystem on Linux and macOS.
  const root = await lstat("/dev");
  const parent = await lstat("/");

  if (root.dev === parent.dev) {
    t.skip("/dev is not a mount root on this host");
    return;
  }

  const current = { home: "/dev", dev: root.dev, ino: root.ino };

  assert.deepEqual(await findAnchorChanges(current, current), []);
  assert.deepEqual(await findAnchorChanges({ ...current, dev: parent.dev }, current), ["dev"]);
});
