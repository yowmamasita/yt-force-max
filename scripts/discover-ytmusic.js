#!/usr/bin/env node
// Discover YouTube Music's player APIs and DOM structure via CDP
// Usage: node scripts/discover-ytmusic.js [cdp-url]

const { chromium } = require('playwright');

const CDP_URL = process.argv[2] || 'http://localhost:9222';
const TEST_URL = 'https://music.youtube.com/watch?v=9bZkp7q19f0';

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
    console.log('\n✓ #movie_player found');
  } catch {
    console.log('\n✗ #movie_player NOT found');
  }

  // Wait for playback to start
  try {
    await page.waitForFunction(() => {
      const p = document.getElementById('movie_player');
      return p?.getPlaybackQuality?.() && p.getPlaybackQuality() !== 'unknown';
    }, { timeout: 20000 });
  } catch {
    console.log('  Warning: playback quality still unknown after 20s');
  }

  const results = await page.evaluate(() => {
    const data = {};

    // ── Page structure ──
    data.pageContainers = {
      'ytd-watch-flexy': !!document.querySelector('ytd-watch-flexy'),
      'ytmusic-player-page': !!document.querySelector('ytmusic-player-page'),
      'ytmusic-player': !!document.querySelector('ytmusic-player'),
      'ytmusic-player-bar': !!document.querySelector('ytmusic-player-bar'),
      'ytmusic-app': !!document.querySelector('ytmusic-app'),
      '#player': !!document.querySelector('#player'),
      '#movie_player': !!document.querySelector('#movie_player'),
    };

    // ── Player API probe ──
    const player = document.getElementById('movie_player');
    if (!player) {
      data.error = 'No movie_player';
      return data;
    }

    // Quality
    data.quality = {
      current: player.getPlaybackQuality?.(),
      levels: player.getAvailableQualityLevels?.(),
      data: player.getAvailableQualityData?.()?.map(q => ({
        quality: q.quality,
        label: q.qualityLabel,
        formatId: q.formatId,
        premium: !!q.paygatedQualityDetails,
      })),
    };

    // Speed
    data.speed = {
      current: player.getPlaybackRate?.(),
      available: player.getAvailablePlaybackRates?.(),
    };

    // Audio
    data.audio = {
      qualitySetting: player.getUserAudioQualitySetting?.(),
      hasHqa: player.hasHqaAudioTrack?.(),
      voiceBoostPref: player.getVoiceBoostUserPreference?.(),
      drcPref: player.getDrcUserPreference?.(),
      hasSetVoiceBoost: !!player.setVoiceBoostUserPreference,
      hasSetDrc: !!player.setDrcUserPreference,
      hasSetAudioQuality: !!player.setUserAudioQualitySetting,
    };

    // Cinematic/Ambient
    data.ambient = {
      hasUpdateCinematic: !!player.updateCinematicSettings,
      ytmusicPlayerPage: document.querySelector('ytmusic-player-page')?.hasAttribute?.('cinematics-active'),
      ytdWatchFlexy: document.querySelector('ytd-watch-flexy')?.hasAttribute?.('cinematics-active'),
    };

    // Theatre
    data.theatre = {
      theatreBtn: !!document.querySelector('.ytp-size-button'),
      ytdTheater: document.querySelector('ytd-watch-flexy')?.hasAttribute?.('theater'),
    };

    // Video stats
    data.stats = player.getVideoStats?.();

    // Navigation events - check what's registered
    data.url = {
      pathname: window.location.pathname,
      hostname: window.location.hostname,
    };

    // Enumerate player methods relevant to music
    const musicMethods = [];
    for (const key of Object.getOwnPropertyNames(Object.getPrototypeOf(player))) {
      if (typeof player[key] === 'function' && (
        key.toLowerCase().includes('audio') ||
        key.toLowerCase().includes('music') ||
        key.toLowerCase().includes('track') ||
        key.toLowerCase().includes('quality') ||
        key.toLowerCase().includes('playback') ||
        key.toLowerCase().includes('volume') ||
        key.toLowerCase().includes('drc') ||
        key.toLowerCase().includes('voice') ||
        key.toLowerCase().includes('cinematic') ||
        key.toLowerCase().includes('ambient')
      )) {
        musicMethods.push(key);
      }
    }
    data.relevantMethods = musicMethods.sort();

    // Check for ytmusic-specific elements
    const ytmApp = document.querySelector('ytmusic-app');
    if (ytmApp) {
      data.ytmusicApp = {
        tagName: ytmApp.tagName,
        attributes: Array.from(ytmApp.attributes).map(a => `${a.name}=${a.value}`),
      };
    }

    // Check nav bar player (mini player at bottom)
    const playerBar = document.querySelector('ytmusic-player-bar');
    if (playerBar) {
      data.playerBar = {
        exists: true,
        attributes: Array.from(playerBar.attributes).map(a => a.name),
      };
    }

    return data;
  });

  console.log('\n══════════════════════════════════════════');
  console.log('YouTube Music Discovery Results');
  console.log('══════════════════════════════════════════');
  console.log(JSON.stringify(results, null, 2));

  // Test navigation event
  console.log('\n── Testing navigation events ──');
  const navEvents = await page.evaluate(() => {
    return new Promise((resolve) => {
      const events = [];
      const listener = (e) => events.push(e.type);

      document.addEventListener('yt-navigate-finish', listener);
      document.addEventListener('yt-page-data-updated', listener);
      document.addEventListener('yt-navigate-start', listener);
      document.addEventListener('state-changed', listener);

      // Try navigating within YouTube Music
      const links = document.querySelectorAll('a[href*="/watch"]');
      if (links.length > 1) {
        links[1].click();
      }

      setTimeout(() => {
        document.removeEventListener('yt-navigate-finish', listener);
        document.removeEventListener('yt-page-data-updated', listener);
        document.removeEventListener('yt-navigate-start', listener);
        document.removeEventListener('state-changed', listener);
        resolve(events);
      }, 5000);
    });
  });
  console.log('Navigation events captured:', navEvents);

  await page.close();
  await browser.close();
})();
