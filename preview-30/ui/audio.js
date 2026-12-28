// Apex Tanks S3 v0.6 Studio-Master Audio Engine
// Powered by 52 official client-extracted dry Apex Legends studio masters in ./assets/sfx/
// Features:
//  - Eager page-load fetch preload (core weapons/combat/movement first, batched secondary) +
//    instant decode on AudioContext unlock (no jarring synth beeps while real WAVs load)
//  - R-99: r99-first at t=0 + smg-loop scheduled at t+55ms (1-shot period) -> smg-tail on stop
//  - Devotion: crisp lmg single tap -> devotion-spinup -> devotion-loop (6-tick / 340ms hold tolerance)
//  - Flatline / Peacekeeper (w/ choke-charge hum) / Sentinel (normal & amped + climax-aligned charge)
//  - Per-weapon reloads (flatline, r99, peacekeeper, sentinel, devotion)
//  - Seamless heal channels (cell/battery looped until healDone/cancel, medkit 7.92s) + completion tails
//  - Movement foley: slide -> slide-loop (+0.22s delay) -> slide-end, jump, land (tasteful mix)
//  - All 6 Legends multi-phase tacticals, smooth volume control, DynamicsCompressorNode, 3v3 budget.

const PRIORITY_SFX_NAMES = [
  // Tier 1: Core weapons, combat feedback & movement (fetched immediately on page load)
  'ar',
  'r99-first',
  'smg',
  'smg-loop',
  'smg-tail',
  'shotgun',
  'shotgun-choked',
  'choke-charge',
  'sniper',
  'sentinel-amp',
  'lmg',
  'devotion-spinup',
  'devotion-loop',
  'hit-flesh',
  'hit-shield',
  'shield-crack',
  'kill',
  'headshot',
  'slide',
  'slide-loop',
  'slide-end',
  'jump',
  'land',
];

const SECONDARY_SFX_NAMES = [
  // Tier 2: Reloads, heals, Sentinel charge & 6 Legends tacticals (batched right after Tier 1)
  'reload-flatline',
  'reload',
  'reload-r99',
  'reload-peacekeeper',
  'reload-sentinel',
  'reload-devotion',
  'sentinel-charge',
  'amp-ready',
  'heal-cell',
  'heal-battery',
  'heal-cell-done',
  'heal-battery-done',
  'heal-done',
  'heal-medkit',
  'heal-medkit-done',
  'ar-loop',
  'phase-pre',
  'phase',
  'phase-loop',
  'phase-end',
  'dash',
  'snare',
  'snare-hit',
  'dome',
  'dome-end',
  'gunshield',
  'smoke',
  'smoke-pop',
  'smoke-hiss',
  'scan',
  'scan-acquire',
  'ampwall',
  'ampwall-unpack',
  'ampwall-break',
];

const SFX_NAMES = [...PRIORITY_SFX_NAMES, ...SECONDARY_SFX_NAMES];

const SFX_BASE_URL = './assets/sfx/';

const WEAPON_SFX = {
  hemlok: null,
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
  pistol: 'ar',
  lmg: 'lmg',
};

const WEAPON_RELOAD_SFX = {
  hemlok: null,
  flatline: 'reload-flatline',
  r99: 'reload-r99',
  peacekeeper: 'reload-peacekeeper',
  sentinel: 'reload-sentinel',
  devotion: 'reload-devotion',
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
  // Weapons
  'r99-first': 0.56,
  smg: 0.54,
  'smg-loop': 0.54,
  'smg-tail': 0.54,
  ar: 0.64,
  'ar-loop': 0.58,
  shotgun: 0.84,
  'shotgun-choked': 0.86,
  'choke-charge': 0.42,
  sniper: 0.90,
  'sentinel-amp': 0.96,
  'sentinel-charge': 0.66,
  'amp-ready': 0.88,
  lmg: 0.64,
  'devotion-spinup': 0.64,
  'devotion-loop': 0.60,
  // Reloads
  reload: 0.72,
  'reload-flatline': 0.72,
  'reload-r99': 0.72,
  'reload-peacekeeper': 0.76,
  'reload-sentinel': 0.76,
  'reload-devotion': 0.74,
  // Movement (tasteful & subtle against gunfire)
  slide: 0.30,
  'slide-loop': 0.22,
  'slide-end': 0.24,
  jump: 0.25,
  land: 0.22,
  // Combat
  'hit-flesh': 0.68,
  'hit-shield': 0.66,
  'shield-crack': 0.98,
  kill: 0.95,
  headshot: 0.85,
  // Heals
  'heal-cell': 0.64,
  'heal-battery': 0.66,
  'heal-cell-done': 0.84,
  'heal-battery-done': 0.84,
  'heal-done': 0.82,
  'heal-medkit': 0.68,
  'heal-medkit-done': 0.84,
  // Tacticals
  'phase-pre': 0.76,
  phase: 0.80,
  'phase-loop': 0.50,
  'phase-end': 0.78,
  dash: 0.78,
  snare: 0.76,
  'snare-hit': 0.84,
  dome: 0.82,
  'dome-end': 0.68,
  gunshield: 0.45,
  smoke: 0.76,
  'smoke-pop': 0.80,
  'smoke-hiss': 0.42,
  scan: 0.84,
  'scan-acquire': 0.82,
  ampwall: 0.80,
  'ampwall-unpack': 0.56,
  'ampwall-break': 0.78,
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
  let fetchStarted = false;
  let lastFocusChoke = 0;

  // Eagerly fetched raw ArrayBuffers (prior to AudioContext unlock) & decoded AudioBuffers
  const rawBuffers = new Map();
  const buffers = new Map();
  const decodingNames = new Set();
  const failedNames = new Set();

  // Per-key rate limiter timestamps (in audioContext seconds)
  const lastPlayed = new Map();
  // Active tracked channeling / loop voices keyed by string -> { src, env, startAt }
  const activeChannels = new Map();
  const oneShots = new Set();
  // Continuous R-99 auto-fire loops keyed by ownerKey -> { src, env, gain, lastTick, startAt, timer }
  const smgLoops = new Map();
  // Continuous Devotion spinup/loop keyed by ownerKey -> { src, env, gain, lastTick, phase, stopped, timer }
  const devoLoops = new Map();
  // Recent Devotion single-shot tick per ownerKey (to detect continuous hold on 2nd shot)
  const devoLastShotTick = new Map();

  // Per-tank previous-tick state snapshots for transition sounds
  const prevTankState = new Map();
  // Tracked world entities for lifecycle transitions
  const prevDomeIds = new Set();
  const prevSmokeGadgetIds = new Set();
  const prevAmpwallState = new Map();

  function getAudioContextCtor() {
    if (typeof window === 'undefined') return null;
    return window.AudioContext || window.webkitAudioContext || null;
  }

  function decodeIfReady(name) {
    if (!ctx || buffers.has(name) || decodingNames.has(name)) return;
    const raw = rawBuffers.get(name);
    if (!raw) return;
    decodingNames.add(name);
    ctx
      .decodeAudioData(raw.slice(0))
      .then((decoded) => {
        if (decoded) {
          buffers.set(name, decoded);
          rawBuffers.delete(name);
        } else {
          failedNames.add(name);
        }
      })
      .catch(() => {
        failedNames.add(name);
      })
      .finally(() => {
        decodingNames.delete(name);
      });
  }

  function decodeAllQueued() {
    if (!ctx) return;
    for (const name of rawBuffers.keys()) {
      decodeIfReady(name);
    }
  }

  function fetchOne(name) {
    const url = `${SFX_BASE_URL}${name}.wav`;
    return fetch(url, { cache: 'no-store' })
      .then((res) => (res.ok ? res.arrayBuffer() : null))
      .then((arr) => {
        if (!arr) {
          failedNames.add(name);
          return;
        }
        rawBuffers.set(name, arr);
        decodeIfReady(name);
      })
      .catch(() => {
        failedNames.add(name);
      });
  }

  // Eagerly fetch WAV ArrayBuffers immediately on page load (no user gesture needed for fetch!).
  // Fetches core combat/weapon/movement sounds first, then secondary batches of 6 cleanly.
  function startEagerFetch() {
    if (fetchStarted || typeof window === 'undefined' || typeof fetch !== 'function') return;
    fetchStarted = true;

    const runBatches = async (names, batchSize) => {
      for (let i = 0; i < names.length; i += batchSize) {
        const slice = names.slice(i, i + batchSize);
        await Promise.all(slice.map(fetchOne));
      }
    };

    runBatches(PRIORITY_SFX_NAMES, 8)
      .then(() => runBatches(SECONDARY_SFX_NAMES, 6))
      .catch(() => {});
  }

  // Kick off eager network preload right inside createAudio() on browser page load!
  startEagerFetch();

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

    startEagerFetch();
    decodeAllQueued();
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

  function trackOneShot(src) {
    oneShots.add(src);
    src.onended = () => oneShots.delete(src);
  }

  function playSample(
    ac,
    name,
    { gain = 1.0, jitter = 0, rate = 1.0, loop = false, fadeInSec = 0, delaySec = 0, offsetSec = 0, trackKey = null } = {}
  ) {
    const buf = buffers.get(name);
    if (!buf) {
      // Kick decode if raw bytes already landed
      decodeIfReady(name);
      return false;
    }

    const src = ac.createBufferSource();
    src.buffer = buf;
    src.loop = !!loop;
    const pitchJitter = jitter > 0 ? 1 + (Math.random() * 2 - 1) * jitter : 1;
    src.playbackRate.value = Math.max(0.5, Math.min(2.0, rate * pitchJitter));

    const env = ac.createGain();
    const peakGain = (SFX_GAIN[name] ?? 0.7) * gain;
    const now = ac.currentTime;
    const t0 = now + delaySec;

    if (fadeInSec > 0 && typeof env.gain.setValueAtTime === 'function' && typeof env.gain.linearRampToValueAtTime === 'function') {
      env.gain.value = 0.0001;
      if (delaySec > 0) env.gain.setValueAtTime(0.0001, now);
      env.gain.setValueAtTime(0.0001, t0);
      env.gain.linearRampToValueAtTime(peakGain, t0 + fadeInSec);
    } else if (delaySec > 0 && typeof env.gain.setValueAtTime === 'function') {
      env.gain.value = 0.0001;
      env.gain.setValueAtTime(0.0001, now);
      env.gain.setValueAtTime(peakGain, t0);
    } else {
      env.gain.value = peakGain;
    }

    src.connect(env);
    env.connect(masterGain);

    if (trackKey) {
      stopChannel(trackKey, ac);
      const entry = { src, env, startAt: t0 };
      activeChannels.set(trackKey, entry);
      src.onended = () => {
        if (activeChannels.get(trackKey) === entry) {
          activeChannels.delete(trackKey);
        }
      };
    } else {
      trackOneShot(src);
    }

    const safeOffset =
      offsetSec > 0 && Number.isFinite(buf.duration) && buf.duration > 0.2
        ? Math.max(0, Math.min(buf.duration - 0.15, offsetSec))
        : 0;
    if (safeOffset > 0) {
      src.start(t0, safeOffset);
    } else {
      src.start(t0);
    }
    return true;
  }

  function fadeOutAndStop(src, env, fadeSec = 0.04, ac = ctx, startAt = 0) {
    try {
      const now = ac ? ac.currentTime : 0;
      const param = env?.gain;
      if (startAt && startAt > now) {
        // Voice has not started yet (e.g. jump-cancelled slide before +0.22s): cancel silently
        if (param) {
          if (typeof param.cancelScheduledValues === 'function') param.cancelScheduledValues(now);
          if (typeof param.setValueAtTime === 'function') param.setValueAtTime(0.0001, now);
          param.value = 0.0001;
        }
        if (src && typeof src.stop === 'function') {
          src.stop(startAt);
        }
        return;
      }
      if (param) {
        if (typeof param.cancelScheduledValues === 'function') param.cancelScheduledValues(now);
        if (typeof param.setValueAtTime === 'function') param.setValueAtTime(Math.max(0.0001, param.value ?? 0.5), now);
        if (typeof param.linearRampToValueAtTime === 'function') {
          param.linearRampToValueAtTime(0.0001, now + fadeSec);
        } else if (typeof param.exponentialRampToValueAtTime === 'function') {
          param.exponentialRampToValueAtTime(0.0001, now + fadeSec);
        } else {
          param.value = 0;
        }
      }
      if (src && typeof src.stop === 'function') {
        src.stop(now + fadeSec + 0.006);
      }
    } catch {
      // Ignore already-stopped source errors
    }
  }

  function stopChannel(trackKey, ac = ctx, fadeSec = 0.04) {
    const entry = activeChannels.get(trackKey);
    if (!entry) return;
    activeChannels.delete(trackKey);
    fadeOutAndStop(entry.src, entry.env, fadeSec, ac, entry.startAt);
  }

  // ---- R-99 continuous full-auto loop (r99-first @ t=0, smg-loop @ t+55ms -> smg-tail on release) ----

  function stopSmgLoop(ownerKey, withTail = true, ac = ctx) {
    const entry = smgLoops.get(ownerKey);
    if (!entry) return;
    smgLoops.delete(ownerKey);
    if (entry.timer) clearTimeout(entry.timer);
    const now = ac ? ac.currentTime : 0;
    const loopAlreadyStarted = now >= entry.startAt;
    if (!loopAlreadyStarted) {
      // Short 1-tap released before loop kicked in: silently cancel scheduled loop
      try {
        if (entry.env?.gain) {
          if (typeof entry.env.gain.cancelScheduledValues === 'function') entry.env.gain.cancelScheduledValues(now);
          if (typeof entry.env.gain.setValueAtTime === 'function') entry.env.gain.setValueAtTime(0.0001, now);
          else entry.env.gain.value = 0;
        }
        entry.src.stop(entry.startAt + 0.002);
      } catch {}
    } else {
      fadeOutAndStop(entry.src, entry.env, 0.018, ac, entry.startAt);
    }
    if (withTail && ac && !muted && volume > 0 && buffers.has('smg-tail')) {
      playSample(ac, 'smg-tail', { gain: entry.gain, jitter: 0.015 });
    }
  }

  function stopAllSmgLoops(withTail = false, ac = ctx) {
    for (const key of Array.from(smgLoops.keys())) {
      stopSmgLoop(key, withTail, ac);
    }
  }

  function touchSmgLoop(ac, ownerKey, gScale, tick) {
    const loopBuf = buffers.get('smg-loop');
    if (!loopBuf) {
      decodeIfReady('smg-loop');
      return false;
    }

    const existing = smgLoops.get(ownerKey);
    if (existing) {
      existing.lastTick = tick ?? existing.lastTick;
      if (existing.timer) clearTimeout(existing.timer);
      existing.timer = setTimeout(() => stopSmgLoop(ownerKey, true), 180);
      return true;
    }

    const now = ac.currentTime;
    const hasFirst = buffers.has('r99-first');
    if (hasFirst) {
      playSample(ac, 'r99-first', { gain: gScale * 0.92, jitter: 0.015 });
    }

    // Start smg-loop cleanly 55ms (1 exact 1080 RPM shot period) after r99-first -> zero double-attack!
    const loopStartAt = now + (hasFirst ? 0.055 : 0);
    const src = ac.createBufferSource();
    src.buffer = loopBuf;
    src.loop = true;
    src.playbackRate.value = 1 + (Math.random() * 2 - 1) * 0.012;

    const env = ac.createGain();
    const peakGain = (SFX_GAIN['smg-loop'] ?? 0.54) * gScale;
    if (typeof env.gain.setValueAtTime === 'function' && typeof env.gain.linearRampToValueAtTime === 'function') {
      env.gain.value = 0.0001;
      if (loopStartAt > now) env.gain.setValueAtTime(0.0001, now);
      env.gain.setValueAtTime(0.0001, loopStartAt);
      env.gain.linearRampToValueAtTime(peakGain, loopStartAt + 0.012);
    } else {
      env.gain.value = peakGain;
    }

    src.connect(env);
    env.connect(masterGain);
    src.start(loopStartAt);

    smgLoops.set(ownerKey, {
      src,
      env,
      gain: gScale,
      lastTick: tick ?? 0,
      startAt: loopStartAt,
      timer: setTimeout(() => stopSmgLoop(ownerKey, true), 180),
    });
    return true;
  }

  // ---- Devotion continuous spinup -> full-auto loop (300 RPM safe: 6-tick / 340ms hold window!) ----

  function stopDevoLoop(ownerKey, ac = ctx) {
    const entry = devoLoops.get(ownerKey);
    if (!entry) return;
    devoLoops.delete(ownerKey);
    if (entry.timer) clearTimeout(entry.timer);
    entry.stopped = true;
    fadeOutAndStop(entry.src, entry.env, 0.035, ac);
  }

  function stopAllDevoLoops(ac = ctx) {
    for (const key of Array.from(devoLoops.keys())) {
      stopDevoLoop(key, ac);
    }
  }

  function startDevoLoopPhase(ac, ownerKey, entry) {
    const loopBuf = buffers.get('devotion-loop');
    if (!loopBuf || entry.stopped || devoLoops.get(ownerKey) !== entry || muted || volume <= 0) return;

    const src = ac.createBufferSource();
    src.buffer = loopBuf;
    src.loop = true;

    const env = ac.createGain();
    const peakGain = (SFX_GAIN['devotion-loop'] ?? 0.60) * entry.gain;
    const now = ac.currentTime;
    if (typeof env.gain.setValueAtTime === 'function' && typeof env.gain.linearRampToValueAtTime === 'function') {
      env.gain.setValueAtTime(0.0001, now);
      env.gain.linearRampToValueAtTime(peakGain, now + 0.025);
    } else {
      env.gain.value = peakGain;
    }

    src.connect(env);
    env.connect(masterGain);
    src.start(now);

    entry.src = src;
    entry.env = env;
    entry.phase = 'loop';
  }

  function touchDevoFire(ac, ownerKey, gScale, tick, spin) {
    const spinupBuf = buffers.get('devotion-spinup');
    if (!spinupBuf) {
      decodeIfReady('devotion-spinup');
      return false;
    }

    const existing = devoLoops.get(ownerKey);
    if (existing) {
      existing.lastTick = tick ?? existing.lastTick;
      if (existing.timer) clearTimeout(existing.timer);
      existing.timer = setTimeout(() => stopDevoLoop(ownerKey), 340);
      return true;
    }

    const prevTick = devoLastShotTick.get(ownerKey) ?? -100;
    devoLastShotTick.set(ownerKey, tick ?? 0);

    // At 300 RPM, shot 2 arrives 4 ticks (200ms) after shot 1 -> <= 6 ticks reliably detects sustained hold!
    const isSustainedHold = (tick != null && tick - prevTick <= 6) || spin > 0.08;
    if (!isSustainedHold) {
      return false; // 1st tap plays crisp single lmg.wav
    }

    const useLoopDirectly = spin >= 0.85 && buffers.has('devotion-loop');
    const src = ac.createBufferSource();
    src.buffer = useLoopDirectly ? buffers.get('devotion-loop') : spinupBuf;
    src.loop = useLoopDirectly;

    const env = ac.createGain();
    const peakGain = (SFX_GAIN[useLoopDirectly ? 'devotion-loop' : 'devotion-spinup'] ?? 0.64) * gScale;
    const now = ac.currentTime;
    if (typeof env.gain.setValueAtTime === 'function' && typeof env.gain.linearRampToValueAtTime === 'function') {
      env.gain.setValueAtTime(0.0001, now);
      env.gain.linearRampToValueAtTime(peakGain, now + 0.025);
    } else {
      env.gain.value = peakGain;
    }

    src.connect(env);
    env.connect(masterGain);

    const entry = {
      src,
      env,
      gain: gScale,
      lastTick: tick ?? 0,
      phase: useLoopDirectly ? 'loop' : 'spinup',
      stopped: false,
      timer: setTimeout(() => stopDevoLoop(ownerKey), 340),
    };
    devoLoops.set(ownerKey, entry);

    if (!useLoopDirectly) {
      src.onended = () => {
        if (!entry.stopped && devoLoops.get(ownerKey) === entry) {
          startDevoLoopPhase(ac, ownerKey, entry);
        }
      };
    }

    const offsetSec = !useLoopDirectly && spin > 0.15 ? Math.min(spinupBuf.duration * 0.65, spin * 1.6) : 0;
    src.start(now, offsetSec);
    return true;
  }

  function stopAllChannelsForTank(tankIndex, ac = ctx) {
    if (tankIndex == null) return;
    stopChannel(`heal_${tankIndex}`, ac);
    stopChannel(`amp_${tankIndex}`, ac);
    stopChannel(`reload_${tankIndex}`, ac);
    stopChannel(`slide_${tankIndex}`, ac, 0.03);
    stopChannel(`phase_${tankIndex}`, ac, 0.04);
    stopSmgLoop(tankIndex, true, ac);
    stopDevoLoop(tankIndex, ac);
  }

  function stopAllChannels(ac = ctx) {
    for (const key of Array.from(activeChannels.keys())) {
      stopChannel(key, ac, 0.025);
    }
    stopAllSmgLoops(false, ac);
    stopAllDevoLoops(ac);
  }

  function stopAllSounds() {
    stopAllChannels();
    for (const src of oneShots) src.stop();
    oneShots.clear();
  }

  // ---- Minimal fallback (ONLY used if fetch is unavailable or a WAV genuinely failed to load) ----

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

    trackOneShot(src);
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
      const entry = { src: osc, env, startAt: t0 };
      activeChannels.set(trackKey, entry);
      osc.onended = () => {
        if (activeChannels.get(trackKey) === entry) {
          activeChannels.delete(trackKey);
        }
      };
    } else {
      trackOneShot(osc);
    }

    osc.start(t0);
    osc.stop(t0 + dur + 0.01);
  }

  function playFallback(ac, name, gScale = 1.0, rate = 1.0, trackKey = null) {
    if (name === 'smg' || name === 'r99-first') {
      fallbackNoise(ac, { dur: 0.04, filterType: 'highpass', freq: 1900, gain: 0.15 * gScale });
      fallbackTone(ac, { type: 'triangle', freq: 340, freqEnd: 130, dur: 0.036, gain: 0.14 * gScale });
    } else if (name === 'lmg') {
      fallbackTone(ac, { type: 'sawtooth', freq: 240 * rate, freqEnd: 90 * rate, dur: 0.065, gain: 0.18 * gScale });
      fallbackNoise(ac, { dur: 0.055, filterType: 'bandpass', freq: 1650 * rate, freqEnd: 720 * rate, gain: 0.17 * gScale });
    } else if (name === 'shotgun' || name === 'shotgun-choked') {
      fallbackTone(ac, { type: 'sine', freq: 135, freqEnd: 36, dur: 0.18, gain: 0.34 * gScale });
      fallbackNoise(ac, { dur: 0.15, filterType: 'lowpass', freq: 1900, freqEnd: 320, gain: 0.28 * gScale });
    } else if (name === 'sentinel-amp' || name === 'sniper') {
      fallbackTone(ac, { type: 'sawtooth', freq: 240, freqEnd: 42, dur: 0.22, gain: 0.28 * gScale });
      fallbackNoise(ac, { dur: 0.16, filterType: 'highpass', freq: 2200, gain: 0.26 * gScale });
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
    } else if (name === 'sentinel-charge' || name === 'heal-cell' || name === 'heal-battery' || name === 'heal-medkit') {
      fallbackTone(ac, { type: 'sine', freq: 180, freqEnd: 420, dur: 2.0, gain: 0.08 * gScale, attack: 0.06, trackKey });
    }
  }

  function trigger(ac, name, opts = {}) {
    if (playSample(ac, name, opts)) return;
    if (opts.fallbackName && playSample(ac, opts.fallbackName, opts)) return;
    // Never blast cheesy synth beeps while real client WAVs are still fetching/decoding!
    // Only fall back procedurally if fetch is unavailable or that asset actually failed.
    if (fetchStarted && !failedNames.has(name)) return;
    playFallback(ac, name, opts.gain ?? 1.0, opts.rate ?? 1.0, opts.trackKey ?? null);
  }

  // ---- State-transition trackers ----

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

  function updateTankTransitions(ac, state, isSquad) {
    const tanks = state?.tanks;
    if (!tanks || tanks.length === 0) return;

    const focusIdx = state?.humanIndex != null ? state.humanIndex : (tanks.length <= 2 ? 0 : 0);

    for (let i = 0; i < tanks.length; i++) {
      const t = tanks[i];
      const idx = t.index ?? i;
      const prev = prevTankState.get(idx);
      const curState = t.state ?? 'idle';
      const curPhased = !!t.phased;
      const curTacPhase = t.tactical?.phase ?? 'ready';
      const curGunShield = !!t.gunShieldActive;
      const curSpin = Number(t.spin) || 0;
      const isFocus = !isSquad || idx === focusIdx;
      const foleyScale = isFocus ? 1.0 : 0.35;

      if (prev && t.alive) {
        // Slide loop gently fades in AFTER 0.22s (zero double-layering with slide.wav at t=0!)
        if (prev.state !== 'slide' && curState === 'slide') {
          if (buffers.has('slide-loop') && isFocus) {
            playSample(ac, 'slide-loop', {
              gain: foleyScale,
              loop: true,
              delaySec: 0.22,
              fadeInSec: 0.08,
              trackKey: `slide_${idx}`,
            });
          }
        } else if (prev.state === 'slide' && curState !== 'slide') {
          stopChannel(`slide_${idx}`, ac, 0.03);
          if (curState !== 'air' && isFocus && canPlay(`slide_end_${idx}`, 0.25, ac)) {
            trigger(ac, 'slide-end', { gain: foleyScale, jitter: 0.02 });
          }
        }

        // Stop Devotion spinup/loop promptly if tank.spin begins decaying (trigger released!)
        if (devoLoops.has(idx) && prev.spin > 0.02 && curSpin < prev.spin - 0.005) {
          stopDevoLoop(idx, ac);
        }

        // Landing from airborne state -> subtle concrete land thud
        if (prev.state === 'air' && curState !== 'air' && canPlay(`land_${idx}`, 0.20, ac)) {
          trigger(ac, 'land', { gain: foleyScale, jitter: 0.02 });
        }

        // Wraith multi-phase void shift
        if (t.heroId === 'wraith') {
          if (prev.tacPhase !== 'windup' && curTacPhase === 'windup') {
            if (canPlay(`phase_pre_${idx}`, 0.25, ac)) {
              trigger(ac, 'phase-pre', { gain: isSquad ? 0.78 : 1.0 });
            }
          }
          if (!prev.phased && curPhased) {
            if (buffers.has('phase-loop')) {
              playSample(ac, 'phase-loop', { gain: isFocus ? 0.95 : 0.45, loop: true, fadeInSec: 0.08, trackKey: `phase_${idx}` });
            }
          } else if (prev.phased && !curPhased) {
            stopChannel(`phase_${idx}`, ac, 0.05);
            if (canPlay(`phase_end_${idx}`, 0.25, ac)) {
              trigger(ac, 'phase-end', { gain: isSquad ? 0.80 : 1.0 });
            }
          }
        }

        // Gibraltar Gun Shield raise
        if (t.heroId === 'gibraltar' && !prev.gunShield && curGunShield && isFocus && canPlay(`gshield_${idx}`, 0.45, ac)) {
          trigger(ac, 'gunshield', { gain: 0.85 });
        }
      } else if (prev && !t.alive) {
        stopChannel(`slide_${idx}`, ac, 0.02);
        stopChannel(`phase_${idx}`, ac, 0.03);
        stopDevoLoop(idx, ac);
      }

      prevTankState.set(idx, {
        state: curState,
        phased: curPhased,
        tacPhase: curTacPhase,
        gunShield: curGunShield,
        spin: curSpin,
        alive: !!t.alive,
      });
    }

    // Track Gibraltar Dome expiry -> dome-end
    const curDomes = new Set();
    if (Array.isArray(state.fields)) {
      for (const f of state.fields) {
        if (f.kind === 'dome' && f.id != null) curDomes.add(f.id);
      }
    }
    for (const id of prevDomeIds) {
      if (!curDomes.has(id) && canPlay('dome_end', 0.25, ac)) {
        trigger(ac, 'dome-end', { gain: isSquad ? 0.78 : 1.0 });
      }
    }
    prevDomeIds.clear();
    for (const id of curDomes) prevDomeIds.add(id);

    // Track Bangalore Smoke Canister launch -> smoke.wav
    const curSmokeGadgets = new Set();
    if (Array.isArray(state.gadgets)) {
      for (const g of state.gadgets) {
        if (g.kind === 'smokeCanister' && g.id != null) {
          curSmokeGadgets.add(g.id);
          if (!prevSmokeGadgetIds.has(g.id) && canPlay('smoke_launch', 0.18, ac)) {
            trigger(ac, 'smoke', { gain: isSquad ? 0.82 : 1.0 });
          }
        }
      }
    }
    prevSmokeGadgetIds.clear();
    for (const id of curSmokeGadgets) prevSmokeGadgetIds.add(id);

    // Track Rampart Ampwall premature destruction -> ampwall-break.wav
    const curAmpwalls = new Map();
    if (Array.isArray(state.structures)) {
      for (const st of state.structures) {
        if (st.kind === 'ampwall' && st.id != null) {
          curAmpwalls.set(st.id, st.ticksLeft ?? 100);
        }
      }
    }
    for (const [id, prevTicks] of prevAmpwallState.entries()) {
      if (!curAmpwalls.has(id) && prevTicks > 3 && canPlay('ampwall_break', 0.20, ac)) {
        trigger(ac, 'ampwall-break', { gain: isSquad ? 0.80 : 1.0 });
      }
    }
    prevAmpwallState.clear();
    for (const [id, tl] of curAmpwalls.entries()) prevAmpwallState.set(id, tl);
  }

  // ---- Event-level handlers ----

  function playShot(ac, ev, isSquad, prevFocusChoke = 0, tick = 0) {
    const weapon = ev.weaponId ?? ev.weapon ?? 'hemlok';
    const ownerKey = ev.ownerIndex ?? ev.tankIndex ?? ev.side ?? 0;

    let sampleName = Object.hasOwn(WEAPON_SFX, weapon) ? WEAPON_SFX[weapon] : 'ar';
    if (!sampleName) return;
    if ((weapon === 'sentinel' || weapon === 'sniper') && ev.amped) {
      sampleName = 'sentinel-amp';
    } else if (weapon === 'peacekeeper') {
      stopChannel('choke_focus', ac);
      if ((Number(ev.choke) || 0) > 0.5 || (!isSquad && prevFocusChoke > 0.5)) {
        sampleName = 'shotgun-choked';
      }
    }

    const gScale = isSquad ? 0.78 : 1.0;

    // R-99: r99-first @ t=0 + smg-loop @ t+55ms -> smg-tail on release!
    if (sampleName === 'smg' && touchSmgLoop(ac, ownerKey, gScale, tick)) {
      return;
    }

    // Devotion: crisp 1-tap lmg, then continuous devotion-spinup -> devotion-loop!
    if (sampleName === 'lmg' && touchDevoFire(ac, ownerKey, gScale, tick, Number(ev.spin) || 0)) {
      return;
    }

    // Global shot rate limiter prevents harsh stacking during 3v3 multi-tank firefights
    if (!canPlay('shot_global', isSquad ? 0.034 : 0.020, ac)) return;

    const key = `shot_${sampleName}_${ownerKey}`;
    const minGap =
      sampleName === 'smg'
        ? isSquad ? 0.072 : 0.045
        : sampleName === 'lmg'
          ? isSquad ? 0.072 : 0.052
          : sampleName === 'ar'
            ? isSquad ? 0.075 : 0.06
            : 0.048;
    if (!canPlay(key, minGap, ac)) return;

    let rate = 1.0;
    const jitter = 0.018;
    if (sampleName === 'lmg') {
      const spin = Math.max(0, Math.min(1, Number(ev.spin) || 0));
      rate = 0.90 + 0.30 * spin;
    }
    trigger(ac, sampleName, { gain: gScale, jitter, rate, fallbackName: sampleName === 'shotgun-choked' ? 'shotgun' : null });
  }

  function playReloadStart(ac, ev, isSquad) {
    const tankIdx = ev.tankIndex ?? ev.ownerIndex ?? 0;
    stopSmgLoop(tankIdx, true, ac);
    stopDevoLoop(tankIdx, ac);
    if (!canPlay(`reload_${tankIdx}`, 0.18, ac)) return;
    const weapon = ev.weaponId ?? ev.weapon ?? 'hemlok';
    const sampleName = Object.hasOwn(WEAPON_RELOAD_SFX, weapon) ? WEAPON_RELOAD_SFX[weapon] : 'reload';
    if (!sampleName) return;
    const gain = isSquad && tankIdx !== 0 ? 0.38 : 1.0;
    trigger(ac, sampleName, { gain, trackKey: `reload_${tankIdx}`, fallbackName: 'reload' });
  }

  function playHealStart(ac, ev, isSquad) {
    const tankIdx = ev.tankIndex ?? ev.ownerIndex ?? 0;
    const healKind = ev.healKind ?? ev.item ?? 'cell';
    const sampleName = HEAL_CHANNEL_SFX[healKind] ?? 'heal-cell';
    const gain = isSquad && tankIdx !== 0 ? 0.40 : 1.0;
    // Loop cell (1.73s vs 3.0s) & battery (3.99s vs 5.0s) cleanly until healDone/healCancel stops it!
    const shouldLoop = healKind === 'cell' || healKind === 'battery';
    trigger(ac, sampleName, { gain, loop: shouldLoop, fadeInSec: 0.015, trackKey: `heal_${tankIdx}` });
  }

  function playAmpStart(ac, ev, isSquad) {
    const tankIdx = ev.tankIndex ?? ev.ownerIndex ?? 0;
    const gain = isSquad && tankIdx !== 0 ? 0.42 : 1.0;
    // Start 4.20s client sentinel-charge master at offset 1.65s so final 2.55s climax lands right on amp-ready at 2.5s!
    trigger(ac, 'sentinel-charge', { gain, offsetSec: 1.65, fadeInSec: 0.03, trackKey: `amp_${tankIdx}` });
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
    const rate = ev.amped ? 1.05 : 1.0;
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

  function playSlide(ac, ev, isSquad) {
    const idx = ev?.ownerIndex ?? ev?.tankIndex ?? 0;
    if (!canPlay(`slide_${idx}`, 0.18, ac)) return;
    const gain = isSquad && idx !== 0 ? 0.35 : 1.0;
    trigger(ac, 'slide', { gain, jitter: 0.02 });
  }

  function playJump(ac, ev, isSquad) {
    const idx = ev?.ownerIndex ?? ev?.tankIndex ?? 0;
    if (!canPlay(`jump_${idx}`, 0.14, ac)) return;
    const gain = isSquad && idx !== 0 ? 0.35 : 1.0;
    trigger(ac, 'jump', { gain, jitter: 0.02 });
  }

  function playDash(ac, ev, isSquad) {
    if (!canPlay('dash', 0.12, ac)) return;
    trigger(ac, 'dash', { gain: isSquad ? 0.85 : 1.0, jitter: 0.015 });
  }

  function playTactical(ac, kind, ev, state, isSquad) {
    const gScale = isSquad ? 0.85 : 1.0;
    if (kind === 'snare') {
      if (ev?.phase === 'tether') {
        if (!canPlay('tac_snare_hit', 0.12, ac)) return;
        trigger(ac, 'snare-hit', { gain: gScale, fallbackName: 'snare' });
      } else if (ev?.phase !== 'armed') {
        if (!canPlay('tac_snare', 0.12, ac)) return;
        trigger(ac, 'snare', { gain: gScale, jitter: 0.015 });
      }
      return;
    }

    if (kind === 'smoke') {
      if (!canPlay('tac_smoke_pop', 0.14, ac)) return;
      trigger(ac, 'smoke-pop', { gain: gScale, fallbackName: 'smoke' });
      if (buffers.has('smoke-hiss')) {
        playSample(ac, 'smoke-hiss', { gain: gScale, delaySec: 0.06 });
      }
      return;
    }

    if (kind === 'scan') {
      if (!canPlay('tac_scan', 0.18, ac)) return;
      trigger(ac, 'scan', { gain: gScale });
      const detected =
        (state?.tanks?.some((t) => t.alive && t.team !== ev?.side && (t.scanRevealTicks ?? 0) >= 50)) ||
        (state?.targets?.some((tg) => tg.alive && (tg.scanRevealTicks ?? 0) >= 50));
      if (detected && buffers.has('scan-acquire')) {
        playSample(ac, 'scan-acquire', { gain: gScale, delaySec: 0.14 });
      }
      return;
    }

    if (kind === 'ampwall') {
      if (!canPlay('tac_ampwall', 0.14, ac)) return;
      trigger(ac, 'ampwall', { gain: gScale });
      if (buffers.has('ampwall-unpack')) {
        playSample(ac, 'ampwall-unpack', { gain: gScale, delaySec: 0.08 });
      }
      return;
    }

    if (!canPlay(`tac_${kind}`, 0.12, ac)) return;
    trigger(ac, kind, { gain: gScale, jitter: 0.015 });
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
      stopAllDevoLoops();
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
      stopAllDevoLoops();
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
        prevTankState.clear();
        prevDomeIds.clear();
        prevSmokeGadgetIds.clear();
        prevAmpwallState.clear();
        devoLastShotTick.clear();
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
      stopAllDevoLoops();
      return;
    }

    const ac = ensureContext();
    if (!ac) return;

    const isSquad = (state?.tanks?.length ?? 0) > 2;

    const prevFocusChoke = lastFocusChoke;
    updateChokeHum(ac, state);
    updateTankTransitions(ac, state, isSquad);

    // Stop idle R-99 (>= 3 ticks / 150ms) and Devotion (>= 6 ticks / 300ms for 300 RPM safety!) loops
    if ((smgLoops.size > 0 || devoLoops.size > 0) && tick != null) {
      const firedR99Owners = new Set();
      const firedDevoOwners = new Set();
      for (const ev of list) {
        const k = ev.kind ?? ev.type;
        if (k === 'fire' || k === 'shot') {
          const w = ev.weaponId ?? ev.weapon;
          const ok = ev.ownerIndex ?? ev.tankIndex ?? ev.side ?? 0;
          if (w === 'r99' || w === 'smg') firedR99Owners.add(ok);
          else if (w === 'devotion' || w === 'lmg') firedDevoOwners.add(ok);
        }
      }
      for (const [ownerKey, entry] of Array.from(smgLoops.entries())) {
        if (firedR99Owners.has(ownerKey)) continue;
        const tank = typeof ownerKey === 'number' ? state?.tanks?.[ownerKey] : null;
        if ((tank && (!tank.alive || tank.reloadTicks > 0)) || tick - entry.lastTick >= 3) {
          stopSmgLoop(ownerKey, true, ac);
        }
      }
      for (const [ownerKey, entry] of Array.from(devoLoops.entries())) {
        if (firedDevoOwners.has(ownerKey)) continue;
        const tank = typeof ownerKey === 'number' ? state?.tanks?.[ownerKey] : null;
        if ((tank && (!tank.alive || tank.reloadTicks > 0)) || tick - entry.lastTick >= 6) {
          stopDevoLoop(ownerKey, ac);
        }
      }
    }

    if (list.length === 0) return;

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
        playSlide(ac, ev, isSquad);
        budget--;
      } else if (kind === 'jump') {
        playJump(ac, ev, isSquad);
        budget--;
      } else if (kind === 'dash') {
        playDash(ac, ev, isSquad);
        budget--;
      } else if (
        kind === 'snare' ||
        kind === 'phase' ||
        kind === 'scan' ||
        kind === 'dome' ||
        kind === 'smoke' ||
        kind === 'ampwall'
      ) {
        playTactical(ac, kind, ev, state, isSquad);
        budget--;
      } else if (kind === 'tactical' && ev.hero) {
        const mapped = HERO_TACTICAL_SFX[ev.hero];
        if (mapped) {
          playTactical(ac, mapped, ev, state, isSquad);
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
    stopAllChannels,
    stopAllSounds,
  };
}
