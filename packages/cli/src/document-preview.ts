import { createHash } from "node:crypto";

// Runs inside the opaque-origin preview frame. It must stay self-contained
// because its source text is added to the served document.
function controlPreview(): void {
  const root = document.documentElement;
  let supportsBothThemes: boolean | undefined;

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

export function createDocumentPreview(originalBytes: Buffer): Buffer {
  const position = findDoctypeEnd(originalBytes);

  return Buffer.concat([originalBytes.subarray(0, position), PREVIEW_ELEMENT, originalBytes.subarray(position)]);
}

// Unclosed markup could swallow a script at the end of a document, and one
// ahead of the doctype would switch the page to quirks mode.
function findDoctypeEnd(bytes: Buffer): number {
  // Latin-1 keeps one character per byte, so match positions are byte offsets.
  const text = bytes.toString("latin1");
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
