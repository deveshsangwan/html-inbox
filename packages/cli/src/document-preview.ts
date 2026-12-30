import { createHash } from "node:crypto";
import { previewMediaEdits } from "./preview-media";

// Runs inside the opaque-origin preview frame. It must stay self-contained
// because its source text is added to the served document.
function controlPreview(): void {
  const root = document.documentElement;
  let supportsBothThemes: boolean | undefined;
  let deferredLayout: CSSStyleSheet | undefined;

  // Leave the first screen alone. Beyond it, let the browser skip layout of
  // offscreen prose and list items until the reader asks to skim the document.
  if ("adoptedStyleSheets" in document && CSS.supports("content-visibility", "auto")) {
    deferredLayout = new CSSStyleSheet();
    deferredLayout.replaceSync(`:where(ul > li, ol > li, p):where(:nth-child(n+65)) {
      content-visibility: auto;
      contain-intrinsic-block-size: auto 4em;
    }`);
    document.adoptedStyleSheets = [deferredLayout];
  }

  window.addEventListener("message", (event) => {
    if (event.source !== window.parent || event.data?.type !== "html-inbox:preview") {
      return;
    }

    const { theme, position } = event.data;

    if (theme === "light" || theme === "dark") {
      supportsBothThemes ??= /\blight\b.*\bdark\b|\bdark\b.*\blight\b/.test(getComputedStyle(root).colorScheme);

      if (supportsBothThemes) {
        root.style.colorScheme = theme;
      }
    }

    if (typeof position === "number" && position >= 0 && position <= 1) {
      // Skimming needs the true scroll height, including the very last item.
      if (deferredLayout) {
        deferredLayout.disabled = true;
        deferredLayout = undefined;
      }

      const scroller = document.scrollingElement ?? root;
      scroller.scrollTo({ top: (scroller.scrollHeight - window.innerHeight) * position, behavior: "instant" });
    }
  });
}

const PREVIEW_SCRIPT = `(${controlPreview.toString()})();`;
const PREVIEW_SCRIPT_HASH = createHash("sha256").update(PREVIEW_SCRIPT).digest("base64");

// Listing a library must not run document code or contact a CDN. A hash admits
// only the viewer's own script.
export const PREVIEW_CSP = `sandbox allow-scripts; default-src 'none'; script-src 'sha256-${PREVIEW_SCRIPT_HASH}'; script-src-attr 'none'; connect-src 'none'; img-src data:; media-src 'none'; font-src data:; style-src 'unsafe-inline'; object-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'`;

const PREVIEW_ELEMENT = Buffer.from(`<script>${PREVIEW_SCRIPT}</script>`, "utf8");

export async function createDocumentPreview(originalBytes: Buffer): Promise<Buffer> {
  // Latin-1 keeps both doctype and media offsets aligned with the original bytes.
  const text = originalBytes.toString("latin1");
  let position = findDoctypeEnd(text);
  const parts = [originalBytes.subarray(0, position), PREVIEW_ELEMENT];

  for (const edit of await previewMediaEdits(text)) {
    parts.push(originalBytes.subarray(position, edit.start), edit.replacement);
    position = edit.end;
  }

  parts.push(originalBytes.subarray(position));

  return Buffer.concat(parts);
}

// Unclosed markup could swallow a script at the end of a document, and one
// ahead of the doctype would switch the page to quirks mode.
function findDoctypeEnd(text: string): number {
  // Browsers also read "<?...>" and unknown "<!...>" declarations as comments.
  const spaceOrComment = /[\t\n\f\r ]+|<!--(?:-?>|[\s\S]*?--!?>)|<\?[^>]*>|<!(?!--|doctype)[^>]*>/iy;
  const doctype = /<!doctype[^>]*>/iy;
  let position = text.startsWith("\u00ef\u00bb\u00bf") ? 3 : 0;
  spaceOrComment.lastIndex = position;

  while (spaceOrComment.test(text)) {
    position = spaceOrComment.lastIndex;
  }

  doctype.lastIndex = position;

  return doctype.test(text) ? doctype.lastIndex : position;
}
