import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { exportStaticSnapshot, type SnapshotDocumentSource } from "./static-export";
import { temporaryHome } from "./test-fixtures";

const emptySource: SnapshotDocumentSource = {
  async listDocuments() { return []; },
  async getDocument() { return null; },
};

async function createOutput(directory: string, ownerId = randomUUID()) {
  await fs.mkdir(path.join(directory, "__html-inbox"), { recursive: true });
  await fs.writeFile(path.join(directory, "__html-inbox", "ownership.json"), JSON.stringify({ schemaVersion: 1, ownerId }));
  await fs.writeFile(path.join(directory, "keep.txt"), "original");

  return ownerId;
}

for (const mode of [0o300, 0o600]) {
  test(`export refuses mode ${mode.toString(8)} before moving the output`, { skip: process.platform === "win32" }, async (t) => {
    const home = await temporaryHome(t);
    const outputDir = path.join(home, "snapshot");
    await createOutput(outputDir);
    const moves = t.mock.method(fs, "rename");
    await fs.chmod(outputDir, mode);

    try {
      await assert.rejects(exportStaticSnapshot(emptySource, { outputDir }), /owner read and execute permissions/);
      assert.equal(moves.mock.callCount(), 0);
      assert.equal((await fs.stat(outputDir)).mode & 0o777, mode);
    } finally {
      await fs.chmod(outputDir, 0o700);
    }

    assert.equal(await fs.readFile(path.join(outputDir, "keep.txt"), "utf8"), "original");
    assert.deepEqual(await fs.readdir(home), ["snapshot"]);
  });
}

test("replacing a read-only owned export removes its backup", { skip: process.platform === "win32" }, async (t) => {
  const home = await temporaryHome(t);
  const outputDir = path.join(home, "snapshot");
  const ownerId = await createOutput(outputDir);
  await fs.chmod(outputDir, 0o500);

  const snapshot = await exportStaticSnapshot(emptySource, { outputDir });

  assert.equal(snapshot.ownerId, ownerId);
  assert.ok((await fs.stat(path.join(outputDir, "index.html"))).isFile());
  assert.deepEqual(await fs.readdir(home), ["snapshot"]);
});

test("backup permission repair leaves a replacement directory untouched", { skip: process.platform === "win32" }, async (t) => {
  const home = await temporaryHome(t);
  const outputDir = path.join(home, "snapshot");
  await createOutput(outputDir);
  await fs.chmod(outputDir, 0o500);

  const open = fs.open;
  let replacement = "";
  t.mock.method(fs, "open", async (...args: Parameters<typeof open>) => {
    const file = String(args[0]);

    if (file.startsWith(`${outputDir}.backup-`) && path.dirname(file) === home) {
      replacement = file;
      const original = path.join(home, "original");
      await fs.rename(file, original);
      await fs.chmod(original, 0o700);
      await fs.mkdir(file);
      await fs.chmod(file, 0o755);
    }

    return open(...args);
  });

  await assert.rejects(exportStaticSnapshot(emptySource, { outputDir }), /Static export directory changed/);
  assert.equal((await fs.stat(replacement)).mode & 0o777, 0o755);
});

test("backup permission repair refuses a symlink to the original directory", { skip: process.platform === "win32" }, async (t) => {
  const home = await temporaryHome(t);
  const outputDir = path.join(home, "snapshot");
  const original = path.join(home, "original");
  await createOutput(outputDir);
  await fs.chmod(outputDir, 0o500);

  const open = fs.open;
  let backup = "";
  t.mock.method(fs, "open", async (...args: Parameters<typeof open>) => {
    const file = String(args[0]);

    if (file.startsWith(`${outputDir}.backup-`) && path.dirname(file) === home) {
      backup = file;
      await fs.rename(file, original);
      await fs.symlink(original, file);
    }

    return open(...args);
  });

  try {
    await assert.rejects(exportStaticSnapshot(emptySource, { outputDir }), /cleanup failed/);
    assert.equal(await fs.readlink(backup), original);
    assert.equal((await fs.stat(original)).mode & 0o777, 0o500);
  } finally {
    await fs.chmod(original, 0o700);
  }
});

test("a destination created during listing stays untouched, including its permissions", async (t) => {
  const home = await temporaryHome(t);
  const outputDir = path.join(home, "snapshot");
  let mode: number | undefined;

  await assert.rejects(exportStaticSnapshot({
    ...emptySource,
    async listDocuments() {
      await fs.mkdir(outputDir);
      await fs.chmod(outputDir, 0o755);
      mode = (await fs.stat(outputDir)).mode;
      await fs.writeFile(path.join(outputDir, "keep.txt"), "unrelated");

      return [];
    },
  }, { outputDir }), (error: Error) => error.message.includes(outputDir));

  assert.equal(await fs.readFile(path.join(outputDir, "keep.txt"), "utf8"), "unrelated");
  assert.equal((await fs.stat(outputDir)).mode, mode);
  assert.deepEqual(await fs.readdir(home), ["snapshot"]);
});

for (const change of ["directory", "marker", "missing"]) {
  test(`export checks the output before moving it when the original changes (${change})`, async (t) => {
    const home = await temporaryHome(t);
    const outputDir = path.join(home, "snapshot");
    const ownerId = await createOutput(outputDir);
    const rename = fs.rename;
    const moves = t.mock.method(fs, "rename");

    await assert.rejects(exportStaticSnapshot({
      ...emptySource,
      async listDocuments() {
        if (change !== "marker") {
          await rename(outputDir, path.join(home, "previous"));
        }

        if (change !== "missing") {
          await createOutput(outputDir, change === "marker" ? randomUUID() : ownerId);
        }

        return [];
      },
    }, { outputDir }), (error: Error) => error.message.includes(outputDir));

    assert.equal(moves.mock.callCount(), 0);
    const retained = change === "missing" ? path.join(home, "previous") : outputDir;
    assert.equal(await fs.readFile(path.join(retained, "keep.txt"), "utf8"), "original");
  });
}

for (const change of ["directory", "marker"]) {
  test(`export checks the moved ${change} even if it changed inside the backup rename`, async (t) => {
    const home = await temporaryHome(t);
    const outputDir = path.join(home, "snapshot");
    await createOutput(outputDir);
    const rename = fs.rename;

    t.mock.method(fs, "rename", async (...args: Parameters<typeof rename>) => {
      if (args[0] === outputDir) {
        if (change === "directory") {
          const previous = path.join(home, "previous");
          await rename(outputDir, previous);
          await fs.mkdir(outputDir);
          await rename(path.join(previous, "__html-inbox"), path.join(outputDir, "__html-inbox"));
        } else {
          await createOutput(outputDir);
        }

        await fs.writeFile(path.join(outputDir, "keep.txt"), "unexpected");
      }

      return rename(...args);
    });

    await assert.rejects(exportStaticSnapshot(emptySource, { outputDir }), (error: Error) => error.message.includes(outputDir));
    assert.equal(await fs.readFile(path.join(outputDir, "keep.txt"), "utf8"), "unexpected");
    assert.ok((await fs.readdir(home)).every((name) => !name.startsWith("snapshot.")));
  });
}

test("an empty destination appearing after backup blocks installation and restoration", async (t) => {
  const home = await temporaryHome(t);
  const outputDir = path.join(home, "snapshot");
  await createOutput(outputDir);
  const rename = fs.rename;
  let backup = "";

  t.mock.method(fs, "rename", async (...args: Parameters<typeof rename>) => {
    await rename(...args);

    if (args[0] === outputDir) {
      backup = String(args[1]);
      await fs.mkdir(outputDir);
    }
  });

  await assert.rejects(exportStaticSnapshot(emptySource, { outputDir }), (error: Error) => {
    assert.ok(backup && error.message.includes(backup));
    assert.ok(error.message.includes(outputDir));

    return true;
  });
  assert.deepEqual(await fs.readdir(outputDir), []);
  assert.equal(await fs.readFile(path.join(backup, "keep.txt"), "utf8"), "original");
});

for (const target of ["backup", "output", "marker"]) {
  test(`post-install cleanup preserves a replaced ${target}`, async (t) => {
    const home = await temporaryHome(t);
    const outputDir = path.join(home, "snapshot");
    const ownerId = await createOutput(outputDir);
    const rename = fs.rename;
    let backup = "";

    t.mock.method(fs, "rename", async (...args: Parameters<typeof rename>) => {
      await rename(...args);

      if (args[0] === outputDir) {
        backup = String(args[1]);
      } else if (args[1] === outputDir) {
        const replaced = target === "output" ? outputDir : backup;

        if (target === "marker") {
          await rename(path.join(backup, "__html-inbox"), path.join(home, "previous"));
        } else {
          await rename(replaced, path.join(home, "previous"));
        }

        await createOutput(replaced, ownerId);
        await fs.writeFile(path.join(replaced, "keep.txt"), "unexpected");
      }
    });

    await assert.rejects(exportStaticSnapshot(emptySource, { outputDir }), (error: Error) => backup !== "" && error.message.includes(backup));
    const replaced = target === "output" ? outputDir : backup;
    assert.equal(await fs.readFile(path.join(replaced, "keep.txt"), "utf8"), "unexpected");

    if (target !== "output") {
      assert.ok((await fs.stat(path.join(outputDir, "index.html"))).isFile());
    } else {
      assert.equal(await fs.readFile(path.join(backup, "keep.txt"), "utf8"), "original");
    }
  });
}

for (const change of ["replaced", "removed"]) {
  test(`post-install cleanup preserves the backup when only the installed marker is ${change}`, async (t) => {
    const home = await temporaryHome(t);
    const outputDir = path.join(home, "snapshot");
    await createOutput(outputDir);
    const rename = fs.rename;
    let backup = "";

    t.mock.method(fs, "rename", async (...args: Parameters<typeof rename>) => {
      await rename(...args);

      if (args[0] === outputDir) {
        backup = String(args[1]);
      } else if (args[1] === outputDir) {
        const marker = path.join(outputDir, "__html-inbox", "ownership.json");
        const original = path.join(home, "installed-marker");
        await rename(marker, original);

        if (change === "replaced") {
          await fs.copyFile(original, marker);
        }
      }
    });

    await assert.rejects(exportStaticSnapshot(emptySource, { outputDir }), (error: Error) => {
      assert.ok(backup && error.message.includes(backup));
      assert.ok(error.message.includes(outputDir));

      return true;
    });
    assert.equal(await fs.readFile(path.join(backup, "keep.txt"), "utf8"), "original");
    assert.ok((await fs.stat(path.join(outputDir, "index.html"))).isFile());
  });
}

test("a failed install never cleans up a replacement staging directory", async (t) => {
  const home = await temporaryHome(t);
  const outputDir = path.join(home, "snapshot");
  const rename = fs.rename;
  let staging = "";

  t.mock.method(fs, "rename", async (...args: Parameters<typeof rename>) => {
    staging = String(args[0]);
    await rename(staging, path.join(home, "previous"));
    await fs.mkdir(staging);
    await fs.writeFile(path.join(staging, "keep.txt"), "unexpected");

    throw new Error("install failed");
  });

  await assert.rejects(exportStaticSnapshot(emptySource, { outputDir }), (error: Error) => {
    assert.match(error.message, /install failed/);
    assert.ok(staging && error.message.includes(staging));

    return true;
  });
  assert.equal(await fs.readFile(path.join(staging, "keep.txt"), "utf8"), "unexpected");
});

for (const canRestore of [true, false]) {
  test(`installation and staging cleanup failures report both errors when rollback ${canRestore ? "succeeds" : "fails"}`, async (t) => {
    const home = await temporaryHome(t);
    const outputDir = path.join(home, "snapshot");
    await createOutput(outputDir);
    const rename = fs.rename;
    const rm = fs.rm;
    let staging = "";
    let backup = "";

    t.mock.method(fs, "rename", async (...args: Parameters<typeof rename>) => {
      if (args[0] === outputDir) {
        backup = String(args[1]);
      } else if (args[0] === backup) {
        if (!canRestore) {
          throw new Error("rollback failed");
        }
      } else if (args[1] === outputDir) {
        staging = String(args[0]);
        throw new Error("install failed");
      }

      return rename(...args);
    });

    t.mock.method(fs, "rm", async (...args: Parameters<typeof rm>) => {
      if (args[0] === staging) {
        throw new Error("cleanup failed");
      }

      return rm(...args);
    });

    await assert.rejects(exportStaticSnapshot(emptySource, { outputDir }), (error: unknown) => {
      assert.ok(error instanceof AggregateError);
      assert.match(error.message, /install failed/);
      assert.match(error.message, /cleanup failed/);
      assert.ok(staging && error.message.includes(staging));
      assert.ok(error.message.includes(canRestore ? outputDir : backup));

      if (!canRestore) {
        assert.match(error.message, /rollback failed/);
      }

      return true;
    });

    const retained = canRestore ? outputDir : backup;
    assert.equal(await fs.readFile(path.join(retained, "keep.txt"), "utf8"), "original");
    assert.ok((await fs.stat(staging)).isDirectory());
    await assert.rejects(fs.lstat(canRestore ? backup : outputDir), { code: "ENOENT" });
  });
}
