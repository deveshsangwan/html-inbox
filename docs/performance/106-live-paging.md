# Live library pages and search

Append `?page=1` to the live viewer or hub URL to browse in pages. The plain root URL and static exports keep the complete listing. Nothing changes in storage, the CLI or the sync protocol.

- `/?page=1` displays up to 50 title groups in the existing list order. Groups are exact titles within an inbox. The first document represents its group. The header counts documents, including older copies.
- **Earlier** links open the entire title group, including its newest copy, 50 documents at a time. The link identifies a document in that inbox. If it disappears, **All titles** leads back to the current listing.
- `/?page=1&inbox=work&q=report` searches all available documents in the selected hub inbox. Leave out `inbox` to search all mounted inboxes. The warning and counts retain the existing availability rules. Search checks older copies too. The results display up to 50 individual matches per page.
- Search uses the same trimmed, 200-character query and lowercase substring comparison as the full live listing. It joins title, type, source filename, hub inbox name and, where present, origin inbox ID, origin document ID and imported or detached status with spaces. Matches can cross field boundaries. Search does not read document bodies or maintain an index.
- Search submissions, clearing the query and switching inboxes start on page one. Use **Previous** and **Next** to move between pages. These controls, the title groups, and the reader's return link work without JavaScript. Each request uses the current listing. Publishing or deleting between requests can move items across page boundaries. Page numbers past the end show the last page. A malformed page number selects the first page.
- With JavaScript, the reader filmstrip can step through the current page and up to 12 neighbors beyond either edge. Beyond that window return to the list to change pages. Pages are partial listings for unread tracking. They neither establish nor prune the complete list's initial read history. **Mark page as seen** applies only to the documents displayed. Reader links carry the page context. Preview, content, copy and deletion paths stay unchanged.

## Scope and verification

This bounds document rows and nearby reader metadata in the response. The server still enumerates all metadata for each request, sorts hub entries and scans the selected entries for matches or groups. The page number does not provide snapshot consistency. There is no claim of bounded backing-store work or measured latency improvement.

`packages/cli/src/viewer-paging.test.ts` exercises the live viewer and hub over HTTP, including canonical reader links without client-side help. The renderer cases cover a title repeated across three pages, cross-field matches in an older copy, source unavailability, last-page changes and full static output. A Chromium test opens page two, returns from a reader, then finds an off-page result through search. Deletion focus and large-library timing need separate qualification.
