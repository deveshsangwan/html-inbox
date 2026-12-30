const assert = require('node:assert/strict');
const { mkdtemp, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { parseArgs } = require('node:util');
const { chromium } = require('playwright');

const profile = {
  viewport: { width: 1440, height: 900 },
  megabitsPerSecond: 50,
  latencyMs: 25,
  pixelsPerSecond: 2500,
  pauseMs: 1000,
  documents: 80,
};

async function createMedia(page) {
  return page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 1280;
    canvas.height = 720;
    const context = canvas.getContext('2d');
    const image = context.createImageData(canvas.width, canvas.height);
    let seed = 17;

    for (let i = 0; i < image.data.length; i += 4) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      image.data[i] = seed >>> 28;
      image.data[i + 1] = (i / 4) % 256;
      image.data[i + 2] = 156;
      image.data[i + 3] = 255;
    }

    context.putImageData(image, 0, 0);
    const src = canvas.toDataURL('image/png');

    // Playback is blocked by the preview CSP. Only the size of this opaque payload matters.
    const payload = src.split(',')[1];
    const video = payload.slice(0, 1_000_000) + payload;

    return `<img width="800" height="450" src="${src}"><video src="data:video/mp4;base64,${video}"></video>`;
  });
}

async function publishLibrary(backend, media) {
  const rich = new Set(media ? [5, 6, 7, 25, 46, 47, 61] : []);
  let fixtureBytes = 0;

  for (let index = profile.documents; index > 0; index--) {
    const title = `${rich.has(index) ? 'Media' : 'Text'} report ${index}`;
    const rows = Array.from({ length: 350 + index % 6 * 100 }, (_, row) => {
      const value = Math.imul(row + index, 2654435761) >>> 0;

      return `<li><strong>Site ${row}</strong> registered ${value} events across ${value % 1600} devices.
        Peak throughput was ${value % 500} requests per second. Last week the network processed ${value >>> 1} events.</li>`;
    });

    const originalBytes = Buffer.from(`<!doctype html><html><head><title>${title}</title></head>
      <body><h1>${title}</h1>${rich.has(index) ? media : ''}<ol>${rows.join('')}</ol></body></html>`);
    const document = await backend.publish({ title, originalBytes, type: 'report', sourceFileName: 'report.html' });
    fixtureBytes += originalBytes.length;

    // The secondary listing order for timestamps in the same millisecond is random.
    while (Date.now() <= Date.parse(document.createdAt)) {
      await delay(1);
    }
  }

  return fixtureBytes;
}

async function trackTransfers(page) {
  const session = await page.context().newCDPSession(page);
  await session.send('Network.enable');
  await session.send('Network.emulateNetworkConditions', {
    offline: false,
    latency: profile.latencyMs,
    downloadThroughput: profile.megabitsPerSecond * 125000,
    uploadThroughput: -1,
  });

  const requests = new Map();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('response', response => {
    if (!response.ok()) {
      errors.push(`${response.status()} ${response.url()}`);
    }
  });

  session.on('Network.requestWillBeSent', ({ requestId, request }) => {
    if (request.url.endsWith('/preview')) {
      requests.set(requestId, 0);
    }
  });
  session.on('Network.dataReceived', ({ requestId, encodedDataLength }) => {
    if (requests.has(requestId)) {
      requests.set(requestId, requests.get(requestId) + encodedDataLength);
    }
  });
  session.on('Network.loadingFinished', ({ requestId, encodedDataLength }) => {
    if (requests.has(requestId)) {
      requests.set(requestId, encodedDataLength);
    }
  });

  return { requests, errors };
}

async function measureScroll({ pixelsPerSecond, pauseMs }) {
  await document.fonts.ready;
  await new Promise(resolve => setTimeout(resolve, pauseMs));

  const previews = Array.from(document.querySelectorAll('.doc__preview'), element => {
    const { top, bottom } = element.getBoundingClientRect();
    const rich = element.closest('.doc').querySelector('.doc__title').textContent.startsWith('Media');

    return { element, top, bottom, rich };
  }).filter(({ top }) => top >= innerHeight);
  const end = document.documentElement.scrollHeight - innerHeight;
  const gaps = [];
  const start = performance.now();
  let previous = start;
  let stopped;

  while (true) {
    await new Promise(requestAnimationFrame);
    const now = performance.now();
    const top = Math.min(end, (now - start) * pixelsPerSecond / 1000);

    if (!stopped) {
      gaps.push(now - previous);
      previous = now;
      scrollTo({ top, behavior: 'instant' });
    }

    if (top === end) {
      stopped ??= now;
    }

    for (const card of previews) {
      if (card.top >= top + innerHeight || card.exited) {
        continue;
      }

      card.entered ??= now;

      if (card.bottom <= top) {
        card.exited = now;
      } else if (card.element.hasAttribute('data-loaded')) {
        card.shown ??= now;
      }
    }

    if (stopped && previews.every(card => card.exited || card.shown)) {
      break;
    }

    if (stopped && now - stopped > 10000) {
      throw new Error('Visible previews did not finish within 10 seconds of stopping');
    }
  }

  function percentile(values, quantile) {
    const sorted = values.toSorted((a, b) => a - b);

    return Math.round(sorted[Math.ceil(sorted.length * quantile) - 1]);
  }

  function summarize(cards) {
    if (!cards.length) {
      return null;
    }

    const blanks = cards.map(card => (card.shown ?? card.exited) - card.entered);

    return {
      cards: cards.length,
      readyOnEntry: cards.filter(card => card.shown === card.entered).length,
      neverShown: cards.filter(card => !card.shown).length,
      medianBlankMs: percentile(blanks, 0.5),
      p95BlankMs: percentile(blanks, 0.95),
    };
  }

  return {
    plain: summarize(previews.filter(card => !card.rich)),
    rich: summarize(previews.filter(card => card.rich)),
    p95FrameGapMs: percentile(gaps, 0.95),
    afterStopMs: Math.round(performance.now() - stopped),
  };
}

async function run() {
  const { values } = parseArgs({
    options: { dist: { type: 'string' }, plain: { type: 'boolean' }, speed: { type: 'string' } },
  });

  if (values.speed !== undefined) {
    const speed = Number(values.speed);
    assert(Number.isSafeInteger(speed) && speed > 0, 'Use a positive integer for --speed in CSS pixels per second');
    profile.pixelsPerSecond = speed;
  }

  const dist = path.resolve(values.dist ?? path.join(__dirname, '../../packages/cli/dist'));
  const { LocalDocumentBackend } = require(path.join(dist, 'backend.js'));
  const { startHubHttpServer } = require(path.join(dist, 'viewer-http-server.js'));
  const { resolveViewerNetworkConfig } = require(path.join(dist, 'viewer-network.js'));
  const home = await mkdtemp(path.join(tmpdir(), 'html-inbox-preview-scroll-'));
  let viewer;
  let browser;

  try {
    browser = await chromium.launch({ executablePath: process.env.HTML_INBOX_BROWSER_EXECUTABLE });
    const page = await browser.newPage({ viewport: profile.viewport });
    const backend = new LocalDocumentBackend(home);
    const fixtureBytes = await publishLibrary(backend, values.plain ? '' : await createMedia(page));

    viewer = await startHubHttpServer([{ name: 'bench', source: backend }], resolveViewerNetworkConfig(0));
    const { requests, errors } = await trackTransfers(page);

    await page.goto(viewer.urls[0], { waitUntil: 'domcontentloaded' });
    assert.equal(await page.locator('.doc__preview').count(), profile.documents);

    const result = await page.evaluate(measureScroll, profile);
    const previewBytes = [...requests.values()].reduce((total, bytes) => total + bytes, 0);

    assert.deepEqual(errors, []);
    assert(result.plain && (values.plain || result.rich) && previewBytes, 'Expected preview transfers during the benchmark');

    console.log(JSON.stringify({
      dist, chromium: browser.version(), profile, library: values.plain ? 'plain' : 'mixed', fixtureBytes,
      ...result, previewRequests: requests.size, previewBytes,
    }, null, 2));
  } finally {
    try {
      await Promise.all([browser?.close(), viewer?.close()]);
    } finally {
      await rm(home, { recursive: true, force: true });
    }
  }
}

run().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
