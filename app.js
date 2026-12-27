import { DEFAULT_FLAGS, RULES, S3_VERSION } from './config/rules.js';
import { WEAPONS, WEAPON_LIST } from './config/weapons.js';
import { HEROES, HERO_LIST } from './config/heroes.js';
import { MAPS, getMap } from './config/maps/index.js';
import * as sim from './engine/simulation.js';
import { createBot } from './engine/bots.js';
import { createRenderer } from './ui/renderer.js';
import { createAudio } from './ui/audio.js';

const { createMatch, stepMatch, observe } = sim;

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

// Custom Keybinds, Slide Mode & Volume (persisted in localStorage)
const KEYBIND_STORAGE_KEY = 'tanke-s3-keybinds-v1';
const SLIDE_MODE_STORAGE_KEY = 'tanke-s3-slide-mode-v1';
const VOLUME_STORAGE_KEY = 'tanke-s3-volume-v1';

const KEYBIND_SPEC = [
  { id: 'up', label: '上移', def: 'KeyW' },
  { id: 'down', label: '下移', def: 'KeyS' },
  { id: 'left', label: '左移', def: 'KeyA' },
  { id: 'right', label: '右移', def: 'KeyD' },
  { id: 'crouch', label: '滑铲', def: 'ControlLeft' },
  { id: 'jump', label: '跳跃 / 艾许冲刺', def: 'Space' },
  { id: 'tactical', label: '小技能', def: 'KeyQ' },
  { id: 'reload', label: '换弹', def: 'KeyR' },
  { id: 'chargeWeapon', label: '哨兵充能', def: 'KeyB' },
  { id: 'healCell', label: '小电', def: 'Digit4' },
  { id: 'healBattery', label: '大电', def: 'Digit5' },
  { id: 'healMedkit', label: '大血', def: 'Digit6' },
  { id: 'cancelHeal', label: '取消打药', def: 'KeyX' },
];

const DEFAULT_KEYBINDS = Object.fromEntries(KEYBIND_SPEC.map((s) => [s.id, s.def]));

function loadKeybinds() {
  const out = { ...DEFAULT_KEYBINDS };
  try {
    const raw = localStorage.getItem(KEYBIND_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        for (const item of KEYBIND_SPEC) {
          if (typeof parsed[item.id] === 'string' && parsed[item.id].length > 0) {
            out[item.id] = parsed[item.id];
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
  mapId: MAPS.find((m) => m.id === 'range')?.id || MAPS[0]?.id || 'range',
  flags: { ...DEFAULT_FLAGS },
  rangePlayer: {
    hero: HERO_LIST[0]?.id || 'wraith',
    weapon: 'flatline',
  },
  // 3v3 Arenas default rosters (0..2 Blue team, 3..5 Red team)
  arenaHumanIndex: null, // null | 0..5 (at most 1 human-controlled tank in 3v3)
  squads: [
    { team: 0, hero: 'wraith', weapon: 'r99', botId: 'rusher' },
    { team: 0, hero: 'gibraltar', weapon: 'peacekeeper', botId: 'tactical' },
    { team: 0, hero: 'bloodhound', weapon: 'flatline', botId: 'marksman' },
    { team: 1, hero: 'ash', weapon: 'flatline', botId: 'rusher' },
    { team: 1, hero: 'bangalore', weapon: 'devotion', botId: 'tactical' },
    { team: 1, hero: 'rampart', weapon: 'sentinel', botId: 'marksman' },
  ],
  bots: [],
  botMems: [],
  scores: [0, 0],
  paused: false,
  speedMult: 1,
  seed: 1,
  match: null,
  doneHandled: false,
  accumulator: 0,
  lastFrameMs: 0,
};

// Input State (Human P0 in Range mode)
const held = new Set();
const latched = {
  jump: false,
  tactical: false,
  reload: false,
  chargeWeapon: false,
  cancelCharge: false,
};
const pointer = {
  active: false,
  down: false,
  clientX: 0,
  clientY: 0,
  world: null,
};
let healIntent = null; // 'cell' | 'battery' | 'medkit' | null
let healIntentTicks = 0;
let healObservedActive = false;

// DOM Refs
const stageCol = document.querySelector('.stage-col');
const canvas = $('arena');
const arenaWrap = $('arenaWrap');
const workspace = $('workspace');
const drawer = $('drawer');
const keybindList = $('keybindList');
const rangeStrip = $('rangeStrip');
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
    const id = entry.id || entry.weaponId || 'flatline';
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
    `${moveStr} 自动奔跑 · 鼠标瞄准/左键开枪 · ${crouchL} 滑铲 · ${jumpL} 跳跃/艾许冲刺 · ${tacL} 技能 · ${reloadL} 换弹 · ${cellL}/${batL}/${medL} 打药 · ${cancelL} 取消`
  );
}

function fillHeroSelect(sel, value) {
  sel.innerHTML = '';
  for (const hero of HERO_LIST) {
    const opt = document.createElement('option');
    opt.value = hero.id;
    opt.textContent = hero.name;
    sel.appendChild(opt);
  }
  sel.value = value;
}

function fillWeaponSelect(sel, value) {
  sel.innerHTML = '';
  for (const wep of WEAPON_LIST) {
    const opt = document.createElement('option');
    opt.value = wep.id;
    opt.textContent = wep.shortName || wep.name;
    sel.appendChild(opt);
  }
  sel.value = value;
}

function setHeroSwatch(el, heroId) {
  if (!el) return;
  const hero = HEROES[heroId];
  const color = hero?.color || '#59baff';
  if (el.style.backgroundColor !== color) {
    el.style.backgroundColor = color;
    el.style.boxShadow = `0 0 6px ${color}66, 0 0 0 1px rgba(255,255,255,0.25)`;
  }
}

// Build Range player selectors + 6 compact 3v3 squad rows
function buildSelectors() {
  fillHeroSelect($('p0Hero'), app.rangePlayer.hero);
  setHeroSwatch($('p0HeroSwatch'), app.rangePlayer.hero);
  fillWeaponSelect($('p0W0'), app.rangePlayer.weapon);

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

    const swatchEl = document.createElement('i');
    swatchEl.className = 'hero-swatch';
    swatchEl.setAttribute('aria-hidden', 'true');
    setHeroSwatch(swatchEl, slot.hero);

    const heroSel = document.createElement('select');
    heroSel.className = 'mini-select hero-select';
    heroSel.setAttribute('aria-label', `${slot.team === 0 ? '蓝队' : '红队'} ${(i % 3) + 1} 号英雄`);
    fillHeroSelect(heroSel, slot.hero);
    heroSel.addEventListener('change', (e) => {
      app.squads[i].hero = e.target.value;
      setHeroSwatch(swatchEl, e.target.value);
      e.target.blur();
      if (app.mode === 'arena') startNewMatch();
    });

    const wepSel = document.createElement('select');
    wepSel.className = 'mini-select wep-select';
    wepSel.setAttribute('aria-label', `${slot.team === 0 ? '蓝队' : '红队'} ${(i % 3) + 1} 号武器`);
    fillWeaponSelect(wepSel, slot.weapon);
    wepSel.addEventListener('change', (e) => {
      app.squads[i].weapon = e.target.value;
      e.target.blur();
      if (app.mode === 'arena') startNewMatch();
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

    row.append(ctrlBtn, swatchEl, heroSel, wepSel, vitals, numEl, badgeEl);
    (slot.team === 0 ? blueSquadEl : redSquadEl).appendChild(row);
    squadRows.push({ row, ctrlBtn, swatchEl, shieldSegs, hpBar, numEl, badgeEl });
  }
}

function clearInputs() {
  latched.jump = false;
  latched.tactical = false;
  latched.reload = false;
  latched.chargeWeapon = false;
  latched.cancelCharge = false;
  slideToggled = false;
  slideObservedActive = false;
  slideTogglePendingTicks = 0;
  healIntent = null;
  healIntentTicks = 0;
  healObservedActive = false;
}

function startNewMatch() {
  clearInputs();
  app.doneHandled = false;
  app.accumulator = 0;
  matchOver.hidden = true;
  renderer.resetEffects();

  const targetMapId = isRangeMode() ? 'range' : 'fragment';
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
    app.bots = app.squads.map((s) => createBot(s.botId));
    app.botMems = app.squads.map(() => ({}));
    sidesSpec = app.squads.map((s) => ({
      team: s.team,
      hero: s.hero,
      weapons: [s.weapon],
      botId: s.botId,
      name: HEROES[s.hero]?.name || s.hero,
    }));
  }

  app.match = createMatch({
    mapId: app.mapId,
    seed: app.seed++,
    flags: { ...app.flags },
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

  rangeStrip.hidden = !inRange;
  arenaStrip.hidden = inRange;
  arenaTransport.hidden = inRange;
  playHud.hidden = !humanActive;
  keybarWrap.hidden = !humanActive;
  $('btnPlayKey').hidden = !pureAiArena;
  canvas.style.cursor = humanActive ? 'crosshair' : 'default';

  for (let i = 0; i < squadRows.length; i++) {
    const isH = !inRange && app.arenaHumanIndex === i;
    squadRows[i].row.classList.toggle('human', isH);
    squadRows[i].ctrlBtn.classList.toggle('human', isH);
    squadRows[i].ctrlBtn.setAttribute('aria-pressed', String(isH));
    setText(squadRows[i].ctrlBtn, isH ? '手操' : 'AI');
  }
}

function syncPauseUI() {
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
  const slideHeld = slideMode === 'toggle' ? slideToggled : held.has(keybinds.crouch);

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

  const fire = pointer.down;
  if (fire) {
    healIntent = null;
    healIntentTicks = 0;
    healObservedActive = false;
  }

  let turn = 0;
  if (pointer.active) {
    const world = renderer.screenToWorld(pointer.clientX, pointer.clientY);
    if (world && Number.isFinite(world.x) && Number.isFinite(world.y)) {
      pointer.world = world;
      const dx = world.x - tank.x;
      const dy = world.y - tank.y;
      if (dx * dx + dy * dy > 4) {
        const targetAngle = Math.atan2(dy, dx);
        const diff = wrapAngle(targetAngle - tank.angle);
        const turnRate = fire
          ? (RULES.move.fireTurnRadPerSec || RULES.move.maxTurnRadPerSec || 4.8)
          : (RULES.move.maxTurnRadPerSec || 6.2);
        const maxStep = turnRate * (RULES.dt || 0.05);
        turn = maxStep > 0 ? clamp(diff / maxStep, -1, 1) : 0;
      }
    }
  }

  const action = {
    forward,
    strafe,
    turn,
    fire,
    reload: latched.reload,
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

  latched.jump = false;
  latched.tactical = false;
  latched.reload = false;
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
  if (healIntentTicks >= 2) {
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
        actions[i] = bot ? bot.decide(obs, app.botMems[i]) : {};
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
      } else if (slideObservedActive || ++slideTogglePendingTicks >= 2) {
        slideToggled = false;
        slideObservedActive = false;
        slideTogglePendingTicks = 0;
      }
    }
  }

  if (state.events && state.events.length > 0) {
    audio.playEvents(state.events, state);
  }

  if (state.done && !app.doneHandled && !state.isRange) {
    app.doneHandled = true;
    handleMatchOver(state);
  }
}

function handleMatchOver(state) {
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

  // Compute KO counts from enemy deaths or tank.kills fallback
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
  const sec = Math.max(0, Math.ceil(ticks * (RULES.dt || 0.05)));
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
  const sec = Math.max(0, Math.ceil(ticksLeft * (RULES.dt || 0.05)));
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

  const st = (tank.state || 'walk').toLowerCase();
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
    const sec = (tac.ticksLeft * (RULES.dt || 0.05)).toFixed(1);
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
  let alive0 = 0;
  let alive1 = 0;

  for (let i = 0; i < squadRows.length; i++) {
    const ui = squadRows[i];
    const tank = state.tanks[i];
    if (!tank) continue;

    const alive = Boolean(tank.alive);
    const team = tank.team ?? tank.side ?? (i < 3 ? 0 : 1);
    if (alive) {
      if (team === 0) alive0++;
      else alive1++;
    }

    ui.row.classList.toggle('ko', !alive);

    const maxHp = tank.maxHp ?? RULES.vitals.maxHp ?? 100;
    const maxShield = tank.maxShield ?? RULES.vitals.maxShield ?? 50;
    const shield = alive ? Math.max(0, tank.shield ?? 0) : 0;
    const hp = alive ? Math.max(0, tank.hp ?? 0) : 0;

    updateShieldSegs(ui.shieldSegs, shield, maxShield);
    setWidth(ui.hpBar, (hp / maxHp) * 100);
    ui.hpBar.classList.toggle('low', alive && hp / maxHp <= 0.35);
    setText(ui.numEl, alive ? `${Math.ceil(shield)}+${Math.ceil(hp)}` : '0');

    if (!alive) {
      ui.badgeEl.className = 'ko-badge dead';
      setText(ui.badgeEl, 'KO');
    } else {
      const tac = getTankTactical(tank);
      if (tac.phase === 'ready') {
        ui.badgeEl.className = 'ko-badge ready';
        setText(ui.badgeEl, 'Q');
      } else if (tac.phase === 'active' || tac.phase === 'windup' || tac.phase === 'recovery') {
        ui.badgeEl.className = 'ko-badge active';
        setText(ui.badgeEl, '激活');
      } else {
        ui.badgeEl.className = 'ko-badge';
        setText(ui.badgeEl, `${Math.ceil(tac.ticksLeft * (RULES.dt || 0.05))}s`);
      }
    }
  }

  setText($('aliveBlue'), alive0);
  setText($('aliveRed'), alive1);
  const remTicks = Math.max(0, (RULES.maxMatchTicks || 3000) - (state.tick || 0));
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

  const st = alive ? (tank.state || 'walk').toLowerCase() : 'ko';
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
    const sec = (tac.ticksLeft * (RULES.dt || 0.05)).toFixed(1);
    setText($('hudTacCd'), `${sec}s`);
    const frac = tac.totalTicks > 0 ? tac.ticksLeft / tac.totalTicks : 1;
    tacFill.style.height = `${clamp(frac * 100, 0, 100).toFixed(1)}%`;
  } else {
    tacCard.className = 'ability-card';
    const sec = (tac.ticksLeft * (RULES.dt || 0.05)).toFixed(1);
    setText($('hudTacCd'), `${sec}s`);
    const cdTotal = hero?.cooldownTicks || tac.totalTicks || 180;
    const readyFrac = 1 - tac.ticksLeft / Math.max(cdTotal, 1);
    tacFill.style.height = `${clamp(readyFrac * 100, 0, 100).toFixed(1)}%`;
  }

  // Ash Dash card (bound to Jump key)
  const dashCard = $('hudDashCard');
  const isAsh = heroId === 'ash';
  dashCard.hidden = !isAsh;
  if (isAsh) {
    const dashCd = getTankDashCd(tank);
    const maxDash = HEROES.ash?.params?.dashCdTicks || 70;
    if (dashCd <= 0) {
      dashCard.className = 'ability-card dash-card ready';
      setText($('hudDashCd'), '就绪');
      $('hudDashFill').style.height = '100%';
    } else {
      dashCard.className = 'ability-card dash-card';
      setText($('hudDashCd'), `${(dashCd * (RULES.dt || 0.05)).toFixed(1)}s`);
      $('hudDashFill').style.height = `${clamp((1 - dashCd / maxDash) * 100, 0, 100).toFixed(1)}%`;
    }
  }

  const reloadLeft = getTankReloadTicks(tank);
  const info = getTankWeaponInfo(tank, 0);
  setText($('hudWep0Name'), info.def.shortName || info.def.name);
  if (reloadLeft > 0) {
    setText($('hudWep0Ammo'), `换弹 ${(reloadLeft * (RULES.dt || 0.05)).toFixed(1)}s`);
  } else {
    setText($('hudWep0Ammo'), `${info.ammo}/${info.mag}`);
  }

  // Dynamic Weapon-Mechanic Meter (Peacekeeper Choke / Sentinel Amp / Devotion Spin-Up)
  const sup = getSupplies(tank);
  const mechEl = $('hudWepMech');
  const mechLabel = $('hudWepMechLabel');
  const mechFill = $('hudWepMechFill');
  const dt = RULES.dt || 0.05;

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
    const chTotal = (typeof ch === 'object' && ch ? (ch.totalTicks ?? ch.total) : null) || info.def.ampChargeTicks || 50;
    const ampTicks = tank.sentinelAmpTicks ?? 0;
    const ampMax = tank.sentinelAmpMaxTicks || info.def.ampDurationTicks || 800;

    if (ch && chLeft > 0) {
      mechEl.dataset.mech = 'amp-channel';
      setText(mechLabel, `充能 ${(chLeft * dt).toFixed(1)}s`);
      setWidth(mechFill, (1 - chLeft / Math.max(chTotal, 1)) * 100);
    } else if (ampTicks > 0) {
      mechEl.dataset.mech = 'amp-active';
      setText(mechLabel, `增幅 ${(ampTicks * dt).toFixed(1)}s`);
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
    setText($('hudHealLabel'), `${names[activeHeal.kind] || activeHeal.kind} ${(activeHeal.ticksLeft * (RULES.dt || 0.05)).toFixed(1)}s`);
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

  if (!app.paused && app.match && !app.match.done) {
    const stepDt = RULES.dt || 0.05;
    app.accumulator += dt * app.speedMult;
    let steps = 0;
    while (app.accumulator >= stepDt && steps < 4 && !app.match.done) {
      stepSimulation();
      app.accumulator -= stepDt;
      steps++;
    }
    if (steps === 4 && app.accumulator > stepDt * 2) {
      app.accumulator = 0;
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
    renderer.render(app.match, {
      viewMode: app.viewMode,
      showFov: true,
      mouseWorld: humanActive ? pointer.world : null,
      showNames: true,
      isHumanP0: humanActive,
      humanIndex: humanIdx,
    });
    updateHud();
  }

  requestAnimationFrame(frame);
}

// Responsive Canvas Sizing
function resizeCanvas() {
  const rect = arenaWrap.getBoundingClientRect();
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = Math.max(320, Math.round(rect.width * dpr));
  const h = Math.max(200, Math.round(rect.height * dpr));
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
}

// Event Wiring
function wireEvents() {
  const unlockOnce = () => audio.unlock();
  window.addEventListener('pointerdown', unlockOnce, { passive: true });
  window.addEventListener('keydown', unlockOnce, { passive: true });

  // 2-Mode Toggle: 手操靶场 | 3v3 竞技场
  $('modeRange').addEventListener('click', (e) => {
    e.currentTarget.blur();
    if (app.mode === 'range') return;
    app.mode = 'range';
    app.viewMode = 'god';
    app.paused = false;
    syncPauseUI();
    startNewMatch();
  });

  $('modeArena').addEventListener('click', (e) => {
    e.currentTarget.blur();
    if (app.mode === 'arena') return;
    app.mode = 'arena';
    app.paused = false;
    syncPauseUI();
    startNewMatch();
  });

  // Range player pickers
  $('p0Hero').addEventListener('change', (e) => {
    app.rangePlayer.hero = e.target.value;
    setHeroSwatch($('p0HeroSwatch'), e.target.value);
    e.target.blur();
    if (isRangeMode()) startNewMatch();
  });

  $('p0W0').addEventListener('change', (e) => {
    app.rangePlayer.weapon = e.target.value;
    e.target.blur();
    if (isRangeMode()) startNewMatch();
  });

  // Reset range targets
  $('btnResetTargets').addEventListener('click', () => {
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
    if (app.match?.done) {
      app.paused = false;
      syncPauseUI();
      startNewMatch();
      return;
    }
    app.paused = !app.paused;
    syncPauseUI();
  });

  $('btnReset').addEventListener('click', (e) => {
    e.currentTarget.blur();
    app.paused = false;
    syncPauseUI();
    startNewMatch();
  });

  $('btnRematch').addEventListener('click', (e) => {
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
    if (!open && listeningAction) {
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

  $('btnResetKeys').addEventListener('click', () => {
    keybinds = { ...DEFAULT_KEYBINDS };
    listeningAction = null;
    slideMode = 'hold';
    slideToggled = false;
    slideObservedActive = false;
    saveKeybinds(keybinds);
    saveSlideMode(slideMode);
    syncSlideModeUI();
    syncKeybindUI();
    updateHud();
  });

  $('slideHold').addEventListener('click', () => {
    slideMode = 'hold';
    slideToggled = false;
    slideObservedActive = false;
    saveSlideMode(slideMode);
    syncSlideModeUI();
  });

  $('slideToggle').addEventListener('click', () => {
    slideMode = 'toggle';
    slideToggled = false;
    slideObservedActive = false;
    saveSlideMode(slideMode);
    syncSlideModeUI();
  });

  // Pointer Aiming & Firing on Canvas (Range mode)
  canvas.addEventListener('pointermove', (e) => {
    pointer.active = true;
    pointer.clientX = e.clientX;
    pointer.clientY = e.clientY;
  });

  canvas.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    pointer.active = true;
    pointer.clientX = e.clientX;
    pointer.clientY = e.clientY;
    pointer.down = true;
    if (document.activeElement && document.activeElement !== document.body) {
      document.activeElement.blur();
    }
  });

  window.addEventListener('pointerup', (e) => {
    if (e.button === 0) pointer.down = false;
  });

  window.addEventListener('blur', () => {
    held.clear();
    pointer.down = false;
  });

  // Keyboard bindings & Keybind capture
  window.addEventListener('keydown', (e) => {
    if (listeningAction) {
      e.preventDefault();
      e.stopPropagation();
      if (e.code === 'Escape') {
        listeningAction = null;
        syncKeybindUI();
        return;
      }
      const prevCode = keybinds[listeningAction];
      for (const item of KEYBIND_SPEC) {
        if (item.id !== listeningAction && keybinds[item.id] === e.code) {
          keybinds[item.id] = prevCode;
        }
      }
      keybinds[listeningAction] = e.code;
      listeningAction = null;
      saveKeybinds(keybinds);
      syncKeybindUI();
      updateHud();
      return;
    }

    const tag = e.target?.tagName;
    if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') {
      if (e.code === 'Escape') e.target.blur();
      return;
    }

    const code = e.code;
    if (
      code === 'Space' ||
      code === 'ArrowUp' ||
      code === 'ArrowDown' ||
      code === 'ArrowLeft' ||
      code === 'ArrowRight' ||
      code === keybinds.jump
    ) {
      e.preventDefault();
    }

    const firstPress = !held.has(code);
    held.add(code);

    if (!firstPress) return;

    // Spacebar toggles Start/Pause (or Rematch when done) in 3v3 AI Watch mode
    if (code === 'Space' && !isRangeMode() && app.arenaHumanIndex === null && drawer.hidden) {
      e.preventDefault();
      if (app.match?.done) {
        app.paused = false;
        syncPauseUI();
        startNewMatch();
      } else {
        app.paused = !app.paused;
        syncPauseUI();
      }
      return;
    }

    if (code === keybinds.crouch) {
      if (slideMode === 'toggle') {
        slideToggled = !slideToggled;
        slideObservedActive = false;
      }
    } else if (code === keybinds.jump) {
      latched.jump = true;
      slideToggled = false;
      slideObservedActive = false;
    }
    else if (code === keybinds.tactical) latched.tactical = true;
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
  });

  window.addEventListener('keyup', (e) => {
    held.delete(e.code);
  });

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
  }
}

function syncSlideModeUI() {
  $('slideHold').setAttribute('aria-pressed', String(slideMode === 'hold'));
  $('slideToggle').setAttribute('aria-pressed', String(slideMode === 'toggle'));
}

// Init
const versionTag = S3_VERSION || 'v0.6';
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
buildSelectors();
buildKeybindDrawer();
syncSlideModeUI();
syncPauseUI();
syncVolumeUI();
wireEvents();
resizeCanvas();
startNewMatch();
requestAnimationFrame(frame);
