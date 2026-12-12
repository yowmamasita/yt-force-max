// ==UserScript==
// @name         YouTube Force Max Quality + Theatre Mode
// @namespace    https://github.com/yowmamasita
// @version      2.0
// @description  Forces preferred quality (including Premium enhanced bitrate) and theatre mode on every YouTube video
// @author       Ben Adrian Sarmiento
// @match        *://www.youtube.com/*
// @match        *://m.youtube.com/*
// @match        *://music.youtube.com/*
// @run-at       document-idle
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_registerMenuCommand
// ==/UserScript==

(function () {
  'use strict';

  // ── YouTube itag format database ─────────────────────────────────
  // Reverse-engineered format map. Premium itags (356, 721) require
  // YouTube Premium. Itags 214, 216, 598, 599, 600 are Android-only.
  // Itags 141, 774 are YouTube Music Premium-only.
  const ITAG_DB = {
    // H.264 (avc1)
    18:  { codec: 'H.264', type: 'mux', res: '360p', fps: 30 },
    133: { codec: 'H.264', type: 'video', res: '240p', fps: 30 },
    134: { codec: 'H.264', type: 'video', res: '360p', fps: 30 },
    135: { codec: 'H.264', type: 'video', res: '480p', fps: 30 },
    136: { codec: 'H.264', type: 'video', res: '720p', fps: 30 },
    137: { codec: 'H.264', type: 'video', res: '1080p', fps: 30 },
    160: { codec: 'H.264', type: 'video', res: '144p', fps: 30 },
    214: { codec: 'H.264', type: 'video', res: '720p', fps: 1, note: 'storyboard (Android)' },
    216: { codec: 'H.264', type: 'video', res: '1080p', fps: 1, note: 'storyboard (Android)' },
    298: { codec: 'H.264', type: 'video', res: '720p', fps: 60 },
    299: { codec: 'H.264', type: 'video', res: '1080p', fps: 60 },
    // VP9
    278: { codec: 'VP9', type: 'video', res: '144p', fps: 30 },
    242: { codec: 'VP9', type: 'video', res: '240p', fps: 30 },
    243: { codec: 'VP9', type: 'video', res: '360p', fps: 30 },
    244: { codec: 'VP9', type: 'video', res: '480p', fps: 30 },
    247: { codec: 'VP9', type: 'video', res: '720p', fps: 30 },
    248: { codec: 'VP9', type: 'video', res: '1080p', fps: 30 },
    271: { codec: 'VP9', type: 'video', res: '1440p', fps: 30 },
    313: { codec: 'VP9', type: 'video', res: '2160p', fps: 30 },
    302: { codec: 'VP9', type: 'video', res: '720p', fps: 60 },
    303: { codec: 'VP9', type: 'video', res: '1080p', fps: 60 },
    308: { codec: 'VP9', type: 'video', res: '1440p', fps: 60 },
    315: { codec: 'VP9', type: 'video', res: '2160p', fps: 60 },
    598: { codec: 'VP9', type: 'video', res: '144p', fps: 12, note: 'preview (Android)' },
    // VP9.2 HDR (itags 330-337, sequential 144p-2160p @ 60fps)
    330: { codec: 'VP9.2', type: 'video', res: '144p', fps: 60, hdr: true },
    331: { codec: 'VP9.2', type: 'video', res: '240p', fps: 60, hdr: true },
    332: { codec: 'VP9.2', type: 'video', res: '360p', fps: 60, hdr: true },
    333: { codec: 'VP9.2', type: 'video', res: '480p', fps: 60, hdr: true },
    334: { codec: 'VP9.2', type: 'video', res: '720p', fps: 60, hdr: true },
    335: { codec: 'VP9.2', type: 'video', res: '1080p', fps: 60, hdr: true },
    336: { codec: 'VP9.2', type: 'video', res: '1440p', fps: 60, hdr: true },
    337: { codec: 'VP9.2', type: 'video', res: '2160p', fps: 60, hdr: true },
    // Premium VP9 enhanced bitrate
    356: { codec: 'VP9', type: 'video', res: '1080p', fps: 30, premium: true },
    // AV1 SDR (itags 394-401, sequential 144p-2160p)
    394: { codec: 'AV1', type: 'video', res: '144p', fps: 30 },
    395: { codec: 'AV1', type: 'video', res: '240p', fps: 30 },
    396: { codec: 'AV1', type: 'video', res: '360p', fps: 30 },
    397: { codec: 'AV1', type: 'video', res: '480p', fps: 30 },
    398: { codec: 'AV1', type: 'video', res: '720p', fps: 30 },
    399: { codec: 'AV1', type: 'video', res: '1080p', fps: 30 },
    400: { codec: 'AV1', type: 'video', res: '1440p', fps: 30 },
    401: { codec: 'AV1', type: 'video', res: '2160p', fps: 30 },
    402: { codec: 'AV1', type: 'video', res: '4320p', fps: 30, note: 'rare' },
    // AV1 HFR 60fps
    571: { codec: 'AV1', type: 'video', res: '4320p', fps: 60, note: 'ultra-high bitrate' },
    // AV1 HDR (itags 694-702, sequential 144p-4320p @ 60fps = SDR + 300)
    694: { codec: 'AV1', type: 'video', res: '144p', fps: 60, hdr: true },
    695: { codec: 'AV1', type: 'video', res: '240p', fps: 60, hdr: true },
    696: { codec: 'AV1', type: 'video', res: '360p', fps: 60, hdr: true },
    697: { codec: 'AV1', type: 'video', res: '480p', fps: 60, hdr: true },
    698: { codec: 'AV1', type: 'video', res: '720p', fps: 60, hdr: true },
    699: { codec: 'AV1', type: 'video', res: '1080p', fps: 60, hdr: true },
    700: { codec: 'AV1', type: 'video', res: '1440p', fps: 60, hdr: true },
    701: { codec: 'AV1', type: 'video', res: '2160p', fps: 60, hdr: true },
    702: { codec: 'AV1', type: 'video', res: '4320p', fps: 60, hdr: true },
    // Premium AV1 enhanced bitrate
    712: { codec: 'AV1', type: 'video', res: '1080p', fps: 60, premium: true, note: 'HFR Premium' },
    721: { codec: 'AV1', type: 'video', res: '1080p', fps: 30, premium: true },
    // Letterboxed (Dolby Vision content)
    779: { codec: 'VP9', type: 'video', res: '480p', fps: 24, note: 'letterboxed 1080x608' },
    780: { codec: 'VP9', type: 'video', res: '480p', fps: 24, note: 'letterboxed 1080x608' },
    788: { codec: 'AV1', type: 'video', res: '480p', fps: 24, note: 'letterboxed 1080x608' },
    // Audio — AAC
    139: { codec: 'HE-AAC', type: 'audio', bitrate: 48, note: 'Android low-q' },
    140: { codec: 'AAC', type: 'audio', bitrate: 128 },
    141: { codec: 'AAC', type: 'audio', bitrate: 256, premium: true, note: 'YT Music only' },
    // Audio — Opus
    249: { codec: 'Opus', type: 'audio', bitrate: 50 },
    250: { codec: 'Opus', type: 'audio', bitrate: 70 },
    251: { codec: 'Opus', type: 'audio', bitrate: 160 },
    599: { codec: 'HE-AAC', type: 'audio', bitrate: 30, note: 'Android ultralow' },
    600: { codec: 'Opus', type: 'audio', bitrate: 30, note: 'Android ultralow' },
    774: { codec: 'Opus', type: 'audio', bitrate: 256, premium: true, note: 'YT Music only' },
    // Audio — Surround
    256: { codec: 'HE-AAC', type: 'audio', bitrate: 192, note: '5.1 surround' },
    258: { codec: 'AAC', type: 'audio', bitrate: 384, note: '5.1 surround' },
    328: { codec: 'EC-3', type: 'audio', bitrate: 384, note: 'Dolby Digital+ 5.1' },
    380: { codec: 'AC-3', type: 'audio', bitrate: 384, note: 'Dolby Digital 5.1' },
    // HLS Premium
    616: { codec: 'VP9', type: 'video', res: '1080p', fps: 30, premium: true, note: 'HLS/M3U8 delivery' },
  };

  // ── Quality definitions ──────────────────────────────────────────
  const QUALITY_LABELS = {
    max: 'Max (highest available)',
    hd2160: '2160p (4K)',
    hd1440: '1440p',
    hd1080: '1080p',
    hd720: '720p',
    large: '480p',
    medium: '360p',
    small: '240p',
    tiny: '144p',
  };
  const QUALITY_KEYS = Object.keys(QUALITY_LABELS);

  function createYTForceMax(getSettings) {
    let activeInterval = null;

    function getTargetQuality(availableLevels) {
      const preferred = getSettings().quality;
      if (preferred === 'max') return availableLevels[0];

      const prefIndex = QUALITY_KEYS.indexOf(preferred);
      for (let i = prefIndex; i < QUALITY_KEYS.length; i++) {
        const level = QUALITY_KEYS[i];
        if (level !== 'max' && availableLevels.includes(level)) return level;
      }
      return availableLevels[availableLevels.length - 2]; // skip 'auto'
    }

    function getFormatId(player, quality) {
      if (!player.getAvailableQualityData) return undefined;
      const config = getSettings();
      const qualityData = player.getAvailableQualityData();
      const matches = qualityData.filter((q) => q.quality === quality);

      if (config.preferPremium) {
        const premium = matches.find((q) => q.paygatedQualityDetails);
        if (premium) return premium.formatId;
      }

      return matches[0]?.formatId;
    }

    function forceQuality() {
      const player = document.getElementById('movie_player');
      if (!player || !player.getAvailableQualityLevels) return false;

      const levels = player.getAvailableQualityLevels();
      if (!levels.length || levels[0] === 'auto') return false;

      const target = getTargetQuality(levels);
      const current = player.getPlaybackQuality();

      if (!current || current === 'unknown') return false;

      const formatId = getFormatId(player, target);

      if (player.setPlaybackQualityRange) {
        if (formatId) {
          player.setPlaybackQualityRange(target, target, formatId);
        } else {
          player.setPlaybackQualityRange(target, target);
        }
      }
      if (player.setPlaybackQuality) {
        player.setPlaybackQuality(target);
      }

      if (formatId && player.getVideoStats) {
        const stats = player.getVideoStats();
        return stats.fmt === formatId;
      }
      return current === target;
    }

    function forceTheatreMode() {
      if (!getSettings().theatre) return true;
      if (isYouTubeMusic()) return true;

      const page = document.querySelector('ytd-watch-flexy');
      if (!page) return false;
      if (page.hasAttribute('theater')) return true;

      const theatreBtn = document.querySelector('.ytp-size-button');
      if (theatreBtn) {
        theatreBtn.click();
        return true;
      }
      return false;
    }

    function forcePlaybackSpeed() {
      const config = getSettings();
      const rate = parseFloat(config.playbackSpeed);
      if (!rate || rate === 1) return true;

      const player = document.getElementById('movie_player');
      if (!player) return false;

      const availableRates = player.getAvailablePlaybackRates?.() ?? [];
      if (availableRates.includes(rate)) {
        player.setPlaybackRate(rate);
        return player.getPlaybackRate() === rate;
      }

      // For rates beyond YouTube's limit, set directly on the video element
      const video = document.querySelector('video');
      if (!video) return false;
      video.playbackRate = rate;
      return Math.abs(video.playbackRate - rate) < 0.01;
    }

    function forceVoiceBoost() {
      if (isYouTubeMusic()) return true;

      const config = getSettings();
      const player = document.getElementById('movie_player');
      if (!player || !player.setVoiceBoostUserPreference) return true;

      const target = config.voiceBoost ? 1 : 0;
      const current = player.getVoiceBoostUserPreference?.();
      if (current === target) return true;

      player.setVoiceBoostUserPreference(target);
      return true;
    }

    function forceStableVolume() {
      const config = getSettings();
      const player = document.getElementById('movie_player');
      if (!player || !player.setDrcUserPreference) return true;

      const target = config.stableVolume ? 1 : 0;
      const current = player.getDrcUserPreference?.();
      if (current === target) return true;

      player.setDrcUserPreference(target);
      return true;
    }

    function forceBestAudio() {
      const config = getSettings();
      if (!config.bestAudio) return true;

      if (isYouTubeMusic()) {
        const app = document.querySelector('ytmusic-app');
        if (!app?.handleServiceEndpoint) return false;
        const cfg = window.ytcfg?.data_;
        if (cfg?.AUDIO_QUALITY === 'AUDIO_QUALITY_HIGH') return true;
        app.handleServiceEndpoint({
          setSettingEndpoint: {
            settingItemId: '304',
            intValue: '3',
            settingItemIdForClient: 'MUSIC_WEB_AUDIO_QUALITY',
          },
        });
        return true;
      }

      const player = document.getElementById('movie_player');
      if (!player || !player.setUserAudioQualitySetting) return true;

      // Audio quality settings: 0 = auto, 1 = low, 2 = normal, 3 = high
      const current = player.getUserAudioQualitySetting?.();
      if (current === 3) return true;

      player.setUserAudioQualitySetting(3);
      return true;
    }

    function forceAmbientMode() {
      if (isYouTubeMusic()) return true;

      const config = getSettings();
      const page = document.querySelector('ytd-watch-flexy');
      if (!page) return false;

      const isActive = page.hasAttribute('cinematics-active');
      if (config.ambientMode === isActive) return true;

      const player = document.getElementById('movie_player');
      if (player?.updateCinematicSettings) {
        player.updateCinematicSettings({ enabled: config.ambientMode });
        return true;
      }

      return false;
    }

    function isYouTubeMusic() {
      return window.location.hostname === 'music.youtube.com';
    }

    function isWatchPage() {
      if (isYouTubeMusic()) {
        return !!document.getElementById('movie_player');
      }
      return window.location.pathname === '/watch';
    }

    function applyWithRetries() {
      if (activeInterval) clearInterval(activeInterval);

      let attempts = 0;
      let qualityDone = false;
      let theatreDone = false;
      let speedDone = false;
      let voiceBoostDone = false;
      let stableVolumeDone = false;
      let bestAudioDone = false;
      let ambientDone = false;

      activeInterval = setInterval(() => {
        if (!isWatchPage()) {
          clearInterval(activeInterval);
          activeInterval = null;
          return;
        }

        if (!qualityDone) qualityDone = forceQuality();
        if (!theatreDone) theatreDone = forceTheatreMode();
        if (!speedDone) speedDone = forcePlaybackSpeed();
        if (!voiceBoostDone) voiceBoostDone = forceVoiceBoost();
        if (!stableVolumeDone) stableVolumeDone = forceStableVolume();
        if (!bestAudioDone) bestAudioDone = forceBestAudio();
        if (!ambientDone) ambientDone = forceAmbientMode();

        attempts++;
        const allDone = qualityDone && theatreDone && speedDone &&
          voiceBoostDone && stableVolumeDone && bestAudioDone && ambientDone;
        if (allDone || attempts > 60) {
          clearInterval(activeInterval);
          activeInterval = null;
        }
      }, 500);
    }

    function hookPlayerEvents() {
      const player = document.getElementById('movie_player');
      if (!player || player.__yt_force_hooked) return;
      player.__yt_force_hooked = true;

      player.addEventListener('onStateChange', (state) => {
        if (state === 1 || state === 3) {
          forceQuality();
          forcePlaybackSpeed();
        }
      });
    }

    function getPlaybackInfo() {
      const player = document.getElementById('movie_player');
      if (!player) return { error: 'No player found' };

      const stats = player.getVideoStats?.() ?? {};
      const quality = player.getPlaybackQuality?.() ?? '?';
      const qualityData = player.getAvailableQualityData?.() ?? [];
      const itag = stats.fmt;
      const itagInfo = ITAG_DB[itag];

      const video = document.querySelector('video');

      return {
        quality,
        itag,
        itagInfo,
        resolution: `${stats.vw ?? '?'}x${stats.vh ?? '?'}`,
        bandwidth: stats.lbw ? (parseInt(stats.lbw) / 1e6).toFixed(1) + ' Mbps' : '?',
        optimalFormat: stats.optimal_format ?? '?',
        playbackRate: video?.playbackRate ?? player.getPlaybackRate?.() ?? '?',
        voiceBoost: player.getVoiceBoostUserPreference?.() === 1 ? 'ON' : 'OFF',
        drcState: player.getDrcUserPreference?.() === 1 ? 'ON' : 'OFF',
        audioQuality: player.getUserAudioQualitySetting?.() ?? '?',
        qualityData: qualityData.map((q) => ({
          quality: q.quality,
          qualityLabel: q.qualityLabel,
          formatId: q.formatId,
          codec: ITAG_DB[q.formatId]?.codec,
          premium: !!q.paygatedQualityDetails,
          premiumText: q.paygatedQualityDetails?.paygatedIndicatorText,
        })),
        settings: getSettings(),
      };
    }

    return {
      applyWithRetries,
      hookPlayerEvents,
      isYouTubeMusic,
      isWatchPage,
      forceQuality,
      forceTheatreMode,
      forcePlaybackSpeed,
      forceVoiceBoost,
      forceStableVolume,
      forceBestAudio,
      forceAmbientMode,
      getPlaybackInfo,
      ITAG_DB,
      QUALITY_LABELS,
      QUALITY_KEYS,
    };
  }


  function getConfig() {
    return {
      quality: GM_getValue('quality', 'max'),
      theatre: GM_getValue('theatre', true),
      preferPremium: GM_getValue('preferPremium', true),
      playbackSpeed: GM_getValue('playbackSpeed', 1),
      voiceBoost: GM_getValue('voiceBoost', false),
      stableVolume: GM_getValue('stableVolume', true),
      bestAudio: GM_getValue('bestAudio', true),
      ambientMode: GM_getValue('ambientMode', true),
    };
  }

  const engine = createYTForceMax(getConfig);

  // ── Menu commands ────────────────────────────────────────────────
  GM_registerMenuCommand('Set preferred quality', () => {
    const current = GM_getValue('quality', 'max');
    const options = engine.QUALITY_KEYS.map(
      (k) => `${k === current ? '► ' : '  '}${k} — ${engine.QUALITY_LABELS[k]}`
    ).join('\n');
    const input = prompt(
      `Current quality: ${current}\n\nEnter a quality level:\n${options}`,
      current
    );
    if (input !== null && engine.QUALITY_KEYS.includes(input.trim())) {
      GM_setValue('quality', input.trim());
      alert(`Quality set to: ${input.trim()}`);
    } else if (input !== null) {
      alert(`Invalid quality "${input}". Valid options: ${engine.QUALITY_KEYS.join(', ')}`);
    }
  });

  GM_registerMenuCommand('Toggle theatre mode', () => {
    const current = GM_getValue('theatre', true);
    GM_setValue('theatre', !current);
    alert(`Theatre mode: ${!current ? 'ON' : 'OFF'}`);
  });

  GM_registerMenuCommand('Toggle Premium enhanced bitrate', () => {
    const current = GM_getValue('preferPremium', true);
    GM_setValue('preferPremium', !current);
    alert(
      `Premium enhanced bitrate: ${!current ? 'ON' : 'OFF'}\n\n` +
      (!current
        ? 'Will prefer Premium enhanced bitrate (itag 356/721) when available.\nRequires YouTube Premium.'
        : 'Will use standard bitrate even when Premium is available.')
    );
  });

  GM_registerMenuCommand('Show current playback info', () => {
    const info = engine.getPlaybackInfo();
    if (info.error) { alert(info.error); return; }

    const itagInfo = info.itagInfo;
    const config = getConfig();

    let msg = '── Current Playback ──\n';
    msg += `Quality: ${info.quality}\n`;
    msg += `Format ID (itag): ${info.itag ?? '?'}`;
    if (itagInfo) {
      msg += ` → ${itagInfo.codec} ${itagInfo.res ?? ''}`;
      if (itagInfo.fps) msg += ` ${itagInfo.fps}fps`;
      if (itagInfo.hdr) msg += ' HDR';
      if (itagInfo.premium) msg += ' [PREMIUM]';
      if (itagInfo.note) msg += ` (${itagInfo.note})`;
    }
    msg += `\nOptimal format: ${info.optimalFormat}`;
    msg += `\nResolution: ${info.resolution}`;
    msg += `\nBandwidth: ${info.bandwidth}`;

    msg += '\n\n── Available Qualities ──\n';
    for (const q of info.qualityData) {
      let line = `${q.qualityLabel} (${q.quality})`;
      if (q.formatId) {
        line += ` — itag ${q.formatId}`;
        if (q.codec) line += ` [${q.codec}]`;
      }
      if (q.premium) {
        line += ` ★ ${q.premiumText}`;
      }
      msg += line + '\n';
    }

    const premiumEntries = info.qualityData.filter((q) => q.premium);
    if (premiumEntries.length) {
      msg += '\n── Premium Formats ──\n';
      for (const pe of premiumEntries) {
        msg += `itag ${pe.formatId}: ${pe.qualityLabel}`;
        if (pe.codec) msg += ` — ${pe.codec}`;
        msg += ` (${pe.premiumText})\n`;
      }
    }

    msg += '\n── Settings ──\n';
    msg += `Preferred quality: ${config.quality}\n`;
    msg += `Theatre mode: ${config.theatre ? 'ON' : 'OFF'}\n`;
    msg += `Prefer Premium: ${config.preferPremium ? 'ON' : 'OFF'}\n`;

    alert(msg);
  });

  // ── Initialization ───────────────────────────────────────────────
  function applyAndHook() {
    if (engine.isWatchPage()) {
      engine.applyWithRetries();
      engine.hookPlayerEvents();
    }
  }

  applyAndHook();

  document.addEventListener('yt-navigate-finish', applyAndHook);
  document.addEventListener('yt-page-data-updated', applyAndHook);

  if (engine.isYouTubeMusic()) {
    document.addEventListener('yt-page-data-fetched', applyAndHook);
    const waitForPlayer = setInterval(() => {
      const player = document.getElementById('movie_player');
      if (!player) return;
      clearInterval(waitForPlayer);
      engine.hookPlayerEvents();
    }, 1000);
  }
})();
