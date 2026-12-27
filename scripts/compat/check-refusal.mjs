import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const commands = ["list", "preferences", "delete"];
const damaged = [
  "missing-ledger", "unknown-schema", "truncated-ledger", "interrupted-enrollment",
  "unknown-barrier", "missing-barrier", "both-missing", "ordinary-over-unknown",
];

export function checkRefusal({ version, observations }) {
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
function checkCounterexample({ observations }) {
  const [list, preferences, deletion] = observations["missing-barrier"];
  assert.equal(list.outcome, "empty");
  assert.ok(list.changed.includes("documents"));
  assert.equal(preferences.outcome, "saved");
  assert.ok(preferences.changed.includes("preferences.json"));
  assert.equal(deletion.outcome, "error");
  assert.ok(deletion.changed.includes("documents"));
  assert.equal(observations["ordinary-over-unknown"][2].outcome, "deleted");
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const report = JSON.parse(readFileSync(process.argv[2], "utf8"));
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
