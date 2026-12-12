import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { hardenPrivateDirectory, hardenPrivateFile } from "./private-storage";
import { temporaryHome } from "./test-fixtures";

// Issue #92 requires preserving path replacement and error behavior. Change the
// path after the real lstat to characterize what the following chmod observes.
// See scripts/bench/evidence/permission-92.md for the limits of this contract.
for (const kind of ["file", "directory"] as const) {
  const privateMode = kind === "file" ? 0o600 : 0o700;
  const harden = kind === "file" ? hardenPrivateFile : hardenPrivateDirectory;

  async function prepareTarget(t: TestContext, afterInspection: "remove" | "replace") {
    const home = await temporaryHome(t);
    const target = path.join(home, "target");

    if (kind === "file") {
      await fs.writeFile(target, "fixture");
    } else {
      await fs.mkdir(target);
    }

    // Start at exactly the private mode regardless of the process umask.
    await fs.chmod(target, privateMode);

    // The CommonJS build reads lstat from this shared module object.
    const originalLstat = fs.lstat;
    let completedChanges = 0;

    t.mock.method(fs, "lstat", async (...args: Parameters<typeof fs.lstat>) => {
      const checked = await originalLstat(...args);

      if (String(args[0]) !== target || completedChanges > 0) {
        return checked;
      }

      await (kind === "file" ? fs.unlink(target) : fs.rmdir(target));

      if (afterInspection === "replace") {
        if (kind === "file") {
          await fs.writeFile(target, "replacement");
        } else {
          await fs.mkdir(target);
        }

        await fs.chmod(target, 0o777);
      }

      completedChanges += 1;
      return checked;
    });

    return { target, assertChangedOnce: () => assert.equal(completedChanges, 1) };
  }

  test(`private ${kind} removed after inspection still reports ENOENT`, async (t) => {
    const { target, assertChangedOnce } = await prepareTarget(t, "remove");

    await assert.rejects(harden(target), { code: "ENOENT" });
    assertChangedOnce();
  });

  test(`private ${kind} replaced after inspection still repairs the replacement`, {
    skip: process.platform === "win32" ? "POSIX mode repair contract" : false,
  }, async (t) => {
    const { target, assertChangedOnce } = await prepareTarget(t, "replace");

    await harden(target);

    assertChangedOnce();
    assert.equal((await fs.stat(target)).mode & 0o7777, privateMode);
  });
}
