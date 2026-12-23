import { DOCUMENT_SCRIPT_CSP_SOURCES } from "./html-validation";
import { MAX_DOCUMENT_COPY_JSON_BYTES } from "./document-copy";

import { initializeViewer } from "./viewer-client";
import { initializeDocumentDeletion } from "./viewer-deletion-client";
import { initializeViewerCopy } from "./viewer-copy-client";
import { BARLOW_500_WOFF2, BARLOW_SEMI_CONDENSED_600_WOFF2 } from "./viewer-fonts";
import { initializeLibraryView } from "./viewer-library-client";

export const VIEWER_SCRIPT = `(${initializeViewer.toString()})();\n(${initializeLibraryView.toString()})();\n(${initializeViewerCopy.toString()})(${MAX_DOCUMENT_COPY_JSON_BYTES});\n(${initializeDocumentDeletion.toString()})();`;

export const VIEWER_FONTS = [
  { fileName: "barlow-500.woff2", bytes: Buffer.from(BARLOW_500_WOFF2, "base64") },
  { fileName: "barlow-semi-condensed-600.woff2", bytes: Buffer.from(BARLOW_SEMI_CONDENSED_600_WOFF2, "base64") },
];

export const VIEWER_STYLES = `
@font-face { font-family: "Barlow"; src: url("barlow-500.woff2") format("woff2"); font-weight: 400 700; font-display: swap; }
@font-face { font-family: "Barlow Semi Condensed"; src: url("barlow-semi-condensed-600.woff2") format("woff2"); font-weight: 400 700; font-display: swap; }
:root {
  --canvas: #e6ebee;
  --surface: #ffffff;
  --surface-sunken: #d7dfe3;
  --text: #14191d;
  --text-strong: #14191d;
  --muted: #505d66;
  --faint: #505d66;
  --border: #b9c4ca;
  --border-strong: #84929b;
  --accent: #14191d;
  --accent-soft: #cbd5da;
  --accent-contrast: #ffffff;
  --mark: #c9101c;
  --focus: #14191d;
  --danger: #b42332;
  --danger-soft: #fcebed;
  --danger-fill: #a82030;
  --danger-contrast: #ffffff;
  --iframe-canvas: #ffffff;
  --paper-edge: #ffffff;
  --paper-edge-line: #9caab2;
  --radius: 0;
  --heading-font: "Barlow Semi Condensed", "Arial Narrow", ui-sans-serif, sans-serif;
  font-family: "Barlow", ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
  color-scheme: light;
}
[data-theme="dark"] {
  --canvas: #22272b;
  --surface: #2d3439;
  --surface-sunken: #38424a;
  --text: #eef2f4;
  --text-strong: #eef2f4;
  --muted: #a9b5bd;
  --faint: #a9b5bd;
  --border: #46515a;
  --border-strong: #74828c;
  --accent: #eef2f4;
  --accent-soft: #45515a;
  --accent-contrast: #14191d;
  --mark: #ff6b61;
  --focus: #eef2f4;
  --danger: #ffa0aa;
  --danger-soft: #4a2b32;
  --danger-fill: #f3a1aa;
  --danger-contrast: #310e13;
  --iframe-canvas: #1a1e21;
  --paper-edge: #55616a;
  --paper-edge-line: #7d8b95;
  color-scheme: dark;
}
* { box-sizing: border-box; }
[hidden] { display: none !important; }
html { min-height: 100%; background: var(--canvas); scroll-padding-block-start: var(--library-bar-height, 4rem); }
body {
  min-height: 100dvh;
  margin: 0;
  color: var(--text);
  background: var(--canvas);
  font-size: 1rem;
  font-weight: 500;
  line-height: 1.5;
  -webkit-font-smoothing: antialiased;
}
button, select, input { font: inherit; }
a { color: inherit; }
.visually-hidden {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}
.skip-link {
  position: fixed;
  top: 0.5rem;
  left: 0.5rem;
  z-index: 5;
  padding: 0.55rem 0.85rem;
  color: var(--accent-contrast);
  background: var(--accent);
  border-radius: var(--radius);
  text-decoration: none;
  font-weight: 600;
  transform: translateY(-180%);
}
.skip-link:focus { transform: translateY(0); }
.toolbar-control {
  min-width: 2.75rem;
  min-height: 2.75rem;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 0.4rem;
  padding: 0 0.6rem;
  color: var(--text);
  background: transparent;
  border: 1px solid transparent;
  border-radius: var(--radius);
  font-size: 0.9375rem;
  font-weight: 600;
  line-height: 1.2;
  text-decoration: none;
  white-space: nowrap;
  cursor: pointer;
}
.toolbar-control:hover { color: var(--text-strong); background: var(--surface-sunken); }
.viewer-menu { position: relative; flex-shrink: 0; }
.viewer-menu > summary { list-style: none; }
.viewer-menu > summary::-webkit-details-marker { display: none; }
.viewer-menu[open] > summary { color: var(--accent); background: var(--accent-soft); }
.viewer-menu__panel {
  position: absolute;
  top: calc(100% + 0.35rem);
  right: 0;
  z-index: 4;
  width: min(20rem, calc(100vw - 1rem));
  max-height: calc(100dvh - 4rem);
  padding: 1rem;
  overflow: auto;
  background: var(--surface);
  border: 1px solid var(--border-strong);
  border-radius: var(--radius);
  box-shadow: 0 8px 24px rgb(0 0 0 / 0.14);
}
.theme-switch { min-width: 0; margin: 0; padding: 0; border: 0; }
.theme-switch legend { margin-bottom: 0.5rem; padding: 0; color: var(--text-strong); font-size: 0.9375rem; font-weight: 600; }
.theme-switch__options {
  display: flex;
  gap: 0.125rem;
  padding: 0.125rem;
  background: var(--canvas);
  border: 1px solid var(--border);
  border-radius: var(--radius);
}
.theme-switch__option { position: relative; display: inline-flex; flex: 1; }
.theme-switch__option input { position: absolute; width: 1px; height: 1px; margin: 0; opacity: 0; }
.theme-switch__option span {
  min-width: 2.75rem;
  min-height: 2.75rem;
  width: 100%;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0.5rem;
  color: var(--muted);
  border-radius: 0.35rem;
  font-size: 0.9375rem;
  font-weight: 600;
  cursor: pointer;
}
.theme-switch__option:hover span { color: var(--text-strong); }
.theme-switch__option input:checked + span { color: var(--accent); background: var(--accent-soft); }
.theme-switch__option input:focus-visible + span { outline: 2px solid var(--focus); outline-offset: 1px; }
/* System colors preserve the selected appearance in forced-colors mode. */
@media (forced-colors: active) {
  .theme-switch__option input:checked + span { color: HighlightText; background-color: Highlight; }
}
.brand {
  display: inline-flex;
  align-items: center;
  gap: 0.5rem;
  color: var(--text-strong);
  font: 600 1.1875rem/1.3 var(--heading-font);
  text-decoration: none;
  white-space: nowrap;
}
.brand__mark { display: grid; place-items: center; }
h1, h2 { font-family: var(--heading-font); font-weight: 600; }
h1 { margin: 0; color: var(--text-strong); }
.library { width: min(100% - 3.5rem, 110rem); margin-inline: auto; padding-block: 0.25rem 5rem; }
.library__bar { position: sticky; top: 0; z-index: 3; display: flex; align-items: center; gap: 0.75rem; min-height: 3.5rem; background: var(--canvas); }
.library__title { min-width: 0; max-width: min(100%, 24rem); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; padding-left: 0.75rem; border-left: 1px solid var(--border-strong); font-size: 1.1875rem; line-height: 1.3; }
.document-count { margin: 0; color: var(--muted); font-variant-numeric: tabular-nums; }
.search { flex-shrink: 0; min-width: 0; width: min(100%, 32rem); margin-left: auto; }
.search__control { display: flex; align-items: center; gap: 0.4rem; }
.search__control input {
  flex: 1;
  min-width: 0;
  min-height: 2.75rem;
  width: 100%;
  padding: 0 0.75rem;
  color: var(--text-strong);
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius);
}
.search__control input:hover { border-color: var(--border-strong); }
.search__control input:focus-visible { border-color: var(--accent); outline-offset: 0; }
.search__control input::placeholder { color: var(--faint); }
.search__control select { min-width: 0; max-width: 13rem; min-height: 2.75rem; padding: 0 0.5rem; color: var(--text); background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius); }
.inbox-badge { color: var(--muted); font-family: "Barlow", ui-sans-serif, sans-serif; font-size: 0.875rem; font-weight: 500; }
.inbox-availability { padding: 0.65rem 0.75rem; overflow-wrap: anywhere; color: var(--text); background: var(--surface-sunken); border: 1px solid var(--border); border-radius: var(--radius); }
.search__button, .search__clear {
  min-height: 2.75rem;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0 0.75rem;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  font-size: 0.9375rem;
  font-weight: 600;
  text-decoration: none;
  white-space: nowrap;
  cursor: pointer;
}
.search__button { color: var(--accent-contrast); background: var(--accent); border-color: var(--accent); }
.search__clear { color: var(--text); background: var(--surface); }
.library__status { display: flex; flex-wrap: wrap; align-items: center; gap: 0 1.5rem; min-height: 2.75rem; }
.unread-summary { display: flex; align-items: center; gap: 0.25rem 0.75rem; margin: 0; color: var(--mark); }
.text-button { min-height: 2.75rem; padding: 0; color: var(--text); background: none; border: 0; text-decoration: underline; text-underline-offset: 0.25em; cursor: pointer; }
.preview-size { display: flex; align-items: center; gap: 0.6rem; min-height: 2.75rem; margin-left: auto; color: var(--muted); }
.preview-size input { width: 7rem; height: 2.75rem; margin: 0; accent-color: var(--accent); cursor: pointer; }
.document-list { display: grid; margin: 0; padding: 0; list-style: none; max-width: 88rem; }
.doc {
  position: relative;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  grid-template-areas: "title" "meta";
  align-content: center;
  align-items: center;
  gap: 0.1rem 1rem;
  min-height: 3.25rem;
  padding: 0.5rem 0.75rem;
  border-bottom: 1px solid var(--border);
}
.doc--deletable { grid-template-columns: minmax(0, 1fr) auto; grid-template-areas: "title action" "meta action"; }
.doc:first-child { border-top: 1px solid var(--border); }
.doc:hover, .doc:focus-within { background: var(--surface); }
.doc--day-start { margin-top: 3.25rem; border-top: 1px solid var(--border); }
.doc__day {
  position: absolute;
  bottom: 100%;
  left: 0;
  margin: 0 0 0.4rem;
  font: 600 1.25rem/1.2 var(--heading-font);
  white-space: nowrap;
}
.doc__preview { display: none; }
.doc__title {
  grid-area: title;
  min-width: 0;
  overflow-wrap: anywhere;
  color: var(--text-strong);
  font: 600 1.0625rem/1.25 var(--heading-font);
  text-decoration: none;
}
.doc__title::after { content: ""; position: absolute; inset: 0; }
.doc__meta { grid-area: meta; display: flex; flex-wrap: wrap; align-items: center; gap: 0 0.75rem; min-width: 0; color: var(--muted); font-size: 0.875rem; }
.doc__new { grid-area: new; color: var(--mark); }
.doc__earlier {
  position: relative;
  z-index: 1;
  grid-area: earlier;
  padding: 0;
  color: var(--text);
  background: none;
  border: 0;
  text-align: left;
  text-decoration: underline;
  text-underline-offset: 0.25em;
  white-space: nowrap;
  cursor: pointer;
}
.doc__earlier::before { content: ""; position: absolute; inset: -0.6rem -0.4rem; }
.document-list[data-searching] .doc__earlier { display: none; }
.doc__actions { z-index: 1; grid-area: action; }
.doc__actions[open] { z-index: 2; }
.doc__actions > summary, .reader__bar .viewer-menu > summary { font: 600 1.5rem/1 ui-sans-serif, system-ui, sans-serif; }
.doc__actions-panel { width: 10rem; padding: 0.25rem; }
.doc__actions-delete { justify-content: flex-start; width: 100%; }
.delete-action { color: var(--danger); }
.delete-action:hover { color: var(--danger); background: var(--danger-soft); }
.viewer-menu__delete { justify-content: flex-start; width: 100%; margin-top: 1rem; border-top: 1px solid var(--border); border-radius: 0; }
.doc__source { grid-area: source; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.document-date { grid-area: date; overflow-wrap: anywhere; font-variant-numeric: tabular-nums; }
.document-type { grid-area: type; min-width: 0; max-width: 12rem; overflow: hidden; color: var(--muted); text-overflow: ellipsis; white-space: nowrap; }
.doc[data-earlier] .doc__title { color: var(--muted); }
@media (min-width: 64rem) {
  html:not(.has-previews) .doc { grid-template-columns: minmax(0, 1fr) auto 2.5rem 5rem 12rem 6rem 10.5rem; grid-template-areas: "title origin new earlier source type date"; }
  html:not(.has-previews) .doc--deletable { grid-template-columns: minmax(0, 1fr) auto 2.5rem 5rem 12rem 6rem 10.5rem auto; grid-template-areas: "title origin new earlier source type date action"; }
  html:not(.has-previews) .doc { min-height: 3rem; padding-block: 0.15rem; }
  html:not(.has-previews) .doc__meta { display: contents; }
  html:not(.has-previews) :is(.doc__new, .doc__earlier, .doc__source, .document-type, .document-date, .doc__origin) { font-size: 0.875rem; color: var(--muted); }
  html:not(.has-previews) .doc__new { color: var(--mark); }
  html:not(.has-previews) .doc__origin { grid-area: origin; }
}
.has-previews .document-list { --preview-size: 14rem; max-width: none; grid-template-columns: repeat(auto-fill, minmax(min(var(--preview-size), 100%), 1fr)); gap: 3.75rem 2.25rem; padding: 3rem 0.75rem 3rem 0; border: 0; }
.has-previews[data-preview-size="small"] .document-list { --preview-size: 9.5rem; gap: 3.5rem 1.75rem; }
.has-previews[data-preview-size="large"] .document-list { --preview-size: 23rem; gap: 4rem 2.75rem; }
.has-previews .doc { grid-template-areas: "preview" "title" "meta"; align-content: start; align-items: start; gap: 0; min-height: 0; margin: 0; padding: 0; border: 0; }
.has-previews .doc--deletable { grid-template-areas: "preview preview" "title action" "meta action"; }
.has-previews .doc:is(:hover, :focus-within) { background: none; }
.has-previews .doc__day { margin-bottom: 0.9rem; }
.has-previews .doc__preview {
  position: relative;
  grid-area: preview;
  display: block;
  aspect-ratio: 4 / 5;
  margin-bottom: 0.75rem;
  background: var(--surface);
  isolation: isolate;
}
.has-previews .document-list:not([data-searching]) .doc[data-has-earlier] .doc__preview {
  box-shadow: 5px -5px 0 -1px var(--paper-edge), 5px -5px 0 0 var(--paper-edge-line), 10px -10px 0 -1px var(--paper-edge), 10px -10px 0 0 var(--paper-edge-line);
}
.doc__preview iframe {
  position: absolute;
  top: 0;
  left: 0;
  width: 960px;
  height: 1200px;
  transform: scale(var(--preview-scale, 0.2));
  transform-origin: 0 0;
  opacity: 0;
  pointer-events: none;
}
.doc__preview[data-loaded] iframe { opacity: 1; }
.has-previews .doc:hover .doc__preview { outline: 3px solid var(--text-strong); }
.doc__preview[data-skimming]::after {
  content: "";
  position: absolute;
  top: calc(var(--skim-position, 0) * 84%);
  right: 0;
  z-index: 1;
  width: 5px;
  height: 16%;
  background: #14191d;
  outline: 1px solid #ffffff;
}
.doc__mark { position: absolute; inset: -9px; z-index: 2; width: calc(100% + 18px); height: calc(100% + 18px); overflow: visible; pointer-events: none; }
.doc__mark path { fill: none; stroke: var(--mark); stroke-width: 4; stroke-linecap: round; }
.has-previews .doc__title { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 3; overflow: hidden; }
.has-previews[data-preview-size="large"] .doc__title { font-size: 1.375rem; }
.has-previews .doc__meta { margin-top: 0.15rem; }
.has-previews .doc__source { display: none; }
.has-previews .doc__actions > summary { margin: -0.6rem -0.75rem 0 0; }
.has-previews .doc__title:focus-visible { outline: none; }
.has-previews .doc__title:focus-visible::after { outline: 3px solid var(--focus); outline-offset: 0.5rem; }
.empty-state { max-width: 46rem; margin-top: 1rem; padding: 2rem; background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius); }
.empty-state h2 { margin: 0; overflow-wrap: anywhere; color: var(--text-strong); font-size: 1.1rem; }
.empty-state p { max-width: 38rem; overflow-wrap: anywhere; margin: 0.45rem 0 0; color: var(--muted); }
.empty-state__action {
  min-height: 2.75rem;
  display: inline-flex;
  align-items: center;
  margin-top: 1rem;
  padding: 0 0.9rem;
  color: var(--text-strong);
  background: var(--surface-sunken);
  border: 1px solid var(--border-strong);
  border-radius: var(--radius);
  font-size: 0.9375rem;
  font-weight: 600;
  text-decoration: none;
  cursor: pointer;
}
.empty-state__action:hover { border-color: var(--accent); }
.empty-state [data-client-empty-query] { color: var(--text-strong); }
.publish-command {
  display: block;
  width: 100%;
  min-height: 2.75rem;
  field-sizing: content;
  resize: none;
  overflow-wrap: anywhere;
  margin-top: 1rem;
  padding: 0.65rem 1rem;
  color: var(--text);
  background: var(--surface-sunken);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  font: 0.75rem/1.5 monospace;
}
.document-page { height: 100dvh; min-height: 0; overflow: hidden; }
.document-view { display: flex; flex-direction: column; width: 100%; height: 100%; min-height: 0; }
.reader__bar {
  position: relative;
  z-index: 2;
  display: flex;
  flex: 0 0 3.25rem;
  align-items: center;
  gap: 0.25rem;
  min-width: 0;
  padding: 0.125rem 0.375rem;
  border-bottom: 1px solid var(--border);
}
.back-link { color: var(--muted); }
.back-link > [aria-hidden] { font-size: 1.25rem; }
.reader__heading { flex: 1; min-width: 0; margin-inline: 0.5rem; }
.reader__heading .document-type { display: block; width: fit-content; max-width: min(100%, 9rem); font-size: 0.9375rem; line-height: 1.3; }
.document-title {
  display: block;
  min-width: 0;
  overflow: hidden;
  font-size: 1.0625rem;
  line-height: 1.3;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.document-details { margin-top: 1rem; padding-top: 1rem; border-top: 1px solid var(--border); }
.document-details h2 { margin: 0 0 0.75rem; color: var(--text-strong); font-size: 0.9375rem; }
.document-details dl { display: grid; gap: 0.25rem; margin: 0; font-size: 0.9375rem; }
.document-details dt { margin-top: 0.4rem; color: var(--faint); font-size: 0.8125rem; }
.document-details dd { margin: 0; overflow-wrap: anywhere; }
.copy-content { width: 100%; justify-content: flex-start; margin-bottom: 0.75rem; }
.copy-dialog {
  width: min(44rem, calc(100vw - 1rem));
  max-width: calc(100vw - 1rem);
  max-height: calc(100dvh - 1rem);
  margin: auto;
  padding: 1rem;
  overflow: auto;
  color: var(--text);
  background: var(--surface);
  border: 1px solid var(--border-strong);
  border-radius: var(--radius);
  font: inherit;
}
.copy-dialog[open] { display: grid; gap: 0.75rem; }
.copy-dialog::backdrop { background: rgb(0 0 0 / 0.5); }
.copy-dialog .copy-dialog__header { display: flex; align-items: center; justify-content: space-between; gap: 0.75rem; }
.copy-dialog h2 { min-width: 0; margin: 0; color: var(--text-strong); font-size: 1.1rem; overflow-wrap: anywhere; }
.copy-dialog .copy-dialog__help { margin: 0; color: var(--muted); font-size: 0.9375rem; overflow-wrap: anywhere; }
.copy-dialog .copy-dialog__status { min-height: 1.5em; margin: 0; overflow-wrap: anywhere; }
.copy-dialog .copy-dialog__content { display: grid; min-width: 0; gap: 0.5rem; }
.copy-dialog label { color: var(--text-strong); font-size: 0.9375rem; font-weight: 600; }
.copy-dialog button, .copy-dialog select {
  min-width: 2.75rem;
  min-height: 2.75rem;
  max-width: 100%;
  padding: 0.5rem 0.75rem;
  color: var(--text);
  background: var(--surface-sunken);
  border: 1px solid var(--border-strong);
  border-radius: var(--radius);
  font: inherit;
}
.copy-dialog button { cursor: pointer; }
.copy-dialog button:hover { color: var(--text-strong); border-color: var(--accent); }
.copy-dialog button:disabled, .copy-dialog button[aria-disabled="true"] { opacity: 0.6; cursor: default; }
.copy-dialog select { width: 100%; }
.copy-dialog textarea {
  width: 100%;
  min-width: 0;
  height: clamp(6rem, 28dvh, 18rem);
  max-height: 40dvh;
  padding: 0.75rem;
  overflow: auto;
  resize: vertical;
  color: var(--text-strong);
  background: var(--canvas);
  border: 1px solid var(--border-strong);
  border-radius: var(--radius);
  font: 0.8125rem/1.5 ui-monospace, SFMono-Regular, Consolas, monospace;
}
.copy-dialog .copy-dialog__actions { display: flex; flex-wrap: wrap; gap: 0.5rem; }
.preview-frame {
  flex: 1;
  min-height: 0;
  overflow: hidden;
  background: var(--iframe-canvas);
}
.filmstrip { display: grid; grid-template-columns: minmax(0, 16rem) minmax(0, 1fr) minmax(0, 16rem); align-items: center; gap: 1.5rem; padding: 0.6rem 1rem; border-top: 1px solid var(--border); }
.filmstrip__neighbour { min-width: 0; color: var(--muted); font-size: 0.875rem; line-height: 1.3; text-decoration: none; }
.filmstrip__neighbour:last-child { text-align: right; }
.filmstrip__neighbour strong { display: block; overflow: hidden; color: var(--text-strong); font: 600 1rem/1.3 var(--heading-font); text-overflow: ellipsis; white-space: nowrap; }
a.filmstrip__neighbour:hover strong { text-decoration: underline; text-underline-offset: 0.25em; }
.filmstrip__frames { position: relative; display: flex; gap: 0.6rem; padding: 0.3rem; overflow-x: auto; scrollbar-width: none; }
.filmstrip__frames > a { flex: 0 0 3rem; }
.filmstrip__frames > :first-child { margin-left: auto; }
.filmstrip__frames > :last-child { margin-right: auto; }
.filmstrip .doc__preview { position: relative; display: block; margin: 0; aspect-ratio: 4 / 5; background: var(--surface); }
.filmstrip__frames > a:hover .doc__preview { outline: 2px solid var(--text-strong); }
.filmstrip__frames > [aria-current] .doc__preview { outline: 3px solid var(--mark); }
.filmstrip .doc__preview[data-skimming]::after { content: none; }
@media (max-width: 58rem) {
  .filmstrip { grid-template-columns: repeat(2, minmax(0, 1fr)); padding-block: 0.4rem; }
  .filmstrip__frames { display: none; }
}
@media (max-height: 30rem) {
  .filmstrip { display: none; }
}
iframe { display: block; width: 100%; height: 100%; background: var(--iframe-canvas); color-scheme: inherit; border: 0; }
.show-frame {
  position: fixed;
  top: max(0.375rem, env(safe-area-inset-top));
  right: max(0.375rem, env(safe-area-inset-right));
  z-index: 3;
  min-height: 2.25rem;
  padding-inline: 0.75rem;
  background: var(--surface);
  border-color: var(--border-strong);
  box-shadow: 0 1px 4px rgb(0 0 0 / 0.12);
  font-size: 0.8125rem;
}
.show-frame:hover { background: var(--surface-sunken); }
[data-frame-hidden] :is(.reader__bar, .filmstrip) { display: none; }
:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
.doc__title:focus-visible { outline-offset: 0.25rem; }
.deletion-notice { margin: 0.75rem 0; padding: 0.75rem; color: var(--text-strong); background: var(--accent-soft); border: 1px solid var(--border); border-radius: var(--radius); overflow-wrap: anywhere; }
.delete-dialog {
  width: min(30rem, calc(100vw - 2rem));
  max-height: calc(100dvh - 2rem);
  margin: auto;
  padding: 1.25rem;
  overflow: auto;
  color: var(--text);
  background: var(--surface);
  border: 1px solid var(--border-strong);
  border-radius: var(--radius);
  box-shadow: 0 12px 40px rgb(0 0 0 / 0.24);
  font: inherit;
}
.delete-dialog::backdrop { background: rgb(0 0 0 / 0.5); }
.delete-dialog h2 { margin: 0; color: var(--text-strong); font-size: 1.125rem; line-height: 1.4; }
.delete-dialog p { margin: 0.75rem 0; }
.delete-dialog__details { display: grid; gap: 0.25rem; margin: 1rem 0; overflow-wrap: anywhere; }
.delete-dialog__details dt { color: var(--faint); font-size: 0.8125rem; }
.delete-dialog__details dd { margin: 0 0 0.5rem; color: var(--text-strong); }
.delete-dialog__actions { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 0.5rem; margin-top: 1.25rem; }
.delete-dialog__cancel { background: var(--surface); border-color: var(--border-strong); }
.delete-dialog__confirm { color: var(--danger-contrast); background: var(--danger-fill); border-color: var(--danger-fill); }
.delete-dialog__confirm:hover { color: var(--danger-contrast); background: var(--danger-fill); filter: brightness(0.92); }
.delete-dialog__error { color: var(--danger); }
.delete-dialog__review { display: inline-flex; align-items: center; min-height: 2.75rem; color: var(--accent); }
.delete-dialog button:disabled { opacity: 0.65; cursor: default; }
.delete-dialog[aria-busy="true"] button:disabled { cursor: wait; }
@media (max-width: 58rem) {
  /* Reserve the wrapped header until it can be measured, including without JavaScript. */
  html { --library-bar-height: 6.25rem; }
  .library__bar { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; gap: 0.25rem 0.5rem; }
  .search { grid-column: 1 / -1; grid-row: 2; width: 100%; margin: 0; }
  .brand { min-height: 2.75rem; }
}
@media (max-width: 42rem) {
  .library { width: calc(100% - 1.5rem); }
  .has-previews .document-list, .has-previews[data-preview-size] .document-list { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 3.5rem 1.25rem; }
  .has-previews[data-preview-size="small"] .document-list { grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 3.25rem 1rem; }
  .has-previews[data-preview-size="large"] .document-list { grid-template-columns: minmax(0, 1fr); }
  .has-previews[data-preview-size="small"] .doc__title { font-size: 0.9375rem; }
  .back-link__text { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
  .reader__bar { padding-inline: 0.125rem; }
  .reader__heading { margin-inline: 0.125rem; }
  .document-title { font-size: 1rem; }
  .hide-frame { padding-inline: 0.5rem; font-size: 0.8125rem; }
  .show-frame { min-height: 2.75rem; }
}
@media (max-width: 37rem) {
  html { --library-bar-height: 10rem; }
  .search__control { flex-wrap: wrap; }
  .search__control select { flex-basis: 100%; max-width: none; }
}
@media (max-width: 24rem) {
  .brand__name { display: none; }
  .brand { min-width: 2.75rem; justify-content: center; }
}
@media (max-height: 22rem), (max-width: 58rem) and (max-height: 26rem) {
  .library__bar { position: relative; }
  html { scroll-padding-block-start: 0; }
}
@media (forced-colors: active) {
  .doc__preview { border: 1px solid CanvasText; }
  .doc:hover, .doc:focus-within { outline: 2px solid Highlight; outline-offset: -2px; }
}
@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after { scroll-behavior: auto !important; }
}
`;

export const SHELL_CSP = "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; frame-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'";

export const LIVE_SHELL_CSP = `${SHELL_CSP}; frame-ancestors 'none'`;

// Direct content URLs also need an opaque origin. Keep this in the response
// policy because CSP sandbox directives do not work in HTML meta elements.
export const DOCUMENT_CSP = `sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline' ${DOCUMENT_SCRIPT_CSP_SOURCES.join(" ")}; script-src-attr 'none'; connect-src 'none'; img-src data:; media-src data:; font-src data:; style-src 'unsafe-inline'; object-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'`;
