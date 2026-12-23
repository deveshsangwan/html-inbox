import { createHash } from "node:crypto";

// Runs inside the opaque-origin preview frame. It must stay self-contained
// because its source text is appended to the served document.
function controlPreview(): void {
  const root = document.documentElement;
  const supportsBothThemes = /\blight\b.*\bdark\b|\bdark\b.*\blight\b/.test(getComputedStyle(root).colorScheme);

  window.addEventListener("message", (event) => {
    if (event.source !== window.parent || event.data?.type !== "html-inbox:preview") {
      return;
    }

    const { theme, position } = event.data;

    if (supportsBothThemes && (theme === "light" || theme === "dark")) {
      root.style.colorScheme = theme;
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
// only the viewer's own script, and unlike a nonce it cannot be captured by
// unclosed markup at the end of a document.
export const PREVIEW_CSP = `sandbox allow-scripts; default-src 'none'; script-src 'sha256-${PREVIEW_SCRIPT_HASH}'; script-src-attr 'none'; connect-src 'none'; img-src data:; media-src 'none'; font-src data:; style-src 'unsafe-inline'; object-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'`;

const PREVIEW_SUFFIX = Buffer.from(`<script>${PREVIEW_SCRIPT}</script>`, "utf8");

export function createDocumentPreview(originalBytes: Buffer): Buffer {
  return Buffer.concat([originalBytes, PREVIEW_SUFFIX]);
}
