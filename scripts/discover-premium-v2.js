#!/usr/bin/env node
// Premium discovery v2: full page loads, longer waits, focused probes
// Usage: node scripts/discover-premium-v2.js

const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const OUTPUT_DIR = path.resolve(__dirname, '..', 'api-discovery');

const VIDEOS = {
  '4k-hdr':  'https://www.youtube.com/watch?v=LXb3EKWsInQ',
  '4k-sdr':  'https://www.youtube.com/watch?v=aqz-KE-bpKQ',
  '1080p':   'https://www.youtube.com/watch?v=9bZkp7q19f0',
  'music':   'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
};

async function waitForPlayerReady(page) {
  await page.waitForSelector('#movie_player', { timeout: 30000 });
  // Click play if needed
  try {
    const playBtn = page.locator('.ytp-large-play-button');
    if (await playBtn.isVisible({ timeout: 3000 })) await playBtn.click();
  } catch {}
  try {
    await page.evaluate(() => document.getElementById('movie_player')?.playVideo?.());
  } catch {}

  // Wait for quality levels AND video stats to be populated
  await page.waitForFunction(() => {
    const p = document.getElementById('movie_player');
    if (!p) return false;
    const levels = p.getAvailableQualityLevels?.();
    const q = p.getPlaybackQuality?.();
    return levels?.length > 0 && levels[0] !== 'auto' && q && q !== 'unknown';
  }, { timeout: 45000 });

  // Let video fully settle
  await page.waitForTimeout(5000);
}

async function probeVideo(page) {
  return page.evaluate(() => {
    const player = document.getElementById('movie_player');
    if (!player) return { error: 'No player found' };
    const video = document.querySelector('video');

    const result = {
      url: window.location.href,
      currentQuality: player.getPlaybackQuality?.(),
      maxQuality: player.getMaxPlaybackQuality?.(),
      qualityPreference: player.getUserPlaybackQualityPreference?.(),
      preferredQuality: player.getPreferredQuality?.(),
    };

    // Quality data (includes premium enhanced bitrate flags)
    result.qualityData = (player.getAvailableQualityData?.() ?? []).map(q => ({
      quality: q.quality,
      qualityLabel: q.qualityLabel,
      formatId: q.formatId,
      isPremium: !!q.paygatedQualityDetails,
      premiumText: q.paygatedQualityDetails?.paygatedIndicatorText,
      isPlayable: q.isPlayable,
    }));

    result.qualityLevels = player.getAvailableQualityLevels?.();
    result.qualityLabels = player.getAvailableQualityLabels?.();
    result.qualityDataAndMessaging = player.getAvailableQualityDataAndMessaging?.();

    // Paygated audio (Premium HQ audio)
    result.paygatedAudio = player.getPaygatedAudioQualityData?.();
    result.hasHqaAudio = player.hasHqaAudioTrack?.();
    result.hasDrcAudio = player.hasDrcAudioTrack?.();
    result.audioQualitySetting = player.getUserAudioQualitySetting?.();
    result.audioQualityState = player.getAudioQualitySettingState?.();

    // Voice boost & DRC
    result.voiceBoostState = player.getVoiceBoostState?.();
    result.voiceBoostPref = player.getVoiceBoostUserPreference?.();
    result.drcState = player.getDrcState?.();
    result.drcPref = player.getDrcUserPreference?.();

    // Playback rates
    result.playbackRates = player.getAvailablePlaybackRates?.();
    result.currentRate = player.getPlaybackRate?.();

    // Audio tracks
    result.audioTrack = player.getAudioTrack?.();
    result.audioTracksAvailable = player.getAvailableAudioTracks?.();

    // Video stats
    result.videoStats = player.getVideoStats?.();

    // Subtitles
    result.subtitlesOn = player.isSubtitlesOn?.();
    result.subtitlesSettings = player.getSubtitlesUserSettings?.();

    // Ambient
    const wf = document.querySelector('ytd-watch-flexy');
    result.theatreMode = wf?.hasAttribute('theater');
    result.ambientMode = wf?.hasAttribute('cinematics-active');

    // Streaming data from ytInitialPlayerResponse (may be stale after SPA nav)
    // Use the player's internal response instead
    try {
      const pr = player.getPlayerResponse?.();
      if (pr) {
        const parsed = typeof pr === 'string' ? JSON.parse(pr) : pr;
        const sd = parsed.streamingData;
        if (sd) {
          result.premiumVideoFormats = sd.adaptiveFormats
            ?.filter(f => f.mimeType?.startsWith('video/'))
            ?.filter(f => [356, 616, 712, 721].includes(f.itag))
            ?.map(f => ({
              itag: f.itag,
              mimeType: f.mimeType,
              bitrate: f.bitrate,
              qualityLabel: f.qualityLabel,
              width: f.width,
              height: f.height,
            }));

          result.audioFormats = sd.adaptiveFormats
            ?.filter(f => f.mimeType?.startsWith('audio/'))
            ?.map(f => ({
              itag: f.itag,
              mimeType: f.mimeType,
              bitrate: f.bitrate,
              audioChannels: f.audioChannels,
              audioSampleRate: f.audioSampleRate,
              audioQuality: f.audioQuality,
              spatialAudioType: f.spatialAudioType,
              isDrc: f.isDrc,
              audioTrackId: f.audioTrackId,
              xtags: f.xtags,
            }));

          result.premiumAudioFormats = sd.adaptiveFormats
            ?.filter(f => f.mimeType?.startsWith('audio/') && [141, 774].includes(f.itag))
            ?.map(f => ({
              itag: f.itag,
              mimeType: f.mimeType,
              bitrate: f.bitrate,
              audioChannels: f.audioChannels,
            }));

          result.surroundFormats = sd.adaptiveFormats
            ?.filter(f => f.audioChannels > 2 || f.spatialAudioType)
            ?.map(f => ({
              itag: f.itag,
              mimeType: f.mimeType,
              bitrate: f.bitrate,
              audioChannels: f.audioChannels,
              spatialAudioType: f.spatialAudioType,
            }));
        }
        result.audioConfig = parsed.playerConfig?.audioConfig;
      }
    } catch (e) {
      result.playerResponseError = e.message;
    }

    // Also check ytInitialPlayerResponse (fresh on full page load)
    try {
      const ipr = window.ytInitialPlayerResponse;
      if (ipr?.streamingData) {
        const sd = ipr.streamingData;
        result.iprPremiumVideo = sd.adaptiveFormats
          ?.filter(f => [356, 616, 712, 721].includes(f.itag))
          ?.map(f => ({ itag: f.itag, mimeType: f.mimeType, qualityLabel: f.qualityLabel, bitrate: f.bitrate }));
        result.iprPremiumAudio = sd.adaptiveFormats
          ?.filter(f => [141, 774].includes(f.itag))
          ?.map(f => ({ itag: f.itag, mimeType: f.mimeType, bitrate: f.bitrate }));
        result.iprSurround = sd.adaptiveFormats
          ?.filter(f => f.audioChannels > 2 || f.spatialAudioType)
          ?.map(f => ({ itag: f.itag, mimeType: f.mimeType, audioChannels: f.audioChannels, spatialAudioType: f.spatialAudioType, bitrate: f.bitrate }));
      }
    } catch {}

    // ytcfg premium indicators
    try {
      const ytcfg = window.ytcfg;
      if (ytcfg?.get) {
        result.ytcfg = {
          LOGGED_IN: ytcfg.get('LOGGED_IN'),
          IS_SUBSCRIBER: ytcfg.get('IS_SUBSCRIBER'),
          PLAYER_VARS: ytcfg.get('PLAYER_VARS'),
        };
        // Dump ALL ytcfg keys
        const allKeys = Object.keys(ytcfg.data_ || {});
        result.ytcfgPremiumKeys = allKeys.filter(k =>
          /premium|subscri|member|pay|hqa|enhanced|boost|drc|audio.*quality|tier/i.test(k)
        );
        // Get values for premium-related keys
        result.ytcfgPremiumValues = {};
        for (const k of result.ytcfgPremiumKeys) {
          try {
            result.ytcfgPremiumValues[k] = ytcfg.get(k);
          } catch {}
        }
      }
    } catch {}

    // Try setting >2x speed via video element
    if (video) {
      const originalRate = video.playbackRate;
      video.playbackRate = 3;
      result.speedTest = {
        setTo3: video.playbackRate,
        playerReports: player.getPlaybackRate?.(),
      };
      video.playbackRate = originalRate;
    }

    return result;
  });
}

(async () => {
  console.log('Connecting to Chrome on localhost:9222...');
  let browser;
  try {
    browser = await chromium.connectOverCDP('http://localhost:9222');
  } catch (e) {
    console.error('Failed to connect. Make sure Chrome is running with --remote-debugging-port=9222');
    process.exit(1);
  }

  const context = browser.contexts()[0];

  // Use a fresh tab for each video (full page load, not SPA)
  const results = {};

  for (const [label, url] of Object.entries(VIDEOS)) {
    console.log(`\n── ${label}: ${url} ──`);
    const page = await context.newPage();
    await page.goto(url, { waitUntil: 'load', timeout: 30000 });

    try {
      console.log('  Waiting for player...');
      await waitForPlayerReady(page);
      console.log('  Probing...');
      results[label] = await probeVideo(page);
    } catch (e) {
      console.log(`  FAILED: ${e.message.slice(0, 80)}`);
      results[label] = { error: e.message };
    }

    await page.close();
  }

  // Write results
  fs.mkdirSync(OUTPUT_DIR, { recursive: true });
  const outFile = path.join(OUTPUT_DIR, `premium-v2-${Date.now()}.json`);
  fs.writeFileSync(outFile, JSON.stringify(results, null, 2));

  // ── Summary ──
  console.log('\n═══════════════════════════════════════════════════');
  console.log('PREMIUM DISCOVERY V2 SUMMARY');
  console.log('═══════════════════════════════════════════════════');

  for (const [label, d] of Object.entries(results)) {
    if (d.error) { console.log(`\n── ${label} ── FAILED`); continue; }

    console.log(`\n── ${label}: ${d.url} ──`);
    console.log(`  Quality: ${d.currentQuality} (max: ${d.maxQuality}, pref: ${d.qualityPreference})`);
    console.log(`  Stats: itag=${d.videoStats?.fmt} ${d.videoStats?.vw}x${d.videoStats?.vh}`);

    // ytcfg
    console.log(`  Logged in: ${d.ytcfg?.LOGGED_IN}, Subscriber: ${d.ytcfg?.IS_SUBSCRIBER}`);
    if (d.ytcfgPremiumKeys?.length) {
      console.log(`  Premium ytcfg keys: ${d.ytcfgPremiumKeys.join(', ')}`);
      for (const [k, v] of Object.entries(d.ytcfgPremiumValues || {})) {
        console.log(`    ${k} = ${JSON.stringify(v)}`);
      }
    }

    // Playback rates
    const rates = d.playbackRates;
    if (rates) {
      const maxR = Math.max(...rates);
      console.log(`  Playback rates: [${rates.join(', ')}] max=${maxR}x${maxR > 2 ? ' ★PREMIUM' : ''}`);
    }

    // Speed bypass test
    if (d.speedTest) {
      console.log(`  Speed bypass test: video.playbackRate=3 → actual=${d.speedTest.setTo3}, player reports=${d.speedTest.playerReports}`);
    }

    // Quality levels
    if (d.qualityData?.length) {
      console.log('  Quality levels:');
      for (const q of d.qualityData) {
        const flags = [];
        if (q.isPremium) flags.push('★PREMIUM: ' + q.premiumText);
        console.log(`    ${q.qualityLabel} (itag ${q.formatId})${flags.length ? ' ' + flags.join(' ') : ''}`);
      }
    }

    // Premium video formats
    if (d.premiumVideoFormats?.length || d.iprPremiumVideo?.length) {
      console.log('  ★ Premium video formats:');
      for (const f of (d.premiumVideoFormats || d.iprPremiumVideo || [])) {
        console.log(`    itag ${f.itag}: ${f.mimeType} ${f.qualityLabel || ''} ${f.bitrate ? Math.round(f.bitrate / 1000) + 'kbps' : ''}`);
      }
    }

    // Audio
    console.log(`  Audio: quality=${d.audioQualitySetting} (state=${d.audioQualityState}) HQA=${d.hasHqaAudio} DRC=${d.hasDrcAudio}`);
    console.log(`  Voice boost: state=${d.voiceBoostState} pref=${d.voiceBoostPref}`);
    console.log(`  Stable volume (DRC): state=${d.drcState} pref=${d.drcPref}`);

    // Premium audio
    if (d.premiumAudioFormats?.length || d.iprPremiumAudio?.length) {
      console.log('  ★ Premium audio formats:');
      for (const f of (d.premiumAudioFormats || d.iprPremiumAudio || [])) {
        console.log(`    itag ${f.itag}: ${f.mimeType} ${f.bitrate ? Math.round(f.bitrate / 1000) + 'kbps' : ''}`);
      }
    }
    if (d.paygatedAudio?.length) {
      console.log('  ★ Paygated audio data:');
      for (const a of d.paygatedAudio) console.log(`    ${JSON.stringify(a)}`);
    }

    // Surround
    const surround = d.surroundFormats || d.iprSurround || [];
    if (surround.length) {
      console.log('  Surround/Spatial audio:');
      for (const s of surround) {
        console.log(`    itag ${s.itag}: ${s.audioChannels}ch ${s.spatialAudioType || ''} ${s.mimeType} ${s.bitrate ? Math.round(s.bitrate / 1000) + 'kbps' : ''}`);
      }
    }

    // Audio tracks
    if (d.audioTracksAvailable?.length) {
      console.log(`  Audio tracks: ${d.audioTracksAvailable.length}`);
      for (const t of d.audioTracksAvailable) console.log(`    ${JSON.stringify(t)}`);
    }

    // Audio config
    if (d.audioConfig) {
      console.log(`  Audio config: loudness=${d.audioConfig.loudnessDb}dB target=${d.audioConfig.loudnessTargetLkfs}LKFS`);
    }

    console.log(`  Theatre: ${d.theatreMode}, Ambient: ${d.ambientMode}`);
  }

  console.log('\n═══════════════════════════════════════════════════');
  console.log(`Full data: ${outFile}`);
})();
