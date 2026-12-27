import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import { createSyncHttpsCredentials } from "../packages/cli/dist/sync-https-fixtures.js";
import { assertLoopbackClosed } from "../packages/cli/dist/sync-protocol-fixture.js";
import { defaultRuntimeConfig } from "../packages/cli/dist/sync-runtime-config.js";
import {
  assertReceiverCommitted, createWorkerFixture, isPidGone, parsePublication, waitUntil, writePrivateJson,
} from "../packages/cli/dist/sync-worker-fault-fixtures.js";

const isModern = process.argv[4] === "--modern";
assert.equal(process.argv.length, isModern ? 5 : 4, "Expected previous and candidate bundle/index.js paths, optionally followed by --modern");
const previousVersion = isModern ? "0.7.4" : "0.7.3";
const candidateVersion = isModern ? "1.0.0" : "0.7.4";
assert(["linux", "darwin"].includes(process.platform), "Managed upgrade checks require Linux or macOS");
const previous = path.resolve(process.argv[2]);
const candidate = path.resolve(process.argv[3]);

// Run one pair at a time. Each direction gets fresh identities, credentials, ports and storage.
for (const [sender, receiver] of [[previous, candidate], [candidate, previous]]) {
  const direction = sender === previous ? `${previousVersion} to ${candidateVersion}` : `${candidateVersion} to ${previousVersion}`;
  await test(`HTTPS delivery ${direction}, then stopped upgrade and replay`, async (t) => {
    const fixture = await createWorkerFixture(t);
    const tls = await createSyncHttpsCredentials(t);
    const routeId = randomUUID();
    const token = path.join(fixture.root, "token");
    await writeFile(token, randomBytes(48).toString("base64url"), { mode: 0o600 });

    async function run(entry, args) {
      const result = await fixture.launch(args, { entry, timeoutMs: 30_000 }).completion;
      assert.equal(result.code, 0, `${path.basename(entry)} ${args[0]} failed (${result.signal ?? result.code}): ${result.stderr}`);

      return result.stdout;
    }

    assert.equal((await run(previous, ["--version"])).trim(), previousVersion);
    assert.equal((await run(candidate, ["--version"])).trim(), candidateVersion);

    async function enroll(name, entry) {
      const inbox = await fixture.inbox(name, false);
      const port = await fixture.allocatePort();
      const peer = { inbox, entry, port, url: `https://127.0.0.1:${port}` };
      fixture.resources.push(() => assertLoopbackClosed(peer.url));

      peer.cli = async (...args) => JSON.parse(await run(peer.entry, [...args, "--inbox", name, "--json"]));
      const status = await peer.cli("sync", "enroll", "--yes");
      assert.equal(status.enrolled, true);
      assert.equal(status.peerId, status.inbox.id);

      return Object.assign(peer, { id: status.peerId, origin: status.origin });
    }

    const source = await enroll("source", sender);
    const destination = await enroll("destination", receiver);
    const target = { peerId: destination.id, destinationInboxId: destination.id };

    for (const [peer, other] of [[source, destination], [destination, source]]) {
      const config = await writePrivateJson(path.join(peer.inbox.home, "runtime.json"), {
        ...defaultRuntimeConfig(),
        intendedTarget: peer === source ? target : null,
        listener: { host: "127.0.0.1", port: peer.port, tlsRef: "server" },
        tls: { server: { key: tls.trusted.keyPath, cert: tls.trusted.certPath } },
        credentials: { paired: token },
        trust: { ca: tls.caPath },
        timings: { foregroundMs: 10_000, requestMs: 5_000, reconcileMs: 30_000, passMs: 15_000 },
      });
      await peer.cli("sync", "configure", "--config", config);

      const mapping = await writePrivateJson(path.join(peer.inbox.home, "mapping.json"), {
        schemaVersion: 1, expectedRevision: 0,
        route: {
          id: routeId, direction: peer === source ? "outbound" : "inbound",
          peerId: other.id, peerUrl: other.url, sourceInboxId: source.id, destinationInboxId: destination.id,
          localInboxName: peer.inbox.name, readerAudience: "private fixture",
          allowedOrigins: [source.origin], credentialRef: "paired", tlsTrustRef: "ca",
        },
      });
      await peer.cli("sync", "mapping", "add", "--config", mapping);
    }

    async function start(action) {
      for (const peer of [destination, source]) {
        const status = await peer.cli("sync", "worker", action);
        const owner = await fixture.rememberWorker(peer.inbox);
        assert.equal(status.worker.running, true);
        assert.equal(status.worker.ingestion.state, "listening");
        assert.equal(status.inbox.id, peer.id);
        assert.deepEqual(status.origin, peer.origin);

        if (peer.owner) {
          assert.notEqual(owner.processId, peer.owner.processId);
          assert.equal(owner.storageIncarnation, peer.owner.storageIncarnation);
        }

        peer.owner = owner;
      }
    }

    async function stop() {
      const viewer = await fixture.rememberViewer(source.inbox);
      assert.equal(viewer.state, "running");
      const record = JSON.parse(await readFile(path.join(source.inbox.home, "viewer.json"), "utf8"));
      assert.equal((await source.cli("viewer", "stop")).state, "stopped");
      await waitUntil("viewer exit", async () => isPidGone(viewer.pid), Boolean);
      await assertLoopbackClosed(viewer.url);
      await assertLoopbackClosed(record.controlUrl);

      for (const peer of [source, destination]) {
        const status = await peer.cli("sync", "worker", "stop");
        assert.equal(status.worker.running, false);
        assert.equal(status.worker.enabled, true);
        await waitUntil("worker exit", async () => isPidGone(peer.owner.pid), Boolean);
        await assertLoopbackClosed(peer.owner.controlOrigin);
        await assertLoopbackClosed(peer.url);
      }
    }

    async function publish() {
      const args = await fixture.publicationArgs(source.inbox, ["--wait-ms", "10000"]);
      const result = parsePublication(JSON.parse(await run(source.entry, [...args, "--json"])));
      assert.deepEqual(result.local, { durable: true, queued: true });
      assert.equal(result.viewer.state, "running");
      assert.equal(result.delivery.state, "confirmed");
      assert.deepEqual(result.delivery.target, target);
      assert.equal(result.delivery.receipt.receiverInboxId, destination.id);
      assert.equal(result.delivery.receipt.storageIncarnation, destination.owner.storageIncarnation);
      assert.equal(result.delivery.receipt.disposition, "committed");
      assert.equal(result.delivery.receipt.fingerprint, result.document.fingerprint);
      assert.equal(result.document.originInboxId, source.id);

      return result.document;
    }

    async function checkCustody(document) {
      const status = await source.cli("sync", "status", "--document", document.localId);
      assert.equal(status.document.deliveries.length, 1);
      assert.equal(status.document.deliveries[0].isCommitted, true);
      const { record, receipts } = await assertReceiverCommitted(destination.inbox, source.id, document.originDocumentId);
      assert(receipts.some((receipt) => receipt.fingerprint === document.fingerprint && receipt.routeId === routeId));

      return record.localId;
    }

    await start("enable");
    const original = await publish();
    const receivedId = await checkCustody(original);
    assert.equal((await destination.cli("list")).length, 1);
    await stop();

    // Neither CLI changes until both old workers and the viewer have relinquished their ports.
    source.entry = candidate;
    destination.entry = candidate;
    await start("start");
    const replay = await source.cli("sync", "run", "--route", routeId);
    assert.equal(replay.state, "complete");
    assert.equal(replay.error, null);
    assert.equal(replay.routes.length, 1);
    assert.equal(replay.routes[0].status, "confirmed");
    assert.equal(replay.routes[0].transferred, 0);
    assert.equal(await checkCustody(original), receivedId);
    assert.deepEqual((await destination.cli("list")).map((doc) => doc.id), [receivedId]);

    const added = await publish();
    assert.notEqual(added.originDocumentId, original.originDocumentId);
    const otherId = await checkCustody(added);
    assert.notEqual(otherId, receivedId);
    assert.deepEqual((await destination.cli("list")).map((doc) => doc.id).sort(), [receivedId, otherId].sort());
    await stop();
  });
}
