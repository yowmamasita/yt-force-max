#!/usr/bin/env node
// Test extension features on YouTube Music via CDP
// Usage: node scripts/test-ytmusic.js [cdp-url]

const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const CDP_URL = process.argv[2] || 'http://localhost:9222';
const CORE_JS = fs.readFileSync(path.join(__dirname, '..', 'src', 'core.js'), 'utf-8');
const TEST_URL = 'https://music.youtube.com/watch?v=9bZkp7q19f0';

const PASS = '\x1b[32mPASS\x1b[0m';
const FAIL = '\x1b[31mFAIL\x1b[0m';
const SKIP = '\x1b[33mSKIP\x1b[0m';
let passed = 0, failed = 0, skipped = 0;

function check(name, ok, detail) {
  if (ok === null) {
    skipped++;
    console.log(`  ${SKIP} ${name}${detail ? ' — ' + detail : ''}`);
  } else if (ok) {
    passed++;
    console.log(`  ${PASS} ${name}${detail ? ' — ' + detail : ''}`);
  } else {
    failed++;
    console.log(`  ${FAIL} ${name}${detail ? ' — ' + detail : ''}`);
  }
}

async function retry(page, fn, { timeout = 10000, interval = 500 } = {}) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const result = await page.evaluate(fn);
    if (result.ok) return result;
    await page.waitForTimeout(interval);
  }
  return await page.evaluate(fn);
}

(async () => {
  console.log(`Connecting to Chrome at ${CDP_URL}...`);
  const browser = await chromium.connectOverCDP(CDP_URL);
  const context = browser.contexts()[0];
  const page = await context.newPage();

  console.log(`Navigating to ${TEST_URL}...`);
  await page.goto(TEST_URL, { waitUntil: 'load', timeout: 30000 });

  // Wait for player
  try {
    await page.waitForSelector('#movie_player', { timeout: 15000 });
    console.log('Player found.\n');
  } catch {
    console.log('FAIL: Player not found');
    await browser.close();
    process.exit(1);
  }

  // Wait for quality to be ready
  try {
    await page.waitForFunction(() => {
      const p = document.getElementById('movie_player');
      const q = p?.getPlaybackQuality?.();
      return q && q !== 'unknown';
    }, { timeout: 20000 });
  } catch {}
  await page.waitForTimeout(3000);

  // Inject core.js
  await page.evaluate(([coreSource, cfg]) => {
    eval(coreSource);
    window.__ytfm_settings = cfg;
    window.__ytfm = createYTForceMax(() => window.__ytfm_settings);
  }, [CORE_JS, {
    quality: 'max', theatre: true, preferPremium: true,
    playbackSpeed: 1, voiceBoost: false, stableVolume: true,
    bestAudio: true, ambientMode: true,
  }]);

  // ── Test 1: isYouTubeMusic ──
  const isYTM = await page.evaluate(() => window.__ytfm.isYouTubeMusic());
  check('isYouTubeMusic()', isYTM === true, `got ${isYTM}`);

  // ── Test 2: isWatchPage (should return true since player exists) ──
  const isWatch = await page.evaluate(() => window.__ytfm.isWatchPage());
  check('isWatchPage() on YT Music', isWatch === true, `got ${isWatch}`);

  // ── Test 3: Force max quality ──
  const qualityResult = await retry(page, () => {
    window.__ytfm.forceQuality();
    const p = document.getElementById('movie_player');
    const levels = p.getAvailableQualityLevels();
    const current = p.getPlaybackQuality();
    const best = levels.filter(l => l !== 'auto')[0];
    return { ok: current === best, current, best, levels };
  });
  check('Force max quality', qualityResult.current === qualityResult.best,
    `got ${qualityResult.current}, best=${qualityResult.best}`);

  // ── Test 4: Force 720p ──
  await page.evaluate(() => { window.__ytfm_settings.quality = 'hd720'; });
  const q720 = await retry(page, () => {
    window.__ytfm.forceQuality();
    const q = document.getElementById('movie_player').getPlaybackQuality();
    return { ok: q === 'hd720', quality: q };
  });
  check('Force 720p quality', q720.quality === 'hd720', `got ${q720.quality}`);
  await page.evaluate(() => { window.__ytfm_settings.quality = 'max'; });

  // ── Test 5: Playback speed 1.5x ──
  await page.evaluate(() => { window.__ytfm_settings.playbackSpeed = 1.5; });
  const speed15 = await retry(page, () => {
    window.__ytfm.forcePlaybackSpeed();
    const r = document.getElementById('movie_player').getPlaybackRate();
    return { ok: r === 1.5, rate: r };
  });
  check('Playback speed 1.5x', speed15.rate === 1.5, `got ${speed15.rate}`);

  // ── Test 6: Playback speed 3x bypass ──
  await page.evaluate(() => { window.__ytfm_settings.playbackSpeed = 3; });
  const speed3 = await page.evaluate(() => {
    window.__ytfm.forcePlaybackSpeed();
    const video = document.querySelector('video');
    return { videoRate: video?.playbackRate };
  });
  check('Playback speed 3x (video bypass)', Math.abs(speed3.videoRate - 3) < 0.01,
    `video=${speed3.videoRate}`);

  // Reset speed
  await page.evaluate(() => {
    window.__ytfm_settings.playbackSpeed = 1;
    document.querySelector('video').playbackRate = 1;
    document.getElementById('movie_player').setPlaybackRate(1);
  });

  // ── Test 7: Voice boost — skipped on YT Music (API exists but is nonfunctional) ──
  const vbResult = await page.evaluate(() => {
    window.__ytfm_settings.voiceBoost = true;
    const result = window.__ytfm.forceVoiceBoost();
    return { result, isYTM: window.__ytfm.isYouTubeMusic() };
  });
  check('Voice boost skipped on YT Music', vbResult.isYTM && vbResult.result === true,
    `skipped=${vbResult.isYTM}, returned=${vbResult.result}`);

  // ── Test 8: Stable volume (DRC) — expected to be skipped on YT Music ──
  const drcResult = await page.evaluate(() => {
    const p = document.getElementById('movie_player');
    return { hasDrc: !!p.setDrcUserPreference };
  });
  check('Stable volume (DRC) skipped on YT Music', !drcResult.hasDrc,
    `hasDrc=${drcResult.hasDrc}`);

  // ── Test 9: Best audio quality (YT Music uses handleServiceEndpoint) ──
  const audioResult = await page.evaluate(() => {
    window.__ytfm_settings.bestAudio = true;
    window.__ytfm.forceBestAudio();
    return { audioConfig: window.ytcfg?.data_?.AUDIO_QUALITY };
  });
  check('Best audio quality (YT Music)', audioResult.audioConfig === 'AUDIO_QUALITY_HIGH',
    `config=${audioResult.audioConfig}`);

  // ── Test 10: Theatre mode should be skipped ──
  const theatreResult = await page.evaluate(() => {
    window.__ytfm.forceTheatreMode();
    return true;
  });
  check('Theatre mode skipped (no crash)', theatreResult === true);

  // ── Test 11: Ambient mode should be skipped ──
  const ambientResult = await page.evaluate(() => {
    window.__ytfm.forceAmbientMode();
    return true;
  });
  check('Ambient mode skipped (no crash)', ambientResult === true);

  // ── Test 12: getPlaybackInfo ──
  const info = await page.evaluate(() => window.__ytfm.getPlaybackInfo());
  check('getPlaybackInfo()', !info.error && info.quality && info.quality !== '?',
    `quality=${info.quality}, itag=${info.itag}, rate=${info.playbackRate}`);

  console.log(`\n═══════════════════════════════════════════════════`);
  console.log(`Results: ${passed} passed, ${failed} failed, ${skipped} skipped`);
  console.log(`═══════════════════════════════════════════════════`);

  await page.close();
  await browser.close();
  process.exit(failed > 0 ? 1 : 0);
})();
