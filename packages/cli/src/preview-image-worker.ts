import { parentPort } from "node:worker_threads";
import { PNG } from "pngjs";

export function runPreviewImageWorker(): void {
  parentPort?.on("message", (dataUrl: string) => {
    let result: string | undefined;

    try {
      result = resizePng(dataUrl);
    } catch {
      // Malformed or unsupported images must not make the document unavailable.
    }

    parentPort?.postMessage(result);
  });
}

function resizePng(dataUrl: string): string | undefined {
  const bytes = Buffer.from(dataUrl.slice(dataUrl.indexOf(",") + 1), "base64");

  if (!isSupportedPng(bytes)) {
    return undefined;
  }

  const source = PNG.sync.read(bytes);
  const scale = Math.min(400 / source.width, 800 / source.height);
  const width = Math.max(1, Math.round(source.width * scale));
  const height = Math.max(1, Math.round(source.height * scale));
  const output = new PNG({ width, height });
  output.gamma = source.gamma;

  for (let y = 0; y < height; y++) {
    const top = Math.floor(y * source.height / height);
    const bottom = Math.floor((y + 1) * source.height / height);

    for (let x = 0; x < width; x++) {
      const left = Math.floor(x * source.width / width);
      const right = Math.floor((x + 1) * source.width / width);
      let red = 0, green = 0, blue = 0, alpha = 0;

      // Average premultiplied colors so transparent pixels cannot bleed into the thumbnail.
      for (let row = top; row < bottom; row++) {
        for (let column = left; column < right; column++) {
          const i = 4 * (row * source.width + column);
          const a = source.data[i + 3];
          red += source.data[i] * a;
          green += source.data[i + 1] * a;
          blue += source.data[i + 2] * a;
          alpha += a;
        }
      }

      const offset = 4 * (y * width + x);

      if (alpha > 0) {
        output.data[offset] = Math.round(red / alpha);
        output.data[offset + 1] = Math.round(green / alpha);
        output.data[offset + 2] = Math.round(blue / alpha);
        output.data[offset + 3] = Math.round(alpha / ((bottom - top) * (right - left)));
      }
    }
  }

  const encoded = PNG.sync.write(output, { deflateLevel: 4, deflateStrategy: 0, filterType: 1 });

  if (encoded.length > 160_000 || encoded.length >= bytes.length) {
    return undefined;
  }

  // Keep natural dimensions even when the author supplied no width or height.
  // Only numbers and the newly encoded PNG enter this SVG, never author markup.
  const start = `<svg xmlns="http://www.w3.org/2000/svg" width="${source.width}" height="${source.height}">` +
    '<image width="100%" height="100%" preserveAspectRatio="none" href="data:image/png;base64,';
  const result = "data:image/svg+xml," + encodeURIComponent(start) + encoded.toString("base64") + encodeURIComponent('"/></svg>');

  return result.length < dataUrl.length ? result : undefined;
}

function isSupportedPng(bytes: Buffer): boolean {
  if (bytes.length < 33 || bytes.readUInt32BE(8) !== 13 || bytes.toString("latin1", 12, 16) !== "IHDR") {
    return false;
  }

  const width = bytes.readUInt32BE(16);
  const height = bytes.readUInt32BE(20);

  // pngjs bounds inflation by dimensions only for non-interlaced input.
  if (!width || !height || width > 8192 || height > 8192 || width * height > 4_000_000 ||
    (width <= 400 && height <= 800) ||
    bytes[24] !== 8 || ![2, 6].includes(bytes[25]) || bytes[28] !== 0) {
    return false;
  }

  // Reject repeated headers, animation and metadata that could change the displayed orientation.
  for (let offset = 33; offset + 12 <= bytes.length;) {
    const type = bytes.toString("latin1", offset + 4, offset + 8);
    offset += bytes.readUInt32BE(offset) + 12;

    if (type === "IHDR" || type === "acTL" || type === "eXIf") {
      return false;
    }

    if (type === "IEND") {
      return offset === bytes.length;
    }
  }

  return false;
}
