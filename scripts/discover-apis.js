#!/usr/bin/env node
// Discovery script: enumerate YouTube's internal player APIs via Playwright + CDP
// Usage: node scripts/discover-apis.js [video-url]
// Defaults to a 4K HDR video for maximum API surface discovery.

const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');

const EXTENSION_PATH = path.resolve(__dirname, '..', 'extension');
const OUTPUT_DIR = path.resolve(__dirname, '..', 'api-discovery');

// Good test videos for discovery
const VIDEOS = {
  '4k-hdr': 'https://www.youtube.com/watch?v=LXb3EKWsInQ',   // COSTA RICA 4K HDR
  '4k-sdr': 'https://www.youtube.com/watch?v=aqz-KE-bpKQ',   // Big Buck Bunny 4K
  'atmos':  'https://www.youtube.com/watch?v=wPqtzJRV5s4',   // Dolby Atmos demo
  'music':  'https://www.youtube.com/watch?v=dQw4w9WgXcQ',   // Music video (audio formats)
};

const targetUrl = process.argv[2] || VIDEOS['4k-hdr'];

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
  await page.waitForSelector('#movie_player', { timeout: 20000 });
  try {
    await page.evaluate(() => {
      const p = document.getElementById('movie_player');
      p?.playVideo?.();
    });
  } catch {}
  await page.waitForFunction(() => {
    const p = document.getElementById('movie_player');
    if (!p) return false;
    const levels = p.getAvailableQualityLevels?.();
    return levels && levels.length > 0 && levels[0] !== 'auto';
  }, { timeout: 30000 });
  // Let it settle
  await page.waitForTimeout(3000);
}

async function discoverAPIs(page) {
  return page.evaluate(() => {
    const player = document.getElementById('movie_player');
    if (!player) return { error: 'No player found' };

    const result = {
      _meta: {
        url: window.location.href,
        timestamp: new Date().toISOString(),
        userAgent: navigator.userAgent,
      },
      methods: {},
      properties: {},
      qualityData: null,
      videoStats: null,
      audioTracks: null,
      captionTracks: null,
      playerConfig: null,
      adaptiveFormats: null,
      playbackRates: null,
      hdrInfo: null,
      spatialAudio: null,
      playerOptions: null,
      stableVolume: null,
      voiceBoost: null,
      ambientMode: null,
      annotations: null,
      sleepTimer: null,
      audioDubbing: null,
    };

    // ── Enumerate all methods on the player ──
    const seen = new Set();
    let obj = player;
    while (obj && obj !== HTMLElement.prototype) {
      for (const key of Object.getOwnPropertyNames(obj)) {
        if (seen.has(key)) continue;
        seen.add(key);
        try {
          const val = player[key];
          if (typeof val === 'function') {
            result.methods[key] = { type: 'function' };
          }
        } catch {}
      }
      obj = Object.getPrototypeOf(obj);
    }

    // ── Call interesting getter methods and capture their output ──
    const getterPatterns = [
      'get', 'is', 'has', 'can', 'should',
      'Available', 'Current', 'Playback', 'Quality', 'Audio',
      'Video', 'Player', 'Caption', 'Subtitle', 'Speed', 'Rate',
      'Volume', 'Mute', 'Loop', 'Shuffle', 'HDR', 'Hdr',
      'Premium', 'Format', 'Codec', 'Bitrate', 'Resolution',
      'Spatial', 'Surround', 'Dolby', 'Atmos', 'Track',
      'Stats', 'Debug', 'Info', 'State', 'Duration', 'Time',
      'Fullscreen', 'Theater', 'Theatre', 'Mini', 'Pip',
      'Ambient', 'Dark', 'Annotation', 'Watermark', 'Ad',
      'Storyboard', 'Thumbnail', 'Chapter', 'Segment',
      'Sponsor', 'Endscreen', 'Card',
    ];

    for (const [name] of Object.entries(result.methods)) {
      const isGetter = getterPatterns.some(p =>
        name.startsWith(p) || name.includes(p)
      );
      if (!isGetter) continue;
      try {
        const val = player[name]();
        if (val !== undefined && val !== null) {
          result.methods[name].returnValue = JSON.parse(JSON.stringify(val));
        }
      } catch (e) {
        result.methods[name].error = e.message?.slice(0, 100);
      }
    }

    // ── Quality data (includes Premium/HDR info) ──
    try {
      result.qualityData = player.getAvailableQualityData?.();
    } catch {}

    // ── Video stats ──
    try {
      result.videoStats = player.getVideoStats?.();
    } catch {}

    // ── Playback rates ──
    try {
      result.playbackRates = player.getAvailablePlaybackRates?.();
    } catch {}

    // ── Audio tracks ──
    try {
      result.audioTracks = player.getAudioTrack?.();
    } catch {}
    try {
      result.audioTracksAvailable = player.getAvailableAudioTracks?.();
    } catch {}

    // ── Caption tracks ──
    try {
      result.captionTracks = player.getOption?.('captions', 'tracklist');
    } catch {}

    // ── Player options system (getOption/setOption) ──
    // YouTube uses an option module system for many settings menu features.
    // Known module names from the settings UI and player internals.
    try {
      const optionModules = [
        'captions', 'cc', 'subtitles',
        'quality', 'speed', 'playbackRate',
        'volume', 'stableVolume', 'stable_volume',
        'voiceBoost', 'voice_boost', 'loudness',
        'ambient', 'ambientMode', 'ambient_mode', 'cinematics',
        'annotations', 'iv',
        'autoplay', 'auto_play',
        'audio', 'audioTrack', 'audio_track', 'audioMix',
        'hdr', 'sdr', 'colorInfo',
        'loop', 'repeat',
        'sleepTimer', 'sleep_timer', 'sleep',
        'pip', 'picture_in_picture', 'miniplayer',
        'theater', 'theatre', 'wide',
        'fullscreen',
        'remote', 'cast',
      ];
      result.playerOptions = {};
      for (const mod of optionModules) {
        try {
          const val = player.getOption?.(mod);
          if (val !== undefined && val !== null) {
            result.playerOptions[mod] = JSON.parse(JSON.stringify(val));
          }
        } catch {}
        // Also try getting specific sub-options
        for (const key of ['enabled', 'tracklist', 'track', 'value', 'state', 'mode', 'level']) {
          try {
            const val = player.getOption?.(mod, key);
            if (val !== undefined && val !== null) {
              result.playerOptions[`${mod}.${key}`] = JSON.parse(JSON.stringify(val));
            }
          } catch {}
        }
      }
    } catch {}

    // ── Stable Volume ──
    try {
      result.stableVolume = {
        getVolume: player.getVolume?.(),
        isMuted: player.isMuted?.(),
        stableVolumeOption: player.getOption?.('stable_volume'),
        stableVolumeEnabled: player.getOption?.('stable_volume', 'enabled'),
        // Some builds use a different API path
        loudnessOption: player.getOption?.('loudness'),
      };
    } catch {}

    // ── Voice Boost ──
    try {
      result.voiceBoost = {
        option: player.getOption?.('voice_boost'),
        enabled: player.getOption?.('voice_boost', 'enabled'),
        // May be under audio processing
        audioProcessing: player.getOption?.('audio_processing'),
      };
    } catch {}

    // ── Ambient Mode (cinematics) ──
    try {
      const cinematicsEl = document.querySelector('#cinematics');
      const ambientContainer = document.querySelector('.html5-video-container');
      result.ambientMode = {
        cinematicsOption: player.getOption?.('cinematics'),
        ambientOption: player.getOption?.('ambient'),
        cinematicsElement: !!cinematicsEl,
        cinematicsActive: cinematicsEl?.classList?.toString(),
        cinematicsStyle: cinematicsEl?.style?.cssText?.slice(0, 200),
        // Check ytd-watch-flexy attributes related to ambient
        watchFlexyAttrs: (() => {
          const wf = document.querySelector('ytd-watch-flexy');
          if (!wf) return null;
          const attrs = {};
          for (const attr of wf.attributes) {
            if (/ambient|cinema|theater|theatre|dark|fullbleed/i.test(attr.name)) {
              attrs[attr.name] = attr.value;
            }
          }
          return attrs;
        })(),
      };
    } catch {}

    // ── Annotations ──
    try {
      result.annotations = {
        option: player.getOption?.('annotations'),
        ivOption: player.getOption?.('iv'),
        loadModule: player.getOption?.('iv', 'load_module'),
      };
    } catch {}

    // ── Sleep Timer ──
    try {
      result.sleepTimer = {
        option: player.getOption?.('sleep_timer'),
        sleepOption: player.getOption?.('sleep'),
      };
    } catch {}

    // ── Audio Dubbing / Multi-track ──
    try {
      const audioTracks = player.getAvailableAudioTracks?.();
      const currentTrack = player.getAudioTrack?.();
      result.audioDubbing = {
        availableTracks: audioTracks,
        currentTrack: currentTrack,
        audioTrackOption: player.getOption?.('audio_track'),
        audioOption: player.getOption?.('audio'),
        // Check ytInitialPlayerResponse for audio track metadata
        audioTrackMeta: (() => {
          const ipr = window.ytInitialPlayerResponse;
          const captions = ipr?.captions?.playerCaptionsTracklistRenderer;
          const audioTracks = captions?.audioTracks;
          const defaultAudio = captions?.defaultAudioTrackIndex;
          const translationLanguages = captions?.translationLanguages?.map(l => ({
            code: l.languageCode,
            name: l.languageName?.simpleText || l.languageName?.runs?.[0]?.text,
          }));
          return {
            audioTracks,
            defaultAudioTrackIndex: defaultAudio,
            translationLanguagesCount: translationLanguages?.length,
            translationLanguagesSample: translationLanguages?.slice(0, 5),
          };
        })(),
      };
    } catch {}

    // ── Playback speed details ──
    try {
      const rates = player.getAvailablePlaybackRates?.();
      result.playbackRateDetails = {
        available: rates,
        current: player.getPlaybackRate?.(),
        // Check if Premium speeds are available (> 2x)
        hasPremiumSpeeds: rates?.some(r => r > 2),
        maxRate: rates ? Math.max(...rates) : null,
        minRate: rates ? Math.min(...rates) : null,
        speedOption: player.getOption?.('speed'),
        playbackRateOption: player.getOption?.('playbackRate'),
      };
    } catch {}

    // ── Deep dive: ytInitialPlayerResponse captions & audio config ──
    try {
      const ipr = window.ytInitialPlayerResponse;
      if (ipr) {
        const captions = ipr.captions?.playerCaptionsTracklistRenderer;
        result.captionDetails = {
          captionTracks: captions?.captionTracks?.map(t => ({
            languageCode: t.languageCode,
            name: t.name?.simpleText || t.name?.runs?.[0]?.text,
            kind: t.kind,
            isTranslatable: t.isTranslatable,
            vssId: t.vssId,
          })),
          audioTracks: captions?.audioTracks,
          defaultAudioTrackIndex: captions?.defaultAudioTrackIndex,
        };
        // playerConfig audio details
        result.audioConfig = ipr.playerConfig?.audioConfig;
        // streaming data audio formats with full detail
        result.audioFormatsDetailed = ipr.streamingData?.adaptiveFormats
          ?.filter(f => f.mimeType?.startsWith('audio/'))
          ?.map(f => ({
            itag: f.itag,
            mimeType: f.mimeType,
            bitrate: f.bitrate,
            averageBitrate: f.averageBitrate,
            audioChannels: f.audioChannels,
            audioSampleRate: f.audioSampleRate,
            audioQuality: f.audioQuality,
            spatialAudioType: f.spatialAudioType,
            loudnessDb: f.loudnessDb,
            isDrc: f.isDrc,
            highReplication: f.highReplication,
            contentLength: f.contentLength,
            audioTrackId: f.audioTrackId,
            xtags: f.xtags,
          }));
        // Video format HDR details
        result.videoFormatsHDR = ipr.streamingData?.adaptiveFormats
          ?.filter(f => f.colorInfo)
          ?.map(f => ({
            itag: f.itag,
            mimeType: f.mimeType,
            qualityLabel: f.qualityLabel,
            width: f.width,
            height: f.height,
            fps: f.fps,
            bitrate: f.bitrate,
            colorInfo: f.colorInfo,
          }));
      }
    } catch {}

    // ── HDR detection ──
    try {
      const mediaCapabilities = window.navigator?.mediaCapabilities;
      result.hdrInfo = {
        matchMedia_hdr: window.matchMedia?.('(dynamic-range: high)')?.matches,
        matchMedia_p3: window.matchMedia?.('(color-gamut: p3)')?.matches,
        matchMedia_rec2020: window.matchMedia?.('(color-gamut: rec2020)')?.matches,
        hasMediaCapabilities: !!mediaCapabilities,
      };
    } catch {}

    // ── ytInitialPlayerResponse (massive config blob) ──
    try {
      const ipr = window.ytInitialPlayerResponse;
      if (ipr) {
        const sd = ipr.streamingData;
        result.adaptiveFormats = sd?.adaptiveFormats?.map(f => ({
          itag: f.itag,
          mimeType: f.mimeType,
          bitrate: f.bitrate,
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
        }));
        result.playerConfig = {
          audioConfig: ipr.playerConfig?.audioConfig,
          mediaCommonConfig: ipr.playerConfig?.mediaCommonConfig,
        };
      }
    } catch {}

    // ── Explore yt player internals via window objects ──
    try {
      const ytKeys = Object.keys(window).filter(k =>
        k.startsWith('yt') || k.startsWith('_yt') || k.startsWith('YT')
      );
      result.ytGlobals = ytKeys;
    } catch {}

    // ── Spatial audio from adaptiveFormats ──
    try {
      if (result.adaptiveFormats) {
        result.spatialAudio = result.adaptiveFormats
          .filter(f => f.spatialAudioType || f.audioChannels > 2)
          .map(f => ({
            itag: f.itag,
            mimeType: f.mimeType,
            audioChannels: f.audioChannels,
            spatialAudioType: f.spatialAudioType,
            audioQuality: f.audioQuality,
          }));
      }
    } catch {}

    // ── Player API method list (sorted, for easy scanning) ──
    result.methodNames = Object.keys(result.methods).sort();

    return result;
  });
}

async function discoverMediaCapabilities(page) {
  return page.evaluate(async () => {
    const mc = navigator.mediaCapabilities;
    if (!mc) return null;

    const configs = [
      { label: 'AV1 4K SDR', video: { contentType: 'video/webm; codecs="av01.0.12M.08"', width: 3840, height: 2160, bitrate: 20000000, framerate: 60 }},
      { label: 'AV1 4K HDR', video: { contentType: 'video/webm; codecs="av01.0.12M.10.0.110.09.16.09.0"', width: 3840, height: 2160, bitrate: 20000000, framerate: 60 }},
      { label: 'VP9 4K HDR', video: { contentType: 'video/webm; codecs="vp09.02.51.10.01.09.16.09.01"', width: 3840, height: 2160, bitrate: 20000000, framerate: 60 }},
      { label: 'AV1 8K', video: { contentType: 'video/webm; codecs="av01.0.16M.08"', width: 7680, height: 4320, bitrate: 50000000, framerate: 60 }},
      { label: 'Opus 5.1', audio: { contentType: 'audio/webm; codecs="opus"', channels: '6', bitrate: 256000, samplerate: 48000 }},
      { label: 'AAC 5.1', audio: { contentType: 'audio/mp4; codecs="mp4a.40.2"', channels: '6', bitrate: 384000, samplerate: 48000 }},
      { label: 'EC-3 Atmos', audio: { contentType: 'audio/mp4; codecs="ec-3"', channels: '16', bitrate: 768000, samplerate: 48000 }},
      { label: 'AC-3 5.1', audio: { contentType: 'audio/mp4; codecs="ac-3"', channels: '6', bitrate: 384000, samplerate: 48000 }},
    ];

    const results = [];
    for (const cfg of configs) {
      try {
        const r = await mc.decodingInfo({ type: 'media-source', ...cfg });
        results.push({ label: cfg.label, supported: r.supported, smooth: r.smooth, powerEfficient: r.powerEfficient });
      } catch (e) {
        results.push({ label: cfg.label, error: e.message });
      }
    }
    return results;
  });
}

(async () => {
  console.log('Launching Chrome with extension...');
  const context = await chromium.launchPersistentContext('', {
    headless: false,
    args: [
      `--disable-extensions-except=${EXTENSION_PATH}`,
      `--load-extension=${EXTENSION_PATH}`,
      '--no-first-run',
      '--autoplay-policy=no-user-gesture-required',
    ],
    viewport: { width: 1920, height: 1080 },
  });

  const page = await context.newPage();
  console.log(`Navigating to: ${targetUrl}`);
  await page.goto(targetUrl, { waitUntil: 'domcontentloaded' });
  await dismissConsent(page);

  console.log('Waiting for player...');
  await waitForPlayer(page);

  console.log('Discovering player APIs...');
  const apis = await discoverAPIs(page);

  console.log('Probing media capabilities...');
  const mediaCaps = await discoverMediaCapabilities(page);
  apis.mediaCapabilities = mediaCaps;

  // If we want to test multiple videos, do it here
  if (!process.argv[2]) {
    console.log('\nTesting Atmos video for spatial audio...');
    await page.goto(VIDEOS['atmos'], { waitUntil: 'domcontentloaded' });
    await dismissConsent(page);
    try {
      await waitForPlayer(page);
      const atmosData = await page.evaluate(() => {
        const ipr = window.ytInitialPlayerResponse;
        const sd = ipr?.streamingData;
        return {
          audioFormats: sd?.adaptiveFormats
            ?.filter(f => f.mimeType?.startsWith('audio/'))
            ?.map(f => ({
              itag: f.itag,
              mimeType: f.mimeType,
              bitrate: f.bitrate,
              audioChannels: f.audioChannels,
              audioSampleRate: f.audioSampleRate,
              audioQuality: f.audioQuality,
              spatialAudioType: f.spatialAudioType,
              loudnessDb: f.loudnessDb,
            })),
          audioTracks: document.getElementById('movie_player')?.getAvailableAudioTracks?.(),
          currentAudioTrack: document.getElementById('movie_player')?.getAudioTrack?.(),
        };
      });
      apis.atmosVideo = atmosData;
    } catch (e) {
      apis.atmosVideo = { error: e.message };
    }
  }

  // Write output
  fs.mkdirSync(OUTPUT_DIR, { recursive: true });
  const outFile = path.join(OUTPUT_DIR, `discovery-${Date.now()}.json`);
  fs.writeFileSync(outFile, JSON.stringify(apis, null, 2));
  console.log(`\nResults written to: ${outFile}`);

  // Print summary
  console.log('\n═══════════════════════════════════════════════════');
  console.log('DISCOVERY SUMMARY');
  console.log('═══════════════════════════════════════════════════');
  console.log(`\nPlayer methods found: ${apis.methodNames?.length ?? 0}`);

  console.log('\n── Playback Rates ──');
  const rateDetails = apis.playbackRateDetails || {};
  console.log(`  Available: ${JSON.stringify(rateDetails.available)}`);
  console.log(`  Current: ${rateDetails.current}`);
  console.log(`  Premium speeds (>2x): ${rateDetails.hasPremiumSpeeds ? 'YES' : 'NO'}`);
  console.log(`  Range: ${rateDetails.minRate}x - ${rateDetails.maxRate}x`);

  console.log('\n── Quality Levels ──');
  apis.qualityData?.forEach(q => {
    const flags = [];
    if (q.paygatedQualityDetails) flags.push('PREMIUM');
    console.log(`  ${q.qualityLabel || q.quality} (itag ${q.formatId})${flags.length ? ' [' + flags.join(', ') + ']' : ''}`);
  });

  console.log('\n── Stable Volume ──');
  console.log(`  ${JSON.stringify(apis.stableVolume)}`);

  console.log('\n── Voice Boost ──');
  console.log(`  ${JSON.stringify(apis.voiceBoost)}`);

  console.log('\n── Ambient Mode ──');
  if (apis.ambientMode) {
    console.log(`  Cinematics element: ${apis.ambientMode.cinematicsElement}`);
    console.log(`  Watch-flexy attrs: ${JSON.stringify(apis.ambientMode.watchFlexyAttrs)}`);
    console.log(`  Option values: cinematics=${JSON.stringify(apis.ambientMode.cinematicsOption)}, ambient=${JSON.stringify(apis.ambientMode.ambientOption)}`);
  }

  console.log('\n── Annotations ──');
  console.log(`  ${JSON.stringify(apis.annotations)}`);

  console.log('\n── Sleep Timer ──');
  console.log(`  ${JSON.stringify(apis.sleepTimer)}`);

  console.log('\n── Audio Tracks / Dubbing ──');
  if (apis.audioDubbing) {
    console.log(`  Current track: ${JSON.stringify(apis.audioDubbing.currentTrack)}`);
    console.log(`  Available tracks: ${apis.audioDubbing.availableTracks?.length ?? 0}`);
    apis.audioDubbing.availableTracks?.forEach(t => {
      console.log(`    ${JSON.stringify(t)}`);
    });
    console.log(`  Audio track meta: ${JSON.stringify(apis.audioDubbing.audioTrackMeta)}`);
  }

  console.log('\n── Audio Formats (from streaming data) ──');
  apis.audioFormatsDetailed?.forEach(f => {
    const flags = [];
    if (f.audioChannels > 2) flags.push(`${f.audioChannels}ch`);
    if (f.spatialAudioType) flags.push(f.spatialAudioType);
    if (f.isDrc) flags.push('DRC');
    if (f.audioTrackId) flags.push(`track:${f.audioTrackId}`);
    console.log(`  itag ${f.itag}: ${f.mimeType} ${f.bitrate ? Math.round(f.bitrate/1000) + 'kbps' : ''} ${flags.length ? '[' + flags.join(', ') + ']' : ''}`);
  });

  console.log('\n── HDR Video Formats ──');
  if (apis.videoFormatsHDR?.length) {
    apis.videoFormatsHDR.forEach(f => {
      console.log(`  itag ${f.itag}: ${f.qualityLabel} ${f.mimeType} ${JSON.stringify(f.colorInfo)}`);
    });
  } else {
    console.log('  No HDR formats on this video');
  }

  console.log('\n── Spatial Audio ──');
  if (apis.spatialAudio?.length) {
    apis.spatialAudio.forEach(s => console.log(`  itag ${s.itag}: ${s.mimeType} ${s.audioChannels}ch ${s.spatialAudioType || ''}`));
  } else {
    console.log('  None found on this video');
  }

  console.log('\n── Media Capabilities ──');
  mediaCaps?.forEach(c => {
    console.log(`  ${c.label}: ${c.supported ? 'supported' : 'NOT supported'}${c.smooth ? ', smooth' : ''}${c.powerEfficient ? ', power-efficient' : ''}${c.error ? ' ERROR: ' + c.error : ''}`);
  });

  console.log('\n── Player Options (getOption results) ──');
  if (apis.playerOptions) {
    for (const [key, val] of Object.entries(apis.playerOptions)) {
      console.log(`  ${key}: ${JSON.stringify(val)}`);
    }
  }

  console.log('\n── Interesting Methods (audio/hdr/speed/premium/volume related) ──');
  const interestingPatterns = /audio|hdr|speed|rate|premium|spatial|surround|dolby|atmos|codec|format|bitrate|ambient|pip|chapter|segment|loop|subtitle|caption|annotation|volume|voice|boost|stable|mute|sleep|dub/i;
  apis.methodNames?.filter(m => interestingPatterns.test(m))?.forEach(m => {
    const info = apis.methods[m];
    const val = info.returnValue !== undefined ? ` → ${JSON.stringify(info.returnValue)}` : '';
    const err = info.error ? ` [ERR: ${info.error}]` : '';
    console.log(`  ${m}()${val}${err}`);
  });

  console.log('\n── YouTube Global Objects ──');
  console.log(apis.ytGlobals);

  console.log('\n═══════════════════════════════════════════════════');
  console.log(`Full data: ${outFile}`);

  await context.close();
})();
