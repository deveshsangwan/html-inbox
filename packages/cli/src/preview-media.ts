import { parse } from "parse5";
import { elements } from "./html-validation";
import { isPreviewImageCandidate, minimumPreviewImageLength, optimizePreviewImage } from "./preview-images";

const maximumMarkupLength = 512 * 1024;
const maximumEmbeddedUrls = 512;
const maximumImageConversions = 16;
const imageBudgetMs = 300;

interface EmbeddedUrl {
  start: number;
  value: string;
  placeholder: string;
}

interface PreviewEdit {
  start: number;
  end: number;
  replacement: Buffer;
}

// Parsing megabytes of base64 as individual HTML characters can tie up the
// viewer. Shorten them only in the parser's input. The location check below
// still requires a complete URL in an actual media attribute before editing.
function compactMedia(html: string) {
  const urls = new Map<number, EmbeddedUrl>();
  const parts: string[] = [];
  let position = 0;
  let removed = 0;

  for (const match of html.matchAll(/(data:[\w.+-]+\/[\w.+-]+;base64,)[a-z0-9+/=]+/gi)) {
    const start = match.index;
    const [value, prefix] = match;
    const placeholder = prefix + "x";

    if (urls.size >= maximumEmbeddedUrls || start - removed > maximumMarkupLength) {
      return;
    }

    urls.set(start - removed, { start, value, placeholder });
    parts.push(html.slice(position, start), placeholder);
    position = start + value.length;
    removed += value.length - placeholder.length;
  }

  if (!urls.size || html.length - removed > maximumMarkupLength) {
    return;
  }

  parts.push(html.slice(position));

  return { markup: parts.join(""), urls };
}

export async function previewMediaEdits(html: string): Promise<PreviewEdit[]> {
  const hasMedia = /<(?:audio|video)\b/i.test(html);
  const hasLargeImage = html.length >= minimumPreviewImageLength && /data:image\/png;base64,/i.test(html);

  if (!hasMedia && !hasLargeImage) {
    return [];
  }

  const deadline = performance.now() + imageBudgetMs;
  const compact = compactMedia(html);

  if (!compact) {
    return [];
  }

  const { markup, urls } = compact;
  const document = parse(markup, { sourceCodeLocationInfo: true });
  const edits: PreviewEdit[] = [];
  let conversions = 0;

  for (const element of elements(document)) {
    const tag = element.tagName;
    const location = element.sourceCodeLocation?.attrs?.src;

    if (!location || !["audio", "video", "source", "track", "img"].includes(tag)) {
      continue;
    }

    const value = element.attrs.find(attribute => attribute.name === "src")?.value.trim();

    if (!value) {
      continue;
    }

    const source = markup.slice(location.startOffset, location.endOffset);
    const offset = source.indexOf(value);
    const url = urls.get(location.startOffset + offset);

    if (offset < 0 || !url || url.placeholder !== value) {
      continue;
    }

    const end = url.start + url.value.length;

    if (tag !== "img") {
      // media-src blocks playback. Keep the element and poster, including CSS
      // selectors relying on the presence of src, without sending the bytes.
      edits.push({ start: url.start, end, replacement: Buffer.from("data:,") });
      continue;
    }

    if (conversions >= maximumImageConversions || !isPreviewImageCandidate(url.value)) {
      continue;
    }

    conversions += 1;
    const optimized = await optimizePreviewImage(url.value, Math.max(0, deadline - performance.now()));

    if (optimized !== url.value) {
      edits.push({ start: url.start, end, replacement: Buffer.from(optimized) });
    }
  }

  // HTML tree construction can reorder nodes, notably around tables.
  return edits.sort((a, b) => a.start - b.start);
}
