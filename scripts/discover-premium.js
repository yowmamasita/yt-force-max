#!/usr/bin/env node
// Discovery script for Premium account via CDP on localhost:9222
// Usage: node scripts/discover-premium.js [video-url]

const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const OUTPUT_DIR = path.resolve(__dirname, '..', 'api-discovery');

const VIDEOS = {
  '4k-hdr':  'https://www.youtube.com/watch?v=LXb3EKWsInQ',
  '4k-sdr':  'https://www.youtube.com/watch?v=aqz-KE-bpKQ',
  'atmos':   'https://www.youtube.com/watch?v=wPqtzJRV5s4',
  'music':   'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
  '1080p':   'https://www.youtube.com/watch?v=9bZkp7q19f0',
};

const targetUrl = process.argv[2] || VIDEOS['4k-hdr'];

async function waitForPlayer(page) {
  await page.waitForSelector('#movie_player', { timeout: 20000 });
  try {
    await page.evaluate(() => {
      document.getElementById('movie_player')?.playVideo?.();
    });
  } catch {}
  await page.waitForFunction(() => {
    const p = document.getElementById('movie_player');
    if (!p) return false;
    const levels = p.getAvailableQualityLevels?.();
    return levels && levels.length > 0 && levels[0] !== 'auto';
  }, { timeout: 30000 });
  await page.waitForTimeout(5000);
}

async function discoverAll(page) {
  return page.evaluate(() => {
    const player = document.getElementById('movie_player');
    if (!player) return { error: 'No player found' };

    const result = {
      _meta: {
        url: window.location.href,
        timestamp: new Date().toISOString(),
        userAgent: navigator.userAgent,
      },
    };

    // ── Enumerate all methods ──
    const methods = {};
    const seen = new Set();
    let obj = player;
    while (obj && obj !== HTMLElement.prototype) {
      for (const key of Object.getOwnPropertyNames(obj)) {
        if (seen.has(key)) continue;
        seen.add(key);
        try {
          if (typeof player[key] === 'function') {
            methods[key] = { type: 'function' };
          }
        } catch {}
      }
      obj = Object.getPrototypeOf(obj);
    }

    // Call all getter-like methods
    const getterPatterns = [
      'get', 'is', 'has', 'can', 'should', 'supports',
      'Available', 'Current', 'Playback', 'Quality', 'Audio',
      'Video', 'Player', 'Caption', 'Subtitle', 'Speed', 'Rate',
      'Volume', 'Mute', 'Loop', 'Shuffle', 'HDR', 'Hdr',
      'Premium', 'Format', 'Codec', 'Bitrate', 'Resolution',
      'Spatial', 'Surround', 'Dolby', 'Atmos', 'Track',
      'Stats', 'Debug', 'Info', 'State', 'Duration', 'Time',
      'Fullscreen', 'Theater', 'Theatre', 'Mini', 'Pip',
      'Ambient', 'Dark', 'Annotation', 'Watermark', 'Ad',
      'Storyboard', 'Thumbnail', 'Chapter', 'Segment',
      'Drc', 'Voice', 'Boost', 'Sleep', 'Hqa',
    ];

    for (const name of Object.keys(methods)) {
      const isGetter = getterPatterns.some(p => name.startsWith(p) || name.includes(p));
      if (!isGetter) continue;
      try {
        const val = player[name]();
        if (val !== undefined && val !== null) {
          methods[name] = { type: 'function', returnValue: JSON.parse(JSON.stringify(val)) };
        }
      } catch (e) {
        methods[name] = { type: 'function', error: e.message?.slice(0, 200) };
      }
    }
    result.methods = methods;
    result.methodNames = Object.keys(methods).sort();

    // ── Premium-specific probes ──
    result.premium = {
      qualityData: player.getAvailableQualityData?.() ?? [],
      qualityDataAndMessaging: player.getAvailableQualityDataAndMessaging?.() ?? {},
      paygatedAudioQualityData: player.getPaygatedAudioQualityData?.() ?? [],
      userAudioQualitySetting: player.getUserAudioQualitySetting?.(),
      audioQualitySettingState: player.getAudioQualitySettingState?.(),
      hasHqaAudioTrack: player.hasHqaAudioTrack?.(),
      hasDrcAudioTrack: player.hasDrcAudioTrack?.(),
      drcState: player.getDrcState?.(),
      drcUserPreference: player.getDrcUserPreference?.(),
      voiceBoostState: player.getVoiceBoostState?.(),
      voiceBoostUserPreference: player.getVoiceBoostUserPreference?.(),
      playbackRates: player.getAvailablePlaybackRates?.(),
      playbackRate: player.getPlaybackRate?.(),
      userQualityPreference: player.getUserPlaybackQualityPreference?.(),
      preferredQuality: player.getPreferredQuality?.(),
    };

    // ── Audio tracks ──
    result.audioTracks = {
      current: player.getAudioTrack?.(),
      available: player.getAvailableAudioTracks?.(),
      audioTrackState: player.getAudioTrackState?.(),
    };

    // ── Video stats ──
    result.videoStats = player.getVideoStats?.() ?? {};

    // ── ytInitialPlayerResponse deep dive ──
    try {
      const ipr = window.ytInitialPlayerResponse;
      if (ipr) {
        const sd = ipr.streamingData;

        result.streamingData = {
          adaptiveFormats: sd?.adaptiveFormats?.map(f => ({
            itag: f.itag,
            mimeType: f.mimeType,
            bitrate: f.bitrate,
            averageBitrate: f.averageBitrate,
            width: f.width,
            height: f.height,
            fps: f.fps,
            qualityLabel: f.qualityLabel,
            quality: f.quality,
            audioQuality: f.audioQuality,
            audioChannels: f.audioChannels,
            audioSampleRate: f.audioSampleRate,
            colorInfo: f.colorInfo,
            loudnessDb: f.loudnessDb,
            spatialAudioType: f.spatialAudioType,
            isDrc: f.isDrc,
            highReplication: f.highReplication,
            audioTrackId: f.audioTrackId,
            xtags: f.xtags,
            contentLength: f.contentLength,
          })),
          formats: sd?.formats?.map(f => ({
            itag: f.itag,
            mimeType: f.mimeType,
            bitrate: f.bitrate,
            width: f.width,
            height: f.height,
            qualityLabel: f.qualityLabel,
            quality: f.quality,
            audioQuality: f.audioQuality,
            audioChannels: f.audioChannels,
          })),
        };

        result.audioConfig = ipr.playerConfig?.audioConfig;

        const captions = ipr.captions?.playerCaptionsTracklistRenderer;
        result.captionData = {
          captionTracks: captions?.captionTracks?.map(t => ({
            languageCode: t.languageCode,
            name: t.name?.simpleText || t.name?.runs?.[0]?.text,
            kind: t.kind,
            isTranslatable: t.isTranslatable,
          })),
          audioTracks: captions?.audioTracks,
          defaultAudioTrackIndex: captions?.defaultAudioTrackIndex,
        };

        // Player attestation / Premium status indicators
        result.playerAttestationData = {
          playabilityStatus: ipr.playabilityStatus?.status,
          reason: ipr.playabilityStatus?.reason,
          isPremium: !!ipr.playabilityStatus?.miniplayer?.miniplayerRenderer,
        };
      }
    } catch {}

    // ── Ambient mode / cinematics ──
    try {
      const wf = document.querySelector('ytd-watch-flexy');
      const attrs = {};
      if (wf) {
        for (const attr of wf.attributes) {
          if (/ambient|cinema|theater|theatre|dark|fullbleed|premium|enhanced/i.test(attr.name)) {
            attrs[attr.name] = attr.value;
          }
        }
      }
      result.watchFlexyAttrs = attrs;
    } catch {}

    // ── Explore yt globals for premium-related data ──
    try {
      const ytcfg = window.ytcfg;
      if (ytcfg?.get) {
        result.ytcfg = {
          LOGGED_IN: ytcfg.get('LOGGED_IN'),
          IS_SUBSCRIBER: ytcfg.get('IS_SUBSCRIBER'),
          PLAYER_CONFIG: ytcfg.get('PLAYER_CONFIG') ? '(present)' : null,
          INNERTUBE_CONTEXT_CLIENT_NAME: ytcfg.get('INNERTUBE_CONTEXT_CLIENT_NAME'),
          INNERTUBE_CONTEXT_CLIENT_VERSION: ytcfg.get('INNERTUBE_CONTEXT_CLIENT_VERSION'),
        };
        // Dump all ytcfg keys to find premium-related ones
        const allKeys = ytcfg.get ? Object.keys(ytcfg.data_ || {}) : [];
        result.ytcfgKeys = allKeys.filter(k =>
          /premium|subscribe|member|pay|hqa|enhanced|boost|drc|audio.*quality/i.test(k)
        );
      }
    } catch {}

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
    console.error('Launch Chrome with: /Applications/Google\\ Chrome.app/Contents/MacOS/Google\\ Chrome --remote-debugging-port=9222');
    process.exit(1);
  }

  const contexts = browser.contexts();
  console.log(`Connected. Found ${contexts.length} context(s).`);

  const context = contexts[0];
  const pages = context.pages();
  console.log(`Found ${pages.length} page(s).`);

  // Try to find an existing YouTube tab, or open a new one
  let page = pages.find(p => p.url().includes('youtube.com/watch'));
  let openedNew = false;

  if (!page) {
    console.log(`No YouTube video tab found. Opening ${targetUrl}...`);
    page = await context.newPage();
    await page.goto(targetUrl, { waitUntil: 'domcontentloaded' });
    openedNew = true;
  } else {
    console.log(`Using existing YouTube tab: ${page.url()}`);
    // Navigate to our target video if different
    if (!page.url().includes(targetUrl.split('v=')[1])) {
      console.log(`Navigating to: ${targetUrl}`);
      await page.goto(targetUrl, { waitUntil: 'domcontentloaded' });
    }
  }

  console.log('Waiting for player...');
  await waitForPlayer(page);

  console.log('Running Premium discovery on primary video...');
  const primary = await discoverAll(page);

  // Test additional videos for premium-specific formats
  const results = { primary };

  for (const [label, url] of Object.entries(VIDEOS)) {
    if (url === targetUrl) continue;
    console.log(`\nTesting ${label}: ${url}...`);
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    try {
      await waitForPlayer(page);
      results[label] = await discoverAll(page);
    } catch (e) {
      results[label] = { error: e.message };
      console.log(`  Failed: ${e.message.slice(0, 80)}`);
    }
  }

  // Write full results
  fs.mkdirSync(OUTPUT_DIR, { recursive: true });
  const outFile = path.join(OUTPUT_DIR, `premium-discovery-${Date.now()}.json`);
  fs.writeFileSync(outFile, JSON.stringify(results, null, 2));
  console.log(`\nFull results: ${outFile}`);

  // ── Print comparative summary ──
  console.log('\n═══════════════════════════════════════════════════');
  console.log('PREMIUM DISCOVERY SUMMARY');
  console.log('═══════════════════════════════════════════════════');

  for (const [label, data] of Object.entries(results)) {
    if (data.error) {
      console.log(`\n── ${label} ── ERROR: ${data.error.slice(0, 80)}`);
      continue;
    }

    console.log(`\n── ${label}: ${data._meta?.url ?? '?'} ──`);

    // Premium status
    const cfg = data.ytcfg || {};
    console.log(`  Logged in: ${cfg.LOGGED_IN}, Subscriber: ${cfg.IS_SUBSCRIBER}`);
    if (data.ytcfgKeys?.length) console.log(`  Premium-related ytcfg keys: ${data.ytcfgKeys.join(', ')}`);

    // Playback rates
    const rates = data.premium?.playbackRates;
    if (rates) {
      const max = Math.max(...rates);
      console.log(`  Playback rates: [${rates.join(', ')}]  max=${max}x ${max > 2 ? '★ PREMIUM SPEEDS' : ''}`);
    }

    // Quality data with premium flags
    const qd = data.premium?.qualityData;
    if (qd?.length) {
      console.log('  Quality levels:');
      for (const q of qd) {
        const flags = [];
        if (q.paygatedQualityDetails) flags.push('PREMIUM');
        if (q.isPlayable === false) flags.push('LOCKED');
        console.log(`    ${q.qualityLabel || q.quality} (itag ${q.formatId})${flags.length ? ' [' + flags.join(', ') + ']' : ''}`);
      }
    }

    // Premium audio
    const paq = data.premium?.paygatedAudioQualityData;
    if (paq?.length) {
      console.log('  ★ Premium audio quality data:');
      for (const a of paq) {
        console.log(`    ${JSON.stringify(a)}`);
      }
    }

    console.log(`  HQA audio track: ${data.premium?.hasHqaAudioTrack}`);
    console.log(`  DRC audio track: ${data.premium?.hasDrcAudioTrack}`);
    console.log(`  Audio quality setting: ${data.premium?.userAudioQualitySetting} (state: ${data.premium?.audioQualitySettingState})`);
    console.log(`  Voice boost: state=${data.premium?.voiceBoostState} pref=${data.premium?.voiceBoostUserPreference}`);
    console.log(`  DRC: state=${data.premium?.drcState} pref=${data.premium?.drcUserPreference}`);

    // Audio formats from streaming data
    const audioFormats = data.streamingData?.adaptiveFormats?.filter(f => f.mimeType?.startsWith('audio/'));
    if (audioFormats?.length) {
      console.log('  Audio formats:');
      for (const f of audioFormats) {
        const flags = [];
        if (f.audioChannels > 2) flags.push(`${f.audioChannels}ch`);
        if (f.spatialAudioType) flags.push(f.spatialAudioType);
        if (f.isDrc) flags.push('DRC');
        if (f.audioTrackId) flags.push(`track:${f.audioTrackId}`);
        console.log(`    itag ${f.itag}: ${f.mimeType} ${f.bitrate ? Math.round(f.bitrate / 1000) + 'kbps' : ''} ${flags.join(' ')}`);
      }
    }

    // HDR formats
    const hdrFormats = data.streamingData?.adaptiveFormats?.filter(f => f.colorInfo?.transferCharacteristics?.includes('2084'));
    if (hdrFormats?.length) {
      console.log(`  HDR formats: ${hdrFormats.length} (${[...new Set(hdrFormats.map(f => f.qualityLabel))].join(', ')})`);
    }

    // Spatial audio
    const spatial = audioFormats?.filter(f => f.spatialAudioType || f.audioChannels > 2);
    if (spatial?.length) {
      console.log('  ★ Spatial/surround audio:');
      for (const s of spatial) {
        console.log(`    itag ${s.itag}: ${s.audioChannels}ch ${s.spatialAudioType || ''} ${s.mimeType}`);
      }
    }

    // Audio tracks (dubbing)
    const at = data.audioTracks;
    if (at?.available?.length) {
      console.log(`  Audio tracks available: ${at.available.length}`);
      for (const t of at.available) {
        console.log(`    ${JSON.stringify(t)}`);
      }
    }

    // Caption data
    if (data.captionData?.audioTracks?.length) {
      console.log(`  Caption audio tracks: ${data.captionData.audioTracks.length}`);
      for (const t of data.captionData.audioTracks) {
        console.log(`    ${JSON.stringify(t)}`);
      }
    }

    // Audio config
    if (data.audioConfig) {
      console.log(`  Audio config: loudness=${data.audioConfig.loudnessDb}dB target=${data.audioConfig.loudnessTargetLkfs}LKFS`);
    }

    // Video stats
    const vs = data.videoStats;
    if (vs) {
      console.log(`  Video stats: itag=${vs.fmt} ${vs.vw}x${vs.vh} ${vs.vcodec || ''}`);
    }
  }

  console.log('\n═══════════════════════════════════════════════════');
  console.log(`Full data: ${outFile}`);

  // Don't close the browser — it's the user's session
  await browser.close();
})();
