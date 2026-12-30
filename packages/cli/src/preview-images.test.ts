import assert from "node:assert/strict";
import { test } from "node:test";
import { PNG } from "pngjs";
import { createDocumentPreview } from "./document-preview";
import { optimizePreviewImage } from "./preview-images";

function pngUrl(bytes: Buffer): string {
  return "data:image/png;base64," + bytes.toString("base64");
}

test("large preview PNGs keep their natural layout, transparency and content without changing the opened document", async () => {
  const image = new PNG({ width: 800, height: 400 });

  for (let i = 0; i < image.data.length; i += 8) {
    image.data[i] = 255;
    image.data[i + 3] = 255;
    image.data[i + 6] = 255;
  }

  const dataUrl = pngUrl(PNG.sync.write(image, { deflateLevel: 0 }));
  assert(await optimizePreviewImage(dataUrl, 0) === dataUrl);
  const reduced = await optimizePreviewImage(dataUrl);
  assert(reduced.length < dataUrl.length);
  assert(await optimizePreviewImage(dataUrl, 0) === reduced);
  assert.match(reduced, /^data:image\/svg\+xml,/);
  const svg = decodeURIComponent(reduced.slice(reduced.indexOf(",") + 1));
  assert.match(svg, /width="800" height="400"/);

  const pixels = svg.match(/href="data:image\/png;base64,([^"]+)"/)?.[1];
  assert(pixels);
  const decoded = PNG.sync.read(Buffer.from(pixels, "base64"));
  assert.equal(decoded.width, 400);
  assert.equal(decoded.height, 200);
  assert.deepEqual([...decoded.data.subarray(0, 4)], [255, 0, 0, 128]);

  const html = `<!doctype html><img src="${dataUrl}" alt="sample">`;
  const original = Buffer.from(html);
  const preview = await createDocumentPreview(original);
  assert(preview.toString().endsWith(`<img src="${reduced}" alt="sample">`));
  assert.equal(original.toString(), html);
});

test("malformed, over-budget, animated, small and unsupported images stay unchanged", async () => {
  const small = new PNG({ width: 200, height: 100 });
  const original = PNG.sync.write(small, { deflateLevel: 0 });
  const large = PNG.sync.write(new PNG({ width: 800, height: 100 }), { deflateLevel: 0 });
  // One frame, infinite plays, inserted before IDAT.
  const animationControl = Buffer.from("000000086163544c0000000100000000b42de9a0", "hex");
  const animated = Buffer.concat([large.subarray(0, 33), animationControl, large.subarray(33)]);
  const oversized = Buffer.from(original);
  oversized.writeUInt32BE(100_000, 16);

  for (const value of [
    pngUrl(original), pngUrl(oversized), pngUrl(animated), pngUrl(Buffer.alloc(100_000)),
    pngUrl(Buffer.alloc(3_000_000)), "data:image/jpeg;base64," + "A".repeat(100_000),
  ]) {
    assert(await optimizePreviewImage(value) === value);
  }
});
