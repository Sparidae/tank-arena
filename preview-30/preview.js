import { DEFAULT_FLAGS, RULES, S3_VERSION } from './config/rules.js';
import { WEAPONS, WEAPON_LIST } from './config/weapons.js';
import { HEROES, HERO_LIST } from './config/heroes.js';
import { MAPS, getMap } from './config/maps/index.js';
import * as sim from './engine/simulation.js';
import { withBarrierInput } from './engine/barrier-input.js';
import * as silver from './baselines/silver.mjs';
import * as gold from './baselines/gold.mjs';
import * as platinum from './baselines/platinum.mjs';
import * as diamond from './baselines/diamond.mjs';
import * as master from './baselines/master.mjs';
import * as predator from './baselines/predator.mjs';
import { createRenderer } from './ui/renderer.js';
import { createAudio } from './ui/audio.js';

const { createMatch, stepMatch, observe } = sim;
const ranks = { silver, gold, platinum, diamond, master, predator };

const $ = (id) => document.getElementById(id);

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const wrapAngle = (a) => {
  let r = (a + Math.PI) % (Math.PI * 2);
  if (r < 0) r += Math.PI * 2;
  return r - Math.PI;
};

// Cached DOM setters
const textCache = new Map();
function setText(el, val) {
  if (!el) return;
  const s = String(val);
  if (textCache.get(el) !== s) {
    textCache.set(el, s);
    el.textContent = s;
  }
}

function setWidth(el, pct) {
  if (!el) return;
  const s = `${clamp(pct, 0, 100).toFixed(1)}%`;
  if (el.style.width !== s) el.style.width = s;
}

// Legend class roles & weapon perk metadata
const HERO_ROLES = {
  wraith: '游击',
  ash: '突击',
  gibraltar: '支援',
  bangalore: '突击',
  bloodhound: '侦察',
  rampart: '控场',
};

const WEAPON_PERKS = {
  hemlok: { perk: '三连发', mech: '3连发点射 · 组内2步 / 组间8步' },
  r99: { perk: '极速融甲', mech: '1080 RPM 极速爆发' },
  peacekeeper: { perk: '开镜收束', mech: '右键开镜收束 11.5°→2.2°' },
  sentinel: { perk: '小电充能', mech: '无限射程 · 小电充能 120s · 15s/发' },
  devotion: { perk: '蓄力满转', mech: '1.5s 蓄力 300→900 RPM' },
};

// Custom Keybinds, ADS Mode, Slide Mode & Volume (persisted in localStorage)
const KEYBIND_STORAGE_KEY = 'tanke-s3-keybinds-v1';
const ADS_MODE_STORAGE_KEY = 'tanke-s3-ads-mode-v1';
const SLIDE_MODE_STORAGE_KEY = 'tanke-s3-slide-mode-v1';
const AUTO_LOCK_STORAGE_KEY = 'tanke-s3-auto-lock-v1';
const VOLUME_STORAGE_KEY = 'tanke-s3-volume-v1';
const GESTURE_DISMISSED_KEY = 'tanke-s3-gesture-hint-dismissed-v1';

const KEYBIND_SPEC = [
  { id: 'up', label: '上移', def: 'KeyW' },
  { id: 'down', label: '下移', def: 'KeyS' },
  { id: 'left', label: '左移', def: 'KeyA' },
  { id: 'right', label: '右移', def: 'KeyD' },
  { id: 'ads', label: '开镜键', def: 'ShiftLeft' },
  { id: 'crouch', label: '滑铲', def: 'ControlLeft' },
  { id: 'jump', label: '跳跃 / 艾许冲刺', def: 'Space' },
  { id: 'tactical', label: '小技能', def: 'KeyQ' },
  { id: 'reload', label: '换弹', def: 'KeyR' },
  { id: 'interact', label: '开关门（3v3）', def: 'KeyE' },
  { id: 'melee', label: '近战破拆（3v3）', def: 'KeyV' },
  { id: 'chargeWeapon', label: '哨兵充能', def: 'KeyB' },
  { id: 'healCell', label: '小电', def: 'Digit4' },
  { id: 'healBattery', label: '大电', def: 'Digit5' },
  { id: 'healMedkit', label: '大血', def: 'Digit6' },
  { id: 'cancelHeal', label: '取消打药', def: 'KeyX' },
];

const DEFAULT_KEYBINDS = Object.fromEntries(KEYBIND_SPEC.map((s) => [s.id, s.def]));

// Apply the same swap when an older saved binding already occupies E or V.
function bindKey(bindings, id, code) {
  const other = KEYBIND_SPEC.find(item => bindings[item.id] === code);
  if (other) bindings[other.id] = bindings[id];
  bindings[id] = code;
}

function loadKeybinds() {
  const out = { ...DEFAULT_KEYBINDS };
  try {
    const raw = localStorage.getItem(KEYBIND_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        for (const item of KEYBIND_SPEC) {
          if (typeof parsed[item.id] === 'string' && parsed[item.id].length > 0) {
            bindKey(out, item.id, parsed[item.id]);
          }
        }
      }
    }
  } catch {
    // ignore storage errors
  }
  return out;
}

function saveKeybinds(kb) {
  try {
    localStorage.setItem(KEYBIND_STORAGE_KEY, JSON.stringify(kb));
  } catch {
    // ignore storage errors
  }
}

function formatKeyCode(code) {
  if (!code) return '--';
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  if (code.startsWith('Numpad')) return 'Num' + code.slice(6);
  const map = {
    Space: 'Space',
    ControlLeft: 'Ctrl',
    ControlRight: 'RCtrl',
    ShiftLeft: 'Shift',
    ShiftRight: 'RShift',
    AltLeft: 'Alt',
    AltRight: 'RAlt',
    Tab: 'Tab',
    CapsLock: 'Caps',
    Backquote: '`',
    Minus: '-',
    Equal: '=',
    BracketLeft: '[',
    BracketRight: ']',
    Backslash: '\\',
    Semicolon: ';',
    Quote: "'",
    Comma: ',',
    Period: '.',
    Slash: '/',
    ArrowUp: '↑',
    ArrowDown: '↓',
    ArrowLeft: '←',
    ArrowRight: '→',
    Enter: 'Enter',
    Backspace: 'Bksp',
  };
  return map[code] || code;
}

let keybinds = loadKeybinds();
let listeningAction = null;

function loadAdsMode() {
  try {
    const raw = localStorage.getItem(ADS_MODE_STORAGE_KEY);
    if (raw === 'toggle' || raw === 'hold') return raw;
  } catch {
    // ignore storage errors
  }
  return 'hold';
}

function saveAdsMode(mode) {
  try {
    localStorage.setItem(ADS_MODE_STORAGE_KEY, mode);
  } catch {
    // ignore storage errors
  }
}

let adsMode = loadAdsMode(); // 'hold' | 'toggle'
let adsToggled = false;

function loadSlideMode() {
  try {
    const raw = localStorage.getItem(SLIDE_MODE_STORAGE_KEY);
    if (raw === 'toggle' || raw === 'hold') return raw;
  } catch {
    // ignore storage errors
  }
  return 'hold';
}

function saveSlideMode(mode) {
  try {
    localStorage.setItem(SLIDE_MODE_STORAGE_KEY, mode);
  } catch {
    // ignore storage errors
  }
}

let slideMode = loadSlideMode(); // 'hold' | 'toggle'
let slideToggled = false;
let slideObservedActive = false;
let slideTogglePendingTicks = 0;

function loadVolume() {
  try {
    const raw = localStorage.getItem(VOLUME_STORAGE_KEY);
    if (raw !== null) {
      const n = Number(raw);
      if (Number.isFinite(n)) return clamp(Math.round(n), 0, 100);
    }
  } catch {
    // ignore storage errors
  }
  return 70;
}

function saveVolume(pct) {
  try {
    localStorage.setItem(VOLUME_STORAGE_KEY, String(clamp(Math.round(pct), 0, 100)));
  } catch {
    // ignore storage errors
  }
}

let volumePct = loadVolume();

// App State (2 Modes: 'range' Hand-Play Firing Range [default] | 'arena' 3v3 AI Arenas)
const app = {
  mode: 'range', // 'range' | 'arena'
  viewMode: 'god', // 'god' | 'p0'
  arenaMapId: 'hammond',
  mapId: MAPS.find((m) => m.id === 'range')?.id || MAPS[0]?.id || 'range',
  flags: { ...DEFAULT_FLAGS },
  rangePlayer: {
    hero: HERO_LIST[0]?.id || 'wraith',
    weapon: 'hemlok',
  },
  rangeInfiniteQ: true,
  // 3v3 Arenas default rosters (0..2 Blue team, 3..5 Red team)
  arenaHumanIndex: null, // null | 0..5 (at most 1 human-controlled tank in 3v3)
  teamRanks: ['gold', 'gold'],
  squads: [
    ...gold.meta.lineup.map((s) => ({ team: 0, hero: s.hero, weapon: s.weapon })),
    ...gold.meta.lineup.map((s) => ({ team: 1, hero: s.hero, weapon: s.weapon })),
  ],
  bots: [],
  botMems: [],
  scores: [0, 0],
  autoNextGap: 0,
  paused: false,
  speedMult: 1,
  seed: 1,
  match: null,
  doneHandled: false,
  accumulator: 0,
  lastFrameMs: 0,
  // Loadout Modal State
  modalOpen: false,
  modalSlot: -1, // -1 for Range player, 0..5 for 3v3 squad slot
  modalDirty: false,
  pausedBeforeModal: false,
};

// Input State (Human P0 in Range mode or controlled tank in 3v3)
const held = new Set();
const latched = {
  fire: false,
  slide: false,
  jump: false,
  tactical: false,
  reload: false,
  interact: false,
  melee: false,
  chargeWeapon: false,
  cancelCharge: false,
};
const pointer = {
  active: false,
  down: false,
  adsDown: false,
  locked: false,
  clientX: 0,
  clientY: 0,
  world: null,
};
function loadAutoLock() {
  try {
    const raw = localStorage.getItem(AUTO_LOCK_STORAGE_KEY);
    if (raw === '0') return false;
    if (raw === '1') return true;
  } catch {
    // ignore storage errors
  }
  return true;
}

function saveAutoLock(on) {
  try {
    localStorage.setItem(AUTO_LOCK_STORAGE_KEY, on ? '1' : '0');
  } catch {
    // ignore storage errors
  }
}

let autoLockMouse = loadAutoLock(); // Clicking canvas automatically enters Pointer Lock (Esc releases)
const rightTrack = {
  active: false,
  downAt: 0,
  x: 0,
  y: 0,
  moves: 0,
  escAt: 0,
};
let gestureHintDismissed = (() => {
  try {
    return localStorage.getItem(GESTURE_DISMISSED_KEY) === '1';
  } catch {
    return false;
  }
})();
let healIntent = null; // 'cell' | 'battery' | 'medkit' | null
let healIntentTicks = 0;
let healObservedActive = false;

// DOM Refs
const canvas = $('arena');
const arenaWrap = $('arenaWrap');
const rangeSideRack = $('rangeSideRack');
const rangeRackHeroes = $('rangeRackHeroes');
const rangeRackWeapons = $('rangeRackWeapons');
const virtualCursorEl = $('virtualCursor');
const workspace = $('workspace');
const drawer = $('drawer');
const keybindList = $('keybindList');
const rangeStrip = $('rangeStrip');
const rangeWeaponStats = $('rangeWeaponStats');
const arenaStrip = $('arenaStrip');
const blueSquadEl = $('blueSquad');
const redSquadEl = $('redSquad');
const playHud = $('playHud');
const arenaTransport = $('arenaTransport');
const keybarWrap = $('keybarWrap');
const keybar = $('keybar');
const matchOver = $('matchOver');
const volSlider = $('volSlider');
const volPctEl = $('volPct');
const volCtrlEl = volSlider?.parentElement;
const loadoutModal = $('loadoutModal');
const loadoutSquadBoard = $('loadoutSquadBoard');
const loadoutRandomBtn = $('btnLoadoutRandom');
const loadoutLegendGrid = $('loadoutLegendGrid');
const itemDetails = $('itemDetails');
const loadoutWeaponGrid = $('loadoutWeaponGrid');
const squadRows = [];

const renderer = createRenderer(canvas);
const audio = createAudio();

const isRangeMode = () => app.mode === 'range';
const getActiveHumanIndex = () => (app.mode === 'range' ? 0 : app.arenaHumanIndex);
const isHumanActive = () => getActiveHumanIndex() !== null;

// Normalize state accessors
function getTankWeaponInfo(tank, slotIndex = 0) {
  const slots = tank.weapons || tank.loadout || [];
  const entry = slots[slotIndex];
  if (typeof entry === 'string') {
    const def = WEAPONS[entry] || WEAPON_LIST[0];
    const ammoArr = tank.ammo || [];
    return { id: entry, def, ammo: ammoArr[slotIndex] ?? def.magSize, mag: def.magSize };
  }
  if (entry && typeof entry === 'object') {
    const id = entry.id || entry.weaponId || 'hemlok';
    const def = WEAPONS[id] || WEAPON_LIST[0];
    return { id, def, ammo: entry.ammo ?? def.magSize, mag: entry.magSize ?? def.magSize };
  }
  const def = WEAPONS[app.rangePlayer.weapon] || WEAPON_LIST[0];
  return { id: def.id, def, ammo: def.magSize, mag: def.magSize };
}

function getTankHeal(tank) {
  const h = tank.heal;
  if (!h || typeof h !== 'object') {
    if (tank.healKind && (tank.healTicksLeft > 0 || tank.healRemaining > 0)) {
      const rem = tank.healTicksLeft ?? tank.healRemaining ?? 0;
      const tot = tank.healTotalTicks ?? Math.max(rem, 1);
      return { kind: tank.healKind, ticksLeft: rem, totalTicks: tot };
    }
    return null;
  }
  const kind = h.kind || h.type;
  const ticksLeft = h.ticksLeft ?? h.remaining ?? h.left ?? 0;
  const totalTicks = h.totalTicks ?? h.total ?? Math.max(ticksLeft, 1);
  if (!kind || ticksLeft <= 0) return null;
  return { kind, ticksLeft, totalTicks };
}

function getTankTactical(tank) {
  const t = tank.tactical || {};
  const phase = t.phase || t.state || 'ready';
  const ticksLeft = t.ticksLeft ?? t.remaining ?? 0;
  const totalTicks = t.totalTicks ?? t.total ?? 1;
  return { phase, ticksLeft, totalTicks };
}

function getTankReloadTicks(tank) {
  return tank.reloadTicks ?? tank.reloadLeft ?? 0;
}

function getTankDashCd(tank) {
  return tank.dashCd ?? tank.dashCdTicks ?? 0;
}

function getSupplies(tank) {
  const s = tank.supplies || {};
  return {
    battery: s.battery ?? 0,
    cell: s.cell ?? 0,
    medkit: s.medkit ?? 0,
  };
}

// Helper to apply hero/weapon data onto clickable triggers
function syncHeroTrigger(btn, imgEl, nameEl, heroId) {
  const h = HEROES[heroId] || HERO_LIST[0];
  if (!h) return;
  const deep = h.palette?.[0] || '#221c33';
  btn.dataset.hero = h.id;
  btn.style.setProperty('--hero-color', h.color);
  btn.style.setProperty('--hero-deep', deep);
  const src = `./preview-30/portraits/${h.id}.png`;
  if (imgEl.getAttribute('src') !== src) imgEl.setAttribute('src', src);
  imgEl.alt = h.name;
  setText(nameEl, h.name);
}

function syncWeaponTrigger(btn, imgEl, nameEl, weaponId) {
  const w = WEAPONS[weaponId] || WEAPON_LIST[0];
  if (!w) return;
  btn.dataset.weapon = w.id;
  btn.style.setProperty('--wep-color', w.color || '#38bdf8');
  const src = `./assets/weapons/${w.id}.png`;
  if (imgEl.getAttribute('src') !== src) imgEl.setAttribute('src', src);
  imgEl.alt = w.shortName || w.name;
  setText(nameEl, w.shortName || w.name);
}

// Range-Only Active Weapon Numeric Spec Strip (#rangeWeaponStats)
function updateRangeWeaponStats() {
  const w = WEAPONS[app.rangePlayer.weapon] || WEAPON_LIST[0];
  if (!w) return;
  const dt = RULES.dt;
  const walkSpeed = RULES.move?.walkSpeed ?? 173;

  rangeWeaponStats.style.setProperty('--wep-color', w.color || '#38bdf8');

  let dmgStr = String(w.damage);
  if ((w.pellets ?? 1) > 1) {
    dmgStr = `${w.pellets}×${w.damage} (${w.pellets * w.damage})`;
  } else if ((w.burstCount ?? 1) > 1) {
    dmgStr = `${w.damage} × ${w.burstCount} (${w.damage * w.burstCount})`;
  } else if (w.ampedDamage) {
    dmgStr = `${w.damage} (增幅 ${w.ampedDamage})`;
  }

  const rpmStr = w.rpmMin && w.rpmMax
    ? `${w.rpmMin}→${w.rpmMax} RPM`
    : (w.burstCount ?? 1) > 1
      ? `${w.burstCount}连发 · ${w.rpm} RPM`
      : `${w.rpm} RPM`;
  const velStr = `${w.bulletSpeed} px/s`;
  const tacSec = +(w.reloadTicks * dt).toFixed(3);
  const empSec = +(w.emptyReloadTicks * dt).toFixed(3);
  const magStr = `${w.magSize}发 · ${tacSec}s / ${empSec}s`;

  const adsMult = w.adsMoveMult ?? w.fireMoveMult ?? 1;
  const movePct = Math.round(adsMult * 100);
  const movePx = Math.round(walkSpeed * adsMult);
  const moveStr = `${movePx} px/s (${movePct}%)`;
  const mechStr = WEAPON_PERKS[w.id]?.mech || '精准射击';

  setText($('wSpecDmg'), dmgStr);
  setText($('wSpecRpm'), rpmStr);
  setText($('wSpecVel'), velStr);
  setText($('wSpecMag'), magStr);
  setText($('wSpecMove'), moveStr);
  setText($('wSpecMech'), mechStr);
}

let rackHoverBtn = null;

function swapRangeLoadoutInPlace() {
  if (!isRangeMode() || !app.match || !app.match.tanks?.[0]) return;
  const tank = app.match.tanks[0];
  const hero = HEROES[app.rangePlayer.hero] || HERO_LIST[0];
  const wCfg = WEAPONS[app.rangePlayer.weapon] || WEAPON_LIST[0];
  const heroChanged = tank.heroId !== hero.id;
  const wepChanged = tank.weapons?.[0]?.id !== wCfg.id;

  if (heroChanged) {
    tank.heroId = hero.id;
    tank.name = `PLAYER · ${hero.name}`;
    const gunShieldMax = (app.match.flags?.heroes && hero.id === 'gibraltar') ? (hero.params.gunShieldHp || 25) : 0;
    tank.gunShield = gunShieldMax;
    tank.maxGunShield = gunShieldMax;
    tank.gunShieldRegenCd = 0;
    tank.gunShieldActive = false;
    tank.tactical = { phase: 'ready', ticksLeft: 0, totalTicks: 0 };
    tank.phased = false;
    tank.phaseTrail = [];
    tank.dangerSense = false;
    tank.dashCd = 0;
    tank.dashTicks = 0;
    tank.doubleTimeTicks = 0;
    tank.doubleTimeCd = 0;
  }

  if (wepChanged) {
    tank.weapons[0] = { id: wCfg.id, ammo: wCfg.magSize, magSize: wCfg.magSize };
    tank.activeSlot = 0;
    tank.reloadTicks = 0;
    tank.reloadTotalTicks = 0;
    tank.swapTicks = 0;
    tank.swapTotalTicks = 0;
    tank.fireCdSec = 0;
    tank.fireCd = 0;
    tank.burstRemaining = 0;
    tank.firingTicks = 0;
    tank.firing = false;
    tank.recoilStep = 0;
    tank.recoilResetTicks = 0;
    tank.recoilOffsetDeg = 0;
    tank.bloomDeg = 0;
    tank.choke = 0;
    tank.ampChannel = null;
    tank.sentinelAmpTicks = 0;
    tank.spin = 0;
    tank.currentRpm = wCfg.rpm ?? 600;
    tank.ads = false;
    tank.adsProgress = 0;
  }

  tank.hp = tank.maxHp;
  tank.shield = tank.maxShield;
  tank.heal = null;
  tank.healProgress = 0;
  tank.supplies = { ...RULES.supplies };
  healIntent = null;
  healIntentTicks = 0;
  healObservedActive = false;
  syncAllLoadoutTriggers();
  updateHud();
}

function applyRangeRackSelection(heroId, weaponId) {
  let changed = false;
  if (heroId && HEROES[heroId] && app.rangePlayer.hero !== heroId) {
    app.rangePlayer.hero = heroId;
    changed = true;
  }
  if (weaponId && WEAPONS[weaponId] && app.rangePlayer.weapon !== weaponId) {
    app.rangePlayer.weapon = weaponId;
    changed = true;
  }
  if (!changed) return;
  swapRangeLoadoutInPlace();
}

function syncRangeSideRackUI() {
  if (!rangeRackHeroes || !rangeRackWeapons) return;
  for (const btn of rangeRackHeroes.querySelectorAll('button[data-hero]')) {
    const on = btn.dataset.hero === app.rangePlayer.hero;
    btn.classList.toggle('active', on);
    btn.setAttribute('aria-pressed', String(on));
  }
  for (const btn of rangeRackWeapons.querySelectorAll('button[data-weapon]')) {
    const on = btn.dataset.weapon === app.rangePlayer.weapon;
    btn.classList.toggle('active', on);
    btn.setAttribute('aria-pressed', String(on));
  }
}

function buildRangeSideRack() {
  if (!rangeRackHeroes || !rangeRackWeapons) return;
  rangeRackHeroes.innerHTML = HERO_LIST.map((h) => `
    <button type="button" class="rack-hero-btn" data-hero="${h.id}" aria-pressed="${app.rangePlayer.hero === h.id}" style="--hero-color:${h.color};--hero-deep:${h.palette?.[0] || '#1c2230'}">
      <img src="./preview-30/portraits/${h.id}.png" alt="${h.name}">
      <span>${h.name}</span>
    </button>
  `).join('');

  rangeRackWeapons.innerHTML = WEAPON_LIST.map((w) => `
    <button type="button" class="rack-wep-btn" data-weapon="${w.id}" aria-pressed="${app.rangePlayer.weapon === w.id}" style="--wep-color:${w.color || '#38bdf8'}">
      <img src="./assets/weapons/${w.id}.png" alt="${w.shortName || w.name}">
      <span>${w.shortName || w.name}</span>
    </button>
  `).join('');

  rangeSideRack?.addEventListener('click', (e) => {
    const btn = e.target.closest?.('button[data-hero], button[data-weapon]');
    if (!btn) return;
    btn.blur();
    applyRangeRackSelection(btn.dataset.hero, btn.dataset.weapon);
  });
  syncRangeSideRackUI();
}

function isPointInRangeRack(clientX, clientY) {
  if (!isRangeMode() || !rangeSideRack || rangeSideRack.hidden) return false;
  const r = rangeSideRack.getBoundingClientRect();
  return r.width > 0 && clientX >= r.left && clientX <= r.right && clientY >= r.top && clientY <= r.bottom;
}

function hitTestRangeRack(clientX, clientY) {
  if (!isPointInRangeRack(clientX, clientY)) return null;
  for (const btn of rangeSideRack.querySelectorAll('button[data-hero], button[data-weapon]')) {
    const b = btn.getBoundingClientRect();
    if (clientX >= b.left && clientX <= b.right && clientY >= b.top && clientY <= b.bottom) {
      return btn;
    }
  }
  return null;
}

function setRackVirtualHover(btn) {
  if (rackHoverBtn === btn) return;
  rackHoverBtn?.classList.remove('v-hover');
  rackHoverBtn = btn;
  rackHoverBtn?.classList.add('v-hover');
}

function updateVirtualCursorVisual() {
  if (!virtualCursorEl) return;
  const locked = document.pointerLockElement === canvas && isHumanActive();
  if (!locked || !pointer.active) {
    virtualCursorEl.hidden = true;
    pointer.overRack = false;
    setRackVirtualHover(null);
    return;
  }
  const wr = arenaWrap.getBoundingClientRect();
  const vx = clamp(pointer.clientX - wr.left, 0, wr.width);
  const vy = clamp(pointer.clientY - wr.top, 0, wr.height);
  virtualCursorEl.hidden = false;
  virtualCursorEl.style.transform = `translate3d(${vx.toFixed(1)}px, ${vy.toFixed(1)}px, 0)`;
  const inRack = isPointInRangeRack(pointer.clientX, pointer.clientY);
  pointer.overRack = inRack;
  setRackVirtualHover(inRack ? hitTestRangeRack(pointer.clientX, pointer.clientY) : null);
  virtualCursorEl.classList.toggle('over-rack', inRack);
  const humanIdx = getActiveHumanIndex();
  const ht = humanIdx !== null ? app.match?.tanks?.[humanIdx] : null;
  virtualCursorEl.classList.toggle('is-ads', !!ht?.ads);
}

function syncAllLoadoutTriggers() {
  syncHeroTrigger($('p0HeroBtn'), $('p0HeroImg'), $('p0HeroName'), app.rangePlayer.hero);
  syncWeaponTrigger($('p0WeaponBtn'), $('p0WeaponImg'), $('p0WeaponName'), app.rangePlayer.weapon);
  updateRangeWeaponStats();
  syncRangeSideRackUI();

  for (let i = 0; i < squadRows.length; i++) {
    const ui = squadRows[i];
    const slot = app.squads[i];
    syncHeroTrigger(ui.heroBtn, ui.heroImg, ui.heroName, slot.hero);
    syncWeaponTrigger(ui.wepBtn, ui.wepImg, ui.wepName, slot.weapon);
  }
}

function openLoadoutModal(slotIdx, kind = 'hero') {
  hideDetail();
  app.modalSlot = slotIdx;
  app.modalKind = kind;
  if (!app.modalOpen) {
    app.modalOpen = true;
    app.modalDirty = false;
    app.pausedBeforeModal = app.paused;
    app.paused = true;
    held.clear();
    pointer.down = false;
    pointer.adsDown = false;
    adsToggled = false;
    exitCanvasPointerLock();
    syncPauseUI();
  }
  loadoutModal.hidden = false;
  renderLoadoutModal();
  if (slotIdx >= 0) {
    loadoutSquadBoard.children[slotIdx].querySelector('[data-' + kind + '][aria-pressed="true"]').focus();
    hideDetail();
  }
}

function closeLoadoutModal() {
  hideDetail();
  if (!app.modalOpen) return;
  const shouldRestartArena = app.modalDirty && !isRangeMode();
  app.modalOpen = false;
  app.modalDirty = false;
  loadoutModal.hidden = true;
  if (shouldRestartArena) {
    resetArenaScores();
    app.paused = false;
    syncPauseUI();
    startNewMatch();
  } else {
    app.paused = app.pausedBeforeModal;
    syncPauseUI();
  }
}

function randomizeArenaSquads() {
  const shuffle = (arr) => {
    const a = [...arr];
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  };
  const blueHeroes = shuffle(HERO_LIST).slice(0, 3);
  const redHeroes = shuffle(HERO_LIST).slice(0, 3);
  const pickWeapon = () => WEAPON_LIST[Math.floor(Math.random() * WEAPON_LIST.length)].id;

  for (let i = 0; i < 3; i++) {
    app.squads[i].hero = blueHeroes[i].id;
    app.squads[i].weapon = pickWeapon();
    app.squads[i + 3].hero = redHeroes[i].id;
    app.squads[i + 3].weapon = pickWeapon();
  }
  app.modalDirty = true;
  syncAllLoadoutTriggers();
  renderLoadoutModal();
}

const detailSeconds = ticks => `${+(ticks * RULES.dt).toFixed(3)} s`;
const detailKey = id => `<kbd data-key="${id}"></kbd>`;

function heroDetails(h) {
  const p = h.params;
  const sec = detailSeconds;
  let passive, tactical;
  switch (h.id) {
    case 'wraith':
      passive = `敌人瞄准你时预警。偏离敌方准星不超过 ±${p.dangerSenseConeDeg}°，且视线未被墙或烟雾阻挡时触发。`;
      tactical = `进入相位 ${sec(h.activeTicks)}，地面移速 ×${p.speedMult}。免疫子弹与圈伤，解除束缚，可穿过其他坦克。相位中不能开火、打药或操作门窗，后摇结束后才能开火。`;
      break;
    case 'ash':
      passive = `${detailKey('jump')} 取代跳跃，沿移动方向突进，未移动时朝车头突进。速度 ${p.dashSpeed} px/s，持续 ${sec(p.dashTicks)}，直行约 ${Math.round(p.dashSpeed * p.dashTicks * RULES.dt)} px，冷却 ${sec(p.dashCdTicks)}。冲刺会结束滑铲。`;
      tactical = `以 ${p.snareSpeed} px/s 掷出，最远 540 px。掠过车身外 16 px 内可直接束缚。撞墙或到达射程后布防 ${sec(p.snareArmTicks)}，捕捉半径 ${p.snareRadius} px 内最近的一名敌人。目标被限制在该半径内 ${sec(p.snareDurationTicks)}，相位可解除。`;
      break;
    case 'gibraltar':
      passive = `仅在右键开镜时展开正面 ${p.gunShieldArcDeg}° 枪盾，优先吸收 ${p.gunShieldHp} 点伤害，溢出伤害正常结算。枪盾最后受击 ${sec(p.gunShieldRegenTicks)} 后回满。收镜、换弹、打药或相位时收起。`;
      tactical = `在脚下部署半径 ${p.domeRadius} px 的固定穹顶，持续 ${sec(p.domeDurationTicks)}。穹顶边界双向挡住敌我子弹，双方可进出，内部仍可相互射击。`;
      break;
    case 'bangalore':
      passive = `中弹或敌弹从车身外 32 px 内掠过时，地面移速 ×${p.doubleTimeMult}，持续 ${sec(p.doubleTimeTicks)}，触发后冷却 ${sec(p.doubleTimeCdTicks)}。`;
      tactical = `以 ${p.smokeSpeed} px/s 发射，最远 420 px。撞墙或到达射程后释放半径 ${p.smokeRadius} px 的烟雾，持续 ${sec(p.smokeDurationTicks)}。烟内视距仅 48 px，无法阻挡子弹或声呐扫描。`;
      break;
    case 'bloodhound':
      passive = `地面移动每 42 px 留下一处足迹，跳跃腾空时不留。足迹保留 ${sec(p.footprintMaxAgeTicks)}，迷雾中显示队内猎犬周围 400 px 内的敌方足迹，AI 观测半径 380 px。`;
      tactical = `前摇结束时扫描一次，标记前方 ${p.scanConeDeg}°、${p.scanRange} px 内的所有敌人。声呐穿透墙壁和烟雾，为全队揭示命中目标 ${sec(p.revealTicks)}。扫描后才进入扇区的目标不会被标记。`;
      break;
    case 'rampart':
      passive = `${h.passiveDesc}。加成来自下方部署的掩体，没有额外常驻属性加成。`;
      tactical = `在前方 ${p.placeDist} px 处部署宽 ${p.wallWidth} px、耐久 ${p.wallHp} 的掩体，持续 ${sec(p.wallDurationTicks)}。拦截敌方子弹，友方子弹穿过后伤害 ×${p.ampDamageMult}，每颗仅增幅一次。最多同时保留 2 面，新墙替换最早的一面。`;
      break;
  }
  const {move, vitals} = RULES;
  const sound = { wraith: 260, ash: 320, gibraltar: 380, bangalore: 360, bloodhound: 520, rampart: 300 };
  return `
    <dl class="detail-values">
      <div><dt>生命 / 护甲</dt><dd>${vitals.maxHp} / ${vitals.maxShield}</dd></div>
      <div><dt>步行 / 奔跑</dt><dd>${move.walkSpeed} / ${move.sprintSpeed} px/s</dd></div>
      <div><dt>视野</dt><dd>${RULES.vision.fovDeg}°</dd></div>
    </dl>
    <h4>被动 · ${h.passiveName}</h4><p>${passive}</p>
    <h4>${detailKey('tactical')} ${h.tacticalName}<span>冷却 CD ${sec(h.cooldownTicks)}</span></h4>
    <p>${tactical}</p>
    <dl class="detail-values">
      <div><dt>前摇</dt><dd>${sec(h.windupTicks)}</dd></div>
      <div><dt>施放动作</dt><dd>${sec(h.activeTicks)}</dd></div>
      <div><dt>后摇</dt><dd>${sec(h.recoveryTicks)}</dd></div>
    </dl>
    <p class="detail-note">技能声响范围 ${sound[h.id]} px。启动时中断打药，前摇期间无法开火，后摇结束后开始冷却。</p>`;
}

function weaponDetails(w) {
  const sec = detailSeconds;
  const {move, vision} = RULES;
  const pct = mult => Math.round(mult * 100) + '%';
  const isBurst = (w.burstCount ?? 1) > 1;
  const rpm = w.rpmMin ? `${w.rpmMin}→${w.rpmMax}` : isBurst ? `${w.burstCount}连发 · ${w.rpm}` : w.rpm;
  const damage = w.pellets > 1 ? `${w.pellets}×${w.damage} = ${w.pellets * w.damage}`
    : isBurst ? `${w.damage}×${w.burstCount} = ${w.damage * w.burstCount}`
    : w.ampedDamage ? `${w.damage}→${w.ampedDamage}` : w.damage;
  const hasFalloff = Number.isFinite(w.falloffStart) && Number.isFinite(w.range) && (w.falloffMinMult ?? 1) < 1;
  const minDamage = n => Math.round(n * w.falloffMinMult * 10) / 10;
  const floor = w.ampedDamage ? `${minDamage(w.damage)} / ${minDamage(w.ampedDamage)}` : minDamage(w.damage);
  const shotInterval = rate => +(60000 / rate).toFixed(1);
  const interval = isBurst
    ? `${+(w.burstIntervalTicks * RULES.dt * 1000).toFixed(1)} ms 组内 / ${+(w.burstDelayTicks * RULES.dt * 1000).toFixed(1)} ms 组间`
    : w.rpmMin ? `${shotInterval(w.rpmMin)}→${shotInterval(w.rpmMax)} ms` : `${shotInterval(w.rpm)} ms`;
  const rangeStr = Number.isFinite(w.range) ? `${w.range} px` : '无限';
  const falloffNote = hasFalloff
    ? `飞行 ${w.falloffStart} px 后线性衰减，射程末端保留 ${pct(w.falloffMinMult)} 伤害，每颗 ${floor} 点${w.ampedDamage ? '（普通 / 增幅）' : ''}。`
    : w.pellets > 1
      ? '无距离伤害衰减，由 9 颗弹丸散布角随距离自然衰减。'
      : '无距离伤害衰减。';
  const adsMult = w.adsMoveMult ?? w.fireMoveMult ?? 1;
  const speed = +(move.walkSpeed * adsMult).toFixed(2);
  const hipBase = w.hipBaseSpreadDeg ?? w.baseSpreadDeg ?? 0;
  const adsBase = w.adsBaseSpreadDeg ?? w.baseSpreadDeg ?? 0;
  const hipBloom = w.hipBloomPerShotDeg ?? 0;
  const adsBloom = w.adsBloomPerShotDeg ?? 0;
  const hipMax = w.hipMaxBloomDeg ?? 0;
  const adsMax = w.adsMaxBloomDeg ?? 0;
  const pat = w.recoilPatternDeg;
  const adsIn = w.adsInTicks ?? 5;
  const adsOut = w.adsOutTicks ?? 3;
  let special = '';
  if (isBurst) {
    const cycleTicks = w.burstIntervalTicks * (w.burstCount - 1) + w.burstDelayTicks;
    special = `点按一次自动打出 ${w.burstCount} 发（组内间隔 ${w.burstIntervalTicks} 步 / ${sec(w.burstIntervalTicks)}），组间停顿 ${w.burstDelayTicks} 步 / ${sec(w.burstDelayTicks)}，整轮 ${cycleTicks} 步（${sec(cycleTicks)}）。按住可自动续轮，打药、换弹、相位或空仓会中断。`;
  } else if (w.id === 'peacekeeper') {
    special = `右键开镜（进度 ≥ 85%）且有弹就绪时，可在 ${w.chokeChargeSec} s 内收束，半角 ±${w.spreadHalfDeg}° → ±${w.chokeMinHalfDeg}°。收镜、换弹、打药或相位中，满收束在 ${w.chokeDecaySec} s 内消退。开枪或换弹立即清空。腰射保持 100% 步速与固定 9 弹丸扇面。`;
  } else if (w.id === 'sentinel') {
    special = `${detailKey('chargeWeapon')} 引导 ${sec(w.ampChargeTicks)}，完成消耗 ${w.ampCellCost} 小电${w.ampReloadsMag ? '并补满弹匣' : ''}，伤害升至 ${w.ampedDamage}。持续 ${sec(w.ampDurationTicks)}，每发额外扣 ${sec(w.ampDrainPerShotTicks)}。空仓也能充能，可打断换弹。充能时移速为步行的 ${pct(move.healMult)}，开火、换弹、治疗、施放技能或按 ${detailKey('cancelHeal')} 取消。`;
  } else if (w.id === 'devotion') {
    special = `有弹且可射击时，按住开火 ${w.spinUpSec} s 线性升至 ${w.rpmMax} RPM。松开或无法射击时降速，从满速回落到 ${w.rpmMin} RPM 需 ${w.spinDownSec} s。`;
  }
  const spreadDesc = w.pellets > 1
    ? `腰射固定 9 弹丸 ±${w.spreadHalfDeg}° 扇面（单丸抖动 ±${hipBase}°）；右键开镜后抖动收窄至 ±${adsBase}° 并可充能收束至 ±${w.chokeMinHalfDeg}°。`
    : `腰射随机散布 ±${hipBase}°${hipBloom ? `（每发 +${hipBloom}°，上限 ±${+(hipBase + hipMax).toFixed(2)}°，引擎随机不可控）` : '（纯随机不可控）'}；开镜散布 ±${adsBase}°${adsBloom ? `（每发 +${adsBloom}°，上限 ±${+(adsBase + adsMax).toFixed(2)}°，松开每秒恢复 ${w.bloomDecayDegPerSec}°）` : '（无连射扩散）'}。`;
  return `
    <dl class="detail-values">
      <div><dt>${w.pellets > 1 ? '弹丸 × 伤害' : isBurst ? '单轮伤害' : w.ampedDamage ? '伤害 / 增幅' : '单发伤害'}</dt><dd>${damage}</dd></div>
      <div><dt>射速</dt><dd>${rpm} RPM</dd></div>
      <div><dt>弹匣</dt><dd>${w.magSize} 发</dd></div>
    </dl>
    ${special ? `<h4>${WEAPON_PERKS[w.id].perk}</h4><p>${special}</p>` : ''}
    <h4>弹道与衰减</h4>
    <dl class="detail-pairs">
      <dt>射程</dt><dd>${rangeStr}</dd>
      <dt>弹速</dt><dd>${w.bulletSpeed} px/s</dd>
      <dt>射击间隔</dt><dd>${interval}</dd>
      <dt>枪声范围</dt><dd>${vision.soundFireRange} px</dd>
    </dl>
    <p>${falloffNote}</p>
    <h4>操控与装填</h4>
    <dl class="detail-pairs">
      <dt>换弹</dt><dd>${sec(w.reloadTicks)}</dd>
      <dt>空仓换弹</dt><dd>${sec(w.emptyReloadTicks)}</dd>
      <dt>腰射 / 开镜移速</dt><dd>${move.walkSpeed} / ${speed} px/s (${pct(adsMult)})</dd>
      <dt>开镜 / 收镜</dt><dd>${sec(adsIn)} / ${sec(adsOut)}</dd>
    </dl>
    <p>腰射开火保持 100% 步行移速（无法奔跑），右键开镜按枪类衰减移速。开火/开镜转速 ${move.maxTurnRadPerSec}→${move.fireTurnRadPerSec} rad/s，后退再 ×${move.backMult}。切枪 ${sec(w.swapTicks)}（单枪模式禁用）。</p>
    <h4>双散布与后坐力</h4>
    <p>${spreadDesc}</p>
    ${pat.length > 1 ? `<p>横向后坐每 ${pat.length} 发循环，连续 ${sec(6)} 未出弹后重置，按 20°/s 回正。</p>
      <p class="detail-pattern">每发偏角（°，负左正右）<br>${pat.join('　')}</p>` : ''}`;
}

let detailAnchor;
let touchHold;
let detailClose;
let heldDetail;

function hideDetail() {
  clearTimeout(detailClose);
  clearTimeout(touchHold);
  detailAnchor?.removeAttribute('aria-describedby');
  detailAnchor = null;
  itemDetails.hidden = true;
}

function showDetail(button, touch = false) {
  if (button === detailAnchor) return;
  hideDetail();
  const hero = HEROES[button.dataset.hero];
  const item = hero || WEAPONS[button.dataset.weapon];
  const rect = button.getBoundingClientRect();
  const image = hero ? `./preview-30/portraits/${item.id}.png` : `./assets/weapons/${item.id}.png`;
  const label = hero ? `${HERO_ROLES[item.id]} · ${item.title}` : `${item.role} · ${WEAPON_PERKS[item.id].perk}`;
  detailAnchor = button;
  itemDetails.style.setProperty('--accent', item.color);
  itemDetails.dataset.item = item.id;
  itemDetails.innerHTML = `
    <div class="detail-head">
      <img class="${hero ? 'detail-portrait' : 'detail-gun'}" src="${image}" alt="">
      <div><h3 class="detail-title">${item.name}</h3><span>${label}</span></div>
    </div>
    ${hero ? heroDetails(item) : weaponDetails(item)}`;
  for (const key of itemDetails.querySelectorAll('kbd')) {
    key.textContent = formatKeyCode(keybinds[key.dataset.key]);
  }
  button.setAttribute('aria-describedby', itemDetails.id);
  itemDetails.classList.toggle('touch-detail', touch);
  itemDetails.style.maxHeight = '';
  itemDetails.hidden = false;
  itemDetails.scrollTop = 0;

  const pad = 10;
  const width = itemDetails.offsetWidth;
  const right = innerWidth - rect.right;
  const below = innerHeight - rect.bottom;
  let x, y;
  if (Math.max(right, rect.left) >= width + pad * 2) {
    const gap = itemDetails.scrollHeight > itemDetails.clientHeight ? 0 : pad;
    x = right >= rect.left ? rect.right + gap : rect.left - gap - width;
    y = rect.top + (rect.height - itemDetails.offsetHeight) / 2;
  } else {
    x = rect.left + (rect.width - width) / 2;
    itemDetails.style.maxHeight = `${Math.max(rect.top, below) - pad * 2}px`;
    // A scrollable card must touch its trigger, or another option can steal hover in the gap.
    const gap = itemDetails.scrollHeight > itemDetails.clientHeight ? 0 : pad;
    y = below >= rect.top ? rect.bottom + gap : rect.top - gap - itemDetails.offsetHeight;
  }
  itemDetails.classList.toggle('detail-scroll', itemDetails.scrollHeight > itemDetails.clientHeight);
  itemDetails.style.left = `${clamp(x, pad, innerWidth - width - pad)}px`;
  itemDetails.style.top = `${clamp(y, pad, innerHeight - itemDetails.offsetHeight - pad)}px`;
}

// The window input filter runs before controls receive their own pointer events.
const detailSelector = 'button[data-hero], button[data-weapon]';
function handleDetailPointer(e) {
  if (document.pointerLockElement === canvas) {
    hideDetail();
    return;
  }
  const button = e.target.closest?.(detailSelector);
  if (e.pointerType === 'touch') {
    if (e.type === 'pointerdown' && !itemDetails.contains(e.target)) {
      hideDetail();
      heldDetail = null;
      if (button) touchHold = setTimeout(() => {
        heldDetail = button;
        showDetail(button, true);
      }, 420);
    }
    if (e.type === 'pointerup' || e.type === 'pointercancel') clearTimeout(touchHold);
    return;
  }
  if (e.type === 'pointerover') {
    clearTimeout(detailClose);
    if (button) showDetail(button);
    else if (detailAnchor && !itemDetails.contains(e.target)) {
      if (itemDetails.classList.contains('detail-scroll')) detailClose = setTimeout(hideDetail, 180);
      else hideDetail();
    }
  } else if (e.type === 'pointerout' && !e.relatedTarget) {
    hideDetail();
  }
}

function renderRankBars() {
  document.querySelectorAll('.team-rank-bar').forEach((bar, team) => {
    const activeId = app.teamRanks[team];
    const teamName = team === 0 ? '蓝队' : '红队';
    bar.innerHTML = `<span class="rank-team-tag">${teamName}</span>` +
      Object.entries(ranks).map(([id, rank]) => `
        <button type="button" class="rank-btn" data-team="${team}" data-rank="${id}" aria-pressed="${activeId === id}" aria-label="${teamName}${rank.meta.name}">
          <img src="./assets/ranks/${id}.png" alt=""><span>${rank.meta.name}</span>
        </button>`).join('');
  });
}

function renderArenaBoard() {
  renderRankBars();
  loadoutSquadBoard.innerHTML = app.squads.map((slot, i) => {
    const label = `${slot.team === 0 ? '蓝队' : '红队'} ${i % 3 + 1}`;
    const human = app.arenaHumanIndex === i;
    const rankId = app.teamRanks[slot.team];
    const rankName = ranks[rankId].meta.name;
    return `
      <section class="arena-slot" data-slot="${i}" aria-label="${label} 号">
        <div class="draft-card-head">${label}
          <button type="button" class="roster-ctrl-btn${human ? ' human' : ''}" aria-pressed="${human}" aria-label="${label} 号切换手操" title="${human ? '当前手操 · 点击切回 AI' : `${rankName} AI · 点击切换手操`}">${human ? '手操' : `<img class="ctrl-rank-icon" src="./assets/ranks/${rankId}.png" alt="${rankName}">`}</button>
        </div>
        <div class="slot-heroes">
          ${HERO_LIST.map(h => `
            <button type="button" data-hero="${h.id}" aria-pressed="${slot.hero === h.id}" aria-label="${label} 号英雄 ${h.name}" style="--accent:${h.color};--deep:${h.palette[0]}">
              <img src="./preview-30/portraits/${h.id}.png" alt="${h.name}">
            </button>`).join('')}
        </div>
        <div class="slot-weapons">
          ${WEAPON_LIST.map(w => `
            <button type="button" data-weapon="${w.id}" aria-pressed="${slot.weapon === w.id}" aria-label="${label} 号武器 ${w.name}">
              <img src="./assets/weapons/${w.id}.png" alt=""><span>${w.name}</span>
            </button>`).join('')}
        </div>
      </section>`;
  }).join('');
  hideDetail();
}

function renderLoadoutModal() {
  const inArena = app.modalSlot >= 0;

  $('loadoutModalTitle').innerHTML = inArena ? 'APEX <b>3v3 阵容配置</b>' : 'APEX <b>靶场配置</b>';
  loadoutModal.classList.toggle('is-3v3', inArena);
  loadoutRandomBtn.hidden = !inArena;
  loadoutSquadBoard.hidden = !inArena;
  loadoutLegendGrid.parentElement.hidden = inArena;
  loadoutWeaponGrid.parentElement.hidden = inArena;
  hideDetail();
  if (inArena) return renderArenaBoard();

  const activeCfg = app.rangePlayer;
  // 6 Slanted Parallelogram Legend Cards
  loadoutLegendGrid.innerHTML = '';
  for (const h of HERO_LIST) {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = `legend-card${activeCfg.hero === h.id ? ' active' : ''}`;
    card.dataset.hero = h.id;
    card.style.setProperty('--hero-color', h.color);
    card.style.setProperty('--hero-deep', h.palette?.[0] || '#221c33');
    const role = HERO_ROLES[h.id] || '传奇';
    card.innerHTML = `
      <div class="legend-card-art">
        <span class="legend-role">${role}</span>
        <img class="legend-portrait" src="./preview-30/portraits/${h.id}.png" alt="${h.name}">
      </div>
      <div class="legend-name"><span>${h.name}</span></div>
    `;
    card.addEventListener('click', () => {
      if (activeCfg.hero === h.id) return;
      activeCfg.hero = h.id;
      syncAllLoadoutTriggers();
      renderLoadoutModal();
      startNewMatch();
    });
    loadoutLegendGrid.appendChild(card);
  }

  // 5 Slanted Weapon Cards
  loadoutWeaponGrid.innerHTML = '';
  for (const w of WEAPON_LIST) {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = `weapon-card${activeCfg.weapon === w.id ? ' active' : ''}`;
    card.dataset.weapon = w.id;
    card.style.setProperty('--wep-color', w.color || '#38bdf8');
    const dmgTxt = (w.pellets ?? 1) > 1 ? `${w.pellets}×${w.damage}伤`
      : (w.burstCount ?? 1) > 1 ? `${w.damage}×${w.burstCount}伤`
      : `${w.damage}伤`;
    const rpmTxt = w.rpmMin && w.rpmMax ? `${w.rpmMin}-${w.rpmMax}RPM`
      : (w.burstCount ?? 1) > 1 ? `${w.burstCount}连发·${w.rpm}RPM`
      : `${w.rpm}RPM`;
    const perkTxt = WEAPON_PERKS[w.id]?.perk || '';
    card.innerHTML = `
      <div class="weapon-card-inner">
        <div class="weapon-art">
          <img class="weapon-icon" src="./assets/weapons/${w.id}.png" alt="${w.shortName || w.name}">
        </div>
        <div class="weapon-card-head">
          <span class="weapon-name">${w.shortName || w.name}</span>
          <span class="weapon-perk">${perkTxt}</span>
        </div>
        <div class="weapon-stats">${dmgTxt} · ${rpmTxt} · ${w.magSize}发</div>
      </div>
    `;
    card.addEventListener('click', () => {
      if (activeCfg.weapon === w.id) return;
      activeCfg.weapon = w.id;
      syncAllLoadoutTriggers();
      renderLoadoutModal();
      startNewMatch();
    });
    loadoutWeaponGrid.appendChild(card);
  }
}

// Keybind Drawer UI
function buildKeybindDrawer() {
  keybindList.innerHTML = '';
  for (const item of KEYBIND_SPEC) {
    const row = document.createElement('div');
    row.className = 'keybind-row';

    const label = document.createElement('span');
    label.textContent = item.label;

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'keybind-btn';
    btn.dataset.action = item.id;
    btn.textContent = formatKeyCode(keybinds[item.id]);
    btn.addEventListener('click', () => {
      listeningAction = listeningAction === item.id ? null : item.id;
      syncKeybindUI();
    });

    row.append(label, btn);
    keybindList.appendChild(row);
  }
  syncKeybindUI();
}

function syncKeybindUI() {
  for (const btn of keybindList.querySelectorAll('.keybind-btn')) {
    const id = btn.dataset.action;
    const isListening = listeningAction === id;
    btn.classList.toggle('listening', isListening);
    btn.textContent = isListening ? '请按键...' : formatKeyCode(keybinds[id]);
  }

  const upL = formatKeyCode(keybinds.up);
  const leftL = formatKeyCode(keybinds.left);
  const downL = formatKeyCode(keybinds.down);
  const rightL = formatKeyCode(keybinds.right);
  const moveStr =
    upL === 'W' && leftL === 'A' && downL === 'S' && rightL === 'D'
      ? 'WASD'
      : `${upL}/${leftL}/${downL}/${rightL}`;

  const adsL = formatKeyCode(keybinds.ads);
  const crouchL = formatKeyCode(keybinds.crouch);
  const jumpL = formatKeyCode(keybinds.jump);
  const tacL = formatKeyCode(keybinds.tactical);
  const reloadL = formatKeyCode(keybinds.reload);
  const cellL = formatKeyCode(keybinds.healCell);
  const batL = formatKeyCode(keybinds.healBattery);
  const medL = formatKeyCode(keybinds.healMedkit);
  const cancelL = formatKeyCode(keybinds.cancelHeal);

  setText($('hudTacKey'), tacL);
  setText($('hudDashKey'), jumpL);
  setText($('hudCellKey'), cellL);
  setText($('hudBatKey'), batL);
  setText($('hudMedKey'), medL);

  setText(
    keybar,
    `${moveStr} 自动奔跑 · 左键开枪 / 右键或${adsL}开镜 · ${crouchL} 滑铲 · ${jumpL} 跳跃/艾许冲刺 · ${tacL} 技能 · ${reloadL} 换弹 · ${cellL}/${batL}/${medL} 打药 · ${cancelL} 取消`
  );
  if (document.fullscreenElement) lockGameKeys();
}

// Build 6 compact 3v3 squad rows with clickable Apex triggers (zero <select> elements!)
function buildSquadRows() {
  blueSquadEl.innerHTML = '';
  redSquadEl.innerHTML = '';
  squadRows.length = 0;

  for (let i = 0; i < 6; i++) {
    const slot = app.squads[i];
    const row = document.createElement('div');
    row.className = 'squad-row';

    const ctrlBtn = document.createElement('button');
    ctrlBtn.type = 'button';
    ctrlBtn.className = 'ctrl-pill';
    ctrlBtn.textContent = 'AI';
    ctrlBtn.setAttribute('aria-pressed', 'false');
    ctrlBtn.title = '切换 AI / 手操（3v3 最多手操 1 辆）';
    ctrlBtn.addEventListener('click', (e) => {
      e.currentTarget.blur();
      app.arenaHumanIndex = app.arenaHumanIndex === i ? null : i;
      clearInputs();
      syncModeUI();
      updateHud();
      requestAnimationFrame(resizeCanvas);
    });

    const heroBtn = document.createElement('button');
    heroBtn.type = 'button';
    heroBtn.className = 'hero-trigger';
    heroBtn.setAttribute('aria-label', `${slot.team === 0 ? '蓝队' : '红队'} ${(i % 3) + 1} 号传奇`);
    const avatarWrap = document.createElement('span');
    avatarWrap.className = 'hero-trigger-avatar';
    const heroImg = document.createElement('img');
    heroImg.className = 'hero-trigger-img';
    avatarWrap.appendChild(heroImg);
    const heroName = document.createElement('span');
    heroName.className = 'hero-trigger-name';
    heroBtn.append(avatarWrap, heroName);
    heroBtn.addEventListener('click', (e) => {
      e.currentTarget.blur();
      openLoadoutModal(i);
    });

    const wepBtn = document.createElement('button');
    wepBtn.type = 'button';
    wepBtn.className = 'weapon-trigger';
    wepBtn.setAttribute('aria-label', `${slot.team === 0 ? '蓝队' : '红队'} ${(i % 3) + 1} 号武器`);
    const wepImg = document.createElement('img');
    wepImg.className = 'weapon-trigger-img';
    const wepName = document.createElement('span');
    wepName.className = 'weapon-trigger-name';
    wepBtn.append(wepImg, wepName);
    wepBtn.addEventListener('click', (e) => {
      e.currentTarget.blur();
      openLoadoutModal(i, 'weapon');
    });

    const vitals = document.createElement('div');
    vitals.className = 'squad-vitals';
    const shieldSegs = document.createElement('div');
    shieldSegs.className = 'shield-segs';
    shieldSegs.style.setProperty('--cells', '3');
    shieldSegs.innerHTML = '<span class="seg-bar"><i></i></span><span class="seg-bar"><i></i></span><span class="seg-bar"><i></i></span>';
    const hpTrack = document.createElement('div');
    hpTrack.className = 'hp-track';
    const hpBar = document.createElement('i');
    hpTrack.appendChild(hpBar);
    vitals.append(shieldSegs, hpTrack);

    const numEl = document.createElement('span');
    numEl.className = 'squad-num';
    numEl.textContent = '75+100';

    const badgeEl = document.createElement('span');
    badgeEl.className = 'ko-badge ready';
    badgeEl.textContent = '就绪';

    row.append(ctrlBtn, heroBtn, wepBtn, vitals, numEl, badgeEl);
    (slot.team === 0 ? blueSquadEl : redSquadEl).appendChild(row);
    squadRows.push({ row, ctrlBtn, heroBtn, heroImg, heroName, wepBtn, wepImg, wepName, vitals, shieldSegs, hpBar, numEl, badgeEl });
  }

  syncAllLoadoutTriggers();
}

function detectBrowserGestureGuide() {
  const ua = navigator.userAgent || '';
  const host = location.hostname || 'laptop.tail4d706e.ts.net';
  if (/Edg\//i.test(ua)) {
    return {
      browser: 'Edge',
      url: 'edge://settings/appearance',
      title: '检测到右键被 Edge 鼠标手势拦截',
      desc: `浏览器禁止网页直接跳设置页：复制地址在新标签打开 → 鼠标手势 → 配置鼠标手势 → 阻止列表添加 ${host}（也可直接按住 ${formatKeyCode(keybinds.ads)} 开镜）`,
    };
  }
  if (/Vivaldi\//i.test(ua)) {
    return {
      browser: 'Vivaldi',
      url: 'vivaldi://settings/mouse/',
      title: '检测到右键被 Vivaldi 鼠标手势拦截',
      desc: `复制地址在新标签打开 → 关闭鼠标手势或将 ${host} 加入例外（也可直接按住 ${formatKeyCode(keybinds.ads)} 开镜）`,
    };
  }
  if (/OPR\//i.test(ua)) {
    return {
      browser: 'Opera',
      url: 'opera://settings/userInterface',
      title: '检测到右键被 Opera 鼠标手势拦截',
      desc: `复制地址在新标签打开 → 关闭鼠标手势（也可直接按住 ${formatKeyCode(keybinds.ads)} 开镜）`,
    };
  }
  if (/Firefox\//i.test(ua)) {
    return {
      browser: 'Firefox',
      url: 'about:addons',
      title: '检测到右键被浏览器手势扩展拦截',
      desc: `复制地址在新标签打开 → 在手势扩展中将 ${host} 加入排除名单（也可直接按住 ${formatKeyCode(keybinds.ads)} 开镜）`,
    };
  }
  return {
    browser: 'Chrome',
    url: 'chrome://extensions',
    title: '检测到右键被浏览器手势或扩展拦截',
    desc: `复制地址在新标签打开 → 在手势扩展（或系统手势软件）中排除 ${host}（也可直接按住 ${formatKeyCode(keybinds.ads)} 开镜）`,
  };
}

async function copyTextSafe(text) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fallback below
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.cssText = 'position:fixed;left:-9999px;opacity:0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

function showGestureHint(force = false) {
  const el = $('gestureHint');
  if (!el) return;
  if (!force && (gestureHintDismissed || !el.hidden || !isHumanActive() || app.modalOpen)) return;
  const guide = detectBrowserGestureGuide();
  setText($('gestureTitle'), guide.title);
  setText($('gestureDesc'), guide.desc);
  setText($('btnCopySettingsUrl'), `复制 ${guide.browser} 设置地址`);
  setText($('btnCopyHost'), '复制本站域名');
  el.hidden = false;
  if (document.pointerLockElement === canvas) {
    exitCanvasPointerLock();
  }
}

function hideGestureHint(persist = false) {
  const el = $('gestureHint');
  if (el) el.hidden = true;
  if (persist) {
    gestureHintDismissed = true;
    try {
      localStorage.setItem(GESTURE_DISMISSED_KEY, '1');
    } catch {
      // ignore
    }
  }
}

function reportRightClickHijack(reason) {
  if (!isHumanActive() || app.modalOpen) return;
  if (adsMode === 'toggle' && reason !== 'lock-drop') return;
  rightTrack.active = false;
  showGestureHint(false);
}

function clearInputs() {
  latched.fire = false;
  latched.slide = false;
  latched.jump = false;
  latched.tactical = false;
  latched.reload = false;
  latched.interact = false;
  latched.melee = false;
  latched.chargeWeapon = false;
  latched.cancelCharge = false;
  slideToggled = false;
  slideObservedActive = false;
  slideTogglePendingTicks = 0;
  adsToggled = false;
  pointer.down = false;
  pointer.adsDown = false;
  healIntent = null;
  healIntentTicks = 0;
  healObservedActive = false;
}

function ensureCursorInArena() {
  const rect = canvas.getBoundingClientRect();
  const inCanvas =
    pointer.active &&
    pointer.clientX >= rect.left + 2 &&
    pointer.clientX <= rect.right - 2 &&
    pointer.clientY >= rect.top + 2 &&
    pointer.clientY <= rect.bottom - 2;
  if (inCanvas) return;
  const humanIdx = getActiveHumanIndex();
  const tank = humanIdx !== null ? app.match?.tanks?.[humanIdx] : null;
  if (tank && typeof renderer.worldToScreen === 'function') {
    const mapW = app.match.map?.width || 2400;
    const mapH = app.match.map?.height || 1440;
    const tx = clamp(tank.x + Math.cos(tank.angle || 0) * 260, 48, mapW - 48);
    const ty = clamp(tank.y + Math.sin(tank.angle || 0) * 260, 48, mapH - 48);
    const sc = renderer.worldToScreen(tx, ty);
    pointer.clientX = clamp(sc.clientX, rect.left + 4, rect.right - 4);
    pointer.clientY = clamp(sc.clientY, rect.top + 4, rect.bottom - 4);
  } else {
    pointer.clientX = rect.left + rect.width * 0.5;
    pointer.clientY = rect.top + rect.height * 0.5;
  }
  pointer.active = true;
}

function requestCanvasPointerLock() {
  if (!isHumanActive() || app.modalOpen || !drawer.hidden || !canvas.requestPointerLock) return null;
  if (document.pointerLockElement === canvas) return Promise.resolve();
  ensureCursorInArena();
  try {
    const p = canvas.requestPointerLock();
    if (p && typeof p.catch === 'function') {
      return p.catch((err) => {
        console.warn('Pointer lock rejected:', err?.name, err?.message);
        syncPointerLockUI();
  syncArenaRankBadges();
      });
    }
    return null;
  } catch (err) {
    console.warn('Pointer lock error:', err?.name, err?.message);
    syncPointerLockUI();
  syncArenaRankBadges();
    return null;
  }
}

function exitCanvasPointerLock() {
  if (document.pointerLockElement === canvas && document.exitPointerLock) {
    try {
      document.exitPointerLock();
    } catch {
      // ignore
    }
  }
}

function lockGameKeys() {
  if (!navigator.keyboard?.lock) return;
  const codes = Array.from(new Set([
    ...Object.values(keybinds),
    'KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyR',
    'ControlLeft', 'ControlRight', 'ShiftLeft', 'ShiftRight',
    'Space', 'Tab',
  ]));
  navigator.keyboard.lock(codes).catch(() => {});
}

function unlockGameKeys() {
  try {
    navigator.keyboard?.unlock?.();
  } catch {
    // ignore
  }
}

function syncPointerLockUI() {
  const locked = document.pointerLockElement === canvas;
  pointer.locked = locked;
  arenaWrap.classList.toggle('pointer-locked', locked);
  const badge = $('pointerLockBadge');
  if (badge) badge.hidden = !locked;
  updateVirtualCursorVisual();
  $('autoLockOn')?.setAttribute('aria-pressed', String(autoLockMouse));
  $('autoLockOff')?.setAttribute('aria-pressed', String(!autoLockMouse));
}

function syncFullscreenUI() {
  const isFs = !!document.fullscreenElement;
  const btn = $('btnFullscreen');
  if (!btn) return;
  btn.setAttribute('aria-pressed', String(isFs));
  const use = btn.querySelector('use');
  if (use) use.setAttribute('href', isFs ? '#i-fs-exit' : '#i-fs');
  const label = btn.querySelector('span');
  if (label) setText(label, isFs ? '退出全屏' : '全屏');
}

function resetArenaScores() {
  app.scores[0] = 0;
  app.scores[1] = 0;
  app.autoNextGap = 0;
  setText($('scoreBlue'), 0);
  setText($('scoreRed'), 0);
}

function syncArenaRankBadges() {
  const bId = app.teamRanks[0];
  const rId = app.teamRanks[1];
  const bName = ranks[bId]?.meta?.name || bId;
  const rName = ranks[rId]?.meta?.name || rId;
  const bImg = $('matchRankBlueImg');
  const rImg = $('matchRankRedImg');
  const bBtn = $('matchRankBlue');
  const rBtn = $('matchRankRed');
  if (bImg) {
    const src = `./assets/ranks/${bId}.png`;
    if (bImg.getAttribute('src') !== src) bImg.setAttribute('src', src);
    bImg.alt = bName;
  }
  if (rImg) {
    const src = `./assets/ranks/${rId}.png`;
    if (rImg.getAttribute('src') !== src) rImg.setAttribute('src', src);
    rImg.alt = rName;
  }
  if (bBtn) bBtn.title = `蓝队 · ${bName} AI（点击配置阵容）`;
  if (rBtn) rBtn.title = `红队 · ${rName} AI（点击配置阵容）`;
}

function startNewMatch() {
  audio.stopAllSounds();
  clearInputs();
  app.doneHandled = false;
  app.autoNextGap = 0;
  app.accumulator = 0;
  matchOver.hidden = true;
  renderer.resetEffects();

  const targetMapId = isRangeMode() ? 'range' : (app.arenaMapId || 'hammond');
  const activeMap = getMap(targetMapId) || MAPS[0];
  app.mapId = activeMap.id;
  setText($('mapBadge'), activeMap.name);

  let sidesSpec;
  if (isRangeMode()) {
    app.bots = [null];
    app.botMems = [{}];
    const heroName = HEROES[app.rangePlayer.hero]?.name || app.rangePlayer.hero;
    sidesSpec = [
      {
        team: 0,
        hero: app.rangePlayer.hero,
        weapons: [app.rangePlayer.weapon],
        name: `PLAYER · ${heroName}`,
      },
    ];
  } else {
    app.bots = app.squads.map((s) => ranks[app.teamRanks[s.team]]);
    app.botMems = app.squads.map(() => ({}));
    sidesSpec = app.squads.map((s) => ({
      team: s.team,
      hero: s.hero,
      weapons: [s.weapon],
      botId: app.teamRanks[s.team],
      name: HEROES[s.hero]?.name || s.hero,
    }));
  }

  app.match = createMatch({
    mapId: app.mapId,
    seed: app.seed++,
    flags: isRangeMode() ? { ...app.flags, infiniteTactical: app.rangeInfiniteQ } : { ...app.flags },
    rules: RULES,
    sides: sidesSpec,
  });

  syncModeUI();
  updateHud();
  requestAnimationFrame(resizeCanvas);
}

function syncModeUI() {
  const inRange = isRangeMode();
  const humanActive = isHumanActive();
  const pureAiArena = !inRange && !humanActive;

  $('modeRange').setAttribute('aria-pressed', String(inRange));
  $('modeArena').setAttribute('aria-pressed', String(!inRange));
  $('visionGod').setAttribute('aria-pressed', String(app.viewMode === 'god'));
  $('visionFog').setAttribute('aria-pressed', String(app.viewMode === 'p0'));

  const mapBadgeEl = $('mapBadge');
  const arenaMapPicker = $('arenaMapPicker');
  if (mapBadgeEl) mapBadgeEl.hidden = !inRange;
  if (arenaMapPicker) {
    arenaMapPicker.hidden = inRange;
    for (const btn of arenaMapPicker.querySelectorAll('button[data-map]')) {
      btn.setAttribute('aria-pressed', String(btn.dataset.map === app.arenaMapId));
    }
  }

  rangeStrip.hidden = !inRange;
  rangeWeaponStats.hidden = !inRange;
  if (rangeSideRack) rangeSideRack.hidden = !inRange;
  arenaStrip.hidden = inRange;
  arenaTransport.hidden = inRange;
  playHud.hidden = !humanActive;
  keybarWrap.hidden = !humanActive;
  $('btnPlayKey').hidden = !pureAiArena;
  canvas.style.cursor = humanActive ? 'crosshair' : 'default';
  if (!humanActive) {
    exitCanvasPointerLock();
  }
  syncPointerLockUI();
  syncArenaRankBadges();

  for (let i = 0; i < squadRows.length; i++) {
    const isH = !inRange && app.arenaHumanIndex === i;
    squadRows[i].row.classList.toggle('human', isH);
    squadRows[i].ctrlBtn.classList.toggle('human', isH);
    squadRows[i].ctrlBtn.setAttribute('aria-pressed', String(isH));
    const rankId = app.teamRanks[app.squads[i].team];
    const rankName = ranks[rankId].meta.name;
    const ctrlHtml = isH
      ? '手操'
      : `<img class="ctrl-rank-icon" src="./assets/ranks/${rankId}.png" alt=""><span>${rankName}</span>`;
    if (squadRows[i].ctrlBtn.dataset.html !== ctrlHtml) {
      squadRows[i].ctrlBtn.dataset.html = ctrlHtml;
      squadRows[i].ctrlBtn.innerHTML = ctrlHtml;
    }
  }
}

function syncPauseUI() {
  if (app.paused) {
    audio.stopAllSounds();
    latched.interact = latched.melee = false;
  }
  const use = $('btnPlay').querySelector('use');
  if (use) use.setAttribute('href', app.paused ? '#i-play' : '#i-pause');
  setText($('btnPlayText'), app.paused ? '开始' : '暂停');
}

function syncVolumeUI() {
  const muted = audio.isMuted() || volumePct <= 0;
  const effectivePct = muted ? 0 : volumePct;
  const use = $('btnMute').querySelector('use');
  if (use) use.setAttribute('href', muted ? '#i-mute' : '#i-sound');
  if (volSlider) {
    volSlider.value = String(volumePct);
    volSlider.style.setProperty('--vol', `${effectivePct}%`);
  }
  if (volCtrlEl) volCtrlEl.classList.toggle('muted', muted);
  setText(volPctEl, muted ? '静音' : `${volumePct}%`);
}

// Human Input -> Action Object (screen-direction WASD projected into forward/strafe, auto-sprint always on)
function buildHumanAction(tank) {
  const up = held.has(keybinds.up);
  const down = held.has(keybinds.down);
  const left = held.has(keybinds.left);
  const right = held.has(keybinds.right);
  const slideHeld = slideMode === 'toggle' ? slideToggled : (held.has(keybinds.crouch) || latched.slide);

  let wx = (right ? 1 : 0) - (left ? 1 : 0);
  let wy = (down ? 1 : 0) - (up ? 1 : 0);
  const len = Math.hypot(wx, wy);
  if (len > 1) {
    wx /= len;
    wy /= len;
  }
  const ca = Math.cos(tank.angle);
  const sa = Math.sin(tank.angle);
  const forward = clamp(wx * ca + wy * sa, -1, 1);
  const strafe = clamp(-wx * sa + wy * ca, -1, 1);

  const fire = !pointer.overRack && (pointer.down || latched.fire);
  const ads = adsMode === 'toggle' ? adsToggled : (pointer.adsDown || held.has(keybinds.ads));
  if (fire) {
    healIntent = null;
    healIntentTicks = 0;
    healObservedActive = false;
  }

  let turn = 0;
  if (pointer.active && !pointer.overRack) {
    const world = renderer.screenToWorld(pointer.clientX, pointer.clientY);
    if (world && Number.isFinite(world.x) && Number.isFinite(world.y)) {
      pointer.world = world;
      const dx = world.x - tank.x;
      const dy = world.y - tank.y;
      if (dx * dx + dy * dy > 4) {
        const targetAngle = Math.atan2(dy, dx);
        const diff = wrapAngle(targetAngle - tank.angle);
        // The simulation advances the firing and reload timers before turning.
        const firingTurn = tank.firingTicks > 1 || (tank.adsProgress ?? 0) >= 0.5 || (
          fire && !tank.phased && tank.tactical.phase !== 'windup' && !tank.heal && !tank.ampChannel &&
          tank.swapTicks <= 1 && tank.reloadTicks <= 1 &&
          (tank.reloadTicks === 1 || tank.weapons[tank.activeSlot].ammo > 0)
        );
        const turnRate = firingTurn ? RULES.move.fireTurnRadPerSec : RULES.move.maxTurnRadPerSec;
        // Brake toward the pointer. Over n steps the tank turns by (n*v - n*(n-1)*dv/2)*dt.
        const dv = RULES.move.angularAcceleration * RULES.dt;
        let speed = turnRate;
        for (let n = 1; (n - 1) * dv < speed; n++) {
          speed = Math.min(speed, Math.abs(diff) / (n * RULES.dt) + (n - 1) * dv / 2);
        }
        turn = Math.sign(diff) * speed / turnRate;
      }
    }
  }

  const action = {
    forward,
    strafe,
    turn,
    fire,
    ads,
    reload: latched.reload,
    interact: latched.interact,
    melee: latched.melee,
    weapon: null,
    crouch: slideHeld,
    slide: slideHeld,
    jump: latched.jump || held.has(keybinds.jump),
    tactical: latched.tactical,
    dash: false,
    chargeWeapon: latched.chargeWeapon,
    cancelCharge: latched.cancelCharge,
    heal: healIntent,
  };

  latched.fire = false;
  latched.slide = false;
  latched.jump = false;
  latched.tactical = false;
  latched.reload = false;
  latched.interact = false;
  latched.melee = false;
  latched.chargeWeapon = false;
  latched.cancelCharge = false;

  return action;
}

function reconcileHumanHealAfterStep(tank) {
  if (!healIntent) return;
  const activeHeal = getTankHeal(tank);
  if (activeHeal && activeHeal.kind === healIntent) {
    healObservedActive = true;
    healIntentTicks = 0;
    return;
  }
  if (healObservedActive) {
    healIntent = null;
    healObservedActive = false;
    healIntentTicks = 0;
    return;
  }
  healIntentTicks++;
  if (healIntentTicks >= 3) {
    healIntent = null;
    healIntentTicks = 0;
  }
}

function stepSimulation() {
  const state = app.match;
  if (!state || state.done) return;

  const humanIdx = getActiveHumanIndex();
  const actions = [];

  for (let i = 0; i < state.tanks.length; i++) {
    const tank = state.tanks[i];
    if (!tank || !tank.alive) {
      actions[i] = {};
      continue;
    }
    if (i === humanIdx) {
      actions[i] = buildHumanAction(tank);
    } else {
      const obs = observe(state, i);
      const bot = app.bots[i];
      try {
        actions[i] = bot ? withBarrierInput(obs.self, bot.decide(obs, app.botMems[i]), obs.tick) : {};
      } catch (err) {
        console.error(`Bot[${i}] error:`, err);
        actions[i] = {};
      }
    }
  }

  stepMatch(state, actions);

  if (humanIdx !== null && state.tanks[humanIdx]) {
    const ht = state.tanks[humanIdx];
    reconcileHumanHealAfterStep(ht);
    if (slideMode === 'toggle' && slideToggled) {
      if (ht.state === 'slide') {
        slideObservedActive = true;
        slideTogglePendingTicks = 0;
      } else if (slideObservedActive || ++slideTogglePendingTicks >= 3) {
        slideToggled = false;
        slideObservedActive = false;
        slideTogglePendingTicks = 0;
      }
    }
  }

  audio.playEvents(state.events || [], state, {
    humanIndex: humanIdx,
    speedMult: app.speedMult,
  });

  if (state.done && !app.doneHandled && !state.isRange) {
    app.doneHandled = true;
    handleMatchOver(state);
  }
}

function handleMatchOver(state) {
  audio.stopAllChannels();
  exitCanvasPointerLock();
  const tag = $('winnerTag');
  tag.classList.remove('blue', 'red', 'draw');

  if (state.winner === 0) {
    app.scores[0]++;
    setText(tag, '蓝队胜利');
    tag.classList.add('blue');
  } else if (state.winner === 1) {
    app.scores[1]++;
    setText(tag, '红队胜利');
    tag.classList.add('red');
  } else {
    setText(tag, '平局');
    tag.classList.add('draw');
  }

  setText($('scoreBlue'), app.scores[0]);
  setText($('scoreRed'), app.scores[1]);

  const stats = Array.isArray(state.stats) ? state.stats : state.stats?.sides || [];
  const s0 = stats[0] || {};
  const s1 = stats[1] || {};

  let ko0 = 0;
  let ko1 = 0;
  for (const t of state.tanks) {
    const team = t.team ?? t.side ?? 0;
    if (!t.alive) {
      if (team === 1) ko0++;
      else ko1++;
    }
  }

  setText($('statBlueDmg'), `伤害 ${Math.round(s0.damageDealt ?? s0.damage ?? 0)}`);
  setText($('statBlueHeal'), `拉药 ${s0.healsCompleted ?? s0.heals ?? 0}`);
  setText($('statBlueKo'), `击倒 ${s0.kills ?? ko0}`);

  setText($('statRedDmg'), `伤害 ${Math.round(s1.damageDealt ?? s1.damage ?? 0)}`);
  setText($('statRedHeal'), `拉药 ${s1.healsCompleted ?? s1.heals ?? 0}`);
  setText($('statRedKo'), `击倒 ${s1.kills ?? ko1}`);

  app.autoNextGap = 2.0;
  setText($('nextRoundNote'), '2 秒后自动开始下一局');
  matchOver.hidden = false;
}

function updateShieldSegs(container, shield, maxShield) {
  const cellSize = RULES.vitals.shieldCellSize || 25;
  const maxS = maxShield ?? RULES.vitals.maxShield ?? 50;
  const segCount = Math.max(1, Math.ceil(maxS / cellSize));

  if (container.children.length !== segCount) {
    container.innerHTML = '';
    for (let i = 0; i < segCount; i++) {
      const bar = document.createElement('span');
      bar.className = 'seg-bar';
      bar.appendChild(document.createElement('i'));
      container.appendChild(bar);
    }
    container.style.setProperty('--cells', String(segCount));
  }

  container.classList.toggle('white-armor', maxS <= 50);

  const bars = container.children;
  for (let i = 0; i < bars.length; i++) {
    const segFill = clamp((shield - i * cellSize) / cellSize, 0, 1) * 100;
    setWidth(bars[i].firstElementChild, segFill);
  }
}

function formatSec(ticks) {
  const sec = Math.max(0, Math.ceil(ticks * RULES.dt));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function updateRingBadge(state) {
  const badge = $('ringBadge');
  if (!state.flags?.ring || !state.ring || state.isRange) {
    badge.className = 'ring-badge off';
    setText(badge, '缩圈关');
    return;
  }
  const r = state.ring;
  if (r.state === 'final') {
    badge.className = 'ring-badge shrinking';
    setText(badge, '终圈');
    return;
  }
  const phaseNum = (r.phase ?? 0) + 1;
  const shrinking = r.state === 'shrink';
  const ticksLeft = r.ticksLeft ?? 0;
  const sec = Math.max(0, Math.ceil(ticksLeft * RULES.dt));
  badge.className = shrinking ? 'ring-badge shrinking' : 'ring-badge';
  setText(badge, shrinking ? `R${phaseNum} 缩圈 ${sec}s` : `R${phaseNum} · ${sec}s`);
}

function updateRangePlayerStrip(tank) {
  if (!tank) return;
  const maxHp = tank.maxHp ?? RULES.vitals.maxHp ?? 100;
  const maxShield = tank.maxShield ?? RULES.vitals.maxShield ?? 50;
  const shield = Math.max(0, tank.shield ?? 0);
  const hp = Math.max(0, tank.hp ?? 0);

  updateShieldSegs($('p0ShieldSegs'), shield, maxShield);
  const p0Hp = $('p0HpBar');
  setWidth(p0Hp, (hp / maxHp) * 100);
  p0Hp.classList.toggle('low', hp / maxHp <= 0.35);
  setText($('p0VitalsNum'), `${Math.ceil(shield)}+${Math.ceil(hp)}`);

  const rawSt = (tank.state || 'walk').toLowerCase();
  const st = (rawSt === 'walk' && tank.ads) ? 'ads' : rawSt;
  const stEl = $('p0State');
  if (stEl.dataset.state !== st) stEl.dataset.state = st;
  setText(stEl, st.toUpperCase());

  const tacKeyLabel = formatKeyCode(keybinds.tactical);
  const tac = getTankTactical(tank);
  const tacEl = $('p0Tac');
  if (tac.phase === 'ready') {
    tacEl.className = 'tac-pill ready';
    setText(tacEl, `${tacKeyLabel} 就绪`);
  } else if (tac.phase === 'active' || tac.phase === 'windup' || tac.phase === 'recovery') {
    tacEl.className = 'tac-pill active';
    setText(tacEl, `${tacKeyLabel} 激活`);
  } else {
    tacEl.className = 'tac-pill';
    const sec = (tac.ticksLeft * RULES.dt).toFixed(1);
    setText(tacEl, `${tacKeyLabel} ${sec}s`);
  }

  const sup = getSupplies(tank);
  const spans = $('p0Supplies').children;
  if (spans[0]) {
    setText(spans[0], `大电×${sup.battery}`);
    spans[0].classList.toggle('empty', sup.battery <= 0);
  }
  if (spans[1]) {
    setText(spans[1], `小电×${sup.cell}`);
    spans[1].classList.toggle('empty', sup.cell <= 0);
  }
  if (spans[2]) {
    setText(spans[2], `大血×${sup.medkit}`);
    spans[2].classList.toggle('empty', sup.medkit <= 0);
  }
}

function updateRangeStats(state) {
  const rs = state.rangeStats || { shots: 0, hits: 0, kills: 0, totalDamage: 0, lastTtkSec: null };
  const shots = rs.shots ?? 0;
  const hits = rs.hits ?? 0;
  const acc = shots > 0 ? ` · ${Math.round((hits / shots) * 100)}%` : '';
  setText($('rngHits'), `${hits}/${shots}${acc}`);
  setText($('rngKills'), rs.kills ?? 0);
  setText($('rngDmg'), Math.round(rs.totalDamage ?? 0));
  setText($('rngTtk'), rs.lastTtkSec != null ? `${Number(rs.lastTtkSec).toFixed(2)}s` : '--');
}

function updateSquadStrip(state) {
  const showAll = app.arenaHumanIndex === null && app.viewMode === 'god';
  const viewTeam = app.arenaHumanIndex === null ? 0 : state.tanks[app.arenaHumanIndex].team;

  for (let i = 0; i < squadRows.length; i++) {
    const ui = squadRows[i];
    const tank = state.tanks[i];
    if (!tank) continue;

    const alive = Boolean(tank.alive);
    const team = tank.team ?? tank.side ?? (i < 3 ? 0 : 1);

    ui.row.classList.toggle('ko', !alive);
    const hidden = !showAll && team !== viewTeam;
    ui.vitals.hidden = ui.numEl.hidden = hidden;
    ui.badgeEl.hidden = hidden && alive;
    if (!hidden) {
      const maxHp = tank.maxHp ?? RULES.vitals.maxHp ?? 100;
      const maxShield = tank.maxShield ?? RULES.vitals.maxShield ?? 50;
      const shield = alive ? Math.max(0, tank.shield ?? 0) : 0;
      const hp = alive ? Math.max(0, tank.hp ?? 0) : 0;

      updateShieldSegs(ui.shieldSegs, shield, maxShield);
      setWidth(ui.hpBar, (hp / maxHp) * 100);
      ui.hpBar.classList.toggle('low', alive && hp / maxHp <= 0.35);
      setText(ui.numEl, alive ? `${Math.ceil(shield)}+${Math.ceil(hp)}` : '0');
    }

    if (!alive) {
      ui.badgeEl.className = 'ko-badge dead';
      setText(ui.badgeEl, 'KO');
    } else if (!hidden) {
      const tac = getTankTactical(tank);
      if (tac.phase === 'ready') {
        ui.badgeEl.className = 'ko-badge ready';
        setText(ui.badgeEl, 'Q');
      } else if (tac.phase === 'active' || tac.phase === 'windup' || tac.phase === 'recovery') {
        ui.badgeEl.className = 'ko-badge active';
        setText(ui.badgeEl, '激活');
      } else {
        ui.badgeEl.className = 'ko-badge';
        setText(ui.badgeEl, `${Math.ceil(tac.ticksLeft * RULES.dt)}s`);
      }
    }
  }

  const remTicks = Math.max(0, (RULES.maxMatchTicks || 4500) - (state.tick || 0));
  setText($('matchClock'), formatSec(remTicks));
  updateRingBadge(state);
}

function updatePlayHud(tank) {
  if (!isHumanActive() || !tank) return;
  const alive = tank.alive !== false;
  const maxHp = tank.maxHp ?? RULES.vitals.maxHp ?? 100;
  const maxShield = tank.maxShield ?? RULES.vitals.maxShield ?? 50;
  const shield = alive ? Math.max(0, tank.shield ?? 0) : 0;
  const hp = alive ? Math.max(0, tank.hp ?? 0) : 0;

  updateShieldSegs($('hudShieldSegs'), shield, maxShield);
  const hudHp = $('hudHpBar');
  setWidth(hudHp, (hp / maxHp) * 100);
  hudHp.classList.toggle('low', alive && hp / maxHp <= 0.35);
  const ehpEl = $('hudEhp');
  ehpEl.classList.toggle('white-armor', maxShield <= 50);
  setText(ehpEl, alive ? Math.ceil(shield + hp) : 'KO');

  const speed = alive ? Math.round(Math.hypot(tank.vx || 0, tank.vy || 0)) : 0;
  setText($('hudSpeed'), `${speed} px/s`);

  const rawSt = alive ? (tank.state || 'walk').toLowerCase() : 'ko';
  const st = (rawSt === 'walk' && tank.ads) ? 'ads' : rawSt;
  const stEl = $('hudState');
  if (stEl.dataset.state !== st) stEl.dataset.state = st;
  setText(stEl, st.toUpperCase());

  const heroId = tank.heroId || tank.hero || app.rangePlayer.hero;
  const hero = HEROES[heroId] || HERO_LIST[0];
  const tac = getTankTactical(tank);
  const tacCard = $('hudTacCard');
  const tacFill = $('hudTacFill');

  setText($('hudTacName'), hero?.tacticalName || hero?.name || '技能');
  if (tac.phase === 'ready') {
    tacCard.className = 'ability-card ready';
    setText($('hudTacCd'), '就绪');
    tacFill.style.height = '100%';
  } else if (tac.phase === 'active' || tac.phase === 'windup' || tac.phase === 'recovery') {
    tacCard.className = 'ability-card active';
    const sec = (tac.ticksLeft * RULES.dt).toFixed(1);
    setText($('hudTacCd'), `${sec}s`);
    const frac = tac.totalTicks > 0 ? tac.ticksLeft / tac.totalTicks : 1;
    tacFill.style.height = `${clamp(frac * 100, 0, 100).toFixed(1)}%`;
  } else {
    tacCard.className = 'ability-card';
    const sec = (tac.ticksLeft * RULES.dt).toFixed(1);
    setText($('hudTacCd'), `${sec}s`);
    const cdTotal = hero?.cooldownTicks || tac.totalTicks || 270;
    const readyFrac = 1 - tac.ticksLeft / Math.max(cdTotal, 1);
    tacFill.style.height = `${clamp(readyFrac * 100, 0, 100).toFixed(1)}%`;
  }

  // Ash Dash card (bound to Jump key)
  const dashCard = $('hudDashCard');
  const isAsh = heroId === 'ash';
  dashCard.hidden = !isAsh;
  if (isAsh) {
    const dashCd = getTankDashCd(tank);
    const maxDash = HEROES.ash?.params?.dashCdTicks || 105;
    if (dashCd <= 0) {
      dashCard.className = 'ability-card dash-card ready';
      setText($('hudDashCd'), '就绪');
      $('hudDashFill').style.height = '100%';
    } else {
      dashCard.className = 'ability-card dash-card';
      setText($('hudDashCd'), `${(dashCd * RULES.dt).toFixed(1)}s`);
      $('hudDashFill').style.height = `${clamp((1 - dashCd / maxDash) * 100, 0, 100).toFixed(1)}%`;
    }
  }

  const reloadLeft = getTankReloadTicks(tank);
  const info = getTankWeaponInfo(tank, 0);
  setText($('hudWep0Name'), info.def.shortName || info.def.name);
  if (reloadLeft > 0) {
    setText($('hudWep0Ammo'), `换弹 ${(reloadLeft * RULES.dt).toFixed(1)}s`);
  } else {
    setText($('hudWep0Ammo'), `${info.ammo}/${info.mag}`);
  }

  // Dynamic Weapon-Mechanic Meter (Peacekeeper Choke / Sentinel Amp / Devotion Spin-Up)
  const sup = getSupplies(tank);
  const mechEl = $('hudWepMech');
  const mechLabel = $('hudWepMechLabel');
  const mechFill = $('hudWepMechFill');
  const dt = RULES.dt;

  if (info.id === 'peacekeeper') {
    mechEl.hidden = false;
    mechEl.dataset.mech = 'choke';
    const choke = clamp(tank.choke ?? 0, 0, 1);
    setText(mechLabel, `收束 ${Math.round(choke * 100)}%`);
    setWidth(mechFill, choke * 100);
  } else if (info.id === 'sentinel') {
    mechEl.hidden = false;
    const ch = tank.ampChannel;
    const chLeft = typeof ch === 'number' ? ch : (ch?.ticksLeft ?? ch?.remaining ?? 0);
    const chTotal = (typeof ch === 'object' && ch ? (ch.totalTicks ?? ch.total) : null) || info.def.ampChargeTicks || 75;
    const ampTicks = tank.sentinelAmpTicks ?? 0;
    const ampMax = tank.sentinelAmpMaxTicks || info.def.ampDurationTicks || 3600;

    if (ch && chLeft > 0) {
      mechEl.dataset.mech = 'amp-channel';
      setText(mechLabel, `充能 ${(chLeft * dt).toFixed(1)}s`);
      setWidth(mechFill, (1 - chLeft / Math.max(chTotal, 1)) * 100);
    } else if (ampTicks > 0) {
      mechEl.dataset.mech = 'amp-active';
      const ampSec = ampTicks * dt;
      setText(mechLabel, `增幅 ${ampSec >= 10 ? Math.ceil(ampSec) + 's' : ampSec.toFixed(1) + 's'}`);
      setWidth(mechFill, (ampTicks / Math.max(ampMax, 1)) * 100);
    } else {
      mechEl.dataset.mech = 'amp-idle';
      const keyL = formatKeyCode(keybinds.chargeWeapon);
      const cost = info.def.ampCellCost ?? 1;
      setText(mechLabel, sup.cell >= cost ? `[${keyL}] 充能` : `充能(缺小电)`);
      setWidth(mechFill, 0);
    }
  } else if (info.id === 'devotion') {
    mechEl.hidden = false;
    mechEl.dataset.mech = 'spin';
    const spin = clamp(tank.spin ?? 0, 0, 1);
    const rpmMin = info.def.rpmMin ?? 300;
    const rpmMax = info.def.rpmMax ?? 900;
    const curRpm = Math.round(tank.currentRpm ?? (rpmMin + (rpmMax - rpmMin) * spin));
    setText(mechLabel, `转速 ${curRpm}`);
    setWidth(mechFill, spin * 100);
  } else {
    mechEl.hidden = true;
  }

  const activeHeal = getTankHeal(tank);
  setText($('hudCellCnt'), sup.cell);
  setText($('hudBatCnt'), sup.battery);
  setText($('hudMedCnt'), sup.medkit);

  $('hudHealCell').classList.toggle('empty', sup.cell <= 0);
  $('hudHealBat').classList.toggle('empty', sup.battery <= 0);
  $('hudHealMed').classList.toggle('empty', sup.medkit <= 0);

  $('hudHealCell').classList.toggle('active', activeHeal?.kind === 'cell');
  $('hudHealBat').classList.toggle('active', activeHeal?.kind === 'battery');
  $('hudHealMed').classList.toggle('active', activeHeal?.kind === 'medkit');

  const prog = $('hudHealProg');
  if (activeHeal) {
    prog.hidden = false;
    const names = { cell: '小电', battery: '大电', medkit: '大血' };
    const pct = (1 - activeHeal.ticksLeft / Math.max(activeHeal.totalTicks, 1)) * 100;
    setText($('hudHealLabel'), `${names[activeHeal.kind] || activeHeal.kind} ${(activeHeal.ticksLeft * RULES.dt).toFixed(1)}s`);
    setWidth($('hudHealBar'), pct);
  } else {
    prog.hidden = true;
  }
}

function updateHud() {
  const state = app.match;
  if (!state) return;

  if (isRangeMode()) {
    updateRangePlayerStrip(state.tanks[0]);
    updateRangeStats(state);
    updatePlayHud(state.tanks[0]);
  } else {
    updateSquadStrip(state);
    const humanIdx = getActiveHumanIndex();
    if (humanIdx !== null && state.tanks[humanIdx]) {
      updatePlayHud(state.tanks[humanIdx]);
    }
  }
}

// Main Animation Loop
function frame(now) {
  if (!app.lastFrameMs) app.lastFrameMs = now;
  const dt = Math.min((now - app.lastFrameMs) / 1000, 0.1);
  app.lastFrameMs = now;

  if (!app.paused && !app.modalOpen && app.match) {
    if (!app.match.done) {
      const stepDt = RULES.dt;
      app.accumulator += dt * app.speedMult;
      let steps = 0;
      while (app.accumulator >= stepDt && steps < 6 && !app.match.done) {
        // The next step replaces the previous step's events before the frame renders.
        if (steps && app.match.events.length) renderer.captureDamage(app.match, app.viewMode, getActiveHumanIndex());
        stepSimulation();
        app.accumulator -= stepDt;
        steps++;
      }
      if (steps === 6 && app.accumulator > stepDt * 2) {
        app.accumulator = 0;
      }
    } else if (!isRangeMode() && app.autoNextGap > 0) {
      app.autoNextGap = Math.max(0, app.autoNextGap - dt * app.speedMult);
      if (app.autoNextGap <= 0) {
        startNewMatch();
      } else {
        setText($('nextRoundNote'), `${Math.ceil(app.autoNextGap)} 秒后自动开始下一局`);
      }
    }
  }

  if (app.match) {
    const humanIdx = getActiveHumanIndex();
    const humanActive = humanIdx !== null;
    if (pointer.active && humanActive) {
      const world = renderer.screenToWorld(pointer.clientX, pointer.clientY);
      if (world && Number.isFinite(world.x) && Number.isFinite(world.y)) {
        pointer.world = world;
      }
    }
    const barrierTarget = humanActive && !isRangeMode() && !app.match.done
      ? sim.nearbyBarrier(app.match, app.match.tanks[humanIdx]) : null;
    const leftInset = (isRangeMode() && rangeSideRack && !rangeSideRack.hidden && rangeSideRack.offsetWidth > 0)
      ? (rangeSideRack.offsetWidth + 14)
      : 0;
    renderer.render(app.match, {
      viewMode: app.viewMode,
      showFov: true,
      mouseWorld: humanActive && !pointer.overRack ? pointer.world : null,
      pointerLocked: humanActive && pointer.locked,
      leftInset,
      showNames: true,
      isHumanP0: humanActive,
      humanIndex: humanIdx,
      barrierTarget,
      interactKey: barrierTarget && formatKeyCode(keybinds.interact),
      meleeKey: barrierTarget && formatKeyCode(keybinds.melee),
    });
    updateVirtualCursorVisual();
    updateHud();
  }

  requestAnimationFrame(frame);
}

// Responsive Canvas Sizing
// Keep virtual cursor anchored across layout/fullscreen resizes (canvas buffer is sized exclusively inside renderer.render to avoid blank-frame flicker)
function resizeCanvas() {
  const prevWorld = pointer.locked && pointer.world ? { ...pointer.world } : null;
  if (prevWorld && typeof renderer.worldToScreen === 'function') {
    requestAnimationFrame(() => {
      if (!pointer.locked) return;
      const sc = renderer.worldToScreen(prevWorld.x, prevWorld.y);
      const r = canvas.getBoundingClientRect();
      pointer.clientX = clamp(sc.clientX, r.left + 2, r.right - 2);
      pointer.clientY = clamp(sc.clientY, r.top + 2, r.bottom - 2);
    });
  }
}

// Event Wiring
function wireEvents() {
  const unlockOnce = () => audio.unlock();
  window.addEventListener('pointerdown', unlockOnce, { capture: true, passive: true });
  window.addEventListener('keydown', unlockOnce, { capture: true, passive: true });

  // 2-Mode Toggle: 手操靶场 | 3v3 竞技场
  $('modeRange').addEventListener('click', (e) => {
    e.currentTarget.blur();
    if (app.mode === 'range') return;
    closeLoadoutModal();
    app.mode = 'range';
    app.viewMode = 'god';
    app.paused = false;
    syncPauseUI();
    startNewMatch();
  });

  $('modeArena').addEventListener('click', (e) => {
    e.currentTarget.blur();
    if (app.mode === 'arena') return;
    closeLoadoutModal();
    app.mode = 'arena';
    app.paused = false;
    syncPauseUI();
    startNewMatch();
  });

  $('arenaMapPicker')?.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-map]');
    if (!btn) return;
    btn.blur();
    const nextId = btn.dataset.map;
    if (!nextId || app.arenaMapId === nextId) return;
    app.arenaMapId = nextId;
    if (!isRangeMode()) {
      resetArenaScores();
      app.paused = false;
      syncPauseUI();
      startNewMatch();
    }
  });

  // Range Loadout Triggers (open Apex Slanted Legend & Weapon Modal)
  $('p0HeroBtn').addEventListener('click', (e) => {
    e.currentTarget.blur();
    openLoadoutModal(-1);
  });
  $('p0WeaponBtn').addEventListener('click', (e) => {
    e.currentTarget.blur();
    openLoadoutModal(-1);
  });

  // Loadout Modal actions & 3v3 Draft Trigger
  $('btnArenaDraft').addEventListener('click', (e) => {
    e.currentTarget.blur();
    openLoadoutModal(0);
  });
  $('matchRankBlue').addEventListener('click', (e) => {
    e.currentTarget.blur();
    openLoadoutModal(0);
  });
  $('matchRankRed').addEventListener('click', (e) => {
    e.currentTarget.blur();
    openLoadoutModal(0);
  });
  $('btnLoadoutRandom').addEventListener('click', () => randomizeArenaSquads());
  renderRankBars();
  document.querySelector('.arena-ranks').addEventListener('click', (e) => {
    const btn = e.target.closest('.rank-btn');
    if (!btn) return;
    const team = Number(btn.dataset.team);
    const id = btn.dataset.rank;
    const rank = ranks[id];
    if (!rank) return;
    app.teamRanks[team] = id;
    const lineup = rank.meta.lineup;
    for (let i = 0; i < 3; i++) {
      Object.assign(app.squads[team * 3 + i], lineup[i]);
    }
    app.modalDirty = true;
    syncAllLoadoutTriggers();
    renderArenaBoard();
  });
  loadoutSquadBoard.addEventListener('click', (e) => {
    const btn = e.target.closest('button');
    const index = Number(btn.closest('[data-slot]').dataset.slot);
    if (btn.classList.contains('roster-ctrl-btn')) {
      app.arenaHumanIndex = app.arenaHumanIndex === index ? null : index;
      clearInputs();
      syncModeUI();
      updateHud();
      renderArenaBoard();
      if (!e.detail) loadoutSquadBoard.children[index].querySelector('.roster-ctrl-btn').focus();
      requestAnimationFrame(resizeCanvas);
      return;
    }
    app.modalSlot = index;
    app.modalKind = btn.dataset.hero ? 'hero' : 'weapon';
    if (btn.getAttribute('aria-pressed') === 'true') return;
    const slot = app.squads[index];
    if (btn.dataset.hero) {
      const other = app.squads.findIndex(s => s.team === slot.team && s.hero === btn.dataset.hero);
      if (other !== -1) {
        app.squads[other].hero = slot.hero;
        const card = loadoutSquadBoard.children[other];
        card.querySelector('[data-hero][aria-pressed="true"]').setAttribute('aria-pressed', 'false');
        card.querySelector(`[data-hero="${slot.hero}"]`).setAttribute('aria-pressed', 'true');
      }
    }
    slot[app.modalKind] = btn.dataset[app.modalKind];
    btn.parentElement.querySelector('[aria-pressed="true"]').setAttribute('aria-pressed', 'false');
    btn.setAttribute('aria-pressed', 'true');
    app.modalDirty = true;
    syncAllLoadoutTriggers();
  });
  document.addEventListener('focusin', (e) => {
    if (e.target.matches(detailSelector) && e.target.matches(':focus-visible')) showDetail(e.target);
    else if (e.target !== detailAnchor) hideDetail();
  });
  document.addEventListener('focusout', (e) => {
    if (e.target === detailAnchor) hideDetail();
  });
  window.addEventListener('resize', hideDetail);
  loadoutModal.addEventListener('scroll', hideDetail, true);
  $('btnLoadoutDone').addEventListener('click', () => closeLoadoutModal());
  $('btnLoadoutClose').addEventListener('click', () => closeLoadoutModal());
  loadoutModal.addEventListener('click', (e) => {
    if (e.target === loadoutModal) closeLoadoutModal();
  });

  // Range infinite Q toggle & reset targets
  $('btnInfiniteQ')?.addEventListener('click', (e) => {
    e.currentTarget.blur();
    app.rangeInfiniteQ = !app.rangeInfiniteQ;
    $('btnInfiniteQ')?.setAttribute('aria-pressed', String(app.rangeInfiniteQ));
    if (app.match && app.match.isRange) {
      app.match.flags.infiniteTactical = app.rangeInfiniteQ;
      if (app.rangeInfiniteQ && app.match.tanks?.[0]?.tactical?.phase === 'cd') {
        const tac = app.match.tanks[0].tactical;
        tac.phase = 'ready';
        tac.ticksLeft = 0;
        tac.totalTicks = 0;
      }
      updateHud();
    }
  });

  $('btnResetTargets').addEventListener('click', (e) => {
    e.currentTarget.blur();
    if (app.match && typeof sim.resetTargets === 'function') {
      sim.resetTargets(app.match);
      updateHud();
    } else {
      startNewMatch();
    }
  });

  // Vision toggle
  $('visionGod').addEventListener('click', (e) => {
    e.currentTarget.blur();
    app.viewMode = 'god';
    syncModeUI();
  });
  $('visionFog').addEventListener('click', (e) => {
    e.currentTarget.blur();
    app.viewMode = 'p0';
    syncModeUI();
  });

  // Transport controls (bottom bar in 3v3 Arenas)
  $('btnPlay').addEventListener('click', (e) => {
    e.currentTarget.blur();
    app.paused = !app.paused;
    syncPauseUI();
  });

  $('btnReset').addEventListener('click', (e) => {
    e.currentTarget.blur();
    app.paused = false;
    syncPauseUI();
    startNewMatch();
  });

  $('btnSpeed').addEventListener('click', (e) => {
    e.currentTarget.blur();
    app.speedMult = app.speedMult === 1 ? 2 : 1;
    setText($('btnSpeed'), `${app.speedMult}×`);
  });

  // Top-right adjustable Volume control
  $('btnMute').addEventListener('click', (e) => {
    e.currentTarget.blur();
    audio.unlock();
    if (audio.isMuted() || volumePct <= 0) {
      if (volumePct <= 0) {
        volumePct = 70;
        saveVolume(volumePct);
      }
      if (typeof audio.setVolume === 'function') audio.setVolume(volumePct / 100);
      audio.setMuted(false);
    } else {
      audio.setMuted(true);
    }
    syncVolumeUI();
  });

  volSlider.addEventListener('input', (e) => {
    audio.unlock();
    volumePct = clamp(Math.round(Number(e.target.value)), 0, 100);
    saveVolume(volumePct);
    if (typeof audio.setVolume === 'function') audio.setVolume(volumePct / 100);
    if (volumePct > 0 && audio.isMuted()) {
      audio.setMuted(false);
    } else if (volumePct === 0) {
      audio.setMuted(true);
    }
    syncVolumeUI();
  });
  volSlider.addEventListener('change', (e) => e.currentTarget.blur());

  // Keybind Drawer toggle
  const setDrawerOpen = (open) => {
    drawer.hidden = !open;
    workspace.classList.toggle('drawer-open', open);
    $('btnDrawer').setAttribute('aria-pressed', String(open));
    if (open) {
      exitCanvasPointerLock();
    } else if (listeningAction) {
      listeningAction = null;
      syncKeybindUI();
    }
    requestAnimationFrame(resizeCanvas);
  };
  $('btnDrawer').addEventListener('click', (e) => {
    e.currentTarget.blur();
    setDrawerOpen(drawer.hidden);
  });
  $('btnCloseDrawer').addEventListener('click', () => setDrawerOpen(false));

  // Auto Pointer Lock setting & Fullscreen (+ Keyboard Lock) controls
  $('autoLockOn')?.addEventListener('click', () => {
    autoLockMouse = true;
    saveAutoLock(true);
    syncPointerLockUI();
  syncArenaRankBadges();
  });

  $('autoLockOff')?.addEventListener('click', () => {
    autoLockMouse = false;
    saveAutoLock(false);
    exitCanvasPointerLock();
    syncPointerLockUI();
  syncArenaRankBadges();
  });

  $('btnFullscreen')?.addEventListener('click', (e) => {
    e.currentTarget.blur();
    if (document.fullscreenElement) {
      exitCanvasPointerLock();
      document.exitFullscreen?.().catch(() => {});
    } else {
      setDrawerOpen(false);
      // Chromium consumes transient user activation on requestFullscreen(),
      // so requestPointerLock() MUST be invoked BEFORE requestFullscreen().
      if (isHumanActive() && !app.modalOpen && autoLockMouse) {
        requestCanvasPointerLock();
      }
      const req = document.documentElement.requestFullscreen?.({ navigationUI: 'hide' })
        ?? document.documentElement.requestFullscreen?.();
      if (req && typeof req.then === 'function') {
        req.then(() => {
          syncFullscreenUI();
          syncPointerLockUI();
  syncArenaRankBadges();
        }).catch(() => {});
      }
    }
    syncPointerLockUI();
  syncArenaRankBadges();
    syncFullscreenUI();
  });

  document.addEventListener('pointerlockchange', () => {
    const locked = document.pointerLockElement === canvas;
    pointer.locked = locked;
    if (!locked) {
      const now = performance.now();
      const nonEscDrop = now - rightTrack.escAt > 650;
      const duringRight = rightTrack.active || (now - rightTrack.downAt < 1200 && rightTrack.downAt > 0);
      pointer.down = false;
      pointer.adsDown = false;
      if (nonEscDrop && duringRight) {
        reportRightClickHijack('lock-drop');
      }
    } else {
      ensureCursorInArena();
    }
    syncPointerLockUI();
  syncArenaRankBadges();
  });

  document.addEventListener('pointerlockerror', () => {
    syncPointerLockUI();
  syncArenaRankBadges();
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden && rightTrack.active && performance.now() - rightTrack.downAt < 2500) {
      reportRightClickHijack('visibility');
    }
  });

  $('btnShowGestureHelp')?.addEventListener('click', (e) => {
    e.currentTarget.blur();
    setDrawerOpen(false);
    showGestureHint(true);
  });

  $('btnCopySettingsUrl')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    btn.blur();
    const guide = detectBrowserGestureGuide();
    const ok = await copyTextSafe(guide.url);
    setText(btn, ok ? '已复制 · 新标签 Ctrl+V 回车' : guide.url);
  });

  $('btnCopyHost')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    btn.blur();
    const host = location.hostname || 'laptop.tail4d706e.ts.net';
    const ok = await copyTextSafe(host);
    setText(btn, ok ? `已复制 ${host}` : host);
  });

  $('btnQuickToggleAds')?.addEventListener('click', (e) => {
    e.currentTarget.blur();
    adsMode = 'toggle';
    adsToggled = false;
    pointer.adsDown = false;
    saveAdsMode(adsMode);
    syncAdsModeUI();
    hideGestureHint(false);
  });

  $('btnDismissGesture')?.addEventListener('click', (e) => {
    e.currentTarget.blur();
    hideGestureHint(true);
  });

  document.addEventListener('fullscreenchange', () => {
    const isFs = !!document.fullscreenElement;
    if (isFs) {
      lockGameKeys();
    } else {
      unlockGameKeys();
      exitCanvasPointerLock();
    }
    syncFullscreenUI();
    syncPointerLockUI();
  syncArenaRankBadges();
    requestAnimationFrame(resizeCanvas);
  });

  $('btnResetKeys').addEventListener('click', () => {
    keybinds = { ...DEFAULT_KEYBINDS };
    listeningAction = null;
    adsMode = 'hold';
    adsToggled = false;
    pointer.adsDown = false;
    autoLockMouse = true;
    slideMode = 'hold';
    slideToggled = false;
    slideObservedActive = false;
    slideTogglePendingTicks = 0;
    saveKeybinds(keybinds);
    saveAdsMode(adsMode);
    saveAutoLock(true);
    saveSlideMode(slideMode);
    syncAdsModeUI();
    syncPointerLockUI();
  syncArenaRankBadges();
    syncSlideModeUI();
    syncKeybindUI();
    updateHud();
  });

  $('adsHold').addEventListener('click', () => {
    adsMode = 'hold';
    adsToggled = false;
    pointer.adsDown = false;
    saveAdsMode(adsMode);
    syncAdsModeUI();
  });

  $('adsToggle').addEventListener('click', () => {
    adsMode = 'toggle';
    adsToggled = false;
    pointer.adsDown = false;
    saveAdsMode(adsMode);
    syncAdsModeUI();
  });

  $('slideHold').addEventListener('click', () => {
    slideMode = 'hold';
    slideToggled = false;
    slideObservedActive = false;
    slideTogglePendingTicks = 0;
    saveSlideMode(slideMode);
    syncSlideModeUI();
  });

  $('slideToggle').addEventListener('click', () => {
    slideMode = 'toggle';
    slideToggled = false;
    slideObservedActive = false;
    slideTogglePendingTicks = 0;
    saveSlideMode(slideMode);
    syncSlideModeUI();
  });

  // Pointer Aiming, Pointer-Lock Virtual Cursor & Firing on Canvas
  window.addEventListener('pointermove', (e) => {
    if (document.pointerLockElement === canvas) {
      pointer.locked = true;
      const dx = clamp(e.movementX || 0, -250, 250);
      const dy = clamp(e.movementY || 0, -250, 250);
      const rect = canvas.getBoundingClientRect();
      pointer.active = true;
      pointer.clientX = clamp(pointer.clientX + dx, rect.left + 2, rect.right - 2);
      pointer.clientY = clamp(pointer.clientY + dy, rect.top + 2, rect.bottom - 2);
      updateVirtualCursorVisual();
      if (rightTrack.active && (e.buttons & 2)) rightTrack.moves++;
      if (pointer.down && (e.buttons & 1) === 0) pointer.down = false;
      if (pointer.adsDown && (e.buttons & 2) === 0) {
        pointer.adsDown = false;
        reportRightClickHijack('swallowed-up');
      }
      return;
    }
    if (e.target !== canvas) return;
    pointer.active = true;
    pointer.clientX = e.clientX;
    pointer.clientY = e.clientY;
    if (rightTrack.active && (e.buttons & 2)) rightTrack.moves++;
    if (pointer.down && (e.buttons & 1) === 0) pointer.down = false;
    if (pointer.adsDown && (e.buttons & 2) === 0) {
      pointer.adsDown = false;
      reportRightClickHijack('swallowed-up');
    }
  }, true);

  window.addEventListener('pointerdown', (e) => {
    const lockedOnCanvas = document.pointerLockElement === canvas;
    if ((!lockedOnCanvas && e.target !== canvas) || (e.button !== 0 && e.button !== 2) || app.modalOpen) return;
    if (lockedOnCanvas && isPointInRangeRack(pointer.clientX, pointer.clientY)) {
      if (e.button === 0) {
        const hitBtn = hitTestRangeRack(pointer.clientX, pointer.clientY);
        if (hitBtn) applyRangeRackSelection(hitBtn.dataset.hero, hitBtn.dataset.weapon);
      }
      return;
    }
    if (!lockedOnCanvas) {
      pointer.active = true;
      pointer.clientX = e.clientX;
      pointer.clientY = e.clientY;
      // Clicking anywhere on the battlefield automatically locks the pointer (Esc releases for UI clicks)
      const hintClosed = $('gestureHint')?.hidden !== false;
      if ((autoLockMouse || document.fullscreenElement) && isHumanActive() && drawer.hidden && hintClosed) {
        requestCanvasPointerLock();
      }
    }
    if (e.button === 0) {
      pointer.down = true;
      latched.fire = true;
    } else if (e.button === 2) {
      rightTrack.active = true;
      rightTrack.downAt = performance.now();
      rightTrack.x = e.clientX;
      rightTrack.y = e.clientY;
      rightTrack.moves = 0;
      if (adsMode === 'toggle') adsToggled = !adsToggled;
      else pointer.adsDown = true;
    }
    if (document.activeElement && document.activeElement !== document.body) {
      document.activeElement.blur();
    }
  }, true);

  window.addEventListener('pointerup', (e) => {
    if (e.button === 0) pointer.down = false;
    if (e.button === 2) {
      const wasActive = rightTrack.active;
      const jumped = Math.hypot(e.clientX - rightTrack.x, e.clientY - rightTrack.y) > 28;
      const suppressedMoves = document.pointerLockElement !== canvas && jumped && rightTrack.moves <= 1;
      rightTrack.active = false;
      pointer.adsDown = false;
      if (wasActive && suppressedMoves) {
        reportRightClickHijack('suppressed-moves');
      }
    }
  }, true);
  window.addEventListener('pointercancel', () => {
    const wasAds = pointer.adsDown || rightTrack.active;
    pointer.down = false;
    pointer.adsDown = false;
    rightTrack.active = false;
    if (wasAds) {
      reportRightClickHijack('pointercancel');
    }
  }, true);

  // Let real controls handle their own clicks, then stop them below document.
  const controls = 'button, a, input, select, [role="button"]';
  document.body.addEventListener('click', (e) => e.stopImmediatePropagation());
  const captureMouse = (e) => {
    if (e.type.startsWith('pointer') && e.type !== 'pointermove') handleDetailPointer(e);
    if (e.type === 'click' && heldDetail && heldDetail.contains(e.target)) {
      heldDetail = null;
      e.preventDefault();
      e.stopImmediatePropagation();
      return;
    }
    if (e.type === 'click' && (e.target === loadoutModal || e.target.closest?.(controls))) return;
    e.stopImmediatePropagation();
    if (e.type === 'wheel' && !e.ctrlKey) {
      if (detailAnchor?.contains(e.target) && itemDetails.classList.contains('detail-scroll')) {
        e.preventDefault();
        itemDetails.scrollTop += e.deltaY;
        return;
      }
      if (e.target.closest?.('.drawer-body, .loadout-modal, #itemDetails')) return;
    }
    if (e.button === 0 && /^(pointer|mouse)(down|up)$/.test(e.type) && e.target.closest?.(controls)) return;
    if (/^(pointer|mouse)move$/.test(e.type) && (e.target === volSlider || ((e.buttons & 1) && document.activeElement === volSlider))) return;
    e.preventDefault();
  };
  for (const type of [
    'pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'pointerover', 'pointerout', 'pointerenter', 'pointerleave',
    'mousedown', 'mousemove', 'mouseup', 'mouseover', 'mouseout', 'mouseenter', 'mouseleave',
    'click', 'auxclick', 'dblclick', 'contextmenu', 'wheel', 'selectstart', 'dragstart',
  ]) {
    window.addEventListener(type, captureMouse, { capture: true, passive: false });
  }

  window.addEventListener('blur', () => {
    const hijackedByBlur = rightTrack.active && performance.now() - rightTrack.downAt < 2200;
    hideDetail();
    held.clear();
    clearInputs();
    rightTrack.active = false;
    if (hijackedByBlur) {
      reportRightClickHijack('blur');
    }
  });

  // Keyboard bindings, Modal Esc & Keybind capture
  const nativeKey = (e) => {
    const code = e.code;
    if (e.target.matches?.('select')) return true;
    if (code === 'Escape') return true;
    if (['Tab', 'F6', 'F11'].includes(code)) {
      return !isHumanActive() || app.paused || app.match?.done || !drawer.hidden ||
        e.target.matches?.(controls) || !Object.values(keybinds).includes(code);
    }
    if (e.altKey && (code === 'ArrowLeft' || code === 'ArrowRight')) return true;
    if (e.target === volSlider && /^(Arrow|Page|Home|End)/.test(code)) return true;
    return (code === 'Enter' || code === 'Space') && e.target.matches?.('button, a');
  };
  window.addEventListener('keydown', (e) => {
    e.stopImmediatePropagation();
    const code = e.code;
    if (code === 'Escape') rightTrack.escAt = performance.now();
    if (detailAnchor && code === 'Escape') hideDetail();
    if (e.target === detailAnchor && (code === 'PageUp' || code === 'PageDown')) {
      e.preventDefault();
      itemDetails.scrollTop += (code === 'PageDown' ? 1 : -1) * itemDetails.clientHeight * 0.8;
      return;
    }
    if (app.modalOpen && code === 'Escape') {
      e.preventDefault();
      closeLoadoutModal();
      return;
    }

    if (listeningAction && !app.modalOpen) {
      e.preventDefault();
      if (e.code === 'Escape') {
        listeningAction = null;
        syncKeybindUI();
        return;
      }
      bindKey(keybinds, listeningAction, e.code);
      listeningAction = null;
      saveKeybinds(keybinds);
      syncKeybindUI();
      updateHud();
      return;
    }

    if (nativeKey(e)) {
      if (code === 'Escape' && e.target === volSlider) e.target.blur();
      return;
    }

    e.preventDefault();
    if (app.modalOpen) {
      if ((code === 'Enter' || code === 'Space') && e.target.matches?.('[role="button"]')) e.target.click();
      return;
    }
    if (e.target === volSlider) return;

    const firstPress = !held.has(code);
    held.add(code);

    if (!firstPress) return;

    // Spacebar toggles Start/Pause in 3v3 AI Watch mode
    if (code === 'Space' && !isRangeMode() && app.arenaHumanIndex === null && drawer.hidden) {
      app.paused = !app.paused;
      syncPauseUI();
      return;
    }

    if (code === keybinds.interact || code === keybinds.melee) {
      if (!e.repeat && !isRangeMode() && isHumanActive() && !app.paused && drawer.hidden) {
        latched[code === keybinds.interact ? 'interact' : 'melee'] = true;
      }
    } else if (code === keybinds.ads) {
      if (adsMode === 'toggle') adsToggled = !adsToggled;
    } else if (code === keybinds.crouch) {
      if (slideMode === 'toggle') {
        slideToggled = !slideToggled;
        slideObservedActive = false;
      } else {
        latched.slide = true;
      }
    } else if (code === keybinds.jump) {
      latched.jump = true;
      slideToggled = false;
      slideObservedActive = false;
    } else if (code === keybinds.tactical) latched.tactical = true;
    else if (code === keybinds.reload) latched.reload = true;
    else if (code === keybinds.chargeWeapon) latched.chargeWeapon = true;
    else if (code === keybinds.healCell) toggleHealIntent('cell');
    else if (code === keybinds.healBattery) toggleHealIntent('battery');
    else if (code === keybinds.healMedkit) toggleHealIntent('medkit');
    else if (code === keybinds.cancelHeal) {
      healIntent = null;
      healIntentTicks = 0;
      healObservedActive = false;
      latched.cancelCharge = true;
    }
  }, true);

  window.addEventListener('keyup', (e) => {
    held.delete(e.code);
    e.stopImmediatePropagation();
    if (!nativeKey(e)) e.preventDefault();
  }, true);
  window.addEventListener('keypress', (e) => e.stopImmediatePropagation(), true);

  new ResizeObserver(resizeCanvas).observe(arenaWrap);
}

function toggleHealIntent(kind) {
  if (!isHumanActive() || !app.match) return;
  if (healIntent === kind) {
    healIntent = null;
    healIntentTicks = 0;
    healObservedActive = false;
  } else {
    healIntent = kind;
    healIntentTicks = 0;
    healObservedActive = false;
    adsToggled = false;
  }
}

function syncAdsModeUI() {
  $('adsHold').setAttribute('aria-pressed', String(adsMode === 'hold'));
  $('adsToggle').setAttribute('aria-pressed', String(adsMode === 'toggle'));
}

function syncSlideModeUI() {
  $('slideHold').setAttribute('aria-pressed', String(slideMode === 'hold'));
  $('slideToggle').setAttribute('aria-pressed', String(slideMode === 'toggle'));
}

// Init
const initParams = new URLSearchParams(location.search);
const initMap = initParams.get('map');
if (initMap === 'hammond' || initMap === 'fragment') {
  app.arenaMapId = initMap;
}
if (initParams.get('mode') === 'arena') {
  app.mode = 'arena';
}
const versionTag = S3_VERSION || 'v0.7.4';
document.title = `Apex Tanks · S3 ${versionTag}`;
setText($('versionBadge'), `S3 · ${versionTag}`);
const s2Switch = $('s2Switch');
if (s2Switch && location.hostname === '127.0.0.1' && location.port === '34188') {
  s2Switch.href = 'http://127.0.0.1:34187/';
}
if (typeof audio.setVolume === 'function') {
  audio.setVolume(volumePct / 100);
}
if (volumePct === 0) {
  audio.setMuted(true);
}
buildSquadRows();
buildRangeSideRack();
buildKeybindDrawer();
syncAdsModeUI();
syncSlideModeUI();
syncPointerLockUI();
syncFullscreenUI();
syncPauseUI();
syncVolumeUI();
wireEvents();
resizeCanvas();
startNewMatch();
requestAnimationFrame(frame);
