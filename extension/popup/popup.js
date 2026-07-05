(function () {
  'use strict';

  const DEFAULTS = {
    quality: 'max',
    theatre: true,
    preferPremium: true,
    playbackSpeed: 1,
    voiceBoost: false,
    stableVolume: true,
    bestAudio: true,
    ambientMode: true,
  };

  const qualityEl = document.getElementById('quality');
  const theatreEl = document.getElementById('theatre');
  const premiumEl = document.getElementById('preferPremium');
  const speedEl = document.getElementById('playbackSpeed');
  const speedResetEl = document.getElementById('speedReset');
  const voiceBoostEl = document.getElementById('voiceBoost');
  const stableVolumeEl = document.getElementById('stableVolume');
  const bestAudioEl = document.getElementById('bestAudio');
  const ambientModeEl = document.getElementById('ambientMode');
  const infoBtn = document.getElementById('info-btn');
  const infoOutput = document.getElementById('info-output');

  // ── Load current settings ───────────────────────────────────────
  chrome.storage.local.get(DEFAULTS, (items) => {
    qualityEl.value = items.quality;
    theatreEl.checked = items.theatre;
    premiumEl.checked = items.preferPremium;
    speedEl.value = items.playbackSpeed;
    voiceBoostEl.checked = items.voiceBoost;
    stableVolumeEl.checked = items.stableVolume;
    bestAudioEl.checked = items.bestAudio;
    ambientModeEl.checked = items.ambientMode;
  });

  // ── Save on change ──────────────────────────────────────────────
  qualityEl.addEventListener('change', () => {
    chrome.storage.local.set({ quality: qualityEl.value });
  });

  theatreEl.addEventListener('change', () => {
    chrome.storage.local.set({ theatre: theatreEl.checked });
  });

  premiumEl.addEventListener('change', () => {
    chrome.storage.local.set({ preferPremium: premiumEl.checked });
  });

  speedEl.addEventListener('change', () => {
    const val = parseFloat(speedEl.value);
    if (val > 0) chrome.storage.local.set({ playbackSpeed: val });
  });

  speedResetEl.addEventListener('click', () => {
    speedEl.value = 1;
    chrome.storage.local.set({ playbackSpeed: 1 });
  });

  voiceBoostEl.addEventListener('change', () => {
    chrome.storage.local.set({ voiceBoost: voiceBoostEl.checked });
  });

  stableVolumeEl.addEventListener('change', () => {
    chrome.storage.local.set({ stableVolume: stableVolumeEl.checked });
  });

  bestAudioEl.addEventListener('change', () => {
    chrome.storage.local.set({ bestAudio: bestAudioEl.checked });
  });

  ambientModeEl.addEventListener('change', () => {
    chrome.storage.local.set({ ambientMode: ambientModeEl.checked });
  });

  // ── Playback info ───────────────────────────────────────────────
  infoBtn.addEventListener('click', async () => {
    infoOutput.classList.remove('hidden');
    infoOutput.textContent = 'Fetching...';

    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!tab?.id) {
        infoOutput.textContent = 'No active tab found.';
        return;
      }

      chrome.tabs.sendMessage(tab.id, { type: 'GET_PLAYBACK_INFO' }, (info) => {
        if (chrome.runtime.lastError) {
          infoOutput.textContent = 'Not on a YouTube page or extension not loaded.';
          return;
        }
        if (!info || info.error) {
          infoOutput.textContent = info?.error ?? 'No info available.';
          return;
        }
        infoOutput.textContent = formatInfo(info);
      });
    } catch (err) {
      infoOutput.textContent = 'Error: ' + err.message;
    }
  });

  function formatInfo(info) {
    let out = '── Current Playback ──\n';
    out += `Quality: ${info.quality}\n`;
    out += `Itag: ${info.itag ?? '?'}`;
    if (info.itagInfo) {
      out += ` → ${info.itagInfo.codec} ${info.itagInfo.res ?? ''}`;
      if (info.itagInfo.fps) out += ` ${info.itagInfo.fps}fps`;
      if (info.itagInfo.hdr) out += ' HDR';
      if (info.itagInfo.premium) out += ' [PREMIUM]';
    }
    out += `\nResolution: ${info.resolution}`;
    out += `\nBandwidth: ${info.bandwidth}`;
    out += `\nSpeed: ${info.playbackRate ?? '?'}x`;
    out += `\nVoice Boost: ${info.voiceBoost ?? '?'}`;
    out += `\nStable Volume (DRC): ${info.drcState ?? '?'}`;

    if (info.qualityData?.length) {
      out += '\n\n── Available Qualities ──\n';
      for (const q of info.qualityData) {
        out += `${q.qualityLabel} (${q.quality})`;
        if (q.formatId) out += ` — itag ${q.formatId}`;
        if (q.codec) out += ` [${q.codec}]`;
        if (q.premium) out += ` ★ ${q.premiumText}`;
        out += '\n';
      }
    }

    out += '\n── Settings ──\n';
    out += `Quality: ${info.settings.quality}\n`;
    out += `Theatre: ${info.settings.theatre ? 'ON' : 'OFF'}\n`;
    out += `Premium: ${info.settings.preferPremium ? 'ON' : 'OFF'}\n`;
    out += `Speed: ${info.settings.playbackSpeed}\n`;
    out += `Voice Boost: ${info.settings.voiceBoost ? 'ON' : 'OFF'}\n`;
    out += `Stable Volume: ${info.settings.stableVolume ? 'ON' : 'OFF'}\n`;
    out += `Best Audio: ${info.settings.bestAudio ? 'ON' : 'OFF'}\n`;
    out += `Ambient Mode: ${info.settings.ambientMode ? 'ON' : 'OFF'}`;

    return out;
  }
})();
