// Apex Tanks S3 v0.6 Audio Engine
// Plays frame-verified, authentic Apex Legends .wav SFX assets from ./assets/sfx/<name>.wav
// via Web Audio API with real-time master volume control, DynamicsCompressorNode mastering,
// per-weapon reloads, exact heal & Sentinel charge channels + completion tails,
// Peacekeeper Precision Choke hum, Devotion spin-up pitch ramp, 3v3 rate-limiting,
// and procedural Web Audio fallback.

const SFX_NAMES = [
  'ar',
  'smg',
  'smg-loop',
  'smg-tail',
  'shotgun',
  'shotgun-choked',
  'choke-charge',
  'sniper',
  'pistol',
  'lmg',
  'sentinel-amp',
  'sentinel-charge',
  'amp-ready',
  'reload',
  'reload-flatline',
  'reload-r99',
  'reload-peacekeeper',
  'reload-devotion',
  'heal-cell',
  'heal-cell-done',
  'heal-battery',
  'heal-battery-done',
  'heal-medkit',
  'heal-medkit-done',
  'heal-done',
  'shield-crack',
  'hit-shield',
  'hit-flesh',
  'kill',
  'slide',
  'jump',
  'dash',
  'phase',
  'scan',
  'dome',
  'smoke',
  'snare',
  'ampwall',
];

const SFX_BASE_URL = './assets/sfx/';

const WEAPON_SFX = {
  flatline: 'ar',
  r99: 'smg',
  peacekeeper: 'shotgun',
  sentinel: 'sniper',
  devotion: 'lmg',
  // Legacy aliases
  ar: 'ar',
  smg: 'smg',
  shotgun: 'shotgun',
  sniper: 'sniper',
  pistol: 'pistol',
  lmg: 'lmg',
};

const WEAPON_RELOAD_SFX = {
  flatline: 'reload-flatline',
  r99: 'reload-r99',
  peacekeeper: 'reload-peacekeeper',
  devotion: 'reload-devotion',
  sentinel: 'reload-flatline',
};

const HERO_TACTICAL_SFX = {
  wraith: 'phase',
  bloodhound: 'scan',
  gibraltar: 'dome',
  bangalore: 'smoke',
  ash: 'snare',
  rampart: 'ampwall',
};

const HEAL_CHANNEL_SFX = {
  cell: 'heal-cell',
  battery: 'heal-battery',
  medkit: 'heal-medkit',
};

const HEAL_DONE_SFX = {
  cell: 'heal-cell-done',
  battery: 'heal-battery-done',
  medkit: 'heal-medkit-done',
};

const SFX_GAIN = {
  ar: 0.62,
  smg: 0.50,
  'smg-loop': 0.56,
  'smg-tail': 0.56,
  shotgun: 0.84,
  'shotgun-choked': 0.86,
  'choke-charge': 0.42,
  sniper: 0.90,
  pistol: 0.72,
  lmg: 0.62,
  'sentinel-amp': 0.96,
  'sentinel-charge': 0.64,
  'amp-ready': 0.86,
  reload: 0.72,
  'reload-flatline': 0.72,
  'reload-r99': 0.72,
  'reload-peacekeeper': 0.76,
  'reload-devotion': 0.74,
  'heal-cell': 0.62,
  'heal-cell-done': 0.82,
  'heal-battery': 0.64,
  'heal-battery-done': 0.82,
  'heal-medkit': 0.66,
  'heal-medkit-done': 0.82,
  'heal-done': 0.80,
  'shield-crack': 0.98,
  'hit-shield': 0.58,
  'hit-flesh': 0.58,
  kill: 0.94,
  slide: 0.22,
  jump: 0.20,
  dash: 0.70,
  phase: 0.74,
  scan: 0.78,
  dome: 0.76,
  smoke: 0.72,
  snare: 0.72,
  ampwall: 0.76,
};

const DEFAULT_VOLUME = 0.7;

export function createAudio() {
  let ctx = null;
  let masterGain = null;
  let compressor = null;
  let noiseBuffer = null;
  let muted = false;
  let volume = DEFAULT_VOLUME;
  let lastTick = -1;
  let preloadStarted = false;
  let lastFocusChoke = 0;

  // Decoded AudioBuffer cache keyed by SFX name
  const buffers = new Map();
  // Per-key rate limiter timestamps (in audioContext seconds)
  const lastPlayed = new Map();
  // Active tracked channeling voices keyed by `${channelType}_${tankIndex}` -> { src, env }
  const activeChannels = new Map();
  // Active continuous R-99 full-auto loops keyed by ownerKey -> { src, env, gain, lastTick, timer }
  const smgLoops = new Map();

  function getAudioContextCtor() {
    if (typeof window === 'undefined') return null;
    return window.AudioContext || window.webkitAudioContext || null;
  }

  function preloadAll(ac) {
    if (preloadStarted || !ac || typeof fetch !== 'function') return;
    preloadStarted = true;

    for (const name of SFX_NAMES) {
      const url = `${SFX_BASE_URL}${name}.wav`;
      fetch(url, { cache: 'no-store' })
        .then((res) => (res.ok ? res.arrayBuffer() : null))
        .then((arr) => {
          if (!arr || !ctx) return null;
          return ctx.decodeAudioData(arr.slice(0));
        })
        .then((decoded) => {
          if (decoded) buffers.set(name, decoded);
        })
        .catch(() => {
          // Silently fall back to procedural Web Audio if asset is unavailable
        });
    }
  }

  function applyMasterGain() {
    if (!masterGain || !ctx) return;
    const target = muted ? 0 : volume;
    const now = ctx.currentTime;
    const param = masterGain.gain;
    if (typeof param.cancelScheduledValues === 'function') {
      param.cancelScheduledValues(now);
    }
    if (typeof param.setTargetAtTime === 'function') {
      param.setTargetAtTime(target, now, 0.015);
    } else if (typeof param.setValueAtTime === 'function') {
      param.setValueAtTime(target, now);
    } else {
      param.value = target;
    }
  }

  function initContext() {
    const AudioCtx = getAudioContextCtor();
    if (!AudioCtx) return null;

    if (!ctx) {
      try {
        ctx = new AudioCtx();
        masterGain = ctx.createGain();
        masterGain.gain.value = muted ? 0 : volume;

        compressor = ctx.createDynamicsCompressor();
        compressor.threshold.value = -12;
        compressor.knee.value = 16;
        compressor.ratio.value = 6;
        compressor.attack.value = 0.002;
        compressor.release.value = 0.11;

        masterGain.connect(compressor);
        compressor.connect(ctx.destination);
      } catch {
        ctx = null;
        return null;
      }
    }

    preloadAll(ctx);
    return ctx;
  }

  function ensureContext() {
    if (muted || volume <= 0) return null;
    const ac = initContext();
    if (!ac) return null;

    if (ac.state === 'suspended') {
      ac.resume().catch(() => {});
    }
    return ac.state === 'running' ? ac : null;
  }

  function canPlay(key, minGapSec, ac) {
    const now = ac.currentTime;
    const prev = lastPlayed.get(key) ?? -10;
    if (now - prev < minGapSec) return false;
    lastPlayed.set(key, now);
    return true;
  }

  function playSample(ac, name, { gain = 1.0, jitter = 0, rate = 1.0, trackKey = null } = {}) {
    const buf = buffers.get(name);
    if (!buf) return false;

    const src = ac.createBufferSource();
    src.buffer = buf;
    const pitchJitter = jitter > 0 ? 1 + (Math.random() * 2 - 1) * jitter : 1;
    src.playbackRate.value = Math.max(0.5, Math.min(2.0, rate * pitchJitter));

    const env = ac.createGain();
    const peakGain = (SFX_GAIN[name] ?? 0.7) * gain;
    env.gain.value = peakGain;

    src.connect(env);
    env.connect(masterGain);

    if (trackKey) {
      stopChannel(trackKey, ac);
      const entry = { src, env };
      activeChannels.set(trackKey, entry);
      src.onended = () => {
        if (activeChannels.get(trackKey) === entry) {
          activeChannels.delete(trackKey);
        }
      };
    }

    src.start(ac.currentTime);
    return true;
  }

  function stopChannel(trackKey, ac = ctx) {
    const entry = activeChannels.get(trackKey);
    if (!entry) return;
    activeChannels.delete(trackKey);
    const { src, env } = entry;
    try {
      const now = ac ? ac.currentTime : 0;
      const param = env?.gain;
      if (param) {
        if (typeof param.cancelScheduledValues === 'function') param.cancelScheduledValues(now);
        if (typeof param.setValueAtTime === 'function') param.setValueAtTime(Math.max(0.0001, param.value ?? 0.5), now);
        if (typeof param.exponentialRampToValueAtTime === 'function') {
          param.exponentialRampToValueAtTime(0.0001, now + 0.04);
        } else if (typeof param.linearRampToValueAtTime === 'function') {
          param.linearRampToValueAtTime(0.0001, now + 0.04);
        } else {
          param.value = 0;
        }
      }
      if (src && typeof src.stop === 'function') {
        src.stop(now + 0.045);
      }
    } catch {
      // Ignore already-stopped source errors
    }
  }

  function stopSmgLoop(ownerKey, withTail = true, ac = ctx) {
    const entry = smgLoops.get(ownerKey);
    if (!entry) return;
    smgLoops.delete(ownerKey);
    if (entry.timer) clearTimeout(entry.timer);
    const { src, env, gain } = entry;
    try {
      const now = ac ? ac.currentTime : 0;
      const param = env?.gain;
      if (param) {
        if (typeof param.cancelScheduledValues === 'function') param.cancelScheduledValues(now);
        if (typeof param.setValueAtTime === 'function') param.setValueAtTime(Math.max(0.0001, param.value ?? 0.5), now);
        if (typeof param.linearRampToValueAtTime === 'function') {
          param.linearRampToValueAtTime(0.0001, now + 0.018);
        } else {
          param.value = 0;
        }
      }
      if (src && typeof src.stop === 'function') {
        src.stop(now + 0.022);
      }
    } catch {
      // Ignore already-stopped source errors
    }
    if (withTail && ac && !muted && volume > 0 && buffers.has('smg-tail')) {
      playSample(ac, 'smg-tail', { gain, jitter: 0.015 });
    }
  }

  function stopAllSmgLoops(withTail = false, ac = ctx) {
    for (const key of Array.from(smgLoops.keys())) {
      stopSmgLoop(key, withTail, ac);
    }
  }

  function touchSmgLoop(ac, ownerKey, gScale, tick) {
    const loopBuf = buffers.get('smg-loop');
    if (!loopBuf) return false;

    const existing = smgLoops.get(ownerKey);
    if (existing) {
      existing.lastTick = tick ?? existing.lastTick;
      if (existing.timer) clearTimeout(existing.timer);
      existing.timer = setTimeout(() => stopSmgLoop(ownerKey, true), 115);
      return true;
    }

    const src = ac.createBufferSource();
    src.buffer = loopBuf;
    src.loop = true;
    src.playbackRate.value = 1 + (Math.random() * 2 - 1) * 0.015;

    const env = ac.createGain();
    const peakGain = (SFX_GAIN['smg-loop'] ?? 0.56) * gScale;
    const now = ac.currentTime;
    if (typeof env.gain.setValueAtTime === 'function' && typeof env.gain.linearRampToValueAtTime === 'function') {
      env.gain.setValueAtTime(0.0001, now);
      env.gain.linearRampToValueAtTime(peakGain, now + 0.004);
    } else {
      env.gain.value = peakGain;
    }

    src.connect(env);
    env.connect(masterGain);
    src.start(now);

    const entry = {
      src,
      env,
      gain: gScale,
      lastTick: tick ?? 0,
      timer: setTimeout(() => stopSmgLoop(ownerKey, true), 115),
    };
    smgLoops.set(ownerKey, entry);
    return true;
  }

  function stopAllChannelsForTank(tankIndex, ac = ctx) {
    if (tankIndex == null) return;
    stopChannel(`heal_${tankIndex}`, ac);
    stopChannel(`amp_${tankIndex}`, ac);
    stopChannel(`reload_${tankIndex}`, ac);
    stopSmgLoop(tankIndex, true, ac);
  }

  function stopAllChannels(ac = ctx) {
    for (const key of Array.from(activeChannels.keys())) {
      stopChannel(key, ac);
    }
    stopAllSmgLoops(false, ac);
  }

  // ---- Procedural fallback (used only before .wav finishes decoding) ----

  function getNoiseBuffer(ac) {
    if (noiseBuffer && noiseBuffer.sampleRate === ac.sampleRate) return noiseBuffer;
    const len = Math.floor(ac.sampleRate * 0.5);
    const buf = ac.createBuffer(1, len, ac.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    noiseBuffer = buf;
    return buf;
  }

  function fallbackNoise(ac, { dur, filterType = 'bandpass', freq = 1000, freqEnd = null, q = 1.2, gain = 0.22, delay = 0 }) {
    const t0 = ac.currentTime + delay;
    const src = ac.createBufferSource();
    src.buffer = getNoiseBuffer(ac);

    const filter = ac.createBiquadFilter();
    filter.type = filterType;
    filter.frequency.setValueAtTime(freq, t0);
    if (freqEnd !== null) {
      filter.frequency.exponentialRampToValueAtTime(Math.max(40, freqEnd), t0 + dur);
    }
    filter.Q.value = q;

    const env = ac.createGain();
    env.gain.setValueAtTime(0.0001, t0);
    env.gain.linearRampToValueAtTime(gain, t0 + Math.min(0.005, dur * 0.2));
    env.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);

    src.connect(filter);
    filter.connect(env);
    env.connect(masterGain);

    src.start(t0);
    src.stop(t0 + dur + 0.01);
  }

  function fallbackTone(ac, { type = 'sine', freq = 440, freqEnd = null, dur = 0.1, gain = 0.18, delay = 0, attack = 0.004, trackKey = null }) {
    const t0 = ac.currentTime + delay;
    const osc = ac.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    if (freqEnd !== null) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(25, freqEnd), t0 + dur);
    }

    const env = ac.createGain();
    env.gain.setValueAtTime(0.0001, t0);
    env.gain.linearRampToValueAtTime(gain, t0 + Math.min(attack, dur * 0.4));
    env.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);

    osc.connect(env);
    env.connect(masterGain);

    if (trackKey) {
      stopChannel(trackKey, ac);
      const entry = { src: osc, env };
      activeChannels.set(trackKey, entry);
      osc.onended = () => {
        if (activeChannels.get(trackKey) === entry) {
          activeChannels.delete(trackKey);
        }
      };
    }

    osc.start(t0);
    osc.stop(t0 + dur + 0.01);
  }

  function playFallback(ac, name, gScale = 1.0, rate = 1.0, trackKey = null) {
    if (name === 'smg') {
      fallbackNoise(ac, { dur: 0.04, filterType: 'highpass', freq: 1900, gain: 0.15 * gScale });
      fallbackTone(ac, { type: 'triangle', freq: 340, freqEnd: 130, dur: 0.036, gain: 0.14 * gScale });
    } else if (name === 'lmg') {
      fallbackTone(ac, { type: 'sawtooth', freq: 240 * rate, freqEnd: 90 * rate, dur: 0.065, gain: 0.18 * gScale });
      fallbackNoise(ac, { dur: 0.055, filterType: 'bandpass', freq: 1650 * rate, freqEnd: 720 * rate, gain: 0.17 * gScale });
    } else if (name === 'shotgun' || name === 'shotgun-choked') {
      fallbackTone(ac, { type: 'sine', freq: 135, freqEnd: 36, dur: 0.18, gain: 0.34 * gScale });
      fallbackNoise(ac, { dur: 0.15, filterType: 'lowpass', freq: 1900, freqEnd: 320, gain: 0.28 * gScale });
    } else if (name === 'choke-charge') {
      fallbackTone(ac, { type: 'sine', freq: 320, freqEnd: 780, dur: 1.0, gain: 0.06 * gScale, attack: 0.06, trackKey });
    } else if (name === 'sentinel-amp') {
      fallbackTone(ac, { type: 'sawtooth', freq: 290, freqEnd: 38, dur: 0.28, gain: 0.32 * gScale });
      fallbackTone(ac, { type: 'square', freq: 2200, freqEnd: 720, dur: 0.14, gain: 0.18 * gScale });
      fallbackNoise(ac, { dur: 0.20, filterType: 'highpass', freq: 2400, gain: 0.28 * gScale });
    } else if (name === 'sniper') {
      fallbackTone(ac, { type: 'sawtooth', freq: 240, freqEnd: 42, dur: 0.22, gain: 0.28 * gScale });
      fallbackNoise(ac, { dur: 0.16, filterType: 'highpass', freq: 2200, gain: 0.26 * gScale });
    } else if (name === 'sentinel-charge') {
      fallbackTone(ac, { type: 'sawtooth', freq: 240, freqEnd: 720, dur: 2.3, gain: 0.10 * gScale, attack: 0.06, trackKey });
    } else if (name === 'amp-ready') {
      fallbackTone(ac, { type: 'sawtooth', freq: 340, freqEnd: 880, dur: 0.09, gain: 0.14 });
      fallbackTone(ac, { type: 'sine', freq: 659.25, dur: 0.20, gain: 0.16, delay: 0.08 });
      fallbackTone(ac, { type: 'sine', freq: 1318.5, dur: 0.28, gain: 0.18, delay: 0.13 });
    } else if (name.startsWith('reload')) {
      fallbackTone(ac, { type: 'triangle', freq: 1400, freqEnd: 900, dur: 0.04, gain: 0.12 * gScale, delay: 0 });
      fallbackTone(ac, { type: 'triangle', freq: 360, freqEnd: 180, dur: 0.05, gain: 0.14 * gScale, delay: 0.18 });
      fallbackTone(ac, { type: 'sine', freq: 1900, freqEnd: 1300, dur: 0.045, gain: 0.13 * gScale, delay: 0.34, trackKey });
    } else if (name === 'heal-cell' || name === 'heal-battery' || name === 'heal-medkit') {
      const dur = name === 'heal-cell' ? 2.6 : 4.4;
      const f0 = name === 'heal-medkit' ? 220 : 160;
      const f1 = name === 'heal-medkit' ? 350 : 420;
      fallbackTone(ac, { type: 'sine', freq: f0, freqEnd: f1, dur, gain: 0.10 * gScale, attack: 0.08, trackKey });
    } else if (name.endsWith('-done') || name === 'heal-done') {
      fallbackTone(ac, { type: 'sine', freq: 587.33, dur: 0.16, gain: 0.14, delay: 0 });
      fallbackTone(ac, { type: 'sine', freq: 880, dur: 0.20, gain: 0.15, delay: 0.05 });
      fallbackTone(ac, { type: 'sine', freq: 1174.66, dur: 0.25, gain: 0.15, delay: 0.10 });
    } else if (name === 'pistol') {
      fallbackTone(ac, { type: 'triangle', freq: 580, freqEnd: 145, dur: 0.085, gain: 0.24 * gScale });
      fallbackNoise(ac, { dur: 0.06, filterType: 'bandpass', freq: 2000, freqEnd: 850, q: 1.6, gain: 0.20 * gScale });
    } else if (name === 'ar') {
      fallbackTone(ac, { type: 'triangle', freq: 215, freqEnd: 78, dur: 0.068, gain: 0.20 * gScale });
      fallbackNoise(ac, { dur: 0.058, filterType: 'bandpass', freq: 1500, freqEnd: 600, gain: 0.18 * gScale });
    } else if (name === 'shield-crack') {
      [2200, 3200, 4400].forEach((f, idx) => {
        fallbackTone(ac, { type: 'triangle', freq: f, freqEnd: f * 0.88, dur: 0.16, gain: 0.15, delay: idx * 0.015 });
      });
      fallbackNoise(ac, { dur: 0.15, filterType: 'highpass', freq: 3600, gain: 0.22 });
    } else if (name === 'hit-shield') {
      fallbackTone(ac, { type: 'sine', freq: 1680, freqEnd: 1120, dur: 0.032, gain: 0.14 });
    } else if (name === 'hit-flesh') {
      fallbackTone(ac, { type: 'triangle', freq: 620, freqEnd: 260, dur: 0.038, gain: 0.15 });
    } else if (name === 'kill') {
      fallbackTone(ac, { type: 'sine', freq: 140, freqEnd: 42, dur: 0.28, gain: 0.28 });
      fallbackTone(ac, { type: 'sine', freq: 784, dur: 0.20, gain: 0.14, delay: 0.03 });
      fallbackTone(ac, { type: 'sine', freq: 1046.5, dur: 0.26, gain: 0.15, delay: 0.08 });
    } else if (name === 'slide') {
      fallbackNoise(ac, { dur: 0.18, filterType: 'bandpass', freq: 1100, freqEnd: 300, q: 1.5, gain: 0.12 });
    } else if (name === 'jump') {
      fallbackTone(ac, { type: 'sine', freq: 150, freqEnd: 320, dur: 0.065, gain: 0.12 });
      fallbackNoise(ac, { dur: 0.08, filterType: 'bandpass', freq: 900, freqEnd: 1800, gain: 0.10 });
    } else if (name === 'dash') {
      fallbackNoise(ac, { dur: 0.14, filterType: 'bandpass', freq: 650, freqEnd: 2400, q: 1.4, gain: 0.18 });
      fallbackTone(ac, { type: 'sine', freq: 260, freqEnd: 740, dur: 0.11, gain: 0.14 });
    } else if (name === 'phase') {
      fallbackTone(ac, { type: 'sine', freq: 300, freqEnd: 820, dur: 0.26, gain: 0.16 });
      fallbackNoise(ac, { dur: 0.22, filterType: 'bandpass', freq: 1400, freqEnd: 520, q: 2.6, gain: 0.12 });
    } else if (name === 'scan') {
      fallbackTone(ac, { type: 'sine', freq: 190, freqEnd: 56, dur: 0.34, gain: 0.22 });
      fallbackTone(ac, { type: 'triangle', freq: 720, freqEnd: 1180, dur: 0.26, gain: 0.12, delay: 0.02 });
    } else if (name === 'dome') {
      fallbackTone(ac, { type: 'sawtooth', freq: 110, freqEnd: 280, dur: 0.26, gain: 0.15 });
      fallbackTone(ac, { type: 'sine', freq: 220, freqEnd: 440, dur: 0.28, gain: 0.14, delay: 0.04 });
    } else if (name === 'smoke') {
      fallbackTone(ac, { type: 'triangle', freq: 260, freqEnd: 88, dur: 0.085, gain: 0.18 });
      fallbackNoise(ac, { dur: 0.30, filterType: 'bandpass', freq: 1850, freqEnd: 720, gain: 0.16, delay: 0.05 });
    } else if (name === 'snare') {
      fallbackTone(ac, { type: 'sawtooth', freq: 880, freqEnd: 320, dur: 0.14, gain: 0.14 });
      fallbackNoise(ac, { dur: 0.12, filterType: 'highpass', freq: 2600, q: 2.0, gain: 0.12 });
    } else if (name === 'ampwall') {
      fallbackTone(ac, { type: 'triangle', freq: 160, freqEnd: 70, dur: 0.10, gain: 0.20 });
      fallbackTone(ac, { type: 'sine', freq: 320, freqEnd: 740, dur: 0.22, gain: 0.14, delay: 0.06 });
    }
  }

  function trigger(ac, name, opts = {}) {
    if (!playSample(ac, name, opts)) {
      if (opts.fallbackName && playSample(ac, opts.fallbackName, opts)) return;
      playFallback(ac, name, opts.gain ?? 1.0, opts.rate ?? 1.0, opts.trackKey ?? null);
    }
  }

  // ---- Peacekeeper Precision Choke state tracker ----

  function updateChokeHum(ac, state) {
    const tanks = state?.tanks;
    if (!tanks || tanks.length === 0) {
      stopChannel('choke_focus', ac);
      lastFocusChoke = 0;
      return;
    }
    const focusIdx = state?.humanIndex != null ? state.humanIndex : (tanks.length <= 2 ? 0 : null);
    const focusTank = focusIdx != null ? tanks[focusIdx] : null;
    if (!focusTank || !focusTank.alive) {
      stopChannel('choke_focus', ac);
      lastFocusChoke = 0;
      return;
    }

    const wep = focusTank.weaponId ?? focusTank.weapons?.[focusTank.activeSlot];
    const choke = Number(focusTank.choke) || 0;
    const isCharging = wep === 'peacekeeper' && choke > 0.05 && choke < 0.99 && choke >= lastFocusChoke - 0.001;

    if (isCharging) {
      if (!activeChannels.has('choke_focus') && ac && !muted && volume > 0) {
        trigger(ac, 'choke-charge', { gain: 1.0, trackKey: 'choke_focus' });
      }
    } else if (activeChannels.has('choke_focus')) {
      stopChannel('choke_focus', ac);
    }
    lastFocusChoke = choke;
  }

  // ---- Event-level handlers with smart rate-limiting ----

  function playShot(ac, ev, isSquad, prevFocusChoke = 0, tick = 0) {
    const weapon = ev.weaponId ?? ev.weapon ?? 'flatline';
    const ownerKey = ev.ownerIndex ?? ev.tankIndex ?? ev.side ?? 0;

    let sampleName = WEAPON_SFX[weapon] ?? 'ar';
    if ((weapon === 'sentinel' || weapon === 'sniper') && ev.amped) {
      sampleName = 'sentinel-amp';
    } else if (weapon === 'peacekeeper') {
      stopChannel('choke_focus', ac);
      if ((Number(ev.choke) || 0) > 0.5 || (!isSquad && prevFocusChoke > 0.5)) {
        sampleName = 'shotgun-choked';
      }
    }

    const gScale = isSquad ? 0.78 : 1.0;

    // R-99 uses seamless continuous auto-fire loop + mechanical stop/reverb tail (zero comb stutter!)
    if (sampleName === 'smg' && touchSmgLoop(ac, ownerKey, gScale, tick)) {
      return;
    }

    // Global shot rate limiter prevents harsh stacking during 3v3 multi-tank firefights
    if (!canPlay('shot_global', isSquad ? 0.034 : 0.020, ac)) return;

    const key = `shot_${sampleName}_${ownerKey}`;
    const minGap =
      sampleName === 'smg'
        ? isSquad ? 0.072 : 0.045
        : sampleName === 'lmg'
          ? isSquad ? 0.072 : 0.048
          : sampleName === 'ar'
            ? isSquad ? 0.075 : 0.06
            : 0.048;
    if (!canPlay(key, minGap, ac)) return;

    // Devotion playbackRate ramps smoothly with spin (0.82 -> 1.28)
    let rate = 1.0;
    let jitter = 0.02;
    if (sampleName === 'lmg') {
      const spin = Math.max(0, Math.min(1, Number(ev.spin) || 0));
      rate = 0.82 + 0.46 * spin;
      jitter = 0.02;
    }
    trigger(ac, sampleName, { gain: gScale, jitter, rate, fallbackName: sampleName === 'shotgun-choked' ? 'shotgun' : null });
  }

  function playReloadStart(ac, ev, isSquad) {
    const tankIdx = ev.tankIndex ?? ev.ownerIndex ?? 0;
    stopSmgLoop(tankIdx, true, ac);
    if (!canPlay(`reload_${tankIdx}`, 0.18, ac)) return;
    const weapon = ev.weaponId ?? ev.weapon ?? 'flatline';
    const sampleName = WEAPON_RELOAD_SFX[weapon] ?? 'reload';
    const gain = isSquad && tankIdx !== 0 ? 0.38 : 1.0;
    trigger(ac, sampleName, { gain, trackKey: `reload_${tankIdx}`, fallbackName: 'reload' });
  }

  function playHealStart(ac, ev, isSquad) {
    const tankIdx = ev.tankIndex ?? ev.ownerIndex ?? 0;
    const sampleName = HEAL_CHANNEL_SFX[ev.healKind ?? ev.item] ?? 'heal-cell';
    const gain = isSquad && tankIdx !== 0 ? 0.40 : 1.0;
    trigger(ac, sampleName, { gain, trackKey: `heal_${tankIdx}` });
  }

  function playAmpStart(ac, ev, isSquad) {
    const tankIdx = ev.tankIndex ?? ev.ownerIndex ?? 0;
    const gain = isSquad && tankIdx !== 0 ? 0.42 : 1.0;
    trigger(ac, 'sentinel-charge', { gain, trackKey: `amp_${tankIdx}` });
  }

  function playAmpReady(ac, ev) {
    const tankIdx = ev.tankIndex ?? ev.ownerIndex;
    if (tankIdx != null) stopChannel(`amp_${tankIdx}`, ac);
    if (!canPlay('ampReady', 0.15, ac)) return;
    trigger(ac, 'amp-ready', { gain: 1.0 });
  }

  function playHit(ac, ev) {
    if (!canPlay('hit', 0.04, ac)) return;
    const isShield = (ev.shieldDamage ?? ev.shieldDmg ?? 0) > 0 || !!ev.hitShield;
    const sampleName = isShield ? 'hit-shield' : 'hit-flesh';
    const rate = ev.amped ? 1.06 : 1.0;
    trigger(ac, sampleName, { gain: ev.amped ? 1.06 : 1.0, jitter: 0.015, rate });
  }

  function playCrack(ac) {
    if (!canPlay('crack', 0.12, ac)) return;
    trigger(ac, 'shield-crack', { gain: 1.0, jitter: 0.01 });
  }

  function playHealDone(ac, ev) {
    const tankIdx = ev.tankIndex ?? ev.ownerIndex;
    if (tankIdx != null) stopChannel(`heal_${tankIdx}`, ac);
    if (!canPlay('healDone', 0.15, ac)) return;
    const kind = ev.healKind ?? ev.item;
    const sampleName = HEAL_DONE_SFX[kind] ?? 'heal-done';
    trigger(ac, sampleName, { gain: 1.0, fallbackName: 'heal-done' });
  }

  function playSlide(ac) {
    if (!canPlay('slide', 0.18, ac)) return;
    trigger(ac, 'slide', { gain: 1.0, jitter: 0.02 });
  }

  function playJump(ac) {
    if (!canPlay('jump', 0.14, ac)) return;
    trigger(ac, 'jump', { gain: 1.0, jitter: 0.02 });
  }

  function playDash(ac) {
    if (!canPlay('dash', 0.12, ac)) return;
    trigger(ac, 'dash', { gain: 1.0, jitter: 0.02 });
  }

  function playTactical(ac, kind) {
    if (!canPlay(`tac_${kind}`, 0.12, ac)) return;
    trigger(ac, kind, { gain: 1.0, jitter: 0.015 });
  }

  function playKill(ac, ev) {
    const victimIdx = ev.victimIndex ?? ev.tankIndex;
    if (victimIdx != null) stopAllChannelsForTank(victimIdx, ac);
    if (!canPlay('kill', 0.22, ac)) return;
    trigger(ac, 'kill', { gain: 1.0 });
  }

  // ---- Public API (exact contract) ----

  function unlock() {
    const ac = initContext();
    if (ac && ac.state === 'suspended') {
      ac.resume().catch(() => {});
    }
  }

  function setMuted(val) {
    muted = !!val;
    if (muted) {
      stopChannel('choke_focus');
      stopAllSmgLoops(false);
    }
    applyMasterGain();
  }

  function isMuted() {
    return muted;
  }

  function setVolume(val) {
    const num = Number(val);
    if (!Number.isFinite(num)) return;
    volume = Math.max(0, Math.min(1, num));
    if (volume > 0 && muted) {
      muted = false;
    }
    if (volume <= 0) {
      stopChannel('choke_focus');
      stopAllSmgLoops(false);
    }
    applyMasterGain();
  }

  function getVolume() {
    return volume;
  }

  function playEvents(events, state) {
    const tick = state?.tick;
    if (tick != null) {
      if (tick < lastTick) {
        lastTick = -1;
        lastFocusChoke = 0;
        stopAllChannels();
      }
      if (tick === lastTick) return;
      lastTick = tick;
    }

    const list = events || [];

    // Always process channel-stop lifecycle events even if muted/0-vol so stale channels never linger
    for (const ev of list) {
      const k = ev.kind ?? ev.type;
      const idx = ev.tankIndex ?? ev.ownerIndex;
      if (k === 'healCancel' || k === 'heal_cancel') {
        if (idx != null) stopChannel(`heal_${idx}`);
      } else if (k === 'ampCancel' || k === 'amp_cancel') {
        if (idx != null) stopChannel(`amp_${idx}`);
      } else if (k === 'healDone' || k === 'heal_done') {
        if (idx != null) stopChannel(`heal_${idx}`);
      } else if (k === 'ampReady' || k === 'amp_ready') {
        if (idx != null) stopChannel(`amp_${idx}`);
      } else if (k === 'reloadDone' || k === 'reload_done') {
        if (idx != null) stopChannel(`reload_${idx}`);
      } else if (k === 'kill' || k === 'death') {
        const vIdx = ev.victimIndex ?? idx;
        if (vIdx != null) stopAllChannelsForTank(vIdx);
      }
    }

    if (muted || volume <= 0) {
      stopChannel('choke_focus');
      stopAllSmgLoops(false);
      return;
    }

    const ac = ensureContext();
    if (!ac) return;

    // Snapshot previous choke before updating so choked Peacekeeper shots pick shotgun-choked.wav
    const prevFocusChoke = lastFocusChoke;
    // Update continuous Peacekeeper Precision Choke hum for controlled tank
    updateChokeHum(ac, state);

    // Stop any R-99 auto-fire loop whose tank stopped firing (>= 2 ticks idle, reloading, or dead)
    if (smgLoops.size > 0 && tick != null) {
      const firedR99Owners = new Set();
      for (const ev of list) {
        const k = ev.kind ?? ev.type;
        if (k === 'fire' || k === 'shot') {
          const w = ev.weaponId ?? ev.weapon;
          if (w === 'r99' || w === 'smg') {
            firedR99Owners.add(ev.ownerIndex ?? ev.tankIndex ?? ev.side ?? 0);
          }
        }
      }
      for (const [ownerKey, entry] of Array.from(smgLoops.entries())) {
        if (firedR99Owners.has(ownerKey)) continue;
        const tank = typeof ownerKey === 'number' ? state?.tanks?.[ownerKey] : null;
        if ((tank && (!tank.alive || tank.reloadTicks > 0)) || tick - entry.lastTick >= 2) {
          stopSmgLoop(ownerKey, true, ac);
        }
      }
    }

    if (list.length === 0) return;

    const isSquad = (state?.tanks?.length ?? 0) > 2;

    // Prioritize high-signal combat & lifecycle events before rapid gunfire in 3v3
    const high = [];
    const low = [];
    for (const ev of list) {
      const k = ev.kind ?? ev.type;
      if (
        k === 'crack' ||
        k === 'shieldCrack' ||
        k === 'kill' ||
        k === 'death' ||
        k === 'healDone' ||
        k === 'heal_done' ||
        k === 'ampReady' ||
        k === 'amp_ready' ||
        k === 'healStart' ||
        k === 'ampStart' ||
        k === 'reloadStart'
      ) {
        high.push(ev);
      } else {
        low.push(ev);
      }
    }
    const ordered = high.length > 0 ? high.concat(low) : list;

    // Hard per-call voice budget to prevent distortion on hectic 3v3 ticks
    let budget = isSquad ? 6 : 7;
    let shotsThisTick = 0;
    const maxShotsPerTick = isSquad ? 2 : 3;

    for (const ev of ordered) {
      if (budget <= 0) break;
      const kind = ev.kind ?? ev.type;

      if (kind === 'fire' || kind === 'shot') {
        if (shotsThisTick >= maxShotsPerTick) continue;
        playShot(ac, ev, isSquad, prevFocusChoke, tick ?? 0);
        shotsThisTick++;
        budget--;
      } else if (kind === 'reloadStart' || kind === 'reload_start') {
        playReloadStart(ac, ev, isSquad);
        budget--;
      } else if (kind === 'healStart' || kind === 'heal_start') {
        playHealStart(ac, ev, isSquad);
        budget--;
      } else if (kind === 'ampStart' || kind === 'amp_start') {
        playAmpStart(ac, ev, isSquad);
        budget--;
      } else if (kind === 'ampReady' || kind === 'amp_ready') {
        playAmpReady(ac, ev);
        budget--;
      } else if (kind === 'crack' || kind === 'shieldCrack') {
        playCrack(ac);
        budget--;
      } else if (kind === 'hit' || kind === 'damage') {
        playHit(ac, ev);
        budget--;
      } else if (kind === 'healDone' || kind === 'heal_done') {
        playHealDone(ac, ev);
        budget--;
      } else if (kind === 'slide') {
        playSlide(ac);
        budget--;
      } else if (kind === 'jump') {
        playJump(ac);
        budget--;
      } else if (kind === 'dash') {
        playDash(ac);
        budget--;
      } else if (kind === 'snare') {
        if (ev.phase !== 'armed') {
          playTactical(ac, 'snare');
          budget--;
        }
      } else if (
        kind === 'phase' ||
        kind === 'scan' ||
        kind === 'dome' ||
        kind === 'smoke' ||
        kind === 'ampwall'
      ) {
        playTactical(ac, kind);
        budget--;
      } else if (kind === 'tactical' && ev.hero) {
        const mapped = HERO_TACTICAL_SFX[ev.hero];
        if (mapped) {
          playTactical(ac, mapped);
          budget--;
        }
      } else if (kind === 'kill' || kind === 'death') {
        playKill(ac, ev);
        budget--;
      }
    }
  }

  return {
    setMuted,
    isMuted,
    setVolume,
    getVolume,
    unlock,
    playEvents,
  };
}
