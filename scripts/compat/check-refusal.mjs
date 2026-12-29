import assert from "node:assert/strict";
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { checkControl } from "./legacy-refusal.mjs";

const commands = ["list", "preferences", "delete"];
const damaged = [
  "missing-ledger", "unknown-schema", "truncated-ledger", "interrupted-enrollment",
  "unknown-barrier", "missing-barrier", "both-missing", "ordinary-over-unknown",
];

export function checkRefusal({ version, observations }) {
  checkControl(version, "ordinary", observations.ordinary);
  checkControl(version, "managed", observations.managed);

  for (const layout of damaged) {
    const rows = observations[layout];
    assert.deepEqual(rows.map(row => row.command), commands, layout);

    for (const row of rows) {
      const context = [version, layout, row.command].join(" ");
      assert.equal(row.exit, 1, context);
      assert.equal(row.outcome, "error", context);
      assert.ok(row.diagnostic, context);
      assert.deepEqual(row.changed, [], context);
      assert.deepEqual(row.touched, [], context);
    }
  }
}

// A pre-sync client must still see the hazard. Otherwise the probe may have
// inadvertently selected an empty catalog, another home or the wrong executable.
function checkCounterexample({ version, observations }) {
  checkControl(version, "ordinary", observations.ordinary);

  for (const layout of ["managed", ...damaged]) {
    const rows = observations[layout];

    if (layout === "ordinary-over-unknown") {
      checkControl(version, layout, rows);
      continue;
    }

    const context = `${version} ${layout}`;
    const isBarrierMissing = layout === "missing-barrier" || layout === "both-missing";
    assert.deepEqual(rows.map(row => [row.command, row.exit, row.outcome]), [
      isBarrierMissing ? ["list", 0, "empty"] : ["list", 1, "error"],
      ["preferences", 0, "saved"],
      ["delete", 1, "error"],
    ], context);
    assert.ok(rows[1].changed.includes("preferences.json"), context);

    if (isBarrierMissing) {
      assert.ok(rows[0].changed.includes("documents"), context);
      assert.ok(rows[2].changed.includes("documents"), context);
    }
  }
}

export function readReport(path) {
  const data = readFileSync(path);
  const json = path.endsWith(".gz") ? gunzipSync(data) : data;

  return JSON.parse(json.toString("utf8"));
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  const report = readReport(process.argv[2]);
  assert.equal(report.seed, "0.7.3");
  const versions = new Map(report.results.map(result => [result.version, result]));
  assert.equal(versions.size, report.results.length, "Duplicate client version");

  for (const version of ["0.2.2", "0.5.0"]) {
    assert.ok(versions.has(version), version);
    checkCounterexample(versions.get(version));
  }

  for (const version of ["0.6.2", "0.7.1", "0.7.3", "0.7.4"]) {
    assert.ok(versions.has(version), version);
    checkRefusal(versions.get(version));
  }

  console.log(report.node, report.platform, "96 refusals without observed changes and both legacy counterexamples verified");
}
