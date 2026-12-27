const fs = require("node:fs");
const path = require("node:path");

const managedBarrier = "HTML Inbox managed store v2\nUse an upgraded HTML Inbox client.\n";

try {
  const [, , rawVersion, ...homes] = process.argv;
  const version = rawVersion?.trim();
  const [major, minor] = process.versions.node.split(".").map(Number);
  if (!/^(0\.[2-7]|1\.0)\.(0|[1-9][0-9]*)$/.test(version) || major < 20 ||
      (version.startsWith("1.") && (major < 24 || (major === 24 && minor < 19) ||
        !/^\d+\.\d+\.\d+$/.test(process.versions.node)))) {
    throw new Error("Unsupported CLI or Node.js version");
  }

  const isNew = homes[0] === "--new";
  if (isNew) {
    homes.shift();
  }

  if (!homes.length || (isNew && homes.length !== 1)) {
    throw new Error("Specify all existing homes or --new with one home");
  }

  for (const home of homes) {
    checkHome(home, version, isNew);
  }
} catch {
  // Native and JSON parser errors can contain private paths or ledger contents.
  console.error("HTML Inbox library check failed. Verify the runtime, version, bindings and storage format before proceeding.");
  process.exitCode = 1;
}

function checkHome(home, version, isNew) {
  if (!path.isAbsolute(home) || path.resolve(home) !== home) {
    throw new Error("Expected an absolute normalized home");
  }

  const root = optionalStat(home);
  if (isNew && (!root || (root.isDirectory() && fs.readdirSync(home).length === 0))) {
    return;
  }

  if (isNew || !root?.isDirectory()) {
    throw new Error("Unexpected home state");
  }

  const documents = path.join(home, "documents");
  const sync = path.join(home, "sync");
  const syncInfo = optionalStat(sync);
  if (!syncInfo) {
    checkOrdinaryHome(home, documents);
    return;
  }

  if (!syncInfo?.isDirectory() || process.platform === "win32" || /^0\.[2-5]\./.test(version) ||
      readMarker(documents, 128) !== managedBarrier) {
    throw new Error("Unsupported managed layout");
  }

  const identity = readIdentity(home);
  const ledger = JSON.parse(readMarker(path.join(sync, "ledger.json"), 64 * 1024 * 1024, 2));

  if (ledger.schemaVersion !== 1 || ledger.migration?.phase !== "complete" || ledger.inboxId !== identity) {
    throw new Error("Unrecognized managed library");
  }
}

function checkOrdinaryHome(home, documents) {
  const entries = fs.readdirSync(home);
  const hasIdentity = entries.includes("instance-id");
  if (hasIdentity) {
    readIdentity(home);
  }

  if (entries.includes("documents") && fs.lstatSync(documents).isDirectory()) {
    return;
  }

  // Appearance setup and starting the first viewer both precede document creation.
  if (!hasIdentity && !entries.includes("preferences.json")) {
    throw new Error("No library markers");
  }

  const viewerFiles = ["viewer.json", "viewer-config.json", "viewer.log", "viewer-start.lock", "tailscale-serve.json"];
  for (const name of entries) {
    if (name === "instance-id") {
      continue;
    }

    const file = path.join(home, name);
    if (name === "preferences.json") {
      const preferences = JSON.parse(readMarker(file, 4096));
      if (preferences.schemaVersion !== 1 || !["system", "light", "dark"].includes(preferences.appearance)) {
        throw new Error("Unrecognized preferences");
      }

      continue;
    }

    if (!hasIdentity || !viewerFiles.includes(name)) {
      throw new Error("Unrecognized startup layout");
    }

    const info = fs.lstatSync(file);
    if (!info.isFile() || info.nlink !== 1) {
      throw new Error("Invalid viewer file");
    }
  }
}

function readIdentity(home) {
  const identity = readMarker(path.join(home, "instance-id"), 128).trim().toLowerCase();
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(identity)) {
    throw new Error("Unrecognized inbox identity");
  }

  return identity;
}

function optionalStat(file) {
  return fs.lstatSync(file, { throwIfNoEntry: false });
}

function readMarker(file, limit, replacementRetries = 0) {
  for (let attempt = 0; attempt <= replacementRetries; attempt++) {
    const value = readMarkerOnce(file, limit);
    if (value !== undefined) {
      return value;
    }
  }

  throw new Error("Format file replaced during inspection");
}

function readMarkerOnce(file, limit) {
  const expected = fs.lstatSync(file, { bigint: true });
  if (!expected.isFile() || expected.nlink !== 1n || expected.size > limit) {
    throw new Error("Invalid format file");
  }

  const { O_RDONLY, O_NOFOLLOW, O_NONBLOCK } = fs.constants;
  const fd = fs.openSync(file, O_RDONLY | (O_NOFOLLOW ?? 0) | (O_NONBLOCK ?? 0));
  try {
    const opened = fs.fstatSync(fd, { bigint: true });
    if (!opened.isFile() || opened.nlink > 1n || opened.size > limit) {
      throw new Error("Invalid open format file");
    }

    // A ledger rename can replace the path before open or unlink the descriptor before fstat.
    if (opened.nlink === 0n || opened.dev !== expected.dev || opened.ino !== expected.ino) {
      return undefined;
    }

    if (opened.size !== expected.size) {
      throw new Error("Format file changed during inspection");
    }

    const bytes = Buffer.alloc(Number(opened.size) + 1);
    let count = 0;
    while (count < bytes.length) {
      const size = fs.readSync(fd, bytes, count, bytes.length - count);
      if (!size) {
        break;
      }

      count += size;
    }

    if (count !== bytes.length - 1) {
      throw new Error("Format file size changed");
    }

    return bytes.toString("utf8", 0, count);
  } finally {
    fs.closeSync(fd);
  }
}
