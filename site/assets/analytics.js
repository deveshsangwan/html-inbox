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

  function isOptedOut() {
    const signals = [navigator.doNotTrack, window.doNotTrack, navigator.msDoNotTrack];

    if (navigator.globalPrivacyControl || signals.some(value => /^(1|yes)$/i.test(value))) {
      return true;
    }

    try {
      return (
        localStorage.getItem(storageKey) === "decline" ||
        window["ga-disable-" + measurementId] === true ||
        window._gaUserPrefs?.ioo?.() ||
        window.external?._gaUserPrefs === "oo" ||
        document.documentElement.hasAttribute("data-google-analytics-opt-out") ||
        Boolean(document.getElementById("__gaOptOutExtension"))
      );
    } catch {
      // A saved decline may be inaccessible.
      return true;
    }
  }

  async function shouldSkipForAmpToken() {
    try {
      // The tag checks AMP_TOKEN for an opt-out. Skip any token without reading
      // unrelated cookies or passing cookie data into the opaque frame.
      const token = await window.cookieStore.get("AMP_TOKEN");

      return token !== null;
    } catch {
      return true;
    }
  }

  const disclosure = document.createElement("p");
  disclosure.className = "analytics-disclosure shell";
  disclosure.innerHTML = `
    We use Google Analytics to measure public pageviews without analytics cookies.
    Google receives the page path, IP address and browser information.
    We honor Global Privacy Control and Do Not Track.
    <a href="https://policies.google.com/technologies/partner-sites" rel="noreferrer">How Google uses data</a>`;
  document.querySelector(".site-footer").append(disclosure);

  if (isOptedOut()) {
    return;
  }

  const frame = document.createElement("iframe");

  function checkOptOut() {
    if (isOptedOut()) {
      frame.remove();
    }
  }

  window.addEventListener("storage", event => {
    if (event.key === storageKey) {
      checkOptOut();
    }
  });
  window.addEventListener("pageshow", checkOptOut);

  // The tag cannot read the parent URL, DOM, cookies or local storage.
  frame.hidden = true;
  frame.sandbox = "allow-scripts";
  frame.setAttribute("credentialless", "");
  frame.referrerPolicy = "no-referrer";
  frame.src = "/html-inbox/assets/pageview.html";
  frame.addEventListener("load", async () => {
    if (await shouldSkipForAmpToken() || !frame.isConnected || isOptedOut()) {
      frame.remove();

      return;
    }

    // A sandboxed frame has an opaque origin. Only send public build metadata.
    frame.contentWindow.postMessage({ measurementId, path: new URL(canonical).pathname }, "*");
  }, { once: true });
  document.body.append(frame);
})();
