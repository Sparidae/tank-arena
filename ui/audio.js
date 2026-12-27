// Pure Web Audio API procedural sound engine for Tank Arena S3 (zero external files)

export function createAudio() {
  let ctx = null;
  let masterGain = null;
  let compressor = null;
  let noiseBuffer = null;
  let muted = false;
  let lastTick = -1;

  // Per-key rate limiter timestamps (in audioContext seconds)
  const lastPlayed = new Map();

  function ensureContext() {
    if (muted) return null;
    if (typeof window === 'undefined') return null;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return null;

    if (!ctx) {
      try {
        ctx = new AudioCtx();
        compressor = ctx.createDynamicsCompressor();
        compressor.threshold.value = -14;
        compressor.knee.value = 18;
        compressor.ratio.value = 6;
        compressor.attack.value = 0.003;
        compressor.release.value = 0.12;

        masterGain = ctx.createGain();
        masterGain.gain.value = 0.42;

        compressor.connect(masterGain);
        masterGain.connect(ctx.destination);
      } catch {
        return null;
      }
    }

    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
    return ctx.state === 'running' ? ctx : null;
  }

  function getNoiseBuffer(ac) {
    if (noiseBuffer && noiseBuffer.sampleRate === ac.sampleRate) return noiseBuffer;
    const len = Math.floor(ac.sampleRate * 0.6);
    const buf = ac.createBuffer(1, len, ac.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    noiseBuffer = buf;
    return buf;
  }

  function canPlay(key, minGapSec, ac) {
    const now = ac.currentTime;
    const prev = lastPlayed.get(key) ?? -10;
    if (now - prev < minGapSec) return false;
    lastPlayed.set(key, now);
    return true;
  }

  function playNoise(ac, { dur, filterType = 'bandpass', freq = 1000, freqEnd = null, q = 1.2, gain = 0.25, delay = 0 }) {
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
    env.gain.linearRampToValueAtTime(gain, t0 + Math.min(0.006, dur * 0.2));
    env.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);

    src.connect(filter);
    filter.connect(env);
    env.connect(compressor);

    src.start(t0);
    src.stop(t0 + dur + 0.01);
  }

  function playTone(ac, { type = 'sine', freq = 440, freqEnd = null, dur = 0.1, gain = 0.2, delay = 0, attack = 0.004 }) {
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
    env.connect(compressor);

    osc.start(t0);
    osc.stop(t0 + dur + 0.01);
  }

  function playShot(ac, weapon, ownerKey, isSquad) {
    // Global shot rate limiter prevents harsh stacking during 3v3 multi-tank firefights
    if (!canPlay('shot_global', isSquad ? 0.036 : 0.022, ac)) return;
    const key = `shot_${weapon}_${ownerKey ?? 0}`;
    const minGap = weapon === 'smg' ? (isSquad ? 0.075 : 0.055) : weapon === 'ar' ? (isSquad ? 0.075 : 0.06) : 0.045;
    if (!canPlay(key, minGap, ac)) return;

    const gScale = isSquad ? 0.82 : 1.0;

    if (weapon === 'smg') {
      // Rapid crisp SMG tick
      playNoise(ac, { dur: 0.042, filterType: 'highpass', freq: 1850, q: 1.0, gain: 0.16 * gScale });
      playTone(ac, { type: 'triangle', freq: 340, freqEnd: 130, dur: 0.038, gain: 0.15 * gScale });
    } else if (weapon === 'shotgun') {
      // Chunky shotgun boom
      playTone(ac, { type: 'sine', freq: 130, freqEnd: 36, dur: 0.17, gain: 0.36 * gScale });
      playNoise(ac, { dur: 0.15, filterType: 'lowpass', freq: 1900, freqEnd: 320, q: 0.8, gain: 0.30 * gScale });
      playNoise(ac, { dur: 0.05, filterType: 'bandpass', freq: 2600, q: 1.4, gain: 0.18 * gScale });
    } else if (weapon === 'sniper') {
      // Deep authoritative sniper crack + supersonic whip
      playTone(ac, { type: 'sawtooth', freq: 260, freqEnd: 46, dur: 0.22, gain: 0.28 * gScale });
      playNoise(ac, { dur: 0.07, filterType: 'highpass', freq: 2400, q: 1.2, gain: 0.30 * gScale });
      playNoise(ac, { dur: 0.21, filterType: 'bandpass', freq: 950, freqEnd: 240, q: 1.5, gain: 0.24 * gScale });
    } else if (weapon === 'pistol') {
      // Sharp Wingman-style metallic snap
      playTone(ac, { type: 'triangle', freq: 620, freqEnd: 155, dur: 0.085, gain: 0.24 * gScale });
      playNoise(ac, { dur: 0.06, filterType: 'bandpass', freq: 2100, freqEnd: 900, q: 1.8, gain: 0.22 * gScale });
    } else {
      // Crisp AR pop
      playTone(ac, { type: 'triangle', freq: 210, freqEnd: 78, dur: 0.068, gain: 0.22 * gScale });
      playNoise(ac, { dur: 0.06, filterType: 'bandpass', freq: 1450, freqEnd: 600, q: 1.1, gain: 0.20 * gScale });
    }
  }

  function playHit(ac, ev) {
    if (!canPlay('hit', 0.04, ac)) return;
    const isShield = (ev.shieldDamage ?? ev.shieldDmg ?? 0) > 0 || !!ev.hitShield;
    if (isShield) {
      // Bright glassy shield hitmarker tick
      playTone(ac, { type: 'sine', freq: 1550, freqEnd: 1020, dur: 0.032, gain: 0.14 });
    } else {
      // Lower crisp flesh hitmarker thud
      playTone(ac, { type: 'triangle', freq: 720, freqEnd: 340, dur: 0.038, gain: 0.15 });
    }
    if (ev.amped) {
      playTone(ac, { type: 'sine', freq: 2200, freqEnd: 1800, dur: 0.04, gain: 0.08 });
    }
  }

  function playCrack(ac) {
    if (!canPlay('crack', 0.12, ac)) return;
    // Iconic crystalline shield-shatter chime
    const freqs = [1860, 2630, 3520, 4680];
    freqs.forEach((f, idx) => {
      playTone(ac, {
        type: idx % 2 === 0 ? 'triangle' : 'sine',
        freq: f,
        freqEnd: f * 0.88,
        dur: 0.18 + idx * 0.03,
        gain: 0.16 - idx * 0.02,
        delay: idx * 0.016,
      });
    });
    playNoise(ac, { dur: 0.16, filterType: 'highpass', freq: 3400, q: 1.4, gain: 0.22 });
  }

  function playHealDone(ac, kind) {
    if (!canPlay('healDone', 0.15, ac)) return;
    if (kind === 'medkit' || kind === 'hp') {
      // Warm revitalizing major triad
      playTone(ac, { type: 'sine', freq: 440, dur: 0.18, gain: 0.14, delay: 0 });
      playTone(ac, { type: 'sine', freq: 554.37, dur: 0.20, gain: 0.14, delay: 0.055 });
      playTone(ac, { type: 'sine', freq: 659.25, dur: 0.28, gain: 0.16, delay: 0.11 });
    } else {
      // Futuristic electric shield recharge chime
      playTone(ac, { type: 'triangle', freq: 523.25, dur: 0.15, gain: 0.14, delay: 0 });
      playTone(ac, { type: 'sine', freq: 783.99, dur: 0.18, gain: 0.15, delay: 0.05 });
      playTone(ac, { type: 'sine', freq: 1046.5, dur: 0.26, gain: 0.16, delay: 0.10 });
    }
  }

  function playSlide(ac) {
    if (!canPlay('slide', 0.16, ac)) return;
    playNoise(ac, { dur: 0.19, filterType: 'bandpass', freq: 980, freqEnd: 290, q: 1.6, gain: 0.15 });
  }

  function playDash(ac) {
    if (!canPlay('dash', 0.12, ac)) return;
    playNoise(ac, { dur: 0.14, filterType: 'bandpass', freq: 600, freqEnd: 2200, q: 1.4, gain: 0.18 });
    playTone(ac, { type: 'sine', freq: 240, freqEnd: 680, dur: 0.11, gain: 0.15 });
  }

  function playTactical(ac, kind) {
    if (!canPlay(`tac_${kind}`, 0.12, ac)) return;
    if (kind === 'phase') {
      // Ethereal void shift
      playTone(ac, { type: 'sine', freq: 310, freqEnd: 880, dur: 0.28, gain: 0.18 });
      playTone(ac, { type: 'triangle', freq: 318, freqEnd: 640, dur: 0.26, gain: 0.12, delay: 0.03 });
      playNoise(ac, { dur: 0.22, filterType: 'bandpass', freq: 1400, freqEnd: 500, q: 3.0, gain: 0.12 });
    } else if (kind === 'scan') {
      // Deep Bloodhound tactical sonar wave
      playTone(ac, { type: 'sine', freq: 210, freqEnd: 95, dur: 0.36, gain: 0.22 });
      playTone(ac, { type: 'triangle', freq: 760, freqEnd: 1180, dur: 0.28, gain: 0.13, delay: 0.02 });
    } else if (kind === 'dome') {
      // Heavy energy dome deploy hum
      playTone(ac, { type: 'sawtooth', freq: 110, freqEnd: 290, dur: 0.26, gain: 0.16 });
      playTone(ac, { type: 'sine', freq: 220, freqEnd: 440, dur: 0.30, gain: 0.15, delay: 0.04 });
    } else if (kind === 'smoke') {
      // Canister pop + pressurized hiss
      playTone(ac, { type: 'triangle', freq: 280, freqEnd: 95, dur: 0.09, gain: 0.20 });
      playNoise(ac, { dur: 0.32, filterType: 'bandpass', freq: 1800, freqEnd: 750, q: 0.9, gain: 0.18, delay: 0.05 });
    } else if (kind === 'snare') {
      // Crackling electric arc zap
      playTone(ac, { type: 'sawtooth', freq: 880, freqEnd: 320, dur: 0.14, gain: 0.14 });
      playTone(ac, { type: 'square', freq: 1320, freqEnd: 520, dur: 0.11, gain: 0.09, delay: 0.03 });
      playNoise(ac, { dur: 0.12, filterType: 'highpass', freq: 2600, q: 2.2, gain: 0.12 });
    } else if (kind === 'ampwall') {
      // Hydraulic lock + energy barrier hum
      playTone(ac, { type: 'triangle', freq: 160, freqEnd: 75, dur: 0.11, gain: 0.22 });
      playTone(ac, { type: 'sine', freq: 340, freqEnd: 680, dur: 0.22, gain: 0.14, delay: 0.06 });
    }
  }

  function playKill(ac) {
    if (!canPlay('kill', 0.25, ac)) return;
    // Satisfying bass drop + triumphant tactical confirm chord
    playTone(ac, { type: 'sine', freq: 140, freqEnd: 42, dur: 0.32, gain: 0.30 });
    playTone(ac, { type: 'triangle', freq: 392.0, dur: 0.28, gain: 0.16, delay: 0.03 });
    playTone(ac, { type: 'sine', freq: 523.25, dur: 0.34, gain: 0.16, delay: 0.08 });
    playTone(ac, { type: 'sine', freq: 659.25, dur: 0.42, gain: 0.18, delay: 0.13 });
  }

  function unlock() {
    ensureContext();
  }

  function setMuted(val) {
    muted = !!val;
    if (masterGain && ctx) {
      masterGain.gain.setValueAtTime(muted ? 0 : 0.42, ctx.currentTime);
    }
  }

  function isMuted() {
    return muted;
  }

  function playEvents(events, state) {
    if (muted || !events || events.length === 0) return;

    const tick = state?.tick;
    if (tick != null) {
      if (tick < lastTick) lastTick = -1;
      if (tick === lastTick) return;
      lastTick = tick;
    }

    const ac = ensureContext();
    if (!ac) return;

    const isSquad = (state?.tanks?.length ?? 0) > 2;

    // Prioritize high-signal events (crack, kill, healDone, tacticals) before rapid gunfire in 3v3
    const high = [];
    const low = [];
    for (const ev of events) {
      const k = ev.kind ?? ev.type;
      if (k === 'crack' || k === 'shieldCrack' || k === 'kill' || k === 'death' || k === 'healDone' || k === 'heal_done') {
        high.push(ev);
      } else {
        low.push(ev);
      }
    }
    const ordered = high.length > 0 ? high.concat(low) : events;

    // Hard per-call voice budget to prevent distortion on hectic 3v3 ticks
    let budget = isSquad ? 5 : 6;
    let shotsThisTick = 0;
    const maxShotsPerTick = isSquad ? 2 : 3;

    for (const ev of ordered) {
      if (budget <= 0) break;
      const kind = ev.kind ?? ev.type;

      if (kind === 'fire' || kind === 'shot') {
        if (shotsThisTick >= maxShotsPerTick) continue;
        playShot(ac, ev.weaponId ?? ev.weapon ?? 'ar', ev.ownerIndex ?? ev.tankIndex ?? ev.side, isSquad);
        shotsThisTick++;
        budget--;
      } else if (kind === 'crack' || kind === 'shieldCrack') {
        playCrack(ac);
        budget--;
      } else if (kind === 'hit' || kind === 'damage') {
        playHit(ac, ev);
        budget--;
      } else if (kind === 'healDone' || kind === 'heal_done') {
        playHealDone(ac, ev.healKind ?? ev.item);
        budget--;
      } else if (kind === 'slide') {
        playSlide(ac);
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
        const map = {
          wraith: 'phase',
          bloodhound: 'scan',
          gibraltar: 'dome',
          bangalore: 'smoke',
          ash: 'snare',
          rampart: 'ampwall',
        };
        if (map[ev.hero]) {
          playTactical(ac, map[ev.hero]);
          budget--;
        }
      } else if (kind === 'kill' || kind === 'death') {
        playKill(ac);
        budget--;
      }
    }
  }

  return {
    setMuted,
    isMuted,
    unlock,
    playEvents,
  };
}
