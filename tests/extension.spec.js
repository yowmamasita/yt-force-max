// @ts-check
const { test, expect, chromium } = require('@playwright/test');
const path = require('path');
const fs = require('fs');

const EXTENSION_PATH = path.resolve(__dirname, '..', 'extension');
const SCREENSHOTS_DIR = path.resolve(__dirname, '..', 'test-results');
const COOKIES_PATH = path.resolve(
  process.env.HOME || '/home/ben',
  'Downloads/www.youtube.com_cookies.txt'
);
const isCI = !!process.env.CI;

// ── 4K test video (public, known 4K): Big Buck Bunny ──
const VIDEO_4K = 'https://www.youtube.com/watch?v=aqz-KE-bpKQ';
// ── 1080p test video (for Premium enhanced bitrate test) ──
const VIDEO_1080 = 'https://www.youtube.com/watch?v=9bZkp7q19f0';

/**
 * Parse Netscape cookie file into Playwright cookie objects
 */
function parseNetscapeCookies(filePath) {
  const text = fs.readFileSync(filePath, 'utf-8');
  const cookies = [];
  for (const line of text.split('\n')) {
    if (!line.trim() || line.startsWith('#')) continue;
    const parts = line.split('\t');
    if (parts.length < 7) continue;
    const [domain, , cookiePath, secure, expires, name, value] = parts;
    cookies.push({
      name,
      value,
      domain: domain.startsWith('.') ? domain : '.' + domain,
      path: cookiePath,
      secure: secure === 'TRUE',
      expires: parseInt(expires) || -1,
    });
  }
  return cookies;
}

/**
 * Launch Chrome with the extension loaded
 */
async function launchWithExtension(options = {}) {
  const context = await chromium.launchPersistentContext('', {
    headless: false,
    args: [
      `--disable-extensions-except=${EXTENSION_PATH}`,
      `--load-extension=${EXTENSION_PATH}`,
      '--no-first-run',
      '--disable-gpu',
      '--autoplay-policy=no-user-gesture-required',
      ...(isCI ? ['--no-sandbox', '--disable-dev-shm-usage', '--disable-setuid-sandbox'] : []),
    ],
    viewport: { width: 1920, height: 1080 },
    ...options,
  });

  // Get extension ID from service worker (MV3) or background page
  let extensionId;
  // For MV3 with no background, get ID from extensions page
  const extPage = await context.newPage();
  await extPage.goto('chrome://extensions/');
  // Extract extension ID via the extension manager
  extensionId = await extPage.evaluate(() => {
    // @ts-ignore
    const mgr = document.querySelector('extensions-manager');
    if (!mgr) return null;
    // @ts-ignore
    const items = mgr.shadowRoot?.querySelector('extensions-item-list');
    if (!items) return null;
    // @ts-ignore
    const item = items.shadowRoot?.querySelector('extensions-item');
    if (!item) return null;
    return item.id;
  });

  // Fallback: get from URL of any extension page
  if (!extensionId) {
    for (const page of context.pages()) {
      const url = page.url();
      const match = url.match(/chrome-extension:\/\/([a-z]+)/);
      if (match) {
        extensionId = match[1];
        break;
      }
    }
  }

  await extPage.close();

  return { context, extensionId };
}

/**
 * Save a debug screenshot
 */
async function saveScreenshot(page, name) {
  try {
    fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true });
    await page.screenshot({
      path: path.join(SCREENSHOTS_DIR, `${name}.png`),
      fullPage: true,
    });
  } catch {
    // Ignore screenshot errors
  }
}

/**
 * Try to start playback if the player is paused/unstarted
 */
async function ensurePlayback(page) {
  try {
    // Click the big play button if visible
    const bigPlayBtn = page.locator('.ytp-large-play-button');
    if (await bigPlayBtn.isVisible({ timeout: 2000 })) {
      await bigPlayBtn.click();
    }
  } catch {
    // Ignore
  }
  try {
    // Also try to start via the player API
    await page.evaluate(() => {
      const p = document.getElementById('movie_player');
      p?.playVideo?.();
    });
  } catch {
    // Ignore
  }
}

/**
 * Wait for YouTube player to be ready on a page
 */
async function waitForPlayer(page, timeout = 20_000) {
  // First wait for the player element to exist
  await page.waitForSelector('#movie_player', { timeout });
  // Try to kick off playback
  await ensurePlayback(page);
  try {
    await page.waitForFunction(
      () => {
        const p = document.getElementById('movie_player');
        if (!p) return false;
        const levels = p.getAvailableQualityLevels?.();
        return levels && levels.length > 0 && levels[0] !== 'auto';
      },
      { timeout }
    );
  } catch (e) {
    await saveScreenshot(page, `waitForPlayer-fail-${Date.now()}`);
    throw e;
  }
}

/**
 * Get current playback quality from the player
 */
async function getQuality(page) {
  return page.evaluate(() => {
    const p = document.getElementById('movie_player');
    return p?.getPlaybackQuality?.() ?? null;
  });
}

/**
 * Get available quality levels
 */
async function getAvailableLevels(page) {
  return page.evaluate(() => {
    const p = document.getElementById('movie_player');
    return p?.getAvailableQualityLevels?.() ?? [];
  });
}

/**
 * Get video stats including itag
 */
async function getVideoStats(page) {
  return page.evaluate(() => {
    const p = document.getElementById('movie_player');
    return p?.getVideoStats?.() ?? {};
  });
}

/**
 * Dismiss YouTube consent dialog if present
 */
async function dismissConsent(page) {
  try {
    // YouTube consent dialog selectors vary by region
    const acceptBtn = page.locator(
      'button[aria-label="Accept all"], button[aria-label="Accept the use of cookies and other data for the purposes described"], tp-yt-paper-button.ytd-consent-bump-v2-lightbox:has-text("Accept all"), form[action*="consent"] button:has-text("Accept"), button:has-text("Reject all")'
    );
    if (await acceptBtn.first().isVisible({ timeout: 5000 })) {
      await acceptBtn.first().click();
      await page.waitForTimeout(1000);
    }
  } catch {
    // No consent dialog
  }
}

// ════════════════════════════════════════════════════════════════════
// Extension loading & popup tests (work in CI)
// ════════════════════════════════════════════════════════════════════

test.describe('Extension loading and popup', () => {
  /** @type {import('@playwright/test').BrowserContext} */
  let context;
  let extensionId;

  test.beforeAll(async () => {
    const result = await launchWithExtension();
    context = result.context;
    extensionId = result.extensionId;
  });

  test.afterAll(async () => {
    await context?.close();
  });

  test('extension loads and has an ID', async () => {
    expect(extensionId).toBeTruthy();
    console.log(`Extension ID: ${extensionId}`);
  });

  test('popup renders and settings persist', async () => {
    const popupUrl = extensionId
      ? `chrome-extension://${extensionId}/popup/popup.html`
      : null;

    test.skip(!popupUrl, 'Could not determine extension ID');

    const popupPage = await context.newPage();
    await popupPage.goto(popupUrl);

    // Verify popup elements exist
    await expect(popupPage.locator('#quality')).toBeVisible();
    await expect(popupPage.locator('#theatre')).toBeVisible();

    // Change quality to 720p
    await popupPage.selectOption('#quality', 'hd720');
    // Disable theatre mode
    const theatreCheckbox = popupPage.locator('#theatre');
    if (await theatreCheckbox.isChecked()) {
      await theatreCheckbox.click();
    }

    // Verify storage was updated
    const storedQuality = await popupPage.evaluate(() => {
      return new Promise((resolve) => {
        chrome.storage.local.get('quality', (items) => resolve(items.quality));
      });
    });
    expect(storedQuality).toBe('hd720');

    const storedTheatre = await popupPage.evaluate(() => {
      return new Promise((resolve) => {
        chrome.storage.local.get('theatre', (items) => resolve(items.theatre));
      });
    });
    expect(storedTheatre).toBe(false);

    await popupPage.close();

    // Verify settings persist across popup reopens
    const popupPage2 = await context.newPage();
    await popupPage2.goto(popupUrl);

    const qualityValue = await popupPage2.locator('#quality').inputValue();
    expect(qualityValue).toBe('hd720');

    await popupPage2.close();

    // Reset settings back to defaults
    const resetPage = await context.newPage();
    await resetPage.goto(popupUrl);
    await resetPage.selectOption('#quality', 'max');
    const theatreReset = resetPage.locator('#theatre');
    if (!(await theatreReset.isChecked())) {
      await theatreReset.click();
    }
    await resetPage.close();
  });
});

// ════════════════════════════════════════════════════════════════════
// YouTube playback tests (require real YouTube — skipped in CI)
// YouTube blocks video playback from datacenter IPs with
// "Sign in to confirm you're not a bot", so these only run locally.
// ════════════════════════════════════════════════════════════════════

test.describe('YouTube playback', () => {
  /** @type {import('@playwright/test').BrowserContext} */
  let context;
  let extensionId;

  test.beforeAll(async () => {
    test.skip(isCI, 'YouTube blocks playback from CI datacenter IPs');
    const result = await launchWithExtension();
    context = result.context;
    extensionId = result.extensionId;
  });

  test.afterAll(async () => {
    await context?.close();
  });

  test('forces max quality on 4K video', async () => {
    test.skip(isCI, 'YouTube blocks playback from CI datacenter IPs');
    const page = await context.newPage();

    await page.goto(VIDEO_4K, { waitUntil: 'domcontentloaded' });
    await dismissConsent(page);
    await waitForPlayer(page);

    // Wait for extension to apply quality (retry loop)
    await page.waitForFunction(
      () => {
        const p = document.getElementById('movie_player');
        const q = p?.getPlaybackQuality?.();
        // Should be hd2160 or hd1440 (highest available)
        return q && (q === 'hd2160' || q === 'hd1440');
      },
      { timeout: 30_000 }
    );

    const quality = await getQuality(page);
    const levels = await getAvailableLevels(page);
    console.log(`Quality: ${quality}, Available: ${levels.join(', ')}`);

    // The quality should be the highest available (first in the list, excluding 'auto')
    const expected = levels.filter((l) => l !== 'auto')[0];
    expect(quality).toBe(expected);

    await page.close();
  });

  test('activates theatre mode', async () => {
    test.skip(isCI, 'YouTube blocks playback from CI datacenter IPs');
    const page = await context.newPage();

    await page.goto(VIDEO_4K, { waitUntil: 'domcontentloaded' });
    await dismissConsent(page);
    await waitForPlayer(page);

    // Wait for theatre mode to be applied
    await page.waitForFunction(
      () => {
        const flexy = document.querySelector('ytd-watch-flexy');
        return flexy?.hasAttribute('theater');
      },
      { timeout: 30_000 }
    );

    const isTheatre = await page.evaluate(() => {
      return document.querySelector('ytd-watch-flexy')?.hasAttribute('theater') ?? false;
    });
    expect(isTheatre).toBe(true);

    await page.close();
  });

  test('popup settings update player quality', async () => {
    test.skip(isCI, 'YouTube blocks playback from CI datacenter IPs');
    // Open popup
    const popupUrl = extensionId
      ? `chrome-extension://${extensionId}/popup/popup.html`
      : null;

    test.skip(!popupUrl, 'Could not determine extension ID');

    const popupPage = await context.newPage();
    await popupPage.goto(popupUrl);

    // Change quality to 720p
    await popupPage.selectOption('#quality', 'hd720');
    // Disable theatre mode
    const theatreCheckbox = popupPage.locator('#theatre');
    if (await theatreCheckbox.isChecked()) {
      await theatreCheckbox.click();
    }
    await popupPage.close();

    // Now open a video and verify 720p is applied
    const page = await context.newPage();
    await page.goto(VIDEO_4K, { waitUntil: 'domcontentloaded' });
    await dismissConsent(page);
    await waitForPlayer(page);

    await page.waitForFunction(
      () => {
        const p = document.getElementById('movie_player');
        const q = p?.getPlaybackQuality?.();
        return q === 'hd720';
      },
      { timeout: 30_000 }
    );

    expect(await getQuality(page)).toBe('hd720');
    await page.close();

    // Reset settings back to defaults
    const resetPage = await context.newPage();
    await resetPage.goto(popupUrl);
    await resetPage.selectOption('#quality', 'max');
    const theatreReset = resetPage.locator('#theatre');
    if (!(await theatreReset.isChecked())) {
      await theatreReset.click();
    }
    await resetPage.close();
  });

  test('handles SPA navigation', async () => {
    test.skip(isCI, 'YouTube blocks playback from CI datacenter IPs');
    const page = await context.newPage();

    // Start on a video
    await page.goto(VIDEO_4K, { waitUntil: 'domcontentloaded' });
    await dismissConsent(page);
    await waitForPlayer(page, 30_000);

    // SPA-navigate to a different video by clicking a sidebar suggestion
    // or by programmatically navigating via YouTube's SPA router
    await page.evaluate((url) => {
      // Trigger SPA navigation the same way YouTube does
      const a = document.createElement('a');
      a.href = url;
      a.click();
    }, VIDEO_1080);

    const videoId = new URL(VIDEO_1080).searchParams.get('v');
    await page.waitForURL(url => url.searchParams.get('v') === videoId, {
      waitUntil: 'commit',
      timeout: 15_000,
    });
    await waitForPlayer(page, 30_000);

    // Both videos use /watch. During the transition the old player can still
    // be present, and the new one can start at 720p before max is applied.
    await expect.poll(() => page.evaluate(() => {
      const player = document.getElementById('movie_player');
      const best = player?.getAvailableQualityLevels?.()?.find(q => q !== 'auto');
      return {
        videoId: player?.getVideoData?.().video_id,
        quality: player?.getPlaybackQuality?.(),
        best,
      };
    }), { timeout: 30_000 }).toEqual({ videoId, quality: 'hd1080', best: 'hd1080' });

    await page.close();
  });
});

// ════════════════════════════════════════════════════════════════════
// Premium tests (requires YouTube Premium cookies)
// ════════════════════════════════════════════════════════════════════

test.describe('Premium enhanced bitrate', () => {
  /** @type {import('@playwright/test').BrowserContext} */
  let context;
  let extensionId;
  const hasCookies = fs.existsSync(COOKIES_PATH);

  test.beforeAll(async () => {
    test.skip(!hasCookies, 'No YouTube cookies file found');

    const result = await launchWithExtension();
    context = result.context;
    extensionId = result.extensionId;

    // Add YouTube Premium cookies
    const cookies = parseNetscapeCookies(COOKIES_PATH);
    const page = await context.newPage();
    await page.goto('https://www.youtube.com/', { waitUntil: 'domcontentloaded' });
    await context.addCookies(cookies);
    await page.close();
  });

  test.afterAll(async () => {
    await context?.close();
  });

  test('selects Premium enhanced bitrate when available', async () => {
    test.skip(!hasCookies, 'No YouTube cookies file found');

    const page = await context.newPage();
    // Use a 1080p video where Premium enhanced bitrate is typically available
    await page.goto(VIDEO_1080, { waitUntil: 'domcontentloaded' });
    await waitForPlayer(page);

    // Wait for quality to be applied
    await page.waitForFunction(
      () => {
        const p = document.getElementById('movie_player');
        const q = p?.getPlaybackQuality?.();
        return q && q !== 'auto' && q !== 'unknown';
      },
      { timeout: 30_000 }
    );

    const stats = await getVideoStats(page);
    const qualityData = await page.evaluate(() => {
      const p = document.getElementById('movie_player');
      return p?.getAvailableQualityData?.() ?? [];
    });

    console.log(`Itag: ${stats.fmt}`);
    console.log(
      'Quality data:',
      JSON.stringify(qualityData.map((q) => ({
        quality: q.quality,
        formatId: q.formatId,
        premium: !!q.paygatedQualityDetails,
      })))
    );

    // Check if Premium itags are present and if one was selected
    const premiumItags = [356, 712, 721];
    const hasPremiumFormat = qualityData.some((q) => q.paygatedQualityDetails);

    if (hasPremiumFormat) {
      // The extension should have selected a Premium format
      expect(premiumItags).toContain(Number(stats.fmt));
      console.log(`Premium itag ${stats.fmt} selected!`);
    } else {
      console.log('No Premium formats available for this video/account');
    }

    await page.close();
  });
});

test('both scripts exchange settings on a mobile watch page', async () => {
  const { context } = await launchWithExtension();
  try {
    const page = await context.newPage();
    await page.route('**/*', route => route.fulfill({
      contentType: 'text/html',
      body: `<script>
        window.messages = [];
        addEventListener('message', e => {
          if (e.source === window) window.messages.push(e.data.type);
        });
      </script><div id="movie_player"></div>`,
    }));
    await page.goto('https://m.youtube.com/watch?v=aqz-KE-bpKQ');
    await expect.poll(() => page.evaluate(() => window.messages)).toEqual(
      expect.arrayContaining(['YT_FORCE_MAX__READY', 'YT_FORCE_MAX__SETTINGS'])
    );
  } finally {
    await context.close();
  }
});
