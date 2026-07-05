#!/usr/bin/env node
// Test script: check whether YouTube allows playback speed above 2x for non-Premium users
// Usage: node scripts/test-speed.js

const { chromium } = require('playwright');

const VIDEO_URL = 'https://www.youtube.com/watch?v=aqz-KE-bpKQ'; // Big Buck Bunny 4K

async function dismissConsent(page) {
  try {
    const btn = page.locator(
      'button[aria-label="Accept all"], button:has-text("Accept all"), button:has-text("Reject all")'
    );
    if (await btn.first().isVisible({ timeout: 5000 })) {
      await btn.first().click();
      await page.waitForTimeout(1000);
    }
  } catch {}
}

async function waitForPlayer(page) {
  console.log('Waiting for #movie_player...');
  await page.waitForSelector('#movie_player', { timeout: 30000 });

  console.log('Waiting for player to be ready (getAvailableQualityLevels non-empty)...');
  await page.waitForFunction(() => {
    const p = document.getElementById('movie_player');
    if (!p || typeof p.getAvailableQualityLevels !== 'function') return false;
    const levels = p.getAvailableQualityLevels();
    return levels && levels.length > 0;
  }, { timeout: 30000 });

  // Start playback if paused
  await page.evaluate(() => {
    const p = document.getElementById('movie_player');
    if (p && typeof p.playVideo === 'function') p.playVideo();
  });
  await page.waitForTimeout(2000);
  console.log('Player is ready.\n');
}

async function testSpeed(page, label, fn) {
  const result = await page.evaluate(fn);
  console.log(`--- ${label} ---`);
  for (const [key, value] of Object.entries(result)) {
    console.log(`  ${key}: ${value}`);
  }
  console.log('');
  return result;
}

async function main() {
  console.log('Launching Chrome (headless: false)...');
  const browser = await chromium.launch({ headless: false });
  const context = await browser.newContext({
    viewport: { width: 1280, height: 720 },
  });
  const page = await context.newPage();

  try {
    console.log(`Navigating to ${VIDEO_URL}...`);
    await page.goto(VIDEO_URL, { waitUntil: 'domcontentloaded', timeout: 30000 });

    await dismissConsent(page);
    await waitForPlayer(page);

    // Get baseline
    const baseline = await page.evaluate(() => {
      const p = document.getElementById('movie_player');
      const v = document.querySelector('video');
      return {
        playerRate: p?.getPlaybackRate?.() ?? 'N/A',
        videoRate: v?.playbackRate ?? 'N/A',
        availableRates: JSON.stringify(p?.getAvailablePlaybackRates?.() ?? []),
      };
    });
    console.log('=== BASELINE ===');
    console.log(`  Player rate: ${baseline.playerRate}`);
    console.log(`  Video element rate: ${baseline.videoRate}`);
    console.log(`  Available rates: ${baseline.availableRates}`);
    console.log('');

    // Test A: player.setPlaybackRate(3)
    await testSpeed(page, 'Test A: player.setPlaybackRate(3)', () => {
      const p = document.getElementById('movie_player');
      try { p.setPlaybackRate(3); } catch (e) { return { error: e.message }; }
      return {
        requestedRate: 3,
        playerRate: p.getPlaybackRate(),
        videoRate: document.querySelector('video').playbackRate,
        clamped: p.getPlaybackRate() !== 3 ? 'YES - clamped/rejected' : 'NO - accepted',
      };
    });

    // Reset to 1x
    await page.evaluate(() => {
      const p = document.getElementById('movie_player');
      p.setPlaybackRate(1);
      document.querySelector('video').playbackRate = 1;
    });
    await page.waitForTimeout(500);

    // Test B: player.setPlaybackRate(2.5)
    await testSpeed(page, 'Test B: player.setPlaybackRate(2.5)', () => {
      const p = document.getElementById('movie_player');
      try { p.setPlaybackRate(2.5); } catch (e) { return { error: e.message }; }
      return {
        requestedRate: 2.5,
        playerRate: p.getPlaybackRate(),
        videoRate: document.querySelector('video').playbackRate,
        clamped: p.getPlaybackRate() !== 2.5 ? 'YES - clamped/rejected' : 'NO - accepted',
      };
    });

    // Reset to 1x
    await page.evaluate(() => {
      const p = document.getElementById('movie_player');
      p.setPlaybackRate(1);
      document.querySelector('video').playbackRate = 1;
    });
    await page.waitForTimeout(500);

    // Test C: direct video element playbackRate = 3
    await testSpeed(page, 'Test C: video.playbackRate = 3 (direct HTML5)', () => {
      const v = document.querySelector('video');
      const p = document.getElementById('movie_player');
      v.playbackRate = 3;
      return {
        requestedRate: 3,
        videoRate: v.playbackRate,
        playerRate: p.getPlaybackRate(),
        videoAccepted: v.playbackRate === 3 ? 'YES' : 'NO',
        playerAware: p.getPlaybackRate() === 3 ? 'YES' : 'NO',
      };
    });

    // Wait a moment and re-check if YouTube resets it
    await page.waitForTimeout(2000);
    const afterC = await page.evaluate(() => {
      const v = document.querySelector('video');
      const p = document.getElementById('movie_player');
      return {
        videoRate: v.playbackRate,
        playerRate: p.getPlaybackRate(),
        note: v.playbackRate === 3 ? 'Still at 3x after 2s' : 'Reset back after 2s',
      };
    });
    console.log('--- Test C (after 2s delay) ---');
    for (const [key, value] of Object.entries(afterC)) {
      console.log(`  ${key}: ${value}`);
    }
    console.log('');

    // Reset to 1x
    await page.evaluate(() => {
      const p = document.getElementById('movie_player');
      p.setPlaybackRate(1);
      document.querySelector('video').playbackRate = 1;
    });
    await page.waitForTimeout(500);

    // Test D: direct video element playbackRate = 2.5
    await testSpeed(page, 'Test D: video.playbackRate = 2.5 (direct HTML5)', () => {
      const v = document.querySelector('video');
      const p = document.getElementById('movie_player');
      v.playbackRate = 2.5;
      return {
        requestedRate: 2.5,
        videoRate: v.playbackRate,
        playerRate: p.getPlaybackRate(),
        videoAccepted: v.playbackRate === 2.5 ? 'YES' : 'NO',
        playerAware: p.getPlaybackRate() === 2.5 ? 'YES' : 'NO',
      };
    });

    // Wait a moment and re-check if YouTube resets it
    await page.waitForTimeout(2000);
    const afterD = await page.evaluate(() => {
      const v = document.querySelector('video');
      const p = document.getElementById('movie_player');
      return {
        videoRate: v.playbackRate,
        playerRate: p.getPlaybackRate(),
        note: v.playbackRate === 2.5 ? 'Still at 2.5x after 2s' : 'Reset back after 2s',
      };
    });
    console.log('--- Test D (after 2s delay) ---');
    for (const [key, value] of Object.entries(afterD)) {
      console.log(`  ${key}: ${value}`);
    }
    console.log('');

    console.log('=== SUMMARY ===');
    console.log('All tests complete. See results above.');

  } catch (err) {
    console.error('Error:', err.message);
  } finally {
    await browser.close();
  }
}

main();
