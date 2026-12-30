import { parse, type DefaultTreeAdapterMap } from "parse5";
import parseSrcset from "@fisker/parse-srcset";

/**
 * Two-tier validation result.
 *
 * `errors` block literal markup that the sandboxed frame and document CSP do
 * not contain. Allowed scripts can still recreate equivalent behavior.
 *
 * `warnings` are advisory compatibility checks and never block publishing.
 * Many warned features are blocked by the runtime, but script URLs inside
 * permitted CSP sources can still load. See docs/threat-model.md.
 */
export interface ValidationResult {
  ok: boolean;
  errors: string[];
  warnings: string[];
}

export const DOCUMENT_SCRIPT_CSP_SOURCES = [
  "https://cdn.tailwindcss.com",
  "https://cdn.jsdelivr.net/npm/@tailwindcss/browser@4",
  "https://cdn.jsdelivr.net/npm/mermaid@11/dist/",
] as const;

const externalUrlPattern = /(?:https?:)?\/\/[^\s"'`<>)]+/gi;
const allowedExternalScriptUrls = [
  /^https:\/\/cdn\.tailwindcss\.com\/?(?:\?plugins=(?:forms|typography|aspect-ratio|line-clamp)(?:,(?:forms|typography|aspect-ratio|line-clamp))*)?$/,
  /^https:\/\/cdn\.jsdelivr\.net\/npm\/@tailwindcss\/browser@4$/,
  /^https:\/\/cdn\.jsdelivr\.net\/npm\/mermaid@11\/dist\/mermaid\.esm\.min\.mjs$/,
];

/** Attributes whose value the browser may resolve as a URL. */
const URL_ATTRIBUTES = new Set([
  "src",
  "href",
  "poster",
  "action",
  "formaction",
  "srcset",
  "xlink:href",
  "ping",
  "data",
]);

/** Attributes that start a navigation rather than load a subresource. */
const NAVIGATION_ATTRIBUTES = new Set(["href", "action", "formaction"]);

/**
 * Schemes that execute script or hand the user a document the author controls.
 * `script-src 'unsafe-inline'` permits `javascript:` and the sandbox does not
 * stop it, so these block publishing rather than becoming lint.
 */
const EXECUTABLE_SCHEMES = new Set(["javascript", "vbscript"]);

export function validateHtml(html: string): ValidationResult {
  const errors = new Set<string>();
  const warnings = new Set<string>();
  const document = parse(html, { sourceCodeLocationInfo: true });
  const hasDocumentMarker = document.childNodes.some((node) =>
    (node.nodeName === "#documentType" && "name" in node && node.name.toLowerCase() === "html") ||
    ("tagName" in node && node.tagName === "html" && node.sourceCodeLocation?.startTag !== undefined),
  );

  if (!hasDocumentMarker) {
    errors.add("HTML must contain an <html> tag or <!doctype html>");
  }

  for (const element of elements(document)) {
    const tag = {
      name: element.tagName.toLowerCase(),
      attributes: element.attrs.map((attribute) => ({
        name: attribute.prefix ? `${attribute.prefix}:${attribute.name}` : attribute.name,
        value: attribute.value,
      })),
    };

    if (tag.name === "script" && element.childNodes.some((node) =>
      "value" in node && containsDisallowedExternalUrl(node.value),
    )) {
      warnings.add("HTML scripts reference non-allowlisted external URLs; direct connections are blocked, while script loading and navigation follow runtime policy");
    }
    for (const attribute of tag.attributes) {
      if (attribute.name.startsWith("on")) {
        // Blocked at runtime by `script-src-attr 'none'`.
        warnings.add("HTML inline event handlers are blocked by the document CSP and will not run");
        continue;
      }
      if (!URL_ATTRIBUTES.has(attribute.name)) {
        continue;
      }
      checkUrlAttribute(tag, attribute, errors, warnings);
    }

    if (tag.name === "meta") {
      checkMetaRefresh(tag, errors);
    }
    if (tag.name === "base") {
      // Blocked at runtime by `base-uri 'none'`.
      warnings.add("HTML <base> is blocked by the document CSP and will be ignored");
    }
  }

  return { ok: errors.size === 0, errors: [...errors], warnings: [...warnings] };
}

function checkUrlAttribute(
  tag: HtmlTag,
  attribute: HtmlAttribute,
  errors: Set<string>,
  warnings: Set<string>,
): void {
  // A comma can belong to a data URL, so splitting srcset on commas would
  // mistake embedded image bytes for another resource.
  // Browsers discard invalid descriptors; keep the parser's diagnostics out
  // of CLI output and report only the resources that can be selected.
  const values = attribute.name === "srcset"
    ? parseSrcset(attribute.value, { logger: {} }).map((candidate) => candidate.url)
    : [attribute.value];

  for (const value of values) {
    checkUrlValue(tag, { name: attribute.name, value }, errors, warnings);
  }
}

function checkUrlValue(
  tag: HtmlTag,
  attribute: HtmlAttribute,
  errors: Set<string>,
  warnings: Set<string>,
): void {
  const scheme = urlScheme(attribute.value);
  const value = attribute.value;

  if (scheme && EXECUTABLE_SCHEMES.has(scheme)) {
    errors.add(`HTML must not use ${scheme}: URLs in ${attribute.name}`);
    return;
  }

  const isNavigation =
    (NAVIGATION_ATTRIBUTES.has(attribute.name) &&
      (attribute.name !== "href" || ["a", "area"].includes(tag.name))) ||
    (tag.name === "iframe" && attribute.name === "src");

  if (scheme === "data" && isNavigation) {
    errors.add(`HTML must not navigate to data: URLs in ${attribute.name}`);
    return;
  }

  if ((tag.name === "a" || tag.name === "area") && attribute.name === "href") {
    checkAnchorHref(attribute, scheme, errors);
    return;
  }

  const cspAllowsData =
    scheme === "data" &&
    ((attribute.name === "src" && ["audio", "img", "input", "source", "video"].includes(tag.name)) ||
      (attribute.name === "srcset" && ["img", "source"].includes(tag.name)) ||
      (attribute.name === "poster" && tag.name === "video") ||
      (["href", "xlink:href"].includes(attribute.name) && ["image", "feimage"].includes(tag.name)));

  if (cspAllowsData) {
    return;
  }

  if (scheme === "data" || scheme === "blob") {
    warnings.add(`HTML references a ${scheme}: URL that the document CSP will block`);
    return;
  }

  // Special HTTP(S) URLs treat reverse solidus as solidus.
  const externalValue = value.replaceAll("\\", "/");
  const externalUrls = findExternalUrls(externalValue);

  if (externalUrls.length === 0) {
    if (!scheme && value.trim() !== "" && isResourceAttribute(tag, attribute)) {
      const isStylesheet = tag.name === "link" && tag.attributes.some((linkAttribute) =>
        linkAttribute.name === "rel" &&
        linkAttribute.value.toLowerCase().split(/\s+/).includes("stylesheet"),
      );
      const remediation = tag.name === "script"
        ? "Inline the JavaScript or use a supported Tailwind or Mermaid script entry URL."
        : isStylesheet
          ? "Inline stylesheet CSS in a <style> element."
          : "Embed the resource in the HTML, using a data: URL for images or media.";

      warnings.add(
        `HTML <${tag.name}> ${attribute.name} references a document-relative asset; ` +
        `the document CSP will block it and only the HTML file is stored. ${remediation}`,
      );
    }

    return;
  }

  const allowedScriptSource =
    tag.name === "script" &&
    attribute.name === "src" &&
    externalUrls.length === 1 &&
    externalUrls[0] === externalValue.trim() &&
    isAllowedExternalScriptUrl(externalUrls[0]);
  if (allowedScriptSource) {
    return;
  }

  if (tag.name === "script" && attribute.name === "src") {
    // Canonical supported entry URLs are narrower than runtime CSP sources.
    warnings.add("HTML references a non-allowlisted external script URL; runtime loading depends on the document CSP sources",
    );
    return;
  }

  // Blocked at runtime by `default-src 'none'` plus the data:-only media
  // directives, so the reference fails closed.
  warnings.add("HTML references non-allowlisted external asset URLs; the document CSP will block them",
  );
}

function isResourceAttribute(tag: HtmlTag, attribute: HtmlAttribute): boolean {
  if (["href", "xlink:href"].includes(attribute.name) && tag.name === "use") {
    // SVG references to an element in this document do not load a resource.
    return !attribute.value.trim().startsWith("#");
  }

  switch (attribute.name) {
    case "src":
      if (tag.name === "input") {
        return tag.attributes.some((inputAttribute) =>
          inputAttribute.name === "type" && inputAttribute.value.toLowerCase() === "image",
        );
      }

      return [
        "audio", "embed", "iframe", "img", "script", "source", "track", "video",
      ].includes(tag.name);
    case "srcset":
      return ["img", "source"].includes(tag.name);

    case "href":
      if (tag.name === "link") {
        const relations = tag.attributes.find((linkAttribute) => linkAttribute.name === "rel")
          ?.value.toLowerCase().split(/\s+/) ?? [];

        return relations.some((relation) =>
          ["stylesheet", "icon", "preload", "modulepreload", "prefetch", "manifest"].includes(relation),
        );
      }

      return ["image", "feimage"].includes(tag.name);

    case "xlink:href":
      return ["image", "feimage"].includes(tag.name);

    case "poster":
      return tag.name === "video";

    case "data":
      return tag.name === "object";

    default:
      return false;
  }
}

function checkAnchorHref(
  attribute: HtmlAttribute,
  scheme: string | null,
  errors: Set<string>,
): void {
  const href = stripUrlNoise(attribute.value);

  if (/^[\\/]{2}/.test(href)) {
    errors.add("HTML links must use an explicit https: scheme rather than //");
    return;
  }
  if (!scheme || scheme === "https") {
    return;
  }
  errors.add(`HTML links must use https: rather than ${scheme}:`);
}

function checkMetaRefresh(
  tag: HtmlTag,
  errors: Set<string>,
): void {
  const httpEquiv = tag.attributes.find((attribute) => attribute.name === "http-equiv");
  if (!httpEquiv || httpEquiv.value.trim().toLowerCase() !== "refresh") {
    return;
  }
  // The refresh grammar allows a bare URL after the delay, and entity decoding
  // happens before this pragma is interpreted. Reject the feature rather than
  // trying to duplicate the browser's URL extraction algorithm.
  errors.add("HTML must not use <meta http-equiv=\"refresh\">");
}

function containsDisallowedExternalUrl(value: string): boolean {
  return findExternalUrls(value).some((url) => !isAllowedExternalScriptUrl(url));
}

function findExternalUrls(value: string): string[] {
  return Array.from(value.matchAll(externalUrlPattern), ([url]) => url);
}

function isAllowedExternalScriptUrl(url: string): boolean {
  return allowedExternalScriptUrls.some((pattern) => pattern.test(url));
}

/**
 * Returns the lowercased scheme of a URL attribute value, or null when the
 * value is relative. Attribute entities have already been decoded by parse5.
 * Strip embedded URL whitespace before matching the scheme so
 * `&#106;avascript:` and `java\tscript:` both reach the browser as
 * `javascript:`.
 */
function urlScheme(value: string): string | null {
  return /^([a-z][a-z0-9+.-]*):/.exec(stripUrlNoise(value).toLowerCase())?.[1] ?? null;
}

function stripUrlNoise(value: string): string {
  return value.replace(/[\u0000-\u0020\u007f]/g, "");
}

interface HtmlAttribute {
  /** Lowercased attribute name. */
  name: string;
  value: string;
}

interface HtmlTag {
  /** Lowercased tag name. */
  name: string;
  attributes: HtmlAttribute[];
}

export function* elements(root: DefaultTreeAdapterMap["node"]): Generator<DefaultTreeAdapterMap["element"]> {
  const pending = [root];

  while (pending.length > 0) {
    const node = pending.pop();
    if (!node) {
      continue;
    }

    if ("tagName" in node) {
      yield node;
    }
    if ("childNodes" in node) {
      for (let index = node.childNodes.length - 1; index >= 0; index -= 1) {
        pending.push(node.childNodes[index]);
      }
    }
    if ("content" in node) {
      pending.push(node.content);
    }
  }
}
