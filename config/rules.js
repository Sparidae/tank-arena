export const S3_VERSION = 'v0.6';

export const DEFAULT_FLAGS = Object.freeze({
  fogOfWar: true,
  healing: true,
  ring: true,
  heroes: true,
  weaponSwitch: false,
  slideJump: true,
});

function deepFreeze(obj) {
  if (!obj || typeof obj !== 'object') return obj;
  Object.freeze(obj);
  for (const key of Object.keys(obj)) {
    deepFreeze(obj[key]);
  }
  return obj;
}

function deepClone(obj) {
  if (Array.isArray(obj)) return obj.map(deepClone);
  if (obj && typeof obj === 'object') {
    const out = {};
    for (const key of Object.keys(obj)) {
      out[key] = deepClone(obj[key]);
    }
    return out;
  }
  return obj;
}

export const DEFAULT_RULES = deepFreeze({
  tickRate: 20,
  dt: 0.05,
  tankRadius: 19,
  maxMatchTicks: 3000,
  move: {
    sprintSpeed: 260,
    walkSpeed: 173,
    strafeMult: 1.0,
    backMult: 0.90,
    healMult: 0.60,
    slideMinSpeed: 255,
    slideRampTicks: 3,
    slidePeakSpeed: 390,
    slideDecelPerSec: 320,
    slideCooldownTicks: 40,
    airTimeTicks: 11,
    airControl: 0.14,
    airReverseDecelPerSec: 220,
    maxTurnRadPerSec: 6.2,
    fireTurnRadPerSec: 4.8,
    inputBufferTicks: 3,
    accel: 1600,
    decel: 1400,
  },
  vitals: {
    maxShield: 75,
    shieldCellSize: 25,
    maxHp: 100,
  },
  supplies: {
    battery: 1,
    cell: 6,
    medkit: 1,
  },
  healTicks: {
    cell: 60,
    battery: 100,
    medkit: 160,
  },
  healScale: 1.0,
  vision: {
    fovDeg: 115,
    maxRange: Infinity,
    soundFireRange: 820,
    soundSprintRange: 210,
    soundSlideRange: 290,
    soundHealRange: 190,
    soundDurationTicks: 18,
  },
  ring: {
    phases: [
      { waitTicks: 460, shrinkTicks: 300, targetRadiusRatio: 0.64, dps: 4 },
      { waitTicks: 340, shrinkTicks: 300, targetRadiusRatio: 0.36, dps: 8 },
      { waitTicks: 260, shrinkTicks: 280, targetRadiusRatio: 0.14, dps: 16 },
      { waitTicks: 180, shrinkTicks: 240, targetRadiusRatio: 0.0, dps: 28 },
    ],
  },
});

export const RULES = deepClone(DEFAULT_RULES);

function assignDeep(target, source) {
  for (const key of Object.keys(source)) {
    const val = source[key];
    if (Array.isArray(val)) {
      target[key] = deepClone(val);
    } else if (val && typeof val === 'object') {
      if (!target[key] || typeof target[key] !== 'object' || Array.isArray(target[key])) {
        target[key] = {};
      }
      assignDeep(target[key], val);
    } else {
      target[key] = val;
    }
  }
  return target;
}

export function resetRules() {
  return assignDeep(RULES, DEFAULT_RULES);
}
