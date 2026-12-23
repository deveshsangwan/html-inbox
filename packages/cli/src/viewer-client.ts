export function initializeViewer(): void {
  const root = document.documentElement;
  const storageKey = "html-inbox-theme";
  const media = window.matchMedia("(prefers-color-scheme: dark)");
  const modes = new Set(["system", "light", "dark"]);

  const configuredMode = document
    .querySelector('meta[name="html-inbox-appearance"]')
    ?.getAttribute("content");
  const defaultMode =
    configuredMode && modes.has(configuredMode) ? configuredMode : "system";

  const readMode = () => {
    try {
      const saved = window.localStorage.getItem(storageKey);

      return saved && modes.has(saved) ? saved : defaultMode;
    } catch {
      return defaultMode;
    }
  };

  const notifyDocument = () => {
    const frame = document.querySelector("[data-document-frame]");

    if (frame instanceof HTMLIFrameElement) {
      // The sandbox intentionally gives documents an opaque origin.
      frame.contentWindow?.postMessage(
        { type: "html-inbox:appearance", theme: root.dataset.theme },
        "*",
      );
    }
  };

  const readDeviceTheme = () => media.matches ? "dark" : "light";

  const applyMode = (mode: string) => {
    const resolved = mode === "system" ? readDeviceTheme() : mode;
    root.dataset.theme = resolved;
    root.style.colorScheme = resolved;

    document
      .querySelectorAll<HTMLInputElement>("[data-theme-option]")
      .forEach((option) => {
        option.checked = option.value === mode;
      });
    document
      .querySelector("[data-theme-switch]")
      ?.setAttribute("aria-checked", String(resolved === "dark"));
    notifyDocument();
  };

  let mode = readMode();
  applyMode(mode);

  const chooseMode = (chosen: string) => {
    mode = chosen;

    try {
      window.localStorage.setItem(storageKey, mode);
    } catch {}

    applyMode(mode);
  };

  const initialize = () => {
    document
      .querySelectorAll<HTMLInputElement>("[data-theme-option]")
      .forEach((option) => {
        option.checked = option.value === mode;
        option.addEventListener("change", () => {
          if (option.checked && modes.has(option.value)) {
            chooseMode(option.value);
          }
        });
      });

    const themeSwitch = document.querySelector<HTMLButtonElement>("[data-theme-switch]");

    if (themeSwitch) {
      themeSwitch.setAttribute("aria-checked", String(root.dataset.theme === "dark"));
      themeSwitch.hidden = false;
      themeSwitch.addEventListener("click", () => {
        const theme = root.dataset.theme === "dark" ? "light" : "dark";

        // Two positions cannot show System, so the one that matches the device follows it.
        chooseMode(theme === readDeviceTheme() ? "system" : theme);
      });
    }

    const frame = document.querySelector("[data-document-frame]");

    if (frame instanceof HTMLIFrameElement) {
      frame.addEventListener("load", notifyDocument);
      notifyDocument();
    }

    const hideFrame = document.querySelector("[data-hide-frame]");
    const showFrame = document.querySelector("[data-show-frame]");

    if (
      hideFrame instanceof HTMLButtonElement &&
      showFrame instanceof HTMLButtonElement
    ) {
      hideFrame.addEventListener("click", () => {
        document
          .querySelectorAll<HTMLDetailsElement>("[data-viewer-menu]")
          .forEach((menu) => {
            menu.open = false;
          });

        document.body.dataset.frameHidden = "";
        showFrame.hidden = false;
        showFrame.focus({ preventScroll: true });
      });

      showFrame.addEventListener("click", () => {
        delete document.body.dataset.frameHidden;
        showFrame.hidden = true;
        hideFrame.focus({ preventScroll: true });
      });
    }

    const menus = Array.from(
      document.querySelectorAll<HTMLDetailsElement>("[data-viewer-menu]"),
    );

    if (frame instanceof HTMLIFrameElement) {
      window.addEventListener("blur", () => {
        // The sandbox prevents document clicks from reaching the viewer.
        // Wait for focus to settle before identifying a click inside the frame.
        window.setTimeout(() => {
          if (document.activeElement !== frame) {
            return;
          }

          menus.forEach((menu) => {
            menu.open = false;
          });
        }, 0);
      });
    }

    const closeOutsideMenus = (event: Event) => {
      const target = event.target;

      if (!(target instanceof Node)) {
        return;
      }

      menus.forEach((menu) => {
        if (menu.open && !menu.contains(target)) {
          menu.open = false;
        }
      });
    };

    document.addEventListener("click", closeOutsideMenus);

    document.addEventListener("keydown", (event) => {
      if (event.key !== "Escape" || document.querySelector("[data-copy-dialog][open]")) {
        return;
      }

      menus.forEach((menu) => {
        if (!menu.open) {
          return;
        }

        menu.open = false;
        menu.querySelector("summary")?.focus();
      });
    });

    const dateFormatter = new Intl.DateTimeFormat(undefined, {
      dateStyle: "medium",
      timeStyle: "short",
    });
    document
      .querySelectorAll<HTMLTimeElement>("time[data-local-date]")
      .forEach((element) => {
        const date = new Date(element.dateTime);
        if (!Number.isNaN(date.valueOf())) {
          element.textContent = dateFormatter.format(date);
        }
      });

    const input = document.querySelector<HTMLInputElement>("#document-search");

    if (!input?.form) {
      return;
    }

    document.addEventListener("focusin", closeOutsideMenus);
    initializeLibrary(input, input.form);
  };

  function initializeLibrary(input: HTMLInputElement, searchForm: HTMLFormElement) {
    const libraryBar = document.querySelector(".library__bar");
    const inboxLinks = libraryBar?.querySelector<HTMLElement>(".inbox-links");
    const currentInbox = inboxLinks?.querySelector<HTMLElement>("[aria-current]");

    if (inboxLinks && currentInbox) {
      inboxLinks.scrollLeft = currentInbox.offsetLeft - inboxLinks.offsetLeft - (inboxLinks.clientWidth - currentInbox.clientWidth) / 2;
    }

    // Losing focus closes an empty search and moves the page, so a press keeps the
    // focus until its click has landed.
    const isEmptySearchOpen = () => document.activeElement === input && !input.value;

    document.addEventListener("mousedown", (event) => {
      if (isEmptySearchOpen() && !(event.target instanceof HTMLInputElement)) {
        event.preventDefault();
      }
    });
    document.addEventListener("click", (event) => {
      if (!isEmptySearchOpen() || !(event.target instanceof Element) || event.target instanceof HTMLInputElement) {
        return;
      }

      const control = event.target.closest<HTMLElement>("a, button, summary");

      if (control) {
        control.focus({ preventScroll: true });
      } else {
        input.blur();
      }
    });

    if (libraryBar && typeof ResizeObserver !== "undefined") {
      new ResizeObserver(() => {
        const padding = libraryBar.getBoundingClientRect().height + 12;
        root.style.setProperty("--library-bar-height", `${padding}px`);
      }).observe(libraryBar);
    }

    const publishCommand = document.querySelector<HTMLTextAreaElement>(".publish-command");

    if (publishCommand) {
      publishCommand.addEventListener("mousedown", (event) => {
        // A click inside an existing selection otherwise collapses it on mouseup.
        if (event.button === 0) {
          event.preventDefault();
        }
      });
      publishCommand.addEventListener("focus", () => publishCommand.select());
      publishCommand.addEventListener("keyup", (event) => {
        // WebKit collapses the selection after focus during Tab navigation.
        if (event.key === "Tab" && publishCommand.selectionStart === publishCommand.selectionEnd) {
          publishCommand.select();
        }
      });
      publishCommand.addEventListener("click", () => {
        publishCommand.focus({ preventScroll: true });
        publishCommand.select();
      });
    }

    initializeKeyboardNavigation(input);
    initializeSearch(input, searchForm, publishCommand);
  }

  function initializeKeyboardNavigation(input: HTMLInputElement) {
    input.setAttribute("aria-keyshortcuts", "/");

    document.addEventListener("keydown", (event) => {
      if (event.defaultPrevented || event.isComposing || event.ctrlKey || event.metaKey || event.altKey) {
        return;
      }

      const target = event.target;

      if (event.key === "/") {
        if (
          !(target instanceof HTMLElement) || target.isContentEditable ||
          target.matches("input, textarea, select") || document.querySelector("dialog[open]")
        ) {
          return;
        }

        event.preventDefault();
        input.focus();
        input.select();

        return;
      }

      if (event.shiftKey || (event.key !== "ArrowDown" && event.key !== "ArrowUp")) {
        return;
      }

      if (target === input && event.key === "ArrowUp") {
        return;
      }

      if (target !== input && !(target instanceof HTMLAnchorElement && target.matches(".doc__title"))) {
        return;
      }

      const links = Array.from(document.querySelectorAll<HTMLAnchorElement>(".doc:not([hidden]) > .doc__title"));

      if (links.length === 0) {
        return;
      }

      const index = target instanceof HTMLAnchorElement ? links.indexOf(target) : -1;
      const next = event.key === "ArrowDown" ? links[index + 1] : links[index - 1] ?? input;

      if (!next) {
        return;
      }

      event.preventDefault();
      next.focus();
    });
  }

  function initializeSearch(
    input: HTMLInputElement,
    searchForm: HTMLFormElement,
    publishCommand: HTMLTextAreaElement | null,
  ) {
    const isStatic = searchForm.hasAttribute("data-client-search");

    input.addEventListener("keydown", (event) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) {
        return;
      }

      if (!input.value && !input.defaultValue) {
        input.blur();

        return;
      }

      event.preventDefault();
      input.value = "";
      input.dispatchEvent(new Event("input", { bubbles: true }));

      if (!isStatic && input.defaultValue) {
        // Use the same inbox and focus destination as the visible Clear link.
        searchForm.querySelector<HTMLAnchorElement>(".search__clear")?.click();
      }
    });

    if (!isStatic) {
      const inboxLinks = document.querySelectorAll<HTMLAnchorElement>(".inbox-link");
      const carryQuery = () => {
        inboxLinks.forEach((link) => {
          const url = new URL(link.href);
          const query = input.value.trim();

          if (query) {
            url.searchParams.set("q", query);
          } else {
            url.searchParams.delete("q");
          }

          link.href = url.href;
        });
      };
      input.addEventListener("input", carryQuery);
      window.addEventListener("pageshow", (event) => {
        // A cached form can still contain the search that led to the next page.
        if (event.persisted) {
          searchForm.reset();
          carryQuery();
        }
      });
    } else {
      const publishState = publishCommand?.closest<HTMLElement>(".empty-state");
      const rows = Array.from(
        document.querySelectorAll<HTMLElement>("[data-search-text]"),
      );
      const count = document.querySelector("[data-document-count]");
      const empty = document.querySelector<HTMLElement>("[data-client-empty]");
      const clear = searchForm.querySelector<HTMLElement>(
        "[data-search-clear]",
      );
      const emptyQuery = document.querySelector("[data-client-empty-query]");
      const emptyClear = document.querySelector("[data-empty-clear]");
      const submit = searchForm.querySelector<HTMLElement>(
        "[data-search-submit]",
      );
      const total = rows.length;
      if (submit) submit.hidden = true;

      const applySearch = (value: string) => {
        const query = value.trim().slice(0, 200).toLowerCase();
        let visible = 0;
        rows.forEach((row) => {
          const matches =
            !query || (row.dataset.searchText || "").includes(query);
          row.hidden = !matches;
          if (matches) visible += 1;
        });
        if (count) {
          count.textContent = query
            ? visible + " of " + total + " documents"
            : total + (total === 1 ? " document" : " documents");
          count.toggleAttribute("data-total", !query);
        }
        if (publishState) publishState.hidden = Boolean(query);
        if (empty) empty.hidden = !query || visible > 0;
        if (emptyQuery) emptyQuery.textContent = value.trim().slice(0, 200);
        if (clear) clear.hidden = !query;
        document.dispatchEvent(new CustomEvent("html-inbox:filter"));
      };

      const restoreSearch = () => {
        input.value = new URL(window.location.href).searchParams.get("q") ?? "";
        applySearch(input.value);
      };

      restoreSearch();
      window.addEventListener("popstate", restoreSearch);
      window.addEventListener("pageshow", (event) => {
        if (event.persisted) {
          restoreSearch();
        }
      });

      const commit = (value: string) => {
        const url = new URL(window.location.href);
        const query = value.trim().slice(0, 200);
        if (query) url.searchParams.set("q", query);
        else url.searchParams.delete("q");
        window.history.replaceState(null, "", url);
        applySearch(value);
        window.scrollTo(0, 0);
      };

      searchForm.addEventListener("submit", (event) => {
        event.preventDefault();
        commit(input.value);
      });
      input.addEventListener("input", () => commit(input.value));

      const clearSearch = (event: Event) => {
        event.preventDefault();
        input.value = "";
        input.focus();
        commit("");
      };

      clear?.addEventListener("click", clearSearch);
      emptyClear?.addEventListener("click", clearSearch);
    }
  }

  media.addEventListener("change", () => {
    if (mode === "system") applyMode(mode);
  });

  const refreshMode = () => {
    mode = readMode();
    applyMode(mode);
  };

  window.addEventListener("storage", (event) => {
    if (event.key === storageKey || event.key === null) {
      refreshMode();
    }
  });
  window.addEventListener("pageshow", (event) => {
    // A page kept in memory hears nothing about changes made on the next one.
    if (event.persisted) {
      refreshMode();
    }
  });

  document.addEventListener("DOMContentLoaded", initialize, { once: true });
}
