const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const path = require("node:path");

// Raw stdout, diagnostics and even JSON parse errors can contain bearer credentials.
try {
  const isWindows = process.platform === "win32";
  const invocation = isWindows ? JSON.parse(process.env.HTML_INBOX_SKILL_INVOCATION) : null;
  const args = isWindows ? invocation.args : process.argv.slice(3);

  assert(Array.isArray(args) && args.every((value) => typeof value === "string"));

  const remote = args.indexOf("remote");
  const action = args[remote + 1];

  assert(remote === 0 || (remote === 2 && args[0] === "--yes" && args[1] === "html-inbox@0.7.1"));
  assert(["init", "publish", "status", "reconcile", "revoke", "link"].includes(action));

  let expectedTarget;
  if (action === "link") {
    const [, accountId, projectName] = args.splice(remote + 1, 3, "status");
    expectedTarget = { accountId, projectName };
  }

  args.push("--json");
  const result = isWindows
    ? spawnSync(process.execPath, [path.join(__dirname, "windows-cli.cjs")], {
        env: { ...process.env, HTML_INBOX_SKILL_INVOCATION: JSON.stringify(invocation) },
        encoding: "utf8",
      })
    : spawnSync(process.argv[2], args, { encoding: "utf8" });

  if (result.error || result.status !== 0) {
    console.error(failureMessage(result.stderr ?? ""));
    process.exitCode = result.status || 1;
  } else {
    const output = JSON.parse(result.stdout);
    console.log(JSON.stringify(summary(action, output, expectedTarget)));
  }
} catch {
  console.error("Cannot verify remote result. Output withheld. Check status before any retry.");
  process.exitCode = 1;
}

function failureMessage(diagnostic) {
  if (diagnostic.includes("Stale HTML Inbox remote lock found")) {
    return "Remote lock needs inspection. Verify exclusive access before recovery.";
  }

  if (diagnostic.includes("--adopt")) {
    return "Existing project needs inspection. Adoption requires explicit authorization.";
  }

  return "Remote command failed. Diagnostics withheld. Check status before any retry.";
}

function destination(record) {
  const { accountId, projectName } = record.target;
  const { branch } = record;

  assert.equal(record.schemaVersion, 1);
  assert(typeof accountId === "string" && /^[a-f0-9]{32}$/.test(accountId));
  assert(typeof projectName === "string" && /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(projectName));
  assert(typeof branch === "string" && /^[A-Za-z0-9._/-]{1,128}$/.test(branch));

  return { accountId, projectName, branch };
}

function summary(action, output, expectedTarget) {
  const isInspection = action === "status" || action === "link";
  const state = isInspection || action === "revoke" ? output.state : output;
  const operation = isInspection ? output.operation : null;

  if (isInspection) {
    assert.equal(output.configured, state !== null);
  }

  let pending = null;
  if (operation !== null) {
    const { kind, phase } = operation;

    assert(["init", "publish", "revoke"].includes(kind));
    assert(["prepared", "remote-succeeded"].includes(phase));
    pending = { kind, phase, ...destination(operation) };
  }

  if (state === null) {
    assert.equal(action, "status");

    return { state: "unconfigured", pending };
  }

  const target = destination(state);
  const deployment = state.lastDeployment;

  assert.equal(typeof state.revoked, "boolean");
  if (deployment !== undefined || state.revoked) {
    assert.equal(deployment.kind, state.revoked ? "revoke" : "publish");
  }

  if (action === "link") {
    assert(!pending && !state.revoked && deployment?.kind === "publish");
    assert.equal(target.accountId, expectedTarget.accountId);
    assert.equal(target.projectName, expectedTarget.projectName);

    const url = deployment.receipt.projectInboxUrl;
    const key = state.capability;

    // A 16-byte capability ends in two significant bits in unpadded base64url.
    assert(typeof key === "string" && /^[A-Za-z0-9_-]{21}[AQgw]$/.test(key));
    assert.equal(url, `https://${target.projectName}.pages.dev/i/${key}/`);

    return { url };
  }

  const status = state.revoked ? "revoked" : deployment ? "published" : "configured";

  return { state: status, ...target, pending };
}
