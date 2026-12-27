import { type DocumentMetadata } from "./documents";
import { type Appearance } from "./preferences";

const SEARCH_ICON = '<svg class="search__icon" width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="7.5" cy="7.5" r="5.5"/><path d="M11.7 11.7 16.5 16.5"/></svg>';
const PENCIL_LINE = '<svg class="pencil pencil--line" viewBox="0 0 100 10" preserveAspectRatio="none" aria-hidden="true"><path vector-effect="non-scaling-stroke" d="M.5 6.5C18 2.5 34 8 55 4.5S88 3 99.5 5.5"/></svg>';
const PENCIL_RING = '<svg class="pencil pencil--ring" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><path vector-effect="non-scaling-stroke" d="M7 5C30 1 70 4 96 3C98 28 96 70 98 97C70 99 32 96 3 98C1 70 4 30 2 4C20 1 40 3 52 1"/></svg>';

export interface ViewerRenderOptions {
  appearance?: Appearance;
  basePath?: string;
  clientSearch?: boolean;
  listingPage?: { number: number; versions?: string };
  timeZone?: string;
  inboxName?: string;
  homePath?: string;
  documentBasePath?: string;
  deletion?: { token: string };
}

export function renderIndex(
  allDocuments: DocumentMetadata[],
  query: string,
  options: ViewerRenderOptions = {},
): string {
  const basePath = options.basePath ?? "";
  const documents = allDocuments.map((metadata) => ({
    metadata,
    documentPath: `${basePath}/documents/${metadata.id}${basePath ? "/" : ""}`,
  }));

  return renderLibrary(documents, query, options);
}

export interface HubInboxListing {
  name: string;
  available: boolean;
  documents: DocumentMetadata[];
}

interface LibraryDocument {
  metadata: DocumentMetadata;
  documentPath: string;
  inboxName?: string;
}

export function renderHubIndex(
  sources: HubInboxListing[],
  query: string,
  inbox: string,
  options: ViewerRenderOptions = {},
): string {
  const documents = sources.flatMap((source) => source.documents.map((metadata) => ({
    metadata,
    inboxName: source.name,
    documentPath: `/sources/${source.name}/documents/${metadata.id}`,
  })));
  documents.sort((left, right) => right.metadata.createdAt.localeCompare(left.metadata.createdAt) ||
    left.inboxName.localeCompare(right.inboxName) || left.metadata.id.localeCompare(right.metadata.id));

  return renderLibrary(documents.filter((document) => !inbox || document.inboxName === inbox), query, options, { sources, inbox });
}

const PAGE_SIZE = 50;
const READER_NEIGHBORS = 12;

export function libraryPagePath(number: number, query: string, inbox = "", versions?: string) {
  const parameters = new URLSearchParams({ page: String(number) });
  if (inbox) parameters.set("inbox", inbox);
  if (query) parameters.set("q", query);
  if (versions) parameters.set("versions", versions);

  return `/?${parameters}`;
}

function selectPage(matches: LibraryDocument[], page: NonNullable<ViewerRenderOptions["listingPage"]>, query: string, inbox?: string) {
  const earlier = new Map<LibraryDocument, number>();
  let entries = matches;

  if (page.versions) {
    const anchor = matches.find(document => document.metadata.id === page.versions && document.inboxName === inbox);
    entries = anchor ? matches.filter(document => document.inboxName === inbox && document.metadata.title === anchor.metadata.title) : [];
  } else if (!query) {
    const latest = new Map<string, LibraryDocument>();
    for (const document of matches) {
      const key = JSON.stringify([document.inboxName, document.metadata.title]);
      const first = latest.get(key);
      if (first) {
        earlier.set(first, (earlier.get(first) ?? 0) + 1);
      } else {
        latest.set(key, document);
      }
    }

    entries = Array.from(latest.values());
  }

  // Page numbers always refer to the current listing. A last-page deletion
  // may shrink the result while a reader is open.
  const pages = Math.max(1, Math.ceil(entries.length / PAGE_SIZE));
  const number = Math.min(page.number, pages);
  const start = (number - 1) * PAGE_SIZE;
  const end = start + PAGE_SIZE;
  const path = (value: number) => libraryPagePath(value, query, inbox, page.versions);
  const listPath = path(number);
  const suffix = listPath.slice(1);
  const neighbor = (document: LibraryDocument, side: string) => {
    const title = document.metadata.title + (document.inboxName ? " " + document.inboxName : "");
    const key = getDocumentKey(document.metadata, document.inboxName);

    return `<span hidden data-neighbor="${side}" data-key="${escapeHtml(key)}" data-path="${escapeHtml(document.documentPath + suffix)}">${escapeHtml(title)}</span>`;
  };
  const before = entries.slice(Math.max(0, start - READER_NEIGHBORS), start).map(entry => neighbor(entry, "before"));
  const after = entries.slice(end, end + READER_NEIGHBORS).map(entry => neighbor(entry, "after"));
  const alternateVersion = page.versions ? entries.find(entry => entry.metadata.id !== page.versions) : undefined;
  const alternateAttribute = alternateVersion ? ` data-alternate-version="${escapeHtml(alternateVersion.metadata.id)}"` : "";
  const navigation = `<nav class="library-pages" aria-label="Library pages" data-list-path="${escapeHtml(listPath)}"${alternateAttribute}>
        ${number > 1 ? `<a rel="prev" href="${escapeHtml(path(number - 1))}">Previous</a>` : ""}
        <span>Page ${number} of ${pages}</span>
        ${number < pages ? `<a rel="next" href="${escapeHtml(path(number + 1))}">Next</a>` : ""}
        ${page.versions ? `<a href="${escapeHtml(libraryPagePath(1, "", inbox))}">All titles</a>` : ""}
        ${before.join("")}${after.join("")}
      </nav>`;

  const versionsLink = (document: LibraryDocument) => {
    const count = earlier.get(document);
    if (!count) return "";

    const href = libraryPagePath(1, "", document.inboxName, document.metadata.id);

    return `<a class="doc__earlier" href="${escapeHtml(href)}">${count} earlier</a>`;
  };

  return { rows: entries.slice(start, end), navigation, suffix, versionsLink, count: entries.length };
}

function renderLibrary(
  allDocuments: LibraryDocument[],
  query: string,
  options: ViewerRenderOptions,
  hub?: { sources: HubInboxListing[]; inbox: string },
): string {
  const basePath = options.basePath ?? "";
  const homePath = options.homePath ?? (basePath ? `${basePath}/` : "/");
  const inboxPath = hub?.inbox ? `/?inbox=${encodeURIComponent(hub.inbox)}` : homePath;
  const paging = options.clientSearch || basePath ? undefined : options.listingPage;
  const resetPath = paging ? libraryPagePath(1, "", hub?.inbox) : inboxPath;
  const clearPath = escapeHtml(`${resetPath}#document-search`);

  query = query.trim().slice(0, 200);
  const normalizedQuery = query.toLowerCase();
  const previewResource = basePath ? "/content/" : "/preview";
  const documents = normalizedQuery
    ? allDocuments.filter((document) =>
        documentSearchFields(document)
          .join(" ")
          .toLowerCase()
          .includes(normalizedQuery),
      )
    : allDocuments;
  const selectedPage = paging ? selectPage(documents, paging, query, hub?.inbox) : undefined;
  const rows = selectedPage?.rows ?? documents;
  const selectedInbox = hub?.sources.find((source) => source.name === hub.inbox);
  const hasUnavailableInboxes = hub?.sources.some((source) =>
    !source.available && (!hub.inbox || source.name === hub.inbox)) ?? false;
  const hasNoReadableDocuments = hasUnavailableInboxes && allDocuments.length === 0;
  const publishInbox = selectedInbox ?? hub?.sources[0];

  const renderEmptyDescription = () => {
    if (hasNoReadableDocuments) {
      return "Retry when the selected inboxes are available.";
    }

    if (paging?.versions) {
      return "The document used to select this title is no longer listed.";
    }

    if (hasUnavailableInboxes) {
      return `Nothing matches "${escapeHtml(query)}" in the available inboxes. Try another search or retry when all inboxes are available.`;
    }

    if (query) {
      return `Nothing matches "${escapeHtml(query)}". Try another title, type, or source file name.`;
    }

    return hub
      ? "Publish an HTML file to a selected inbox. It will appear here with its title, type, and source file."
      : "Publish an HTML file from the CLI. It will appear here with its title, type, and source file.";
  };

  let emptyTitle = query ? "No matching documents" : "No documents yet";

  if (selectedInbox) {
    emptyTitle = query
      ? `No matching documents in ${selectedInbox.name}.`
      : `No documents in ${selectedInbox.name}.`;
  }

  if (hasNoReadableDocuments) {
    emptyTitle = "No readable documents";
  }

  if (paging?.versions && !hasNoReadableDocuments) {
    emptyTitle = "Title group unavailable";
  }

  const formatDate = createDateFormatter(options.timeZone);
  const documentContent =
    rows.length === 0
      ? `<section class="empty-state" aria-labelledby="empty-title">
          <h2 id="empty-title">${escapeHtml(emptyTitle)}</h2>
          <p>${renderEmptyDescription()}</p>
          ${
            query
              ? `<a class="empty-state__action" href="${clearPath}">Clear search</a>`
              : hasUnavailableInboxes || paging?.versions
                ? ""
                : `<textarea class="publish-command" aria-label="Publish command" readonly rows="${publishInbox ? 7 : 4}" spellcheck="false">html-inbox publish ./document.html${publishInbox ? ` --inbox ${escapeHtml(publishInbox.name)}` : ""} --title "My document" --type report</textarea>`
          }
        </section>`
      : `<ol class="document-list" aria-label="Published documents">${rows
          .map(
            (document) =>
              `<li class="doc${options.deletion ? " doc--deletable" : ""}" data-document-key="${escapeHtml(getDocumentKey(document.metadata, document.inboxName))}" data-search-text="${escapeHtml(
                documentSearchFields(document)
                  .join(" ")
                  .toLowerCase(),
              )}">
                <div class="doc__preview" aria-hidden="true" data-preview-src="${escapeHtml(document.documentPath.replace(/\/$/, "") + previewResource)}"${basePath ? "" : " data-skimmable"}></div>
                <a class="doc__title" href="${escapeHtml(document.documentPath + (selectedPage?.suffix ?? ""))}">${escapeHtml(document.metadata.title)}${document.inboxName ? ` <span class="inbox-badge">${escapeHtml(document.inboxName)}</span>` : ""}</a>
                <div class="doc__meta">
                  <time class="document-date" datetime="${escapeHtml(document.metadata.createdAt)}" data-local-date>${escapeHtml(formatDate(document.metadata.createdAt))}</time>
                  ${selectedPage?.versionsLink(document) ?? ""}${document.metadata.type === "report" ? "" : `<span class="document-type">${escapeHtml(document.metadata.type)}</span>`}
                  ${document.metadata.origin?.detached ? '<span class="doc__origin" title="This copy no longer receives changes from its original inbox">Detached</span>' : ""}
                  <span class="doc__source" title="${escapeHtml(document.metadata.sourceFileName)}">${escapeHtml(document.metadata.sourceFileName)}</span>
                </div>
                ${options.deletion ? renderDocumentActions(document.metadata, document.documentPath, document.inboxName ?? options.inboxName ?? "Inbox") : ""}
              </li>`,
          )
          .join("")}</ol>`;

  const libraryTitle = `<h1 class="library__title">${escapeHtml(options.inboxName ?? "Inbox")}</h1>`;
  const isCompleteListing = !paging && !query && !hub?.inbox && !hasUnavailableInboxes;
  const countLabel = paging?.versions && selectedPage
    ? `${rows.length} of ${selectedPage.count} with this title`
    : query
      ? `${documents.length} of ${allDocuments.length} documents`
      : `${documents.length} ${documents.length === 1 ? "document" : "documents"}`;

  return page(
    options.inboxName ? `${options.inboxName} | HTML Inbox` : "HTML Inbox",
    `<main class="library" id="main-content" data-library-listing="${isCompleteListing ? "complete" : "partial"}">
      <header class="library__masthead">
        ${renderBrand(homePath)}
        ${hub ? libraryTitle : ""}
        <div class="library__controls">
        ${rows.length > 0 ? renderPreviewSizeControl() : ""}
        ${renderThemeSwitch()}
        </div>
      </header>
      <div class="library__bar">
        ${hub
          ? renderInboxLinks(hub.sources, hub.inbox, query, !!paging)
          : `<div class="library__heading">${libraryTitle}<span class="inbox-link__count" aria-hidden="true">${allDocuments.length}</span></div>`}
        <form class="search" role="search" method="get" action="${homePath}" autocomplete="off" ${options.clientSearch ? "data-client-search" : ""}>
          <label class="visually-hidden" for="document-search">Search documents</label>
          <div class="search__control">
            ${paging ? '<input type="hidden" name="page" value="1">' : ""}${hub?.inbox ? `<input type="hidden" name="inbox" value="${escapeHtml(hub.inbox)}">\n            ` : ""}${SEARCH_ICON}
            <input id="document-search" name="q" type="search" value="${escapeHtml(query)}" placeholder="Find" enterkeyhint="search" maxlength="200" aria-describedby="document-count${rows.length === 0 ? " empty-title" : ""}">
            <button class="search__button" type="submit" data-search-submit>Search</button>
            ${
              options.clientSearch
                ? `<a class="search__clear" href="${homePath}" data-search-clear${
                    query ? "" : " hidden"
                  }>Clear</a>`
                : query
                  ? `<a class="search__clear" href="${clearPath}">Clear</a>`
                  : ""
            }
          </div>
        </form>
      </div>
      ${hub ? renderAvailability(hub.sources) : ""}${options.deletion ? '<p class="deletion-notice" role="status" data-deletion-notice hidden></p>' : ""}<div class="library__status">
        <p id="document-count" class="document-count" role="status" aria-live="polite" data-document-count${query || paging ? "" : " data-total"}>${countLabel}</p>
        ${rows.length > 0 ? renderUnreadSummary(!!paging) : ""}
        ${selectedPage?.navigation ?? ""}
      </div>
      ${
        options.clientSearch
          ? '<section class="empty-state" aria-labelledby="client-empty-title" data-client-empty hidden><h2 id="client-empty-title">No matching documents</h2><p>Nothing matches "<span data-client-empty-query></span>". Try another title, type, or source file name.</p><button class="empty-state__action" type="button" data-empty-clear>Clear search</button></section>'
          : ""
      }
      ${documentContent}
    </main>${options.deletion ? renderDeletionDialog(options.deletion.token, homePath) : ""}`,
    "Your published HTML documents, collected in one library.",
    basePath,
    options.appearance ?? "system",
    "inbox-page",
  );
}

export function renderDocumentShell(
  metadata: DocumentMetadata,
  options: ViewerRenderOptions = {},
): string {
  const basePath = options.basePath ?? "";
  const homePath = options.homePath ?? (basePath ? `${basePath}/` : "/");
  const documentBasePath = options.documentBasePath ?? basePath;
  const documentPath = `${documentBasePath}/documents/${metadata.id}`;
  const contentPath = documentBasePath
    ? `${documentBasePath}/documents/${escapeHtml(metadata.id)}/content${options.documentBasePath ? "" : "/"}`
    : `/documents/${escapeHtml(metadata.id)}/content`;
  const copyUrl = `${documentBasePath}/documents/${metadata.id}/copy.json`;
  const formatDate = createDateFormatter(options.timeZone);

  return page(
    metadata.title,
    `<main class="document-view" id="main-content" data-open-document="${escapeHtml(getDocumentKey(metadata, options.documentBasePath ? options.inboxName : undefined))}">
      <header class="reader__bar">
        <a class="back-link toolbar-control" href="${escapeHtml(homePath)}" aria-label="Back to inbox" title="Back to inbox"><span aria-hidden="true">&#8592;</span><span class="back-link__text">Back to inbox</span></a>
        <div class="reader__heading">
          <h1 class="document-title" title="${escapeHtml(metadata.title)}">${escapeHtml(metadata.title)}</h1>
          <span class="document-type">${escapeHtml(metadata.type)}${metadata.origin?.detached ? ", detached copy" : ""}</span>
        </div>
        <button class="toolbar-control hide-frame" type="button" data-hide-frame>Hide frame</button>
        <details class="viewer-menu" data-viewer-menu>
          <summary class="toolbar-control" aria-label="Viewer options" title="Viewer options"><span aria-hidden="true">&#8943;</span></summary>
          <div class="viewer-menu__panel">
            <button class="toolbar-control copy-content" type="button" data-copy-open>Copy content...</button>
            ${renderAppearanceOptions()}
            <section class="document-details" aria-labelledby="document-details-title">
              <h2 id="document-details-title">Document details</h2>
              <dl>
                ${options.inboxName ? `<dt>Inbox</dt><dd>${escapeHtml(options.inboxName)}</dd>\n                ` : ""}<dt>Title</dt><dd>${escapeHtml(metadata.title)}</dd>
                ${metadata.origin ? `<dt>Origin</dt><dd>${escapeHtml(metadata.origin.inboxId)} / ${escapeHtml(metadata.origin.documentId)}${metadata.origin.detached ? " (detached)" : ""}</dd>` : ""}
                <dt>File</dt><dd>${escapeHtml(metadata.sourceFileName)}</dd>
                <dt>Type</dt><dd>${escapeHtml(metadata.type)}</dd>
                <dt>Published</dt><dd><time datetime="${escapeHtml(metadata.createdAt)}" data-local-date>${escapeHtml(formatDate(metadata.createdAt))}</time></dd>
              </dl>
            </section>
            ${options.deletion ? renderDeleteAction(metadata, documentPath, options.inboxName ?? "Inbox", "viewer-menu__delete") : ""}
          </div>
        </details>
      </header>
      <div class="preview-frame">
        <iframe sandbox="allow-scripts" src="${contentPath}" title="${escapeHtml(metadata.title)}" data-document-frame></iframe>
      </div>
      <button class="toolbar-control show-frame" type="button" data-show-frame hidden>Show frame</button>
      ${renderCopyDialog(copyUrl)}
    </main>${options.deletion ? renderDeletionDialog(options.deletion.token, homePath) : ""}`,
    `Preview of ${metadata.title}`,
    basePath,
    options.appearance ?? "system",
    "document-page",
  );
}

function renderDocumentActions(metadata: DocumentMetadata, documentPath: string, inboxName: string): string {
  return `<details class="viewer-menu doc__actions" data-viewer-menu>
                  <summary class="toolbar-control" aria-label="${escapeHtml(`Options for ${metadata.title} in ${inboxName}`)}" title="Document options"><span aria-hidden="true">&#8942;</span></summary>
                  <div class="viewer-menu__panel doc__actions-panel">
                    ${renderDeleteAction(metadata, documentPath, inboxName, "doc__actions-delete")}
                  </div>
                </details>`;
}

function renderDeleteAction(metadata: DocumentMetadata, documentPath: string, inboxName: string, className: string): string {
  return `<button class="toolbar-control delete-action ${className}" type="button" data-delete-document data-delete-url="${escapeHtml(`/api${documentPath}`)}" data-document-path="${escapeHtml(documentPath)}" data-document-title="${escapeHtml(metadata.title)}" data-document-file="${escapeHtml(metadata.sourceFileName)}" data-inbox-name="${escapeHtml(inboxName)}" aria-label="${escapeHtml(`Delete ${metadata.title}`)}"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M3 6h18M9 6V4h6v2M5 6l1 14h12l1-14M10 10v6M14 10v6"/></svg><span>Delete</span></button>`;
}

function renderDeletionDialog(token: string, homePath: string): string {
  return `
<dialog class="delete-dialog" aria-labelledby="delete-dialog-title" aria-describedby="delete-dialog-description delete-dialog-copies" data-delete-dialog data-delete-token="${escapeHtml(token)}" data-home-path="${escapeHtml(homePath)}">
  <form data-delete-form>
    <h2 id="delete-dialog-title">Delete document?</h2>
    <p id="delete-dialog-description">This removes the document from this inbox. This action cannot be undone here. Deleting a synced original also deletes its authorized copies when they reconnect; deleting a received copy hides it only in this inbox.</p>
    <p id="delete-dialog-copies">Your original input file and separately exported or shared copies are kept. Managed storage may retain saved bytes.</p>
    <dl class="delete-dialog__details">
      <dt>Title</dt><dd data-delete-title></dd>
      <dt>File</dt><dd data-delete-file></dd>
      <dt>Inbox</dt><dd data-delete-inbox></dd>
    </dl>
    <p role="status" data-delete-progress hidden></p>
    <p class="delete-dialog__error" role="alert" data-delete-error hidden></p>
    <a class="delete-dialog__review" data-delete-review hidden>Check inbox</a>
    <div class="delete-dialog__actions">
      <button class="toolbar-control delete-dialog__cancel" type="button" data-delete-cancel autofocus>Cancel</button>
      <button class="toolbar-control delete-dialog__confirm" type="submit" data-delete-confirm>Delete document</button>
    </div>
  </form>
</dialog>`;
}

function renderCopyDialog(copyUrl: string): string {
  return `<dialog class="copy-dialog" data-copy-dialog data-copy-url="${escapeHtml(copyUrl)}" aria-labelledby="copy-title" aria-describedby="copy-saved-help">
        <div class="copy-dialog__header">
          <h2 id="copy-title">Copy content</h2>
          <button type="button" data-copy-close autofocus>Close</button>
        </div>
        <p class="copy-dialog__help" id="copy-saved-help">Text comes from the saved HTML. It may differ from the preview and excludes content added by scripts, edited form values, and visuals such as canvas charts. CSS-hidden text may be included.</p>
        <p class="copy-dialog__help">For selections in the preview, use the browser's own Ctrl+C or Command+C, context menu, or touch Copy.</p>
        <p class="copy-dialog__status" role="status" aria-live="polite" aria-atomic="true" data-copy-status></p>
        <button type="button" data-copy-retry hidden>Retry</button>
        <div class="copy-dialog__content" data-copy-content hidden>
          <label for="copy-format">Format</label>
          <select id="copy-format" data-copy-format>
            <option value="text">Document text</option>
            <option value="code">Code blocks</option>
          </select>
          <div class="copy-dialog__content" data-copy-code-controls hidden>
            <p class="copy-dialog__help">Code blocks include saved preformatted text, such as diagram source. Spacing is preserved.</p>
            <label for="copy-code-block">Code block</label>
            <select id="copy-code-block" data-copy-code-block></select>
          </div>
          <p class="copy-dialog__help" data-copy-empty hidden></p>
          <label for="copy-preview" data-copy-preview-label>Document text</label>
          <textarea id="copy-preview" data-copy-preview readonly wrap="soft" spellcheck="false" aria-describedby="copy-manual-help"></textarea>
          <div class="copy-dialog__actions">
            <button type="button" data-copy-all disabled>Copy all</button>
            <button type="button" data-copy-selection disabled>Copy selection</button>
            <button type="button" data-copy-code hidden disabled>Copy code block 1</button>
            <button type="button" data-copy-select-all disabled>Select all</button>
          </div>
          <p class="copy-dialog__help" id="copy-manual-help">To copy manually, select text here, then use Ctrl+C or Command+C, the context menu, or touch Copy.</p>
        </div>
      </dialog>`;
}

function renderInboxLinks(sources: HubInboxListing[], selected: string, query: string, paging: boolean): string {
  const renderLink = (name: string, label: string, count: number | undefined) => {
    const parameters = new URLSearchParams([...(name ? [["inbox", name]] : []), ...(query ? [["q", query]] : [])]);
    if (paging) parameters.set("page", "1");
    const search = parameters.size > 0 ? `?${parameters}` : "";

    return `<a class="inbox-link" href="${escapeHtml(`/${search}`)}"${name === selected ? ' aria-current="page"' : ""}><span class="inbox-link__name">${escapeHtml(label)}</span>${count === undefined ? "" : ` <span class="inbox-link__count">${count}</span>`}${name === selected ? PENCIL_LINE : ""}</a>`;
  };
  const total = sources.reduce((sum, source) => sum + source.documents.length, 0);

  return `<nav class="inbox-links" aria-label="Inboxes">
          ${renderLink("", "Everything", total)}
          ${sources.map((source) => renderLink(source.name, source.name, source.available ? source.documents.length : undefined)).join("\n          ")}
        </nav>`;
}

function renderAvailability(sources: HubInboxListing[]): string {
  const unavailable = sources.filter((source) => !source.available);
  if (unavailable.length === 0) {
    return "";
  }

  return `<p class="inbox-availability" role="status">Some inboxes are unavailable. Results are incomplete. Unavailable: ${unavailable.map((source) => escapeHtml(source.name)).join(", ")}.</p>\n      `;
}

// A separate icon file would push a 6,663-report snapshot over Cloudflare Pages' file limit.
const STATIC_ICON = `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" width="192" height="192">
  <rect width="16" height="16" rx="3" fill="#14191d"/>
  <path d="M3 3h10v10H3zM3 9h2.5L7 10.5h2L10.5 9H13" fill="none" stroke="#fafcfd" stroke-width="1.6" stroke-linejoin="round"/>
</svg>`)}`;

function page(
  title: string,
  body: string,
  description: string,
  basePath: string,
  appearance: Appearance,
  bodyClass: string,
): string {
  const icons = basePath
    ? `<link rel="icon" type="image/svg+xml" sizes="any" href="${STATIC_ICON}">`
    : `<link rel="icon" type="image/png" sizes="192x192" href="/assets/favicon.png">
<link rel="apple-touch-icon" href="/assets/favicon.png">`;

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<meta name="description" content="${escapeHtml(description)}">
<meta name="html-inbox-appearance" content="${appearance}">
${icons}
<script src="${basePath}/assets/viewer.js"></script>
<link rel="stylesheet" href="${basePath}/assets/viewer.css">
</head>
<body class="${bodyClass}">
<a class="skip-link" href="#main-content">Skip to content</a>
${body}
</body>
</html>`;
}

function renderBrand(homePath: string): string {
  return `<a class="brand" href="${homePath}" aria-label="HTML Inbox home">
    <span class="brand__mark" aria-hidden="true">
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none"><path d="M3 3.25h10v9.5H3zM3 9h2.65l1.1 1.5h2.5l1.1-1.5H13" stroke="currentColor" stroke-width="1.35" stroke-linejoin="round"/></svg>
    </span>
    <span class="brand__name">HTML Inbox</span>
  </a>`;
}

function renderUnreadSummary(paging: boolean): string {
  return `<p class="unread-summary" data-unread-summary hidden><span data-unread-count></span> <button class="text-button" type="button">Mark ${paging ? "page" : "all"} as seen</button></p>`;
}

function renderPreviewSizeControl(): string {
  return `<label class="preview-size" title="Preview size" data-preview-size-control hidden>
          <span class="visually-hidden">Preview size</span>
          <svg width="14" height="14" viewBox="0 0 14 14" fill="currentColor" aria-hidden="true"><path d="M0 1h14v2H0zM0 6h14v2H0zM0 11h14v2H0z"/></svg>
          <input type="range" min="0" max="3" step="1">
          <svg width="14" height="14" viewBox="0 0 14 14" fill="currentColor" aria-hidden="true"><path d="M0 0h14v14H0z"/></svg>
        </label>`;
}

function renderThemeSwitch(): string {
  return `<button class="theme-switch" type="button" role="switch" aria-checked="false" aria-label="Dark appearance" title="Dark appearance" data-theme-switch hidden>
          <span class="theme-switch__track" aria-hidden="true">
            <svg class="theme-switch__sun" width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><circle cx="7" cy="7" r="2.4" fill="currentColor"/><path d="M7 .9v1.4M7 11.7v1.4M.9 7h1.4M11.7 7h1.4M2.7 2.7l1 1M10.3 10.3l1 1M2.7 11.3l1-1M10.3 3.7l1-1"/></svg>
            <svg class="theme-switch__moon" width="14" height="14" viewBox="0 0 14 14" fill="currentColor"><path d="M11.9 8.9A5.6 5.6 0 0 1 5.1 2.1a5.6 5.6 0 1 0 6.8 6.8z"/></svg>
          </span>
        </button>`;
}

function renderAppearanceOptions(): string {
  const renderSwatch = (fill: string, shade = "") =>
    `<svg width="28" height="22" viewBox="0 0 28 22" aria-hidden="true"><path d="M.5.5h27v21H.5z" fill="${fill}" stroke="#505d66"/>${shade}</svg>`;
  const options = [
    ["system", "System", renderSwatch("#fff", '<path d="M27.5.5v21H.5z" fill="#22272b"/>')],
    ["light", "Light", renderSwatch("#fff")],
    ["dark", "Dark", renderSwatch("#22272b")],
  ];

  return `<fieldset class="choices">
    <legend>Appearance</legend>
    <div class="choices__options">
      ${options.map(([value, label, icon]) => `<label class="choice"><input type="radio" name="appearance" value="${value}" data-theme-option${value === "system" ? " checked" : ""}><span>${icon}${label}${PENCIL_RING}</span></label>`).join("\n      ")}
    </div>
  </fieldset>`;
}

function createDateFormatter(timeZone?: string): (value: string) => string {
  let formatter: Intl.DateTimeFormat | undefined;

  return (value) => {
    const date = new Date(value);

    if (Number.isNaN(date.valueOf())) {
      return value;
    }

    formatter ??= new Intl.DateTimeFormat("en", {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone,
    });

    return formatter.format(date);
  };
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
}

function getDocumentKey(metadata: DocumentMetadata, inboxName?: string): string {
  return inboxName ? `${inboxName}/${metadata.id}` : metadata.id;
}

function documentSearchFields(document: LibraryDocument): string[] {
  return [document.metadata.title, document.metadata.type, document.metadata.sourceFileName,
    ...(document.inboxName ? [document.inboxName] : []),
    ...(document.metadata.origin ? [document.metadata.origin.inboxId, document.metadata.origin.documentId, document.metadata.origin.detached ? "detached" : "imported"] : [])];
}
