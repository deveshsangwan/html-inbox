(() => {
  const measurementId = document.currentScript.dataset.measurementId;
  const canonical = document.querySelector('link[rel="canonical"]').href;
  const page = location.origin + location.pathname;
  const storageKey = "html-inbox-site-analytics";

  if (
    window !== window.top ||
    !measurementId ||
    !page.startsWith("https://deveshsangwan.github.io/html-inbox/") ||
    page.replace(/\/index\.html$/, "/") !== canonical.replace(/\/index\.html$/, "/")
  ) {
    return;
  }

  function readChoice() {
    try {
      return localStorage.getItem(storageKey);
    } catch {
      return "decline";
    }
  }

  let frame;
  let hasStarted = false;

  function startPageview() {
    if (hasStarted) {
      return;
    }

    hasStarted = true;
    frame = document.createElement("iframe");
    frame.hidden = true;
    frame.referrerPolicy = "no-referrer";
    frame.src = "/html-inbox/assets/pageview.html";
    frame.dataset.measurementId = measurementId;
    frame.dataset.pageLocation = canonical;
    frame.dataset.pageTitle = document.title;
    document.body.append(frame);
  }

  function stopAnalytics() {
    frame.contentWindow[`ga-disable-${measurementId}`] = true;
    frame.remove();
    frame = undefined;

    for (const cookie of document.cookie.split("; ")) {
      const name = cookie.split("=")[0];

      if (name.startsWith("html_inbox_site_")) {
        document.cookie = `${name}=; Max-Age=0; Path=/html-inbox/`;
      }
    }
  }

  const notice = document.createElement("aside");
  notice.className = "analytics-choice shell";
  notice.setAttribute("aria-label", "Site analytics");
  notice.innerHTML = `
    <p>May we count visits to this site and its docs with Google Analytics?
      We use session cookies and send Google the page title and path without query strings or fragments.
      No ads or inbox tracking. Your browser remembers your choice. Change it in the footer.
      <a href="https://policies.google.com/technologies/partner-sites" rel="noreferrer">How Google uses data</a></p>
    <button type="button" value="allow">Allow</button>
    <button type="button" value="decline">Decline</button>`;
  document.querySelector(".site-header").after(notice);

  const settings = document.createElement("button");
  settings.type = "button";
  settings.className = "analytics-settings";
  document.querySelector(".site-footer nav").append(settings);

  function applyChoice(choice) {
    notice.hidden = choice === "allow" || choice === "decline";
    settings.textContent = choice === "allow" ? "Analytics settings (on)" : "Analytics settings (off)";

    if (choice === "allow") {
      startPageview();
    } else if (frame) {
      stopAnalytics();
    }
  }

  settings.addEventListener("click", () => {
    settings.closest("footer").append(notice);
    notice.hidden = false;
    notice.querySelector("button").focus();
  });

  for (const button of notice.querySelectorAll("button")) {
    button.addEventListener("click", () => {
      try {
        localStorage.setItem(storageKey, button.value);
      } catch {
        applyChoice("decline");
        return;
      }

      applyChoice(button.value);
    });
  }

  window.addEventListener("storage", event => {
    if (event.key === storageKey || event.key === null) {
      applyChoice(readChoice());
    }
  });
  window.addEventListener("pageshow", event => {
    if (event.persisted) {
      applyChoice(readChoice());
    }
  });

  applyChoice(readChoice());
})();
