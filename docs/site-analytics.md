# Public site analytics

With a measurement ID configured, the production [website](https://deveshsangwan.github.io/html-inbox/) and guides automatically request one GA4 pageview per document load. The footer explains collection. There are no prompts or analytics controls. Pageviews measure public interest. Neither pageviews nor npm downloads establish how many people use HTML Inbox.

## Verify the site in Google Search Console

1. Select the [URL-prefix property](https://search.google.com/search-console) for `https://deveshsangwan.github.io/html-inbox/`. If it is already verified, skip to step 4.
2. Choose [HTML tag verification](https://support.google.com/webmasters/answer/9008080?hl=en). Set the GitHub Actions variable `GOOGLE_SITE_VERIFICATION` on the `github-pages` environment to just the public value inside the tag’s `content` attribute. Use only the token from the intended property owner.
3. Run **Deploy GitHub Pages** from `main` after updating the variable. Check the live homepage source for the exact meta tag, then click **Verify** in Search Console. Keep the variable in place to retain verification.
4. In **Sitemaps**, submit [sitemap.xml](https://deveshsangwan.github.io/html-inbox/sitemap.xml) if it is missing. Check the submission status.

The build adds the verification tag only on the homepage. This works independently of Google Analytics. Both variables can be set before a single deployment.

## Verify the site in Bing Webmaster Tools

1. In [Bing Webmaster Tools](https://www.bing.com/webmasters/), add `https://deveshsangwan.github.io/html-inbox/` manually and choose **HTML Meta Tag**.
2. Set the `BING_SITE_VERIFICATION` variable on the `github-pages` environment to the 32 hexadecimal characters in the `msvalidate.01` tag's `content` attribute.
3. After the Pages deployment from `main`, confirm the tag on the live homepage and click **Verify**. Keep the variable in place. This works independently of Google verification and analytics.
4. Check **Sitemaps** and submit the [sitemap](https://deveshsangwan.github.io/html-inbox/sitemap.xml) if missing.

## Configure the existing stream

1. Review the [Analytics terms](https://marketingplatform.google.com/about/analytics/terms/us/) and applicable privacy, disclosure and consent requirements before enabling. Cookieless measurement still sends data to Google. This implementation does not obtain consent. Leave the variable unset where prior consent is required.
2. In the HTML Inbox property under **Admin → Data streams → Web**, select the existing site stream and copy its [measurement ID](https://support.google.com/analytics/answer/12270356). Check for advertising or additional tag destinations. Keep only the intended Analytics destination and disable optional [Enhanced Measurement](https://support.google.com/analytics/answer/9216061), including browser history tracking, for this site.
3. Set `GA4_MEASUREMENT_ID` as a GitHub Actions variable on the `github-pages` environment or repository. The ID is public. The next Pages build from `main` uses it. Remove the variable and rebuild to disable analytics.

Missing configuration leaves the site unchanged. Malformed IDs fail the build. The tag stays out of previews, local files, the CLI, viewers, reports, exports and demo interactions.

## What Google receives

The site skips Google entirely for Global Privacy Control, Do Not Track, a saved `html-inbox-site-analytics` decline, Google Analytics opt-out signals, or inaccessible preferences. It writes no analytics preferences or persistent identifiers. An earlier allow cannot grant storage.

The tag checks cookies for an opt-out even with storage denied. The browser blocks that read in the sandbox, so the frame exposes a read-only empty `document.cookie`. Before loading the tag, the parent checks only for the presence of `AMP_TOKEN` through the Cookie Store API. Any such cookie, an unavailable API or a failed lookup skips measurement. No cookie value goes to the frame.

A sandboxed frame receives the public measurement ID and canonical path. The tag sees a fixed frame address, no referrer and no access to the parent page or its storage. The configured URL combines the public origin and path. The path also serves as the page title. Query strings, fragments and page content are excluded.

[Consent Mode](https://support.google.com/analytics/answer/13802165) keeps analytics storage, ad storage, ad user data and ad personalization denied. Google signals and ad personalization are off. Cookieless pings can still include an IP address, browser and screen information, and a per-load random number. GA4 can generate [automatic events](https://support.google.com/analytics/answer/9234069) such as session starts and engagement. The site adds no custom events.

## Verify

Run `node --test scripts/site-analytics-browser.test.mjs` with Playwright Chromium installed. Tests run offline and intercept every request, including the tag. A stand-in performs the cookie read. Tests check sandbox isolation and the order of the queued commands without testing Google delivery or creating visits.

After an authorized deployment, inspect the browser network log on the landing page and a guide. Look for one `page_view` per load, a clean page location, no referrer and no Analytics cookies. With GPC or DNT active, expect no tag or collection requests. Browser protections, the sandbox and blockers can prevent delivery.

Check **Reports → Realtime** for `page_view`. In **Pages and screens**, choose **Page path and screen class** and filter by `/html-inbox/docs/`. The docs index appears as `/html-inbox/docs/index.html`. Reports may omit cookieless traffic. Google's [behavioral modeling](https://support.google.com/analytics/answer/11161109) requires substantial traffic with both denied and granted storage. This site alone cannot meet the granted-storage threshold. Do not rely on GA4 for exact counts or unique visitors.

## Optional IndexNow notifications

[IndexNow](https://www.indexnow.org/documentation) tells participating search engines which public URLs changed. It does not guarantee indexing. The Pages workflow skips notifications by default.

1. Generate a dedicated key, for example with `openssl rand -hex 24`. Never reuse a password or API credential. Store it as the `INDEXNOW_KEY` secret in the `github-pages` environment. The deployed key file is publicly readable by design.
2. Deploy Pages from `main` to publish the ownership file under `/html-inbox/`. The workflow supplies that project-scoped file URL with each submission. It has no authority over sibling sites.
3. After a push to `main` deploys successfully, check the notification step. It compares the deployed commit with the last successfully notified push. This includes homepage and guide additions, edits and removals from any intervening canceled or failed deployments. A manual deployment republishes the key file without sending URLs or advancing the checkpoint.

The workflow reads job results for up to ten recent successful Pages pushes to `main`. On first use or when no checkpoint is available in that history, it submits all canonical homepage and guide paths from the branch’s first-parent history once, including removed guides. Rewriting branch history can make past removals unrecoverable.

HTTP 200 or 202 acknowledges receipt or pending validation. A rejected notification leaves the successful deployment in place. The next successful push deployment retries outstanding changes. A canceled run may cause duplicate submissions. To disable, remove the secret and redeploy to remove the ownership file.
