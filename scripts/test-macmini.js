#!/usr/bin/env node
// Test all extension features on Mac Mini's headless Chrome via CDP tunnel
// Injects page-script.js directly since we can't install the extension on headless Chrome.

const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const CDP_URL = process.argv[2] || 'http://localhost:9333';
const CORE_JS = fs.readFileSync(path.join(__dirname, '..', 'src', 'core.js'), 'utf-8');

const VIDEOS = {
  '4k-hdr': 'https://www.youtube.com/watch?v=LXb3EKWsInQ',
  '4k-sdr': 'https://www.youtube.com/watch?v=aqz-KE-bpKQ',
  '1080p':  'https://www.youtube.com/watch?v=9bZkp7q19f0',
};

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

async function waitForPlayer(page) {
  await page.waitForSelector('#movie_player', { timeout: 30000 });
  try { await page.evaluate(() => document.getElementById('movie_player')?.playVideo?.()); } catch {}
  await page.waitForFunction(() => {
    const p = document.getElementById('movie_player');
    if (!p) return false;
    const levels = p.getAvailableQualityLevels?.();
    const q = p.getPlaybackQuality?.();
    return levels?.length > 0 && levels[0] !== 'auto' && q && q !== 'unknown';
  }, { timeout: 45000 });
  await page.waitForTimeout(3000);
}

async function injectCore(page, settings) {
  await page.evaluate(([coreSource, cfg]) => {
    eval(coreSource);
    window.__ytfm_settings = cfg;
    window.__ytfm = createYTForceMax(() => window.__ytfm_settings);
  }, [CORE_JS, settings]);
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

async function testVideo(context, label, url) {
  console.log(`\n── ${label}: ${url} ──`);
  const page = await context.newPage();
  await page.goto(url, { waitUntil: 'load', timeout: 30000 });

  try {
    await waitForPlayer(page);
  } catch (e) {
    console.log(`  ${FAIL} Player failed to load: ${e.message.slice(0, 80)}`);
    failed++;
    await page.close();
    return;
  }

  // ── Test 1: Quality forcing ──
  await injectCore(page, { quality: 'max', theatre: false, preferPremium: true, playbackSpeed: 1, voiceBoost: false, stableVolume: true, bestAudio: true, ambientMode: true });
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

  // ── Test 2: Force specific quality (720p) ──
  await page.evaluate(() => { window.__ytfm_settings.quality = 'hd720'; });
  const q720 = await retry(page, () => {
    window.__ytfm.forceQuality();
    const q = document.getElementById('movie_player').getPlaybackQuality();
    return { ok: q === 'hd720', quality: q };
  });
  check('Force 720p quality', q720.quality === 'hd720', `got ${q720.quality}`);

  // Reset to max
  await page.evaluate(() => { window.__ytfm_settings.quality = 'max'; });
  await retry(page, () => { window.__ytfm.forceQuality(); const q = document.getElementById('movie_player').getPlaybackQuality(); const levels = document.getElementById('movie_player').getAvailableQualityLevels(); return { ok: q === levels[0] }; });

  // ── Test 3: Playback speed (1.5x via player API) ──
  await page.evaluate(() => { window.__ytfm_settings.playbackSpeed = 1.5; });
  const speed15 = await retry(page, () => {
    window.__ytfm.forcePlaybackSpeed();
    const r = document.getElementById('movie_player').getPlaybackRate();
    return { ok: r === 1.5, rate: r };
  });
  check('Playback speed 1.5x (player API)', speed15.rate === 1.5, `got ${speed15.rate}`);

  // ── Test 4: Playback speed (3x bypass) ──
  await page.evaluate(() => { window.__ytfm_settings.playbackSpeed = 3; });
  const speed3 = await page.evaluate(() => {
    window.__ytfm.forcePlaybackSpeed();
    const video = document.querySelector('video');
    return { videoRate: video?.playbackRate, playerRate: document.getElementById('movie_player').getPlaybackRate() };
  });
  const rates = await page.evaluate(() => document.getElementById('movie_player').getAvailablePlaybackRates());
  const hasPremium3x = rates.includes(3);
  if (hasPremium3x) {
    check('Playback speed 3x (Premium native)', speed3.playerRate === 3, `player=${speed3.playerRate}`);
  } else {
    check('Playback speed 3x (video bypass)', Math.abs(speed3.videoRate - 3) < 0.01, `video=${speed3.videoRate}, player=${speed3.playerRate}`);
  }

  // Reset speed
  await page.evaluate(() => {
    window.__ytfm_settings.playbackSpeed = 1;
    document.querySelector('video').playbackRate = 1;
    document.getElementById('movie_player').setPlaybackRate(1);
  });

  // ── Test 5: Voice boost ──
  const vbResult = await page.evaluate(() => {
    const p = document.getElementById('movie_player');
    if (!p.setVoiceBoostUserPreference) return null;
    window.__ytfm_settings.voiceBoost = true;
    window.__ytfm.forceVoiceBoost();
    const afterOn = p.getVoiceBoostUserPreference?.();
    window.__ytfm_settings.voiceBoost = false;
    window.__ytfm.forceVoiceBoost();
    const afterOff = p.getVoiceBoostUserPreference?.();
    return { afterOn, afterOff };
  });
  if (vbResult === null) {
    check('Voice boost', null, 'API not available');
  } else {
    check('Voice boost toggle', vbResult.afterOn === 1 && vbResult.afterOff === 0,
      `on=${vbResult.afterOn}, off=${vbResult.afterOff}`);
  }

  // ── Test 6: Stable volume (DRC) ──
  const drcResult = await page.evaluate(() => {
    const p = document.getElementById('movie_player');
    if (!p.setDrcUserPreference) return null;
    window.__ytfm_settings.stableVolume = true;
    window.__ytfm.forceStableVolume();
    const afterOn = p.getDrcUserPreference?.();
    window.__ytfm_settings.stableVolume = false;
    window.__ytfm.forceStableVolume();
    const afterOff = p.getDrcUserPreference?.();
    // Reset
    window.__ytfm_settings.stableVolume = true;
    window.__ytfm.forceStableVolume();
    return { afterOn, afterOff };
  });
  if (drcResult === null) {
    check('Stable volume (DRC)', null, 'API not available');
  } else {
    check('Stable volume (DRC) toggle', drcResult.afterOn === 1 && drcResult.afterOff === 0,
      `on=${drcResult.afterOn}, off=${drcResult.afterOff}`);
  }

  // ── Test 7: Best audio quality ──
  const audioResult = await page.evaluate(() => {
    const p = document.getElementById('movie_player');
    if (!p.setUserAudioQualitySetting) return { val: null, reason: 'no API' };
    // Headless Chrome without audio hardware caps at 2 (normal)
    window.__ytfm_settings.bestAudio = true;
    window.__ytfm.forceBestAudio();
    const val = p.getUserAudioQualitySetting?.();
    const hasHqa = p.hasHqaAudioTrack?.();
    return { val, hasHqa };
  });
  if (audioResult.val === null) {
    check('Best audio quality', null, 'API not available');
  } else if (!audioResult.hasHqa && audioResult.val === 2) {
    check('Best audio quality', null, 'no HQA support on this Chrome (headless/no audio hw)');
  } else {
    check('Best audio quality (setting=3)', audioResult.val === 3, `got ${audioResult.val}`);
  }

  // ── Test 8: Ambient mode ──
  const ambientResult = await retry(page, () => {
    const p = document.getElementById('movie_player');
    if (!p.updateCinematicSettings) return { ok: true, active: null };
    window.__ytfm_settings.ambientMode = true;
    window.__ytfm.forceAmbientMode();
    const wf = document.querySelector('ytd-watch-flexy');
    const active = wf?.hasAttribute('cinematics-active') ?? false;
    return { ok: active, active };
  });
  if (ambientResult.active === null) {
    check('Ambient mode', null, 'API not available');
  } else {
    check('Ambient mode', ambientResult.active, `active=${ambientResult.active}`);
  }

  // ── Test 9: Theatre mode ──
  const theatreResult = await retry(page, () => {
    window.__ytfm_settings.theatre = true;
    window.__ytfm.forceTheatreMode();
    const wf = document.querySelector('ytd-watch-flexy');
    const t = wf?.hasAttribute('theater') ?? false;
    return { ok: t, theater: t };
  });
  check('Theatre mode', theatreResult.theater, `theater=${theatreResult.theater}`);

  // ── Test 10: Playback info ──
  const info = await page.evaluate(() => window.__ytfm.getPlaybackInfo());
  check('getPlaybackInfo()', !info.error && info.quality && info.quality !== '?',
    `quality=${info.quality}, itag=${info.itag}, rate=${info.playbackRate}`);

  // ── Report available Premium features ──
  const premiumInfo = await page.evaluate(() => {
    const p = document.getElementById('movie_player');
    return {
      rates: p.getAvailablePlaybackRates?.(),
      qualityData: (p.getAvailableQualityData?.() ?? []).map(q => ({
        label: q.qualityLabel,
        premium: !!q.paygatedQualityDetails,
      })),
    };
  });
  const maxRate = Math.max(...(premiumInfo.rates || [1]));
  console.log(`  INFO Premium speeds: ${maxRate > 2 ? 'YES (up to ' + maxRate + 'x)' : 'NO (max 2x)'}`);
  const premiumQualities = premiumInfo.qualityData.filter(q => q.premium);
  if (premiumQualities.length) {
    console.log(`  INFO Premium qualities: ${premiumQualities.map(q => q.label).join(', ')}`);
  }

  await page.close();
}

(async () => {
  console.log(`Connecting to Chrome at ${CDP_URL}...`);
  let browser;
  try {
    browser = await chromium.connectOverCDP(CDP_URL);
  } catch (e) {
    console.error(`Failed: ${e.message}`);
    process.exit(1);
  }

  const context = browser.contexts()[0];
  console.log('Connected.');

  for (const [label, url] of Object.entries(VIDEOS)) {
    await testVideo(context, label, url);
  }

  console.log(`\n═══════════════════════════════════════════════════`);
  console.log(`Results: ${passed} passed, ${failed} failed, ${skipped} skipped`);
  console.log(`═══════════════════════════════════════════════════`);

  await browser.close();
  process.exit(failed > 0 ? 1 : 0);
})();
