import { DOCUMENT_SCRIPT_CSP_SOURCES } from "./html-validation";
import { MAX_DOCUMENT_COPY_JSON_BYTES } from "./document-copy";

import { initializeViewer } from "./viewer-client";
import { initializeDocumentDeletion } from "./viewer-deletion-client";
import { initializeViewerCopy } from "./viewer-copy-client";
import { BARLOW_500_WOFF2, BARLOW_SEMI_CONDENSED_600_WOFF2 } from "./viewer-fonts";
import { initializeLibraryView } from "./viewer-library-client";

export const VIEWER_SCRIPT = `(${initializeViewer.toString()})();\n(${initializeLibraryView.toString()})();\n(${initializeViewerCopy.toString()})(${MAX_DOCUMENT_COPY_JSON_BYTES});\n(${initializeDocumentDeletion.toString()})();`;

// Embed site/assets/favicon.png like the fonts so the packaged viewer works offline.
export const VIEWER_FAVICON = Buffer.from(
  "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",
  "base64",
);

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
html { min-height: 100%; background: var(--canvas); scroll-padding-block-start: var(--library-bar-height, var(--library-bar-fallback, 4.5rem)); }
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
.viewer-menu[open] > summary { color: #14191d; background: #ffffff; }
.viewer-menu__panel {
  /* A menu is a slip of paper, in both appearances. */
  --surface: #ffffff;
  --text: #14191d;
  --text-strong: #14191d;
  --muted: #505d66;
  --faint: #505d66;
  --border: #cbd5da;
  --border-strong: #8b99a2;
  --mark: #c9101c;
  --focus: #14191d;
  --danger: #a82030;
  --danger-soft: #fcebed;
  --surface-sunken: #e6ebee;
  position: absolute;
  top: calc(100% + 0.35rem);
  right: 0;
  z-index: 4;
  width: min(21rem, calc(100vw - 1.5rem));
  max-height: calc(100dvh - 5rem);
  padding: 1rem;
  overflow: auto;
  color: var(--text);
  background: var(--surface);
  outline: 1px solid var(--border-strong);
  box-shadow: 5px 5px 0 -1px #dfe6ea, 5px 5px 0 0 var(--border-strong), 0 16px 40px rgb(0 0 0 / 0.3);
  color-scheme: light;
}
.choices { min-width: 0; margin: 0; padding: 0; border: 0; }
.choices legend { float: left; width: 100%; margin-bottom: 0.4rem; padding: 0; color: var(--text-strong); font-size: 0.9375rem; font-weight: 600; }
.choices__options { clear: both; display: flex; gap: 0.35rem; }
.choice { position: relative; display: flex; flex: 1; cursor: pointer; }
.choice input { position: absolute; width: 1px; height: 1px; margin: 0; opacity: 0; }
.choice > span {
  position: relative;
  display: grid;
  flex: 1;
  grid-template-rows: 1.5rem auto;
  justify-items: center;
  align-items: center;
  gap: 0.35rem;
  min-height: 4rem;
  padding: 0.6rem 0.25rem 0.5rem;
  color: var(--muted);
  font-size: 0.875rem;
  font-weight: 600;
  line-height: 1.2;
}
.choice:hover > span { color: var(--text); background: var(--surface-sunken); }
.choice input:checked + span { color: var(--text-strong); }
.choice .pencil { display: none; }
.choice input:checked + span .pencil { display: block; }
.choice input:focus-visible + span { outline: 2px solid var(--focus); outline-offset: 2px; }
.pencil { position: absolute; overflow: visible; fill: none; stroke: var(--mark); stroke-linecap: round; stroke-width: 3; pointer-events: none; }
.pencil--ring { inset: 0; width: 100%; height: 100%; }
/* System colors preserve the selection in forced-colors mode. */
@media (forced-colors: active) {
  .choice input:checked + span { color: HighlightText; background-color: Highlight; }
  .theme-switch__track::before { background-color: Highlight; }
  .preview-size input { appearance: auto; }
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
.library__masthead { display: flex; align-items: center; gap: 0.75rem; min-height: 2.75rem; }
.library__masthead .library__title { min-width: 0; overflow: hidden; padding-left: 0.75rem; border-left: 1px solid var(--border-strong); color: var(--muted); font-size: 1.0625rem; line-height: 1.3; text-overflow: ellipsis; white-space: nowrap; }
.library__controls { display: flex; flex: 0 1 auto; min-width: 0; align-items: center; gap: 1.25rem; margin-left: auto; }
.preview-size { display: flex; min-width: 0; align-items: center; gap: 0.5rem; color: var(--muted); }
/* A ruler with one tick for each size. The offsets keep the ticks under the centre of the thumb. */
.preview-size svg { flex: none; }
.preview-size input {
  --tick: linear-gradient(var(--border-strong), var(--border-strong));
  width: 7rem;
  min-width: 3rem;
  height: 2.75rem;
  margin: 0;
  background:
    var(--tick) center / calc(100% - 12px) 2px,
    var(--tick) 6px 50% / 2px 10px,
    var(--tick) calc(33.33% + 2px) 50% / 2px 10px,
    var(--tick) calc(66.67% - 2px) 50% / 2px 10px,
    var(--tick) calc(100% - 6px) 50% / 2px 10px;
  background-repeat: no-repeat;
  cursor: pointer;
  appearance: none;
}
.preview-size input::-webkit-slider-thumb { width: 14px; height: 20px; background: var(--text-strong); border: 2px solid var(--canvas); border-radius: 0; appearance: none; }
.preview-size input::-moz-range-thumb { box-sizing: border-box; width: 14px; height: 20px; background: var(--text-strong); border: 2px solid var(--canvas); border-radius: 0; }
.theme-switch { display: grid; flex: none; place-items: center; min-width: 2.75rem; min-height: 2.75rem; padding: 0; color: var(--text-strong); background: none; border: 0; cursor: pointer; }
.theme-switch:focus-visible { outline: none; }
.theme-switch:focus-visible .theme-switch__track { outline: 2px solid var(--focus); outline-offset: 2px; }
.theme-switch__track { position: relative; display: flex; padding: 2px; color: var(--muted); border: 1px solid var(--border-strong); }
.theme-switch:hover .theme-switch__track { border-color: var(--text-strong); }
.theme-switch__track::before { content: ""; position: absolute; width: 1.25rem; height: 1.25rem; background: var(--text-strong); }
[data-theme="dark"] .theme-switch__track::before { transform: translateX(100%); }
.theme-switch__track svg { position: relative; width: 1.25rem; height: 1.25rem; padding: 3px; }
[data-theme="light"] .theme-switch__sun, [data-theme="dark"] .theme-switch__moon { color: var(--canvas); }
@media (prefers-reduced-motion: no-preference) {
  .theme-switch__track::before { transition: transform 0.16s ease-out; }
}
.library__bar { position: sticky; top: 0; z-index: 3; display: flex; align-items: center; gap: 0 1.5rem; min-height: 4rem; background: var(--canvas); }
.library__heading, .inbox-links { flex: 1 1 0; min-width: 0; font: 600 2.25rem/1.15 var(--heading-font); letter-spacing: -0.01em; }
.library__heading { display: flex; align-items: flex-start; }
.library__heading .library__title { min-width: 0; overflow: hidden; font: inherit; text-overflow: ellipsis; white-space: nowrap; }
.inbox-links { display: flex; align-items: baseline; gap: 0.75em; margin-inline: -0.25rem; padding: 0.25rem 0.25rem 0.5rem; overflow-x: auto; scrollbar-width: none; }
.inbox-links::-webkit-scrollbar { display: none; }
.inbox-link { position: relative; display: flex; flex: none; align-items: flex-start; max-width: 100%; color: var(--muted); text-decoration: none; }
.inbox-link:is(:hover, [aria-current]) { color: var(--text-strong); }
.inbox-link:focus-visible { outline-offset: 0; }
.inbox-link__name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.inbox-link__count { flex: none; margin: 0.3em 0 0 0.25em; font: 600 max(0.36em, 0.8125rem)/1 "Barlow", ui-sans-serif, sans-serif; letter-spacing: 0; font-variant-numeric: tabular-nums; }
.pencil--line { right: 0; bottom: -0.1em; left: 0; width: 100%; height: 0.14em; stroke-width: 3.5; }
.library-pages { display: flex; flex-wrap: wrap; align-items: center; gap: 0.25rem 1rem; margin-left: auto; min-height: 2.75rem; }
.library-pages a { color: var(--text-strong); text-underline-offset: 0.2em; }
.document-count { margin: 0; color: var(--muted); font-variant-numeric: tabular-nums; }
.search { flex: 0 1 auto; min-width: 0; }
.search__control { display: flex; align-items: center; gap: 0.6rem; min-height: 2.75rem; }
.search__icon { flex: none; pointer-events: none; }
.search__control input {
  flex: 1;
  width: 4.75rem;
  min-width: 0;
  min-height: 2.75rem;
  margin-left: -1.75rem;
  padding: 0 0 0 1.75rem;
  color: var(--text-strong);
  background: transparent;
  border: 0;
  border-radius: 0;
  font-weight: 600;
  cursor: pointer;
  appearance: none;
}
.search__control input::placeholder { color: var(--text-strong); opacity: 1; }
.search__control input::-webkit-search-cancel-button { display: none; }
/* Finding swaps the emphasis: the query takes the headline and the inbox names step back. */
@media (prefers-reduced-motion: no-preference) {
  /* Only on opening. A page loaded with a search would otherwise move under the pointer. */
  .library__bar:has(#document-search:focus) :is(.library__heading, .inbox-links) { transition: font-size 0.16s ease-out; }
}
.library__bar:has(#document-search:is(:focus, :not(:placeholder-shown))) {
  & .library__heading, & .inbox-links { flex: 0 1 auto; max-width: 50%; font-size: 1.1875rem; letter-spacing: 0; }
  & .pencil--line { stroke-width: 3; }
  & .search { flex: 1 1 0; }
  & .search__control { border-bottom: 2px solid var(--text-strong); }
  & .search__control input { margin-left: -2rem; padding-left: 2rem; font: 600 1.75rem/1.2 var(--heading-font); cursor: text; outline: none; }
  & .search__control input::placeholder { color: var(--muted); }
}
.inbox-badge { color: var(--muted); font-family: "Barlow", ui-sans-serif, sans-serif; font-size: 0.875rem; font-weight: 500; }
.inbox-availability { padding: 0.65rem 0.75rem; overflow-wrap: anywhere; color: var(--text); background: var(--surface-sunken); border: 1px solid var(--border); border-radius: var(--radius); }
.search__button, .search__clear { min-height: 2.75rem; display: inline-flex; flex: none; align-items: center; padding: 0 0.25rem; color: var(--text); background: none; border: 0; font-size: 0.9375rem; font-weight: 600; text-decoration: none; white-space: nowrap; cursor: pointer; }
:is(.search__button, .search__clear):hover { text-decoration: underline; text-underline-offset: 0.35em; }
.search__control:has(input:placeholder-shown) .search__button { display: none; }
.library__status { position: relative; display: flex; flex-wrap: wrap; align-items: center; gap: 0 1.5rem; min-height: 0.5rem; }
/* The headline already carries the total, so the count shows only for a search. */
.document-count[data-total] { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
.document-count:not([data-total]) { min-height: 2.75rem; display: flex; align-items: center; }
.unread-summary { display: flex; align-items: center; gap: 0.25rem 0.75rem; margin: 0; color: var(--mark); }
.text-button { min-height: 2.75rem; padding: 0; color: var(--text); background: none; border: 0; text-decoration: underline; text-underline-offset: 0.25em; cursor: pointer; }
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
  .library__heading, .inbox-links { font-size: 1.875rem; }
  .inbox-links { padding-right: 1.5rem; mask-image: linear-gradient(to left, transparent, #000 1.5rem); }
  .library__bar:has(#document-search:is(:focus, :not(:placeholder-shown))) {
    flex-wrap: wrap;
    & .library__heading, & .inbox-links { flex: 1 0 calc(100% + 0.5rem); max-width: none; }
  }
  /* The names and the search share the bar on two rows, and only a script can measure it. */
  html:has(#document-search:is(:focus, :not(:placeholder-shown))) { --library-bar-fallback: 6.25rem; }
}
@media (max-width: 42rem) {
  .library { width: calc(100% - 1.5rem); }
  .library__bar { gap: 0 0.25rem; min-height: 3.5rem; }
  .library__heading, .inbox-links { font-size: 1.625rem; }
  .inbox-links { gap: 0.6em; }
  .library__masthead .library__title { position: absolute; width: 1px; height: 1px; padding: 0; border: 0; clip-path: inset(50%); }
  .library__controls { gap: 0.75rem; }
  .preview-size input { width: 5.5rem; }
  .search__control input { width: 2.75rem; }
  .search__control input:placeholder-shown:not(:focus)::placeholder { color: transparent; }
  .library__bar:has(#document-search:is(:focus, :not(:placeholder-shown))) .search__control input { font-size: 1.375rem; }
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

const SHELL_POLICY = "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; frame-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'";

export const STATIC_SHELL_CSP = `${SHELL_POLICY}; img-src data:`;
export const SHELL_CSP = `${SHELL_POLICY}; img-src 'self'`;

export const LIVE_SHELL_CSP = `${SHELL_CSP}; frame-ancestors 'none'`;

// Direct content URLs also need an opaque origin. Keep this in the response
// policy because CSP sandbox directives do not work in HTML meta elements.
export const DOCUMENT_CSP = `sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline' ${DOCUMENT_SCRIPT_CSP_SOURCES.join(" ")}; script-src-attr 'none'; connect-src 'none'; img-src data:; media-src data:; font-src data:; style-src 'unsafe-inline'; object-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'`;
