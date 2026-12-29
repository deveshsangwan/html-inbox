const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const { tmpdir } = require("node:os");
const path = require("node:path");
const { performance } = require("node:perf_hooks");
const dist = path.resolve(__dirname, "../../../packages/cli/dist");
const validator = require(path.join(dist, "html-validation"));
const { loadPublishInput } = require(path.join(dist, "publish-input"));
const { ManagedSyncStore } = require(path.join(dist, "sync-store"));

async function measure(size, shape) {
  const root = await fs.mkdtemp(path.join(await fs.realpath(tmpdir()), "inbox-parse-"));
  const filePath = path.join(root, "input.html");
  const request = { title: "Report", type: "report", filePath };
  const store = new ManagedSyncStore(path.join(root, "home"));
  const prefix = "<!doctype html><body>";
  const item = shape === "dense" ? "<p>record</p>" : "x";
  const remaining = size - prefix.length;
  const bytes = Buffer.from(prefix + item.repeat(Math.floor(remaining / item.length)) + " ".repeat(remaining % item.length));
  const original = validator.validateHtml;
  const prepared = typeof store.prepareFilePublication === "function";
  const samples = [];
  try {
    await fs.writeFile(filePath, bytes);
    await store.enroll();

    for (let index = 0; index < 4; index++) {
      let parses = 0;
      let parseMs = 0;
      validator.validateHtml = html => {
        const start = performance.now();
        parses++;
        const result = original(html);
        parseMs += performance.now() - start;
        return result;
      };

      const cpu = process.cpuUsage();
      const start = performance.now();
      const file = prepared ? await store.prepareFilePublication(request) : await loadPublishInput(request);
      const publication = prepared ? await file.publish() : await store.publishWithIntent(file.input);
      const elapsedMs = performance.now() - start;
      const usage = process.cpuUsage(cpu);
      validator.validateHtml = original;

      assert.equal(parses, prepared ? 1 : 2);
      assert.deepEqual(file.warnings, []);
      assert.deepEqual((await store.getDocument(publication.metadata.id)).originalBytes, bytes);
      if (index) samples.push({ parses, parseMs, elapsedMs, cpuMs: (usage.user + usage.system) / 1000 });
    }
  } finally {
    validator.validateHtml = original;
    await fs.rm(root, { recursive: true, force: true });
  }

  console.log(JSON.stringify({ node: process.version, prepared, size, shape, samples }));
}

async function main() {
  for (const size of [10240, 1048576]) {
    for (const shape of ["text", "dense"]) await measure(size, shape);
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
