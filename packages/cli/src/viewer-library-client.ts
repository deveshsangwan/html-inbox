// Turns the server-rendered document list into a contact sheet. Without this
// script the list stays complete, chronological and readable.
export function initializeLibraryView(): void {
  const root = document.documentElement;
  const sizeKey = "html-inbox-preview-size";
  const readKey = "html-inbox-read-documents";
  const openedListKey = "html-inbox-opened-list";
  const openedFromKey = "html-inbox-opened-from";
  const returnFromKey = "html-inbox-return-from";
  const leftFromKey = "html-inbox-left-from";
  const sizes = ["list", "small", "medium", "large"];
  const sizeLabels = ["List", "Small previews", "Medium previews", "Large previews"];
  const maximumLoadingPreviews = 4;
  const maximumLoadingLargePreviews = 2;
  const previewWidth = 960;
  const settlingTime = 500;

  const readStorage = (key: string) => {
    try {
      return window.localStorage.getItem(key);
    } catch {
      return null;
    }
  };

  const writeStorage = (key: string, value: string) => {
    try {
      window.localStorage.setItem(key, value);
    } catch {}
  };

  const readDocumentKeys = () => {
    try {
      const saved: unknown = JSON.parse(readStorage(readKey) ?? "null");

      return Array.isArray(saved) ? new Set(saved.filter((key) => typeof key === "string")) : undefined;
    } catch {
      return undefined;
    }
  };

  const savedSize = readStorage(sizeKey);
  let size = savedSize && sizes.includes(savedSize) ? savedSize : "medium";

  const applySize = () => {
    root.dataset.previewSize = size;
    root.classList.toggle("has-previews", size !== "list");
  };

  // Applied before the body is parsed so the list never flashes before the previews.
  applySize();

  const initialize = () => {
    const openDocument = document.querySelector<HTMLElement>("[data-open-document]")?.dataset.openDocument;

    if (openDocument) {
      const readKeys = readDocumentKeys();

      // Only a library listing starts the record. Starting it from one opened
      // document would mark everything else as new.
      if (readKeys) {
        writeStorage(readKey, JSON.stringify([...readKeys.add(openDocument)]));
      }

      initializeFilmstrip(openDocument);
      initializeBackLink(openDocument);

      return;
    }

    const list = document.querySelector<HTMLElement>(".document-list");
    const library = document.querySelector<HTMLElement>("[data-library-listing]");

    if (!library) {
      return;
    }

    const rows = list ? Array.from(list.querySelectorAll<HTMLElement>(".doc")) : [];
    initializeUnread(rows, library.dataset.libraryListing === "complete");

    if (!list) {
      return;
    }

    const { refresh, reveal } = initializeGroups(list, rows);
    initializePreviews(list);
    initializeSizeControl();
    rememberListOnOpen(list, rows);

    document.addEventListener("html-inbox:filter", refresh);
    window.addEventListener("pageshow", (event) => {
      // "Today" may have passed while the page was kept in memory.
      if (event.persisted) {
        refresh();
      }
    });
    refresh();
    restorePlace(rows, reveal);
  };

  function initializeUnread(rows: HTMLElement[], isComplete: boolean) {
    const listedKeys = rows.map((row) => row.dataset.documentKey ?? "");
    const saved = readDocumentKeys();
    const hasFamiliarDocument = saved?.size === 0 || listedKeys.some((key) => saved?.has(key));

    // On a first look, or in an unfamiliar library at the same address, every
    // document would be marked. Treat what is already there as seen.
    if (!saved || !hasFamiliarDocument) {
      if (isComplete) {
        writeStorage(readKey, JSON.stringify(listedKeys));
      }

      return;
    }

    if (isComplete) {
      writeStorage(readKey, JSON.stringify(listedKeys.filter((key) => saved.has(key))));
    }

    let unreadRows = rows.filter((row) => !saved.has(row.dataset.documentKey ?? ""));
    unreadRows.forEach((row) => {
      const label = document.createElement("span");
      label.className = "doc__new";
      label.textContent = "New";
      row.querySelector(".document-date")?.before(label);
      row.querySelector(".doc__preview")?.append(createMark());
      row.dataset.unread = "";
    });

    const summary = document.querySelector<HTMLElement>("[data-unread-summary]");
    const count = summary?.querySelector("[data-unread-count]");

    if (!summary || !count || unreadRows.length === 0) {
      return;
    }

    const refreshUnread = () => {
      const readKeys = readDocumentKeys();

      unreadRows = unreadRows.filter((row) => {
        const isUnread = !readKeys?.has(row.dataset.documentKey ?? "");

        if (!isUnread) {
          delete row.dataset.unread;
          row.querySelectorAll(".doc__new, .doc__mark").forEach((element) => element.remove());
        }

        return isUnread;
      });
      count.textContent = `${unreadRows.length} new`;
      summary.hidden = unreadRows.length === 0;
    };

    refreshUnread();
    summary.querySelector("button")?.addEventListener("click", () => {
      writeStorage(readKey, JSON.stringify([...new Set([...(readDocumentKeys() ?? []), ...listedKeys])]));
      refreshUnread();

      const visibleTitle = Array.from(document.querySelectorAll<HTMLElement>(".doc__title"))
        .find((title) => title.getClientRects().length > 0);
      const focusTarget = visibleTitle ?? document.querySelector<HTMLElement>("#document-search");
      focusTarget?.focus({ preventScroll: true });
    });
    window.addEventListener("pageshow", (event) => {
      // Going back can restore a listing from before a document was opened.
      if (event.persisted) {
        refreshUnread();
      }
    });
  }

  function createMark() {
    const namespace = "http://www.w3.org/2000/svg";
    const mark = document.createElementNS(namespace, "svg");
    mark.setAttribute("class", "doc__mark");
    mark.setAttribute("viewBox", "0 0 100 100");
    mark.setAttribute("preserveAspectRatio", "none");
    mark.setAttribute("aria-hidden", "true");

    const stroke = document.createElementNS(namespace, "path");
    stroke.setAttribute("vector-effect", "non-scaling-stroke");
    stroke.setAttribute("d", "M7 5C30 1 70 4 96 3C98 28 96 70 98 97C70 99 32 96 3 98C1 70 4 30 2 4C20 1 40 3 52 1");
    mark.append(stroke);

    return mark;
  }

  function initializeGroups(list: HTMLElement, rows: HTMLElement[]) {
    const search = document.querySelector<HTMLInputElement>("#document-search");
    const earlierRows = new Map<HTMLElement, HTMLElement[]>();
    const expandedRows = new Set<HTMLElement>();

    const foldRepeatedTitles = () => {
      const latestByTitle = new Map<string, HTMLElement>();

      rows.forEach((row) => {
        // In a hub the link also names the inbox, so equal titles stay apart.
        const title = row.querySelector(".doc__title")?.textContent ?? "";
        const latest = latestByTitle.get(title);

        if (!latest) {
          latestByTitle.set(title, row);
          return;
        }

        earlierRows.set(latest, [...(earlierRows.get(latest) ?? []), row]);
      });

      earlierRows.forEach((earlier, latest) => {
        const label = `${earlier.length} earlier`;
        const toggle = document.createElement("button");
        toggle.type = "button";
        toggle.className = "doc__earlier";
        toggle.textContent = label;
        toggle.setAttribute("aria-label", `${label} with the title ${latest.querySelector(".doc__title")?.textContent ?? ""}`);
        toggle.setAttribute("aria-expanded", "false");
        toggle.addEventListener("click", () => {
          if (!expandedRows.delete(latest)) {
            expandedRows.add(latest);
          }

          refresh();
        });

        latest.dataset.hasEarlier = "";
        latest.querySelector(".doc__meta")?.append(toggle);
        latest.after(...earlier);
        earlier.forEach((row) => {
          row.dataset.earlier = "";
        });
      });
    };

    const isSearching = () => Boolean(new URL(window.location.href).searchParams.get("q")?.trim());

    const refresh = () => {
      const hasQuery = isSearching();
      list.toggleAttribute("data-searching", hasQuery);

      if (!hasQuery) {
        earlierRows.forEach((earlier, latest) => {
          const isExpanded = expandedRows.has(latest);
          latest.querySelector(".doc__earlier")?.setAttribute("aria-expanded", String(isExpanded));
          earlier.forEach((row) => {
            row.hidden = !isExpanded;
          });
        });
      }

      // Search results can place an earlier document under another day.
      labelDays(hasQuery ? [] : rows.filter((row) => row.dataset.earlier === undefined));
    };

    const reveal = (row: HTMLElement) => {
      earlierRows.forEach((earlier, latest) => {
        if (earlier.includes(row)) {
          expandedRows.add(latest);
          refresh();
        }
      });
    };

    // A server-rendered search lists every match, so nothing needs folding.
    if (!search?.defaultValue) {
      foldRepeatedTitles();
    }

    return { refresh, reveal };
  }

  function labelDays(rows: HTMLElement[]) {
    document.querySelectorAll(".doc__day").forEach((label) => {
      label.parentElement?.classList.remove("doc--day-start");
      label.remove();
    });

    const now = new Date();
    const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1).toDateString();
    const withinYear = new Intl.DateTimeFormat(undefined, { weekday: "short", day: "numeric", month: "short" });
    const withYear = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric" });
    let previousDay = "";

    rows.forEach((row) => {
      const date = new Date(row.querySelector("time")?.dateTime ?? "");
      const day = date.toDateString();

      if (day === previousDay || Number.isNaN(date.valueOf())) {
        return;
      }

      previousDay = day;
      const label = document.createElement("h2");
      label.className = "doc__day";
      label.textContent = day === now.toDateString()
        ? "Today"
        : day === yesterday
          ? "Yesterday"
          : (date.getFullYear() === now.getFullYear() ? withinYear : withYear).format(date);
      row.classList.add("doc--day-start");
      row.prepend(label);
    });
  }

  function isLargePreview(preview: HTMLElement) {
    return Number(preview.dataset.previewBytes) >= 1024 * 1024;
  }

  function createRetention(unload: (preview: HTMLElement) => void) {
    const timers = new Map<HTMLElement, number>();
    const recent = new Set<HTMLElement>();
    const nearby = new IntersectionObserver((entries) => {
      for (const { target, isIntersecting } of entries) {
        if (target instanceof HTMLElement && !isIntersecting && recent.has(target)) {
          discard(target);
        }
      }
    }, { rootMargin: "200% 0px" });

    const release = (preview: HTMLElement) => {
      window.clearTimeout(timers.get(preview));
      timers.delete(preview);
      recent.delete(preview);
      nearby.unobserve(preview);
    };

    const discard = (preview: HTMLElement) => {
      release(preview);
      unload(preview);
    };

    const retain = (preview: HTMLElement) => {
      // Going back can briefly show the top before the reader's place is restored.
      timers.set(preview, window.setTimeout(() => {
        if (isLargePreview(preview)) {
          discard(preview);
          return;
        }

        // Reversing direction can reuse a few nearby frames without caching private HTML on disk.
        recent.add(preview);
        nearby.observe(preview);
        timers.set(preview, window.setTimeout(() => discard(preview), 15_000));

        const oldest = recent.values().next().value;

        if (recent.size > 6 && oldest) {
          discard(oldest);
        }
      }, 1000));
    };

    return { retain, release };
  }

  function initializePreviews(list: HTMLElement) {
    const previews = Array.from(list.querySelectorAll<HTMLElement>(".doc__preview"));
    const waiting = new Set<HTMLElement>();
    const loading = new Map<HTMLElement, HTMLIFrameElement>();
    let openingTimer: number | undefined;

    const send = (preview: HTMLElement, message: { theme?: string; position?: number }) => {
      // The sandbox gives previews an opaque origin.
      preview.querySelector("iframe")?.contentWindow?.postMessage({ type: "html-inbox:preview", ...message }, "*");
    };

    const loadNext = () => {
      if (openingTimer !== undefined || loading.size >= maximumLoadingPreviews || waiting.size === 0) {
        return;
      }

      // A jump can put several offscreen rows ahead of the visible cards in DOM order.
      // Read all positions before appending frames to avoid interleaving layout and writes.
      const candidates = Array.from(waiting, (preview) => {
        const { top, bottom } = preview.getBoundingClientRect();

        return { preview, distance: Math.max(0, top - window.innerHeight, -bottom) };
      });
      candidates.sort((a, b) => a.distance - b.distance);
      let largeCount = Array.from(loading.keys()).filter(isLargePreview).length;

      for (const { preview } of candidates) {
        if (loading.size >= maximumLoadingPreviews) {
          return;
        }

        // Leave room for small pages even when the whole first row is large.
        if (isLargePreview(preview)) {
          if (largeCount >= maximumLoadingLargePreviews) {
            continue;
          }

          largeCount++;
        }

        waiting.delete(preview);
        const frame = document.createElement("iframe");
        frame.setAttribute("sandbox", preview.dataset.skimmable === undefined ? "" : "allow-scripts");
        frame.tabIndex = -1;
        frame.inert = true;
        // Set the address before attaching so loading adds no history entry.
        frame.src = preview.dataset.previewSrc ?? "";
        frame.addEventListener("load", () => {
          if (loading.get(preview) !== frame) {
            return;
          }

          loading.delete(preview);
          preview.dataset.loaded = "";
          send(preview, { theme: root.dataset.theme });
          loadNext();
        }, { once: true });

        loading.set(preview, frame);
        preview.append(frame);
      }
    };

    const unload = (preview: HTMLElement) => {
      waiting.delete(preview);
      loading.delete(preview);
      preview.querySelector("iframe")?.remove();
      delete preview.dataset.loaded;
    };

    const retention = createRetention(unload);
    const visibility = new IntersectionObserver((entries) => {
      entries.forEach(({ target, isIntersecting }) => {
        if (!(target instanceof HTMLElement)) {
          return;
        }

        retention.release(target);

        if (isIntersecting) {
          if (!target.querySelector("iframe")) {
            waiting.add(target);
          }

          return;
        }

        waiting.delete(target);

        if (loading.has(target)) {
          unload(target);
        } else if (target.hasAttribute("data-loaded")) {
          retention.retain(target);
        }
      });
      loadNext();
    }, { rootMargin: "150% 0px" });
    previews.forEach((preview) => visibility.observe(preview));

    const resumeLoading = () => {
      window.clearTimeout(openingTimer);
      openingTimer = undefined;
      loadNext();
    };

    list.addEventListener("click", (event) => {
      const link = event.target instanceof Element ? event.target.closest(".doc__title") : null;

      if (!link || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
        return;
      }

      // Browsers keep a page in memory only when none of its frames are loading. The
      // timer covers a document that never opens.
      window.clearTimeout(openingTimer);
      openingTimer = window.setTimeout(resumeLoading, 5000);
      for (const preview of loading.keys()) {
        unload(preview);
        waiting.add(preview);
      }
    });
    window.addEventListener("pageshow", (event) => {
      if (event.persisted) {
        resumeLoading();
      }
    });

    new ResizeObserver(() => {
      const width = previews.find((preview) => preview.clientWidth > 0)?.clientWidth;

      if (width) {
        list.style.setProperty("--preview-scale", String(width / previewWidth));
      }
    }).observe(list);

    new MutationObserver(() => {
      previews.forEach((preview) => send(preview, { theme: root.dataset.theme }));
    }).observe(root, { attributes: true, attributeFilter: ["data-theme"] });

    initializeSkimming(list, (preview, position) => {
      preview.style.setProperty("--skim-position", String(position));
      send(preview, { position });
    });
  }

  function initializeSkimming(list: HTMLElement, skim: (preview: HTMLElement, position: number) => void) {
    let current: HTMLElement | undefined;

    const stop = () => {
      if (current) {
        delete current.dataset.skimming;
        skim(current, 0);
        current = undefined;
      }
    };

    list.addEventListener("pointermove", (event) => {
      const row = event.target instanceof Element ? event.target.closest(".doc") : null;
      const preview = row?.querySelector<HTMLElement>(".doc__preview[data-skimmable]");
      const bounds = preview?.getBoundingClientRect();
      const isOverPreview = bounds && event.clientY >= bounds.top && event.clientY <= bounds.bottom;

      if (event.pointerType === "touch" || !preview || !bounds || !isOverPreview) {
        stop();
        return;
      }

      if (current !== preview) {
        stop();
        current = preview;
        preview.dataset.skimming = "";
      }

      // Margins at both ends make the first and last screens easy to hold.
      const progress = (event.clientY - bounds.top) / bounds.height;
      skim(preview, Math.min(1, Math.max(0, (progress - 0.15) / 0.7)));
    });
    list.addEventListener("pointerleave", stop);
  }

  // The reader offers the documents around the one that was opened. Passing the
  // list along keeps its order, search and inbox without another library read.
  function rememberListOnOpen(list: HTMLElement, rows: HTMLElement[]) {
    list.addEventListener("click", (event) => {
      const link = event.target instanceof Element ? event.target.closest(".doc__title") : null;

      if (!link) {
        return;
      }

      const isSearch = list.hasAttribute("data-searching");
      const entries = rows
        .filter((row) => !isSearch || !row.hidden)
        .map((row) => {
          const preview = row.querySelector<HTMLElement>(".doc__preview")?.dataset;

          return {
            key: row.dataset.documentKey,
            title: row.querySelector(".doc__title")?.textContent,
            path: row.querySelector(".doc__title")?.getAttribute("href"),
            preview: preview?.previewSrc,
            previewBytes: preview?.previewBytes,
            canSkim: preview?.skimmable !== undefined,
            isEarlier: !isSearch && row.dataset.earlier !== undefined,
          };
        });

      const row = link.closest<HTMLElement>(".doc");
      const openedFrom = {
        path: `${window.location.pathname}${window.location.search}`,
        key: row?.dataset.documentKey,
        top: row?.getBoundingClientRect().top,
        historyKey: "navigation" in window ? window.navigation.currentEntry?.key : undefined,
      };

      try {
        window.sessionStorage.setItem(openedListKey, JSON.stringify(entries));
        window.sessionStorage.setItem(openedFromKey, JSON.stringify(openedFrom));
      } catch {}

      window.history.replaceState({ openedFrom }, "");
    });
  }

  function parseOpenedFrom(value: unknown) {
    if (typeof value !== "object" || value === null) {
      return;
    }

    const { path, key, top, historyKey } = Object.fromEntries(Object.entries(value));

    if (typeof path === "string" && typeof key === "string" && typeof top === "number" && Number.isFinite(top)) {
      return { path, key, top, historyKey: typeof historyKey === "string" ? historyKey : undefined };
    }
  }

  function readOpenedFrom() {
    try {
      return parseOpenedFrom(JSON.parse(window.sessionStorage.getItem(openedFromKey) ?? "null"));
    } catch {}
  }

  // Stepping back lets the browser show the library it kept in memory. Without a
  // step to take the link loads it again, so the search and the place in the list
  // have to be carried across.
  function initializeBackLink(openDocument: string) {
    const link = document.querySelector<HTMLAnchorElement>(".back-link");
    const openedFrom = readOpenedFrom();

    if (!link || !openedFrom || !readOpenedList().some((entry) => entry.key === openDocument)) {
      return;
    }

    const listUrl = new URL(openedFrom.path, window.location.origin);

    if (listUrl.origin === window.location.origin && listUrl.pathname === link.pathname) {
      link.href = `${listUrl.pathname}${listUrl.search}`;
    }

    link.addEventListener("click", (event) => {
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
        return;
      }

      try {
        window.sessionStorage.setItem(returnFromKey, openDocument);
      } catch {}

      if (stepBackTo(openedFrom.historyKey)) {
        event.preventDefault();
      }
    });
  }

  function stepBackTo(historyKey: string | undefined) {
    if (!historyKey || !("navigation" in window)) {
      return false;
    }

    const { navigation } = window;
    const target = navigation.entries().find((entry) => entry.key === historyKey);

    if (!target || !navigation.currentEntry || target.index >= navigation.currentEntry.index) {
      return false;
    }

    // Another navigation can interrupt this one, which is not an error here.
    const { committed, finished } = navigation.traverseTo(historyKey);
    committed?.catch(() => {});
    finished?.catch(() => {});

    return true;
  }

  // Going back can show the documents the library had when the reader left it,
  // from memory or from the browser's own copy.
  async function reloadIfChanged(rows: HTMLElement[], lastKey: string | null) {
    try {
      const response = await fetch(window.location.href, { cache: "no-store" });
      const latest = new DOMParser().parseFromString(await response.text(), "text/html");

      if (!response.ok || !latest.querySelector("[data-library-listing]")) {
        return;
      }

      const latestKeys = Array.from(latest.querySelectorAll<HTMLElement>(".doc"), (row) => row.dataset.documentKey);
      const shownKeys = new Set(rows.map((row) => row.dataset.documentKey));

      if (latestKeys.length !== shownKeys.size || latestKeys.some((key) => !shownKeys.has(key))) {
        rememberPlace(lastKey);
        // The reload can inherit manual restoration before fonts settle, with no row left to align.
        window.history.scrollRestoration = "auto";
        window.location.reload();
      }
    } catch {
      // The viewer may be out of reach. The list already on screen stays usable.
    }
  }

  function readHistoryPlace() {
    const state: unknown = window.history.state;

    return typeof state === "object" && state !== null && "openedFrom" in state
      ? parseOpenedFrom(state.openedFrom)
      : undefined;
  }

  // The reader can scroll on after coming back, so the place saved on opening a
  // document is not always the place the library was left at.
  function rememberLeaving(findRow: (key: string) => HTMLElement | undefined) {
    const place = readHistoryPlace();
    const row = place && findRow(place.key);

    try {
      if (row && row.getClientRects().length > 0) {
        window.sessionStorage.setItem(leftFromKey, JSON.stringify({ place, top: row.getBoundingClientRect().top }));
      } else {
        window.sessionStorage.removeItem(leftFromKey);
      }
    } catch {}
  }

  function readLeavingTop(historyPlace: { key: string }) {
    try {
      const saved: unknown = JSON.parse(window.sessionStorage.getItem(leftFromKey) ?? "null");

      if (typeof saved !== "object" || saved === null || !("place" in saved) || !("top" in saved)) {
        return;
      }

      const isSameVisit = JSON.stringify(parseOpenedFrom(saved.place)) === JSON.stringify(historyPlace);

      return isSameVisit && typeof saved.top === "number" ? saved.top : undefined;
    } catch {}
  }

  function rememberPlace(lastKey: string | null) {
    const place = readHistoryPlace();

    if (!place) {
      return;
    }

    try {
      window.sessionStorage.setItem(openedFromKey, JSON.stringify(place));
      window.sessionStorage.setItem(returnFromKey, lastKey ?? place.key);
    } catch {}
  }

  function restorePlace(rows: HTMLElement[], reveal: (row: HTMLElement) => void) {
    const findRow = (key: string) => rows.find((row) => row.dataset.documentKey === key);

    const showRow = (openedFrom: { key: string; top: number }, lastKey = openedFrom.key) => {
      const openedRow = findRow(openedFrom.key);
      // The strip can lead to a document that was further along the list.
      const lastRow = lastKey === openedFrom.key ? undefined : findRow(lastKey);
      [openedRow, lastRow].forEach((row) => row && reveal(row));

      const align = () => {
        if (openedRow) {
          window.scrollBy(0, openedRow.getBoundingClientRect().top - openedFrom.top);
        }

        lastRow?.scrollIntoView({ block: "nearest" });
      };

      let alignedAt = 0;
      const hold = () => {
        align();
        alignedAt = window.scrollY;
      };

      hold();

      // The stylesheet can still be on its way, titles can wrap differently once the
      // typeface arrives, and browsers apply an offset of their own. Only the
      // reader's input or a settled page ends the correction.
      const input = new AbortController();
      const inputTypes = ["pointerdown", "touchstart", "wheel", "keydown"];
      inputTypes.forEach((type) => {
        window.addEventListener(type, () => input.abort(), { passive: true, signal: input.signal });
      });
      window.addEventListener("scroll", () => {
        if (Math.abs(window.scrollY - alignedAt) >= 1) {
          hold();
        }
      }, { signal: input.signal });
      const layout = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(hold);
      layout?.observe(document.body);
      input.signal.addEventListener("abort", () => layout?.disconnect());
      const loaded = new Promise<void>((resolve) => {
        if (document.readyState === "complete") {
          resolve();
        } else {
          window.addEventListener("load", () => resolve(), { once: true });
        }
      });
      void loaded.then(() => document.fonts.ready).then(() => {
        if (!input.signal.aborted) {
          hold();
          window.setTimeout(() => input.abort(), settlingTime);
        }

        // Sooner, and the browser still applies its own offset for this load.
        window.requestAnimationFrame(() => {
          window.history.scrollRestoration = "auto";
        });
      });
    };

    const takeReturnedFrom = () => {
      try {
        const returnedFrom = window.sessionStorage.getItem(returnFromKey);
        window.sessionStorage.removeItem(returnFromKey);

        return returnedFrom;
      } catch {
        return null;
      }
    };

    window.addEventListener("pageshow", (event) => {
      if (!event.persisted) {
        return;
      }

      const lastKey = takeReturnedFrom();
      const lastRow = lastKey && lastKey !== readOpenedFrom()?.key ? findRow(lastKey) : undefined;

      if (lastRow) {
        reveal(lastRow);
        lastRow.scrollIntoView({ block: "nearest" });
      }

      void reloadIfChanged(rows, lastKey);
    });

    window.addEventListener("pagehide", () => rememberLeaving(findRow));

    const returnedFrom = takeReturnedFrom();
    const openedFrom = readOpenedFrom();
    const [navigation] = window.performance.getEntriesByType("navigation");
    const isHistoryNavigation = navigation instanceof PerformanceNavigationTiming && navigation.type === "back_forward";

    if (isHistoryNavigation) {
      void reloadIfChanged(rows, returnedFrom);
    }

    if (returnedFrom && openedFrom && (findRow(openedFrom.key) || findRow(returnedFrom))) {
      // The browser's own offset is wrong once documents were added above.
      window.history.scrollRestoration = "manual";
      showRow(openedFrom, returnedFrom);

      return;
    }

    const historyPlace = readHistoryPlace();

    if (!isHistoryNavigation || !historyPlace) {
      return;
    }

    const openedRow = findRow(historyPlace.key);
    const leavingTop = readLeavingTop(historyPlace);

    if (openedRow && leavingTop !== undefined) {
      window.history.scrollRestoration = "manual";
      showRow({ ...historyPlace, top: leavingTop });

      return;
    }

    if (openedRow) {
      reveal(openedRow);
    }

    // Browsers restore the position themselves. This covers one that reloads the
    // uncached list and leaves it at the top.
    window.addEventListener("load", () => window.requestAnimationFrame(() => {
      if (window.scrollY === 0) {
        showRow(historyPlace);
      }
    }), { once: true });
  }

  function readOpenedList() {
    try {
      const saved: unknown = JSON.parse(window.sessionStorage.getItem(openedListKey) ?? "[]");

      return Array.isArray(saved) ? saved.filter(isListEntry) : [];
    } catch {
      return [];
    }
  }

  function isListEntry(value: unknown): value is {
    key: string;
    title: string;
    path: string;
    preview: string;
    previewBytes?: string;
    canSkim: boolean;
    isEarlier: boolean;
  } {
    if (typeof value !== "object" || value === null) {
      return false;
    }

    const entry = new Map(Object.entries(value));
    const hasLocalPaths = ["path", "preview"].every((name) => /^\/(?!\/)/.test(String(entry.get(name))));

    const hasValidSize = !entry.has("previewBytes") || typeof entry.get("previewBytes") === "string";

    return hasLocalPaths && hasValidSize && typeof entry.get("key") === "string" && typeof entry.get("title") === "string";
  }

  function initializeFilmstrip(openDocument: string) {
    const maximumOnEachSide = 12;
    const openedList = readOpenedList();
    const openedTitle = openedList.find((entry) => entry.key === openDocument)?.title;
    const entries = openedList.filter((entry) => !entry.isEarlier || entry.title === openedTitle);
    const index = entries.findIndex((entry) => entry.key === openDocument);

    if (index < 0 || entries.length < 2) {
      return;
    }

    const strip = document.createElement("nav");
    strip.className = "filmstrip";
    strip.setAttribute("aria-label", "Nearby documents");

    const createNeighbour = (label: string, entry: (typeof entries)[number] | undefined) => {
      const element = document.createElement(entry ? "a" : "span");
      element.className = "filmstrip__neighbour";

      if (entry && element instanceof HTMLAnchorElement) {
        const direction = document.createElement("span");
        const title = document.createElement("strong");
        direction.textContent = label;
        title.textContent = entry.title;
        element.href = entry.path;
        element.append(direction, " ", title);
      }

      return element;
    };

    const frames = document.createElement("div");
    frames.className = "filmstrip__frames";
    entries.slice(Math.max(0, index - maximumOnEachSide), index + maximumOnEachSide + 1).forEach((entry) => {
      const link = document.createElement("a");
      const preview = document.createElement("span");
      link.href = entry.path;
      link.title = entry.title;
      link.setAttribute("aria-label", entry.title);
      preview.className = "doc__preview";
      preview.dataset.previewSrc = entry.preview;

      if (entry.previewBytes !== undefined) {
        preview.dataset.previewBytes = entry.previewBytes;
      }

      if (entry.canSkim) {
        preview.dataset.skimmable = "";
      }

      if (entry.key === openDocument) {
        link.setAttribute("aria-current", "page");
      }

      link.append(preview);
      frames.append(link);
    });

    strip.append(createNeighbour("Previous", entries[index - 1]), frames, createNeighbour("Next", entries[index + 1]));
    document.querySelector(".preview-frame")?.after(strip);

    const current = frames.querySelector<HTMLElement>("[aria-current]");

    if (current) {
      frames.scrollLeft = current.offsetLeft - frames.offsetLeft - (frames.clientWidth - current.clientWidth) / 2;
    }

    initializePreviews(frames);
  }

  function initializeSizeControl() {
    const control = document.querySelector<HTMLElement>("[data-preview-size-control]");
    const input = control?.querySelector("input");

    if (!control || !input) {
      return;
    }

    const describe = () => input.setAttribute("aria-valuetext", sizeLabels[input.valueAsNumber]);
    input.value = String(sizes.indexOf(size));
    describe();
    control.hidden = false;

    input.addEventListener("input", () => {
      size = sizes[input.valueAsNumber];
      applySize();
      describe();
      writeStorage(sizeKey, size);
    });
  }

  document.addEventListener("DOMContentLoaded", initialize, { once: true });
}
