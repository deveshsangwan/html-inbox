# Public site analytics

The Pages build can count opted-in visits to the [landing page](https://deveshsangwan.github.io/html-inbox/) and individual guides. Views measure interest in public pages. Neither pageviews nor npm downloads establish how many people use HTML Inbox.

## Configure the existing stream

1. In Google Analytics, select the HTML Inbox property. Under **Admin → Data streams → Web**, select the stream for this site and copy its [measurement ID](https://support.google.com/analytics/answer/12270356) (the value beginning with `G-`).
2. Check that the Google tag has only the intended Analytics destination and no advertising destinations. Leave optional [Enhanced Measurement](https://support.google.com/analytics/answer/9216061) events and browser history tracking off for this site. The tag already sends a [pageview on load](https://developers.google.com/analytics/devguides/collection/ga4/views).
3. Set `GA4_MEASUREMENT_ID` as a GitHub Actions variable on the `github-pages` environment or repository. This value is public. The next Pages build from `main` uses it. Remove the variable and rebuild to disable tracking.

Without a value, the build includes no tag or consent prompt. The build rejects malformed IDs. Local source files and preview origins stay inactive.

## What visitors control

No Google request is made until a visitor chooses **Allow**. The browser saves the decision in local storage. **Analytics settings** in the footer lets visitors change it. Declining stops collection across open tabs and removes the site's analytics cookies.

The Google tag runs in a separate, empty frame with no referrer. It receives the canonical page URL and title, uses session cookies scoped to `/html-inbox/`, and disables Google signals and advertising consent. Google also receives standard request and device information. The integration adds no tracking to the CLI, viewers, reports, exports or demo interactions.

## Verify

Run `node --test scripts/site-analytics-browser.test.mjs` with Playwright Chromium installed. The tests serve a temporary build and intercept every request, including the Google script, so they create no real visits.

After an authorized deployment, allow analytics on the landing page and open a guide. These visits will count. Check **Reports → Realtime** for `page_view` and the two page titles. In **Pages and screens**, choose **Page path and screen class** and filter by `/html-inbox/docs/` to see guide views. The docs index appears as `/html-inbox/docs/index.html`. If checking network requests, expect one `page_view` per load with a clean page location. After declining in the footer, reload and confirm there are no Google tag or Analytics requests.
