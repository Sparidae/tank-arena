// Apex Tanks S3 v0.7.2 Studio-Master Audio Engine (30 Hz)
// Powered by official client-extracted dry Apex Legends studio masters in ./assets/sfx/
// Features:
//  - Deduplicated eager page-load fetch preload (browser-cacheable w/ version tag) +
//    instant decode on AudioContext unlock (no jarring synth beeps while real WAVs load)
//  - Hemlok: 3-round burst engine (per-round trigger + 28ms voice ducking +
//    burst-followup global-limiter exemption + ±1.5% pitch jitter + ev.empty dual reload)
//  - R-99: clean 1-tap r99-first (zero ghost shots) -> smg-loop on 2nd consecutive shot -> smg-tail
//  - Devotion: Respawn multi-layer 1P/3P studio mix (Close + Mid + Dist + Startup turbine + Trigger) ->
//    crisp lmg 1-tap (rate=1.0) crossfading into devotion-loop (5.22s ramp + 900 RPM) -> devotion-tail WindDown
//  - Peacekeeper (choke-charge hum + choked shot lift) / Sentinel (normal & amped + 0.933× aligned charge)
//  - Smooth local-loop heal channels (cell/battery steady mid-loops, medkit 7.92s) + completion tails
//  - Movement foley: slide -> slide-loop (+0.22s delay, Ash dash excluded) -> slide-end, jump, land
//  - All 6 Legends multi-phase tacticals (phase overlap guarded, ampwallBreak event, focus-aware 3v3 mix)

// Hemlok dry masters extracted from official Miles v50 client bank (general.mbnk).
const HEMLOK_SFX_ASSETS = {
  shot: 'hemlok',
  reload: 'reload-hemlok',
  emptyReload: 'reload-hemlok-empty',
};

const PRIORITY_SFX_NAMES = [
  // Tier 1: Core active v0.7 weapons, combat feedback & movement (fetched immediately on page load)
  ...(HEMLOK_SFX_ASSETS.shot ? [HEMLOK_SFX_ASSETS.shot] : []),
  'r99-first',
  'smg-loop',
  'smg-tail',
  'shotgun',
  'choke-charge',
  'sniper',
  'sentinel-amp',
  'lmg',
  'devotion-loop',
  'devotion-tail',
  'hit-flesh',
  'hit-shield',
  'shield-crack',
  'kill',
  'slide',
  'slide-loop',
  'slide-end',
  'jump',
  'land',
];

const SECONDARY_SFX_NAMES = [
  // Tier 2: Reloads (tactical & empty), barriers, heals, Sentinel charge & 6 Legends tacticals
  ...Array.from(new Set([HEMLOK_SFX_ASSETS.reload, HEMLOK_SFX_ASSETS.emptyReload].filter(Boolean))),
  'reload-r99',
  'reload-r99-tac',
  'reload-peacekeeper',
  'reload-peacekeeper-tac',
  'reload-sentinel',
  'reload-sentinel-tac',
  'reload-devotion',
  'reload-devotion-tac',
  'door-open',
  'door-close',
  'door-hit',
  'door-break',
  'glass-hit',
  'glass-break',
  'sentinel-charge',
  'amp-ready',
  'heal-cell',
  'heal-battery',
  'heal-cell-done',
  'heal-medkit',
  'heal-medkit-done',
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

const SFX_BASE_URL = './assets/sfx/';
const SFX_CACHE_TAG = 'v0.7.2';

const WEAPON_SFX = {
  hemlok: HEMLOK_SFX_ASSETS.shot,
  r99: 'r99-first',
  peacekeeper: 'shotgun',
  sentinel: 'sniper',
  devotion: 'lmg',
  // Legacy aliases
  smg: 'r99-first',
  shotgun: 'shotgun',
  sniper: 'sniper',
  lmg: 'lmg',
  flatline: null,
  ar: null,
  pistol: null,
};

const WEAPON_RELOAD_SFX = {
  hemlok: HEMLOK_SFX_ASSETS.reload,
  r99: 'reload-r99-tac',
  peacekeeper: 'reload-peacekeeper-tac',
  sentinel: 'reload-sentinel-tac',
  devotion: 'reload-devotion-tac',
};

const WEAPON_EMPTY_RELOAD_SFX = {
  hemlok: HEMLOK_SFX_ASSETS.emptyReload || HEMLOK_SFX_ASSETS.reload,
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
  battery: 'heal-cell-done',
  medkit: 'heal-medkit-done',
};

// Zero-crossing aligned mid-section loop points (verified against 44.1 kHz studio masters)
const HEAL_LOOP_BOUNDS = {
  cell: { loopStart: 0.871, loopEnd: 1.3814 },
  battery: { loopStart: 2.1484, loopEnd: 3.2647 },
};

// devotion-loop.wav (5.22s) mixes Respawn's official weapon_devotion_loop_1p_PA recipe
// (Close +6dB, Mid +3dB, Startup turbine +2dB, Trigger 0dB, Dist -3dB):
// shot #1 @ 0.045s, shot #2 @ 0.244s -> ramp reaches 900 RPM @ ~1.85s -> seamless loop 2.2721–4.7420s
const DEVO_SHOT2_OFFSET = 0.233;
const DEVO_SPINUP_SEC = 1.85;
const DEVO_LOOP_START = 2.2721;
const DEVO_LOOP_END = 4.7420;

// sentinel-charge.wav pre-climax buildup ends at 2.332s -> 2.332 / 2.500 = 0.933 aligns with amp-ready at 2.50s
const SENTINEL_CHARGE_RATE = 0.933;

const HEMLOK_BURST_GAIN_CURVE = [1.0, 0.92, 0.96];

const SFX_GAIN = {
  // Weapons
  hemlok: 0.68,
  'r99-first': 0.56,
  'smg-loop': 0.54,
  'smg-tail': 0.54,
  shotgun: 0.84,
  'choke-charge': 0.42,
  sniper: 0.90,
  'sentinel-amp': 0.96,
  'sentinel-charge': 0.66,
  'amp-ready': 0.88,
  lmg: 0.66,
  'devotion-loop': 0.62,
  'devotion-tail': 0.64,
  // Reloads (tactical & empty)
  'reload-hemlok': 0.74,
  'reload-hemlok-empty': 0.74,
  'reload-r99': 0.72,
  'reload-r99-tac': 0.72,
  'reload-peacekeeper': 0.76,
  'reload-peacekeeper-tac': 0.76,
  'reload-sentinel': 0.76,
  'reload-sentinel-tac': 0.76,
  'reload-devotion': 0.74,
  'reload-devotion-tac': 0.74,
  // Barriers (doors & glass)
  'door-open': 0.58,
  'door-close': 0.62,
  'door-hit': 0.76,
  'door-break': 0.86,
  'glass-hit': 0.66,
  'glass-break': 0.82,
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
  // Heals
  'heal-cell': 0.64,
  'heal-battery': 0.66,
  'heal-cell-done': 0.84,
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
  const smgLastShotTick = new Map();
  // Continuous Devotion ramp + 900 RPM loop keyed by ownerKey -> { src, env, gain, lastTick, stopped, timer }
  const devoLoops = new Map();
  const devoLastShotTick = new Map();
  // Per-owner active Hemlok burst voice for 28ms tail ducking -> { src, env, tick, burstIndex }
  const hemlokVoices = new Map();

  // Per-tank previous-tick state snapshots for transition sounds
  const prevTankState = new Map();
  // Tracked world entities for lifecycle transitions
  const prevDomeIds = new Set();
  const prevSmokeGadgetIds = new Set();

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
    const url = `${SFX_BASE_URL}${name}.wav?v=${SFX_CACHE_TAG}`;
    return fetch(url)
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

  function canPlay(key, minGapSec, ac, speedMult = 1) {
    const now = ac.currentTime;
    const prev = lastPlayed.get(key) ?? -10;
    const effGap = speedMult > 1 ? minGapSec / speedMult : minGapSec;
    if (now - prev < effGap) return false;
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
    {
      gain = 1.0,
      jitter = 0,
      rate = 1.0,
      loop = false,
      loopStart = null,
      loopEnd = null,
      fadeInSec = 0,
      delaySec = 0,
      offsetSec = 0,
      trackKey = null,
    } = {}
  ) {
    const buf = buffers.get(name);
    if (!buf) {
      decodeIfReady(name);
      return null;
    }

    const src = ac.createBufferSource();
    src.buffer = buf;
    if (loop) {
      src.loop = true;
      if (Number.isFinite(loopStart) && loopStart >= 0 && loopStart < buf.duration) {
        src.loopStart = loopStart;
      }
      if (Number.isFinite(loopEnd) && loopEnd > (src.loopStart || 0) && loopEnd <= buf.duration) {
        src.loopEnd = loopEnd;
      }
    }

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

    const voice = { src, env, startAt: t0 };
    if (trackKey) {
      stopChannel(trackKey, ac);
      activeChannels.set(trackKey, voice);
      src.onended = () => {
        if (activeChannels.get(trackKey) === voice) {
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
    return voice;
  }

  function fadeOutAndStop(src, env, fadeSec = 0.04, ac = ctx, startAt = 0) {
    try {
      const now = ac ? ac.currentTime : 0;
      const param = env?.gain;
      if (startAt && startAt > now) {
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

  // ---- Hemlok 3-round burst voice ducking (exempts burst shots 2/3 from shot_global, 28ms tail duck) ----

  function stopHemlokVoice(ownerKey, ac = ctx, fadeSec = 0.028) {
    const entry = hemlokVoices.get(ownerKey);
    if (!entry) return;
    hemlokVoices.delete(ownerKey);
    fadeOutAndStop(entry.src, entry.env, fadeSec, ac, entry.startAt);
  }

  function stopAllHemlokVoices(ac = ctx) {
    for (const key of Array.from(hemlokVoices.keys())) {
      stopHemlokVoice(key, ac, 0.02);
    }
  }

  function playHemlokShot(ac, ownerKey, gScale, isSquad, isFocus, tick, speedMult) {
    const sampleName = WEAPON_SFX.hemlok;
    if (!sampleName) return;

    const prev = hemlokVoices.get(ownerKey);
    if (prev && prev.tick === tick) return;

    // 30 Hz burstIntervalTicks = 2 -> follow-up rounds arrive 2 ticks later (allow <= 3 for jitter tolerance)
    const isBurstFollowup = !!(prev && tick - prev.tick >= 1 && tick - prev.tick <= 3);
    const burstIndex = isBurstFollowup ? Math.min(2, prev.burstIndex + 1) : 0;

    // Only rate-limit non-focus opening rounds against global 3v3 firefights; keep 3-round cadence & focus player intact
    if (burstIndex === 0 && !isFocus && !canPlay('shot_global', 0.028, ac, speedMult)) {
      return;
    }

    // Smoothly duck the previous burst round's tail over 28ms to avoid 3x reverb stacking/clipping,
    // leaving round #3's tail to ring out naturally.
    if (prev) {
      stopHemlokVoice(ownerKey, ac, 0.028);
    }

    const burstGain = gScale * (HEMLOK_BURST_GAIN_CURVE[burstIndex] ?? 0.96);
    const voice = playSample(ac, sampleName, {
      gain: burstGain,
      jitter: 0.015,
    });
    if (!voice) return;

    const entry = { ...voice, tick, burstIndex };
    hemlokVoices.set(ownerKey, entry);
    const prevOnEnded = voice.src.onended;
    voice.src.onended = () => {
      if (typeof prevOnEnded === 'function') prevOnEnded();
      if (hemlokVoices.get(ownerKey) === entry) {
        hemlokVoices.delete(ownerKey);
      }
    };
  }

  // ---- R-99 continuous full-auto loop (1-tap = r99-first only; 2nd consecutive shot starts smg-loop -> smg-tail) ----

  function stopSmgLoop(ownerKey, withTail = true, ac = ctx) {
    const entry = smgLoops.get(ownerKey);
    if (!entry) return;
    smgLoops.delete(ownerKey);
    if (entry.timer) clearTimeout(entry.timer);
    fadeOutAndStop(entry.src, entry.env, 0.018, ac, entry.startAt);
    if (withTail && ac && !muted && volume > 0 && buffers.has('smg-tail')) {
      playSample(ac, 'smg-tail', { gain: entry.gain, jitter: 0.015 });
    }
  }

  function stopAllSmgLoops(withTail = false, ac = ctx) {
    for (const key of Array.from(smgLoops.keys())) {
      stopSmgLoop(key, withTail, ac);
    }
  }

  function refreshSmgLoopTick(ownerKey, tick, speedMult = 1) {
    const entry = smgLoops.get(ownerKey);
    if (!entry) return false;
    const timeoutMs = Math.max(120, Math.round(220 / Math.max(1, speedMult)));
    entry.lastTick = tick ?? entry.lastTick;
    if (entry.timer) clearTimeout(entry.timer);
    entry.timer = setTimeout(() => stopSmgLoop(ownerKey, true), timeoutMs);
    return true;
  }

  function touchSmgLoop(ac, ownerKey, gScale, tick, speedMult = 1) {
    const loopBuf = buffers.get('smg-loop');
    if (!loopBuf) {
      decodeIfReady('smg-loop');
      return false;
    }

    if (refreshSmgLoopTick(ownerKey, tick, speedMult)) {
      return true;
    }

    const prevTick = smgLastShotTick.get(ownerKey) ?? -100;
    smgLastShotTick.set(ownerKey, tick ?? 0);

    // At 1080 RPM / 30 Hz, shots arrive 1–2 ticks apart.
    // Single 1-tap plays ONLY r99-first.wav (zero ghost shots); 2nd shot <= 2 ticks later seamlessly engages smg-loop.
    if (tick == null || tick - prevTick > 2) {
      return false;
    }

    const now = ac.currentTime;
    const timeoutMs = Math.max(120, Math.round(220 / Math.max(1, speedMult)));
    const src = ac.createBufferSource();
    src.buffer = loopBuf;
    src.loop = true;
    src.playbackRate.value = 1 + (Math.random() * 2 - 1) * 0.012;

    const env = ac.createGain();
    const peakGain = (SFX_GAIN['smg-loop'] ?? 0.54) * gScale;
    if (typeof env.gain.setValueAtTime === 'function' && typeof env.gain.linearRampToValueAtTime === 'function') {
      env.gain.value = 0.0001;
      env.gain.setValueAtTime(0.0001, now);
      env.gain.linearRampToValueAtTime(peakGain, now + 0.010);
    } else {
      env.gain.value = peakGain;
    }

    src.connect(env);
    env.connect(masterGain);
    src.start(now);

    smgLoops.set(ownerKey, {
      src,
      env,
      gain: gScale,
      lastTick: tick ?? 0,
      startAt: now,
      timer: setTimeout(() => stopSmgLoop(ownerKey, true), timeoutMs),
    });
    return true;
  }

  // ---- Devotion continuous Respawn multi-layer ramp + 900 RPM local loop + WindDown tail ----

  function stopDevoLoop(ownerKey, withTail = true, ac = ctx) {
    const entry = devoLoops.get(ownerKey);
    if (!entry) return;
    devoLoops.delete(ownerKey);
    if (entry.timer) clearTimeout(entry.timer);
    entry.stopped = true;
    fadeOutAndStop(entry.src, entry.env, 0.025, ac);
    if (withTail && ac && !muted && volume > 0 && buffers.has('devotion-tail')) {
      const spinScale = 0.72 + 0.28 * Math.max(0, Math.min(1, entry.peakSpin ?? 0.5));
      playSample(ac, 'devotion-tail', { gain: entry.gain * spinScale, jitter: 0.012 });
    }
  }

  function stopAllDevoLoops(withTail = false, ac = ctx) {
    for (const key of Array.from(devoLoops.keys())) {
      stopDevoLoop(key, withTail, ac);
    }
  }

  function refreshDevoLoopTick(ownerKey, tick, spin = 0, speedMult = 1) {
    const entry = devoLoops.get(ownerKey);
    if (!entry) return false;
    const timeoutMs = Math.max(160, Math.round(380 / Math.max(1, speedMult)));
    entry.lastTick = tick ?? entry.lastTick;
    entry.peakSpin = Math.max(entry.peakSpin ?? 0, Number(spin) || 0);
    if (entry.timer) clearTimeout(entry.timer);
    entry.timer = setTimeout(() => stopDevoLoop(ownerKey, true), timeoutMs);
    return true;
  }

  function touchDevoFire(ac, ownerKey, gScale, tick, spin, speedMult = 1) {
    const loopBuf = buffers.get('devotion-loop');
    if (!loopBuf) {
      decodeIfReady('devotion-loop');
      return false;
    }

    if (refreshDevoLoopTick(ownerKey, tick, spin, speedMult)) {
      return true;
    }

    const prevTick = devoLastShotTick.get(ownerKey) ?? -100;
    devoLastShotTick.set(ownerKey, tick ?? 0);

    // At 300 RPM / 30 Hz, shot 2 arrives 6 ticks (200ms) after shot 1 -> <= 7 ticks reliably detects sustained hold!
    const isSustainedHold = (tick != null && tick - prevTick <= 7) || spin > 0.08;
    if (!isSustainedHold) {
      return false; // 1st tap plays crisp single lmg.wav
    }

    // Crossfade cleanly out of shot #1's lmg.wav tail so shot #2 starts with zero overlap/mud
    stopChannel(`devo_first_${ownerKey}`, ac, 0.025);

    const src = ac.createBufferSource();
    src.buffer = loopBuf;
    src.loop = true;
    if (loopBuf.duration >= DEVO_LOOP_END) {
      src.loopStart = DEVO_LOOP_START;
      src.loopEnd = DEVO_LOOP_END;
    }

    const env = ac.createGain();
    const peakGain = (SFX_GAIN['devotion-loop'] ?? 0.62) * gScale;
    const now = ac.currentTime;
    if (typeof env.gain.setValueAtTime === 'function' && typeof env.gain.linearRampToValueAtTime === 'function') {
      env.gain.value = 0.0001;
      env.gain.setValueAtTime(0.0001, now);
      env.gain.linearRampToValueAtTime(peakGain, now + 0.015);
    } else {
      env.gain.value = peakGain;
    }

    src.connect(env);
    env.connect(masterGain);

    // Sync playback start with tank.spin:
    // Fresh hold (shot #2, spin <= 0.18) starts right at DEVO_SHOT2_OFFSET (0.233s) for exact 300→900 RPM sync;
    // Mid-spindown re-engagement maps spin (0..1) into 0.233..1.85s; >=0.95 jumps straight into 900 RPM loop.
    const rawOffset = spin >= 0.95
      ? DEVO_LOOP_START
      : spin <= 0.18
        ? DEVO_SHOT2_OFFSET
        : Math.max(DEVO_SHOT2_OFFSET, Math.min(DEVO_SPINUP_SEC, spin * DEVO_SPINUP_SEC));
    const safeOffset = Math.max(0, Math.min(loopBuf.duration - 0.15, rawOffset));
    const timeoutMs = Math.max(160, Math.round(380 / Math.max(1, speedMult)));

    const entry = {
      src,
      env,
      gain: gScale,
      lastTick: tick ?? 0,
      peakSpin: Number(spin) || 0,
      stopped: false,
      timer: setTimeout(() => stopDevoLoop(ownerKey, true), timeoutMs),
    };
    devoLoops.set(ownerKey, entry);
    src.start(now, safeOffset);
    return true;
  }

  function stopAllChannelsForTank(tankIndex, ac = ctx) {
    if (tankIndex == null) return;
    stopChannel(`heal_${tankIndex}`, ac);
    stopChannel(`amp_${tankIndex}`, ac);
    stopChannel(`reload_${tankIndex}`, ac);
    stopChannel(`slide_${tankIndex}`, ac, 0.03);
    stopChannel(`phase_pre_${tankIndex}`, ac, 0.03);
    stopChannel(`phase_enter_${tankIndex}`, ac, 0.04);
    stopChannel(`phase_${tankIndex}`, ac, 0.04);
    stopChannel(`devo_first_${tankIndex}`, ac, 0.02);
    stopSmgLoop(tankIndex, true, ac);
    stopDevoLoop(tankIndex, true, ac);
    stopHemlokVoice(tankIndex, ac, 0.02);
  }

  function stopAllChannels(ac = ctx) {
    for (const key of Array.from(activeChannels.keys())) {
      stopChannel(key, ac, 0.025);
    }
    stopAllSmgLoops(false, ac);
    stopAllDevoLoops(false, ac);
    stopAllHemlokVoices(ac);
  }

  function resetTrackers() {
    lastTick = -1;
    lastFocusChoke = 0;
    lastPlayed.clear();
    prevTankState.clear();
    prevDomeIds.clear();
    prevSmokeGadgetIds.clear();
    smgLastShotTick.clear();
    devoLastShotTick.clear();
    hemlokVoices.clear();
  }

  function stopAllSounds() {
    stopAllChannels();
    for (const src of oneShots) {
      try {
        src.stop();
      } catch {
        // Ignore already-stopped source errors
      }
    }
    oneShots.clear();
    resetTrackers();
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
    if (name === 'r99-first') {
      fallbackNoise(ac, { dur: 0.04, filterType: 'highpass', freq: 1900, gain: 0.15 * gScale });
      fallbackTone(ac, { type: 'triangle', freq: 340, freqEnd: 130, dur: 0.036, gain: 0.14 * gScale });
    } else if (name === 'lmg') {
      fallbackTone(ac, { type: 'sawtooth', freq: 240 * rate, freqEnd: 90 * rate, dur: 0.065, gain: 0.18 * gScale });
      fallbackNoise(ac, { dur: 0.055, filterType: 'bandpass', freq: 1650 * rate, freqEnd: 720 * rate, gain: 0.17 * gScale });
    } else if (name === 'shotgun') {
      fallbackTone(ac, { type: 'sine', freq: 135, freqEnd: 36, dur: 0.18, gain: 0.34 * gScale });
      fallbackNoise(ac, { dur: 0.15, filterType: 'lowpass', freq: 1900, freqEnd: 320, gain: 0.28 * gScale });
    } else if (name === 'sentinel-amp' || name === 'sniper') {
      fallbackTone(ac, { type: 'sawtooth', freq: 240, freqEnd: 42, dur: 0.22, gain: 0.28 * gScale });
      fallbackNoise(ac, { dur: 0.16, filterType: 'highpass', freq: 2200, gain: 0.26 * gScale });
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
    if (!name) return;
    if (playSample(ac, name, opts)) return;
    if (opts.fallbackName && playSample(ac, opts.fallbackName, opts)) return;
    // Never blast cheesy synth beeps while real client WAVs are still fetching/decoding!
    // Only fall back procedurally if fetch is unavailable or that asset actually failed.
    if (fetchStarted && !failedNames.has(name)) return;
    playFallback(ac, name, opts.gain ?? 1.0, opts.rate ?? 1.0, opts.trackKey ?? null);
  }

  // ---- Focus & State-transition trackers ----

  function resolveFocusIndex(state, opts, isSquad) {
    if (opts && opts.humanIndex !== undefined) return opts.humanIndex;
    if (state && state.humanIndex !== undefined) return state.humanIndex;
    return isSquad ? null : 0;
  }

  function isFocusTank(tankIdx, focusIdx, isSquad) {
    if (!isSquad) return true;
    return focusIdx != null && tankIdx === focusIdx;
  }

  function updateChokeHum(ac, state, focusIdx) {
    const tanks = state?.tanks;
    if (!tanks || tanks.length === 0 || focusIdx == null) {
      stopChannel('choke_focus', ac);
      lastFocusChoke = 0;
      return;
    }
    const focusTank = tanks[focusIdx];
    if (!focusTank || !focusTank.alive) {
      stopChannel('choke_focus', ac);
      lastFocusChoke = 0;
      return;
    }

    const activeSlot = focusTank.weapons?.[focusTank.activeSlot ?? 0];
    const wep = focusTank.weaponId ?? (typeof activeSlot === 'string' ? activeSlot : activeSlot?.id);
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

  function updateTankTransitions(ac, state, isSquad, focusIdx, speedMult) {
    const tanks = state?.tanks;
    if (!tanks || tanks.length === 0) return;

    for (let i = 0; i < tanks.length; i++) {
      const t = tanks[i];
      const idx = t.index ?? i;
      const prev = prevTankState.get(idx);
      const curState = t.state ?? 'idle';
      const curDashTicks = Number(t.dashTicks) || 0;
      const curSliding = t.sliding !== undefined
        ? (!!t.sliding && curDashTicks <= 0)
        : (curState === 'slide' && curDashTicks <= 0);
      const curPhased = !!t.phased;
      const curTacPhase = t.tactical?.phase ?? 'ready';
      const curGunShield = !!t.gunShieldActive;
      const curSpin = Number(t.spin) || 0;
      const curReloadTicks = Number(t.reloadTicks) || 0;
      const isFocus = isFocusTank(idx, focusIdx, isSquad);
      const foleyScale = isFocus ? 1.0 : 0.35;

      if (prev && t.alive) {
        // Slide loop gently fades in AFTER 0.22s (zero double-layering with slide.wav at t=0; Ash dash excluded!)
        if (!prev.sliding && curSliding) {
          if (buffers.has('slide-loop') && isFocus) {
            playSample(ac, 'slide-loop', {
              gain: foleyScale,
              loop: true,
              delaySec: 0.22 / Math.max(1, speedMult),
              fadeInSec: 0.08,
              trackKey: `slide_${idx}`,
            });
          }
        } else if (prev.sliding && !curSliding) {
          stopChannel(`slide_${idx}`, ac, 0.03);
          if (curState !== 'air' && curDashTicks <= 0 && isFocus && canPlay(`slide_end_${idx}`, 0.25, ac, speedMult)) {
            trigger(ac, 'slide-end', { gain: foleyScale, jitter: 0.02 });
          }
        }

        // Stop reload channel immediately if reload was interrupted (heal, sentinel amp, weapon swap, etc.)
        if (prev.reloadTicks > 0 && curReloadTicks === 0) {
          stopChannel(`reload_${idx}`, ac, 0.03);
        }

        // Stop Devotion loop promptly if tank.spin begins decaying (trigger released!) and play iconic WindDown tail
        if (devoLoops.has(idx) && prev.spin > 0.02 && curSpin < prev.spin - 0.005) {
          stopDevoLoop(idx, true, ac);
        }

        // Landing from airborne state -> subtle concrete land thud
        if (prev.state === 'air' && curState !== 'air' && canPlay(`land_${idx}`, 0.20, ac, speedMult)) {
          trigger(ac, 'land', { gain: foleyScale, jitter: 0.02 });
        }

        // Wraith multi-phase void shift (tracked keys prevent 3-stage audio pileup)
        if (t.heroId === 'wraith') {
          if (prev.tacPhase !== 'windup' && curTacPhase === 'windup') {
            if (canPlay(`phase_pre_${idx}`, 0.25, ac, speedMult)) {
              trigger(ac, 'phase-pre', { gain: isSquad && !isFocus ? 0.72 : 1.0, trackKey: `phase_pre_${idx}` });
            }
          }
          if (!prev.phased && curPhased) {
            stopChannel(`phase_pre_${idx}`, ac, 0.05);
            if (buffers.has('phase-loop')) {
              playSample(ac, 'phase-loop', {
                gain: isFocus ? 0.95 : 0.45,
                loop: true,
                fadeInSec: 0.08,
                trackKey: `phase_${idx}`,
              });
            }
          } else if (prev.phased && !curPhased) {
            stopChannel(`phase_pre_${idx}`, ac, 0.03);
            stopChannel(`phase_enter_${idx}`, ac, 0.06);
            stopChannel(`phase_${idx}`, ac, 0.05);
            if (canPlay(`phase_end_${idx}`, 0.25, ac, speedMult)) {
              trigger(ac, 'phase-end', { gain: isSquad && !isFocus ? 0.75 : 1.0 });
            }
          }
        }

        // Gibraltar Gun Shield raise
        if (t.heroId === 'gibraltar' && !prev.gunShield && curGunShield && isFocus && canPlay(`gshield_${idx}`, 0.45, ac, speedMult)) {
          trigger(ac, 'gunshield', { gain: 0.85 });
        }
      } else if (prev && !t.alive) {
        stopAllChannelsForTank(idx, ac);
      }

      prevTankState.set(idx, {
        state: curState,
        sliding: curSliding,
        phased: curPhased,
        tacPhase: curTacPhase,
        gunShield: curGunShield,
        spin: curSpin,
        reloadTicks: curReloadTicks,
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
      if (!curDomes.has(id) && canPlay('dome_end', 0.25, ac, speedMult)) {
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
          if (!prevSmokeGadgetIds.has(g.id) && canPlay('smoke_launch', 0.18, ac, speedMult)) {
            trigger(ac, 'smoke', { gain: isSquad ? 0.82 : 1.0 });
          }
        }
      }
    }
    prevSmokeGadgetIds.clear();
    for (const id of curSmokeGadgets) prevSmokeGadgetIds.add(id);
  }

  // ---- Event-level handlers ----

  function playShot(ac, ev, isSquad, focusIdx, prevFocusChoke = 0, tick = 0, speedMult = 1) {
    const weapon = ev.weaponId ?? ev.weapon ?? 'hemlok';
    const ownerKey = ev.ownerIndex ?? ev.tankIndex ?? ev.side ?? 0;
    const isFocus = isFocusTank(ownerKey, focusIdx, isSquad);
    const gScale = isSquad ? (isFocus ? 0.92 : 0.76) : 1.0;

    // Dedicated Hemlok 3-round burst handler
    if (weapon === 'hemlok') {
      playHemlokShot(ac, ownerKey, gScale, isSquad, isFocus, tick, speedMult);
      return;
    }

    let sampleName = Object.hasOwn(WEAPON_SFX, weapon) ? WEAPON_SFX[weapon] : null;
    if (!sampleName) return;

    let rate = 1.0;
    let jitter = 0.018;
    let shotGain = gScale;

    if ((weapon === 'sentinel' || weapon === 'sniper') && ev.amped) {
      sampleName = 'sentinel-amp';
    } else if (weapon === 'peacekeeper' || weapon === 'shotgun') {
      if (isFocus) stopChannel('choke_focus', ac);
      const choke = Math.max(Number(ev.choke) || 0, isFocus ? prevFocusChoke : 0);
      if (choke > 0.5) {
        // Subtle high-energy lift for choked Peacekeeper blast (reuses shotgun.wav without duplicate WAV)
        shotGain = gScale * 1.07;
        rate = 1.045;
        jitter = 0.010;
      }
    }

    // R-99: 1st tap plays r99-first; 2nd consecutive shot engages smg-loop -> smg-tail on release
    if ((weapon === 'r99' || weapon === 'smg') && touchSmgLoop(ac, ownerKey, gScale, tick, speedMult)) {
      return;
    }

    // Devotion: 1st tap plays lmg; sustained hold engages devotion-loop (300→900 RPM + local 900 RPM loop)
    if ((weapon === 'devotion' || weapon === 'lmg') && touchDevoFire(ac, ownerKey, gScale, tick, Number(ev.spin) || 0, speedMult)) {
      return;
    }

    // Global shot rate limiter prevents harsh stacking during 3v3 multi-tank firefights (never mutes focus player)
    if (!(isSquad && isFocus) && !canPlay('shot_global', isSquad ? 0.028 : 0.020, ac, speedMult)) return;

    const key = `shot_${sampleName}_${ownerKey}`;
    const minGap =
      sampleName === 'r99-first'
        ? isSquad ? 0.072 : 0.045
        : sampleName === 'lmg'
          ? isSquad ? 0.072 : 0.052
          : 0.048;
    if (!canPlay(key, minGap, ac, speedMult)) return;

    if (sampleName === 'lmg') {
      // Natural studio-master pitch (1.0) tracked so shot #2 cleanly crossfades into devotion-loop
      trigger(ac, sampleName, { gain: shotGain, jitter: 0.012, rate: 1.0, trackKey: `devo_first_${ownerKey}` });
      return;
    }
    trigger(ac, sampleName, { gain: shotGain, jitter, rate });
  }

  function playReloadStart(ac, ev, isSquad, focusIdx, speedMult) {
    const tankIdx = ev.tankIndex ?? ev.ownerIndex ?? 0;
    stopSmgLoop(tankIdx, true, ac);
    stopDevoLoop(tankIdx, true, ac);
    stopHemlokVoice(tankIdx, ac, 0.02);
    if (!canPlay(`reload_${tankIdx}`, 0.18, ac, speedMult)) return;
    const weapon = ev.weaponId ?? ev.weapon ?? 'hemlok';
    const table = ev.empty ? WEAPON_EMPTY_RELOAD_SFX : WEAPON_RELOAD_SFX;
    const sampleName = Object.hasOwn(table, weapon) ? table[weapon] : null;
    if (!sampleName) return;
    const gain = isFocusTank(tankIdx, focusIdx, isSquad) ? 1.0 : 0.38;
    trigger(ac, sampleName, { gain, trackKey: `reload_${tankIdx}` });
  }

  function playHealStart(ac, ev, isSquad, focusIdx) {
    const tankIdx = ev.tankIndex ?? ev.ownerIndex ?? 0;
    stopChannel(`reload_${tankIdx}`, ac, 0.02);
    stopSmgLoop(tankIdx, false, ac);
    stopDevoLoop(tankIdx, false, ac);
    stopHemlokVoice(tankIdx, ac, 0.02);
    const healKind = ev.healKind ?? ev.item ?? 'cell';
    const sampleName = HEAL_CHANNEL_SFX[healKind] ?? 'heal-cell';
    const gain = isFocusTank(tankIdx, focusIdx, isSquad) ? 1.0 : 0.40;
    const bounds = HEAL_LOOP_BOUNDS[healKind] ?? null;
    trigger(ac, sampleName, {
      gain,
      loop: !!bounds,
      loopStart: bounds?.loopStart ?? null,
      loopEnd: bounds?.loopEnd ?? null,
      fadeInSec: 0.015,
      trackKey: `heal_${tankIdx}`,
    });
  }

  function playAmpStart(ac, ev, isSquad, focusIdx) {
    const tankIdx = ev.tankIndex ?? ev.ownerIndex ?? 0;
    stopChannel(`reload_${tankIdx}`, ac, 0.02);
    const gain = isFocusTank(tankIdx, focusIdx, isSquad) ? 1.0 : 0.42;
    // Play sentinel-charge.wav from 0.00s at 0.933x so its 2.332s buildup climax lands right on amp-ready at 2.50s!
    trigger(ac, 'sentinel-charge', {
      gain,
      offsetSec: 0,
      rate: SENTINEL_CHARGE_RATE,
      fadeInSec: 0.02,
      trackKey: `amp_${tankIdx}`,
    });
  }

  function playAmpReady(ac, ev, speedMult) {
    const tankIdx = ev.tankIndex ?? ev.ownerIndex;
    if (tankIdx != null) stopChannel(`amp_${tankIdx}`, ac, 0.035);
    if (!canPlay('ampReady', 0.15, ac, speedMult)) return;
    trigger(ac, 'amp-ready', { gain: 1.0 });
  }

  function playHit(ac, ev, speedMult) {
    if (!canPlay('hit', 0.04, ac, speedMult)) return;
    const isShield = (ev.shieldDamage ?? ev.shieldDmg ?? 0) > 0 || !!ev.hitShield;
    const sampleName = isShield ? 'hit-shield' : 'hit-flesh';
    const rate = ev.amped ? 1.05 : 1.0;
    trigger(ac, sampleName, { gain: ev.amped ? 1.06 : 1.0, jitter: 0.015, rate });
  }

  function playCrack(ac, speedMult) {
    if (!canPlay('crack', 0.12, ac, speedMult)) return;
    trigger(ac, 'shield-crack', { gain: 1.0, jitter: 0.01 });
  }

  function playHealDone(ac, ev, speedMult) {
    const tankIdx = ev.tankIndex ?? ev.ownerIndex;
    if (tankIdx != null) stopChannel(`heal_${tankIdx}`, ac);
    if (!canPlay('healDone', 0.15, ac, speedMult)) return;
    const kind = ev.healKind ?? ev.item;
    const sampleName = HEAL_DONE_SFX[kind] ?? 'heal-cell-done';
    trigger(ac, sampleName, { gain: 1.0, fallbackName: 'heal-cell-done' });
  }

  function playSlide(ac, ev, isSquad, focusIdx, speedMult) {
    const idx = ev?.ownerIndex ?? ev?.tankIndex ?? 0;
    if (!canPlay(`slide_${idx}`, 0.18, ac, speedMult)) return;
    const gain = isFocusTank(idx, focusIdx, isSquad) ? 1.0 : 0.35;
    trigger(ac, 'slide', { gain, jitter: 0.02 });
  }

  function playJump(ac, ev, isSquad, focusIdx, speedMult) {
    const idx = ev?.ownerIndex ?? ev?.tankIndex ?? 0;
    if (!canPlay(`jump_${idx}`, 0.14, ac, speedMult)) return;
    const gain = isFocusTank(idx, focusIdx, isSquad) ? 1.0 : 0.35;
    trigger(ac, 'jump', { gain, jitter: 0.02 });
  }

  function playDash(ac, ev, isSquad, speedMult) {
    if (!canPlay('dash', 0.12, ac, speedMult)) return;
    trigger(ac, 'dash', { gain: isSquad ? 0.85 : 1.0, jitter: 0.015 });
  }

  function playAmpwallBreak(ac, isSquad, speedMult) {
    if (!canPlay('ampwall_break', 0.20, ac, speedMult)) return;
    trigger(ac, 'ampwall-break', { gain: isSquad ? 0.80 : 1.0 });
  }

  function playBarrier(ac, ev, state, isSquad, speedMult) {
    const op = ev?.op;
    if (!op) return;
    const barrier =
      ev.barrierIndex != null && ev.barrierIndex >= 0
        ? state?.map?.barriers?.[ev.barrierIndex]
        : null;
    const kind = ev.barrierKind ?? barrier?.kind ?? 'door';
    const isGlass = kind === 'glass';
    let sampleName = null;
    let minInterval = 0.08;
    if (isGlass) {
      if (op === 'break') {
        sampleName = 'glass-break';
        minInterval = 0.10;
      } else if (op === 'hit') {
        sampleName = 'glass-hit';
        minInterval = 0.055;
      }
    } else {
      if (op === 'open') {
        sampleName = 'door-open';
        minInterval = 0.12;
      } else if (op === 'close') {
        sampleName = 'door-close';
        minInterval = 0.12;
      } else if (op === 'break') {
        sampleName = 'door-break';
        minInterval = 0.12;
      } else if (op === 'hit') {
        sampleName = 'door-hit';
        minInterval = 0.08;
      }
    }
    if (!sampleName) return;
    if (!canPlay(`barrier_${sampleName}`, minInterval, ac, speedMult)) return;
    const gain = isSquad ? 0.85 : 1.0;
    trigger(ac, sampleName, { gain, jitter: op === 'hit' ? 0.025 : 0.015 });
  }

  function playTactical(ac, kind, ev, state, isSquad, focusIdx, speedMult) {
    const ownerIdx = ev?.ownerIndex ?? ev?.tankIndex ?? 0;
    const gScale = isSquad && !isFocusTank(ownerIdx, focusIdx, isSquad) ? 0.85 : 1.0;

    if (kind === 'phase') {
      if (!canPlay(`tac_phase_${ownerIdx}`, 0.12, ac, speedMult)) return;
      stopChannel(`phase_pre_${ownerIdx}`, ac, 0.05);
      trigger(ac, 'phase', { gain: gScale, jitter: 0.015, trackKey: `phase_enter_${ownerIdx}` });
      return;
    }

    if (kind === 'snare') {
      if (ev?.phase === 'tether') {
        if (!canPlay('tac_snare_hit', 0.12, ac, speedMult)) return;
        trigger(ac, 'snare-hit', { gain: gScale, fallbackName: 'snare' });
      } else if (ev?.phase !== 'armed') {
        if (!canPlay('tac_snare', 0.12, ac, speedMult)) return;
        trigger(ac, 'snare', { gain: gScale, jitter: 0.015 });
      }
      return;
    }

    if (kind === 'smoke') {
      if (!canPlay('tac_smoke_pop', 0.14, ac, speedMult)) return;
      trigger(ac, 'smoke-pop', { gain: gScale, fallbackName: 'smoke' });
      if (buffers.has('smoke-hiss')) {
        playSample(ac, 'smoke-hiss', { gain: gScale, delaySec: 0.06 });
      }
      return;
    }

    if (kind === 'scan') {
      if (!canPlay('tac_scan', 0.18, ac, speedMult)) return;
      trigger(ac, 'scan', { gain: gScale });
      // 30 Hz revealTicks = 90 -> >= 85 reliably matches targets just revealed on this scan tick
      const detected =
        (state?.tanks?.some((t) => t.alive && t.team !== ev?.side && (t.scanRevealTicks ?? 0) >= 85)) ||
        (state?.targets?.some((tg) => tg.alive && (tg.scanRevealTicks ?? 0) >= 85));
      if (detected && buffers.has('scan-acquire')) {
        playSample(ac, 'scan-acquire', { gain: gScale, delaySec: 0.14 });
      }
      return;
    }

    if (kind === 'ampwall') {
      if (!canPlay('tac_ampwall', 0.14, ac, speedMult)) return;
      trigger(ac, 'ampwall', { gain: gScale });
      if (buffers.has('ampwall-unpack')) {
        playSample(ac, 'ampwall-unpack', { gain: gScale, delaySec: 0.08 });
      }
      return;
    }

    if (!canPlay(`tac_${kind}`, 0.12, ac, speedMult)) return;
    trigger(ac, kind, { gain: gScale, jitter: 0.015 });
  }

  function playKill(ac, ev, speedMult) {
    const victimIdx = ev.victimIndex ?? ev.tankIndex;
    if (victimIdx != null) stopAllChannelsForTank(victimIdx, ac);
    if (!canPlay('kill', 0.22, ac, speedMult)) return;
    trigger(ac, 'kill', { gain: 1.0 });
  }

  // ---- Public API (exact contract + optional 3rd opts arg { humanIndex, speedMult }) ----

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
      stopAllHemlokVoices();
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
      stopAllHemlokVoices();
    }
    applyMasterGain();
  }

  function getVolume() {
    return volume;
  }

  function playEvents(events, state, opts = {}) {
    const tick = state?.tick;
    if (tick != null) {
      if (tick < lastTick) {
        stopAllChannels();
        resetTrackers();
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
      stopAllHemlokVoices();
      return;
    }

    const ac = ensureContext();
    if (!ac) return;

    const isSquad = (state?.tanks?.length ?? 0) > 2;
    const focusIdx = resolveFocusIndex(state, opts, isSquad);
    const speedMult = Math.max(0.25, Number(opts?.speedMult) || 1);

    const prevFocusChoke = lastFocusChoke;
    updateChokeHum(ac, state, focusIdx);
    updateTankTransitions(ac, state, isSquad, focusIdx, speedMult);

    // Pre-scan continuous fire owners so 3v3 shot budgeting never starves active R-99/Devotion loops,
    // and stop idle R-99 (>= 3 ticks / 100ms) & Devotion (>= 8 ticks / 267ms for 300 RPM 30Hz safety) loops.
    if ((smgLoops.size > 0 || devoLoops.size > 0) && tick != null) {
      const firedR99Owners = new Set();
      const firedDevoOwners = new Set();
      for (const ev of list) {
        const k = ev.kind ?? ev.type;
        if (k === 'fire' || k === 'shot') {
          const w = ev.weaponId ?? ev.weapon;
          const ok = ev.ownerIndex ?? ev.tankIndex ?? ev.side ?? 0;
          if (w === 'r99' || w === 'smg') {
            firedR99Owners.add(ok);
            refreshSmgLoopTick(ok, tick, speedMult);
          } else if (w === 'devotion' || w === 'lmg') {
            firedDevoOwners.add(ok);
            refreshDevoLoopTick(ok, tick, Number(ev.spin) || 0, speedMult);
          }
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
        if ((tank && (!tank.alive || tank.reloadTicks > 0)) || tick - entry.lastTick >= 8) {
          stopDevoLoop(ownerKey, true, ac);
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
        k === 'reloadStart' ||
        k === 'ampwallBreak' ||
        (k === 'barrier' && ev.op === 'break')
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
        const w = ev.weaponId ?? ev.weapon;
        const ok = ev.ownerIndex ?? ev.tankIndex ?? ev.side ?? 0;
        const isExistingLoop =
          ((w === 'r99' || w === 'smg') && smgLoops.has(ok)) ||
          ((w === 'devotion' || w === 'lmg') && devoLoops.has(ok));
        if (isExistingLoop) continue;
        if (shotsThisTick >= maxShotsPerTick) continue;
        playShot(ac, ev, isSquad, focusIdx, prevFocusChoke, tick ?? 0, speedMult);
        shotsThisTick++;
        budget--;
      } else if (kind === 'reloadStart' || kind === 'reload_start') {
        playReloadStart(ac, ev, isSquad, focusIdx, speedMult);
        budget--;
      } else if (kind === 'healStart' || kind === 'heal_start') {
        playHealStart(ac, ev, isSquad, focusIdx);
        budget--;
      } else if (kind === 'ampStart' || kind === 'amp_start') {
        playAmpStart(ac, ev, isSquad, focusIdx);
        budget--;
      } else if (kind === 'ampReady' || kind === 'amp_ready') {
        playAmpReady(ac, ev, speedMult);
        budget--;
      } else if (kind === 'crack' || kind === 'shieldCrack') {
        playCrack(ac, speedMult);
        budget--;
      } else if (kind === 'hit' || kind === 'damage') {
        playHit(ac, ev, speedMult);
        budget--;
      } else if (kind === 'healDone' || kind === 'heal_done') {
        playHealDone(ac, ev, speedMult);
        budget--;
      } else if (kind === 'slide') {
        playSlide(ac, ev, isSquad, focusIdx, speedMult);
        budget--;
      } else if (kind === 'jump') {
        playJump(ac, ev, isSquad, focusIdx, speedMult);
        budget--;
      } else if (kind === 'dash') {
        playDash(ac, ev, isSquad, speedMult);
        budget--;
      } else if (kind === 'ampwallBreak') {
        playAmpwallBreak(ac, isSquad, speedMult);
        budget--;
      } else if (kind === 'barrier') {
        playBarrier(ac, ev, state, isSquad, speedMult);
        budget--;
      } else if (
        kind === 'snare' ||
        kind === 'phase' ||
        kind === 'scan' ||
        kind === 'dome' ||
        kind === 'smoke' ||
        kind === 'ampwall'
      ) {
        playTactical(ac, kind, ev, state, isSquad, focusIdx, speedMult);
        budget--;
      } else if (kind === 'tactical' && ev.hero) {
        const mapped = HERO_TACTICAL_SFX[ev.hero];
        if (mapped) {
          playTactical(ac, mapped, ev, state, isSquad, focusIdx, speedMult);
          budget--;
        }
      } else if (kind === 'kill' || kind === 'death') {
        playKill(ac, ev, speedMult);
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
