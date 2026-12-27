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
  flatline: { perk: '重弹横控', mech: '确定性横摆后坐力' },
  r99: { perk: '极速融甲', mech: '1080 RPM 极速爆发' },
  peacekeeper: { perk: '收束器', mech: '收束器 11.5°→2.2°' },
  sentinel: { perk: '小电充能', mech: '小电充能 120s · 15s/发 · 充能换弹' },
  devotion: { perk: '蓄力满转', mech: '1.5s 蓄力 300→900 RPM' },
};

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
  // Loadout Modal State
  modalOpen: false,
  modalSlot: -1, // -1 for Range player, 0..5 for 3v3 squad slot
  modalDirty: false,
  pausedBeforeModal: false,
};

// Input State (Human P0 in Range mode or controlled tank in 3v3)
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
const canvas = $('arena');
const arenaWrap = $('arenaWrap');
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
const loadoutLegendDetail = $('loadoutLegendDetail');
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

// Helper to apply hero/weapon data onto clickable triggers
function syncHeroTrigger(btn, imgEl, nameEl, heroId) {
  const h = HEROES[heroId] || HERO_LIST[0];
  if (!h) return;
  const deep = h.palette?.[0] || '#221c33';
  btn.style.setProperty('--hero-color', h.color);
  btn.style.setProperty('--hero-deep', deep);
  const src = `./assets/portraits/${h.id}.svg`;
  if (imgEl.getAttribute('src') !== src) imgEl.setAttribute('src', src);
  imgEl.alt = h.name;
  setText(nameEl, h.name);
}

function syncWeaponTrigger(btn, imgEl, nameEl, weaponId) {
  const w = WEAPONS[weaponId] || WEAPON_LIST[0];
  if (!w) return;
  btn.style.setProperty('--wep-color', w.color || '#38bdf8');
  const src = `./assets/weapons/${w.id}.svg`;
  if (imgEl.getAttribute('src') !== src) imgEl.setAttribute('src', src);
  imgEl.alt = w.shortName || w.name;
  setText(nameEl, w.shortName || w.name);
}

// Range-Only Active Weapon Numeric Spec Strip (#rangeWeaponStats)
function updateRangeWeaponStats() {
  const w = WEAPONS[app.rangePlayer.weapon] || WEAPON_LIST[0];
  if (!w) return;
  const dt = RULES.dt || 0.05;
  const walkSpeed = RULES.move?.walkSpeed ?? 173;

  rangeWeaponStats.style.setProperty('--wep-color', w.color || '#38bdf8');

  let dmgStr = String(w.damage);
  if ((w.pellets ?? 1) > 1) {
    dmgStr = `${w.pellets}×${w.damage} (${w.pellets * w.damage})`;
  } else if (w.ampedDamage) {
    dmgStr = `${w.damage} (增幅 ${w.ampedDamage})`;
  }

  const rpmStr = w.rpmMin && w.rpmMax ? `${w.rpmMin}→${w.rpmMax} RPM` : `${w.rpm} RPM`;
  const velStr = `${w.bulletSpeed} px/s`;
  const tacSec = ((w.reloadTicks ?? 30) * dt).toFixed(1);
  const empSec = ((w.emptyReloadTicks ?? w.reloadTicks ?? 30) * dt).toFixed(1);
  const magStr = `${w.magSize}发 · ${tacSec}s / ${empSec}s`;

  const movePct = Math.round((w.fireMoveMult ?? 1) * 100);
  const movePx = Math.round(walkSpeed * (w.fireMoveMult ?? 1));
  const moveStr = `${movePx} px/s (${movePct}%)`;
  const mechStr = WEAPON_PERKS[w.id]?.mech || '精准射击';

  setText($('wSpecDmg'), dmgStr);
  setText($('wSpecRpm'), rpmStr);
  setText($('wSpecVel'), velStr);
  setText($('wSpecMag'), magStr);
  setText($('wSpecMove'), moveStr);
  setText($('wSpecMech'), mechStr);
}

function syncAllLoadoutTriggers() {
  syncHeroTrigger($('p0HeroBtn'), $('p0HeroImg'), $('p0HeroName'), app.rangePlayer.hero);
  syncWeaponTrigger($('p0WeaponBtn'), $('p0WeaponImg'), $('p0WeaponName'), app.rangePlayer.weapon);
  updateRangeWeaponStats();

  for (let i = 0; i < squadRows.length; i++) {
    const ui = squadRows[i];
    const slot = app.squads[i];
    syncHeroTrigger(ui.heroBtn, ui.heroImg, ui.heroName, slot.hero);
    syncWeaponTrigger(ui.wepBtn, ui.wepImg, ui.wepName, slot.weapon);
  }
}

// Apex Slanted Legend & Weapon Select Modal
function getModalSlotConfig() {
  if (app.modalSlot < 0) return app.rangePlayer;
  return app.squads[app.modalSlot] || app.squads[0];
}

function openLoadoutModal(slotIdx) {
  app.modalSlot = slotIdx;
  if (!app.modalOpen) {
    app.modalOpen = true;
    app.modalDirty = false;
    app.pausedBeforeModal = app.paused;
    app.paused = true;
    held.clear();
    pointer.down = false;
    syncPauseUI();
  }
  loadoutModal.hidden = false;
  renderLoadoutModal();
}

function closeLoadoutModal() {
  if (!app.modalOpen) return;
  const shouldRestartArena = app.modalDirty && !isRangeMode();
  app.modalOpen = false;
  app.modalDirty = false;
  loadoutModal.hidden = true;
  if (shouldRestartArena) {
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

function renderLoadoutModal() {
  const inArena = app.modalSlot >= 0;
  const activeCfg = getModalSlotConfig();

  // Title & Randomize button
  const titleEl = $('loadoutModalTitle');
  if (inArena) {
    const teamLabel = app.modalSlot < 3 ? `蓝队 ${(app.modalSlot % 3) + 1} 号` : `红队 ${(app.modalSlot % 3) + 1} 号`;
    titleEl.innerHTML = `APEX <b>3v3 阵容配置 · ${teamLabel}</b>`;
  } else {
    titleEl.innerHTML = 'APEX <b>靶场配置</b>';
  }
  loadoutRandomBtn.hidden = !inArena;

  // Full-Squad 6-Slot Draft Board (3v3 mode)
  loadoutSquadBoard.hidden = !inArena;
  if (inArena) {
    loadoutSquadBoard.innerHTML = '';
    const teams = [
      { cls: 'blue', title: '蓝队 BLUE', prefix: '蓝', start: 0 },
      { cls: 'red', title: '红队 RED', prefix: '红', start: 3 },
    ];
    for (const tm of teams) {
      const col = document.createElement('div');
      col.className = `squad-col ${tm.cls}`;
      const head = document.createElement('div');
      head.className = 'squad-col-head';
      head.innerHTML = `<span>${tm.title}</span>`;
      const list = document.createElement('div');
      list.className = 'squad-col-list';

      for (let k = 0; k < 3; k++) {
        const idx = tm.start + k;
        const s = app.squads[idx];
        const h = HEROES[s.hero] || HERO_LIST[0];
        const w = WEAPONS[s.weapon] || WEAPON_LIST[0];
        const isHuman = app.arenaHumanIndex === idx;

        const card = document.createElement('div');
        card.className = `roster-slot-card${app.modalSlot === idx ? ' active' : ''}`;
        card.setAttribute('role', 'button');
        card.setAttribute('tabindex', '0');
        card.dataset.slot = String(idx);

        card.innerHTML = `
          <span class="roster-slot-idx">${tm.prefix}${k + 1}</span>
          <span class="roster-slot-avatar" style="--hero-color:${h.color};--hero-deep:${h.palette?.[0] || '#221c33'}">
            <img class="roster-slot-img" src="./assets/portraits/${h.id}.svg" alt="${h.name}">
          </span>
          <span class="roster-slot-hero">${h.name}</span>
          <span class="roster-slot-weapon" style="--wep-color:${w.color || '#38bdf8'}">
            <img class="roster-slot-wep-img" src="./assets/weapons/${w.id}.svg" alt="${w.shortName || w.name}">
            <span class="roster-slot-wep-name">${w.shortName || w.name}</span>
          </span>
        `;

        const ctrlBtn = document.createElement('button');
        ctrlBtn.type = 'button';
        ctrlBtn.className = `roster-ctrl-btn${isHuman ? ' human' : ''}`;
        ctrlBtn.textContent = isHuman ? '手操' : 'AI';
        ctrlBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          app.arenaHumanIndex = app.arenaHumanIndex === idx ? null : idx;
          clearInputs();
          syncModeUI();
          updateHud();
          renderLoadoutModal();
          requestAnimationFrame(resizeCanvas);
        });
        card.appendChild(ctrlBtn);

        const selectSlot = () => {
          if (app.modalSlot === idx) return;
          app.modalSlot = idx;
          renderLoadoutModal();
        };
        card.addEventListener('click', selectSlot);
        card.addEventListener('keydown', (e) => {
          if (e.code === 'Enter' || e.code === 'Space') {
            e.preventDefault();
            selectSlot();
          }
        });

        list.appendChild(card);
      }

      col.append(head, list);
      loadoutSquadBoard.appendChild(col);
    }
  }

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
        <img class="legend-portrait" src="./assets/portraits/${h.id}.svg" alt="${h.name}">
      </div>
      <div class="legend-name"><span>${h.name}</span></div>
    `;
    card.addEventListener('click', () => {
      if (activeCfg.hero === h.id) return;
      activeCfg.hero = h.id;
      syncAllLoadoutTriggers();
      if (inArena) {
        app.modalDirty = true;
        renderLoadoutModal();
      } else {
        renderLoadoutModal();
        startNewMatch();
      }
    });
    loadoutLegendGrid.appendChild(card);
  }

  // 1-line Legend passive + Q detail strip
  const selHero = HEROES[activeCfg.hero] || HERO_LIST[0];
  loadoutLegendDetail.style.setProperty('--hero-color', selHero.color);
  loadoutLegendDetail.innerHTML = `
    <strong class="legend-detail-name">${selHero.name}</strong>
    <span class="legend-detail-item"><span class="legend-detail-tag">被动 · ${selHero.passiveName}</span><span>${selHero.passiveDesc}</span></span>
    <span class="legend-detail-item"><span class="legend-detail-tag tac">Q · ${selHero.tacticalName}</span><span>${selHero.tacticalDesc}</span></span>
  `;

  // 5 Slanted Weapon Cards
  loadoutWeaponGrid.innerHTML = '';
  for (const w of WEAPON_LIST) {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = `weapon-card${activeCfg.weapon === w.id ? ' active' : ''}`;
    card.dataset.weapon = w.id;
    card.style.setProperty('--wep-color', w.color || '#38bdf8');
    const dmgTxt = (w.pellets ?? 1) > 1 ? `${w.pellets}×${w.damage}伤` : `${w.damage}伤`;
    const rpmTxt = w.rpmMin && w.rpmMax ? `${w.rpmMin}-${w.rpmMax}RPM` : `${w.rpm}RPM`;
    const perkTxt = WEAPON_PERKS[w.id]?.perk || '';
    card.innerHTML = `
      <div class="weapon-card-inner">
        <div class="weapon-art">
          <img class="weapon-icon" src="./assets/weapons/${w.id}.svg" alt="${w.shortName || w.name}">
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
      if (inArena) {
        app.modalDirty = true;
        renderLoadoutModal();
      } else {
        renderLoadoutModal();
        startNewMatch();
      }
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
      openLoadoutModal(i);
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
    squadRows.push({ row, ctrlBtn, heroBtn, heroImg, heroName, wepBtn, wepImg, wepName, shieldSegs, hpBar, numEl, badgeEl });
  }

  syncAllLoadoutTriggers();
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
  rangeWeaponStats.hidden = !inRange;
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
    const ampMax = tank.sentinelAmpMaxTicks || info.def.ampDurationTicks || 2400;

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

  if (!app.paused && !app.modalOpen && app.match && !app.match.done) {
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
  $('btnLoadoutRandom').addEventListener('click', () => randomizeArenaSquads());
  $('btnLoadoutDone').addEventListener('click', () => closeLoadoutModal());
  $('btnLoadoutClose').addEventListener('click', () => closeLoadoutModal());
  loadoutModal.addEventListener('click', (e) => {
    if (e.target === loadoutModal) closeLoadoutModal();
  });

  // Reset range targets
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
    slideTogglePendingTicks = 0;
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

  // Pointer Aiming & Firing on Canvas
  canvas.addEventListener('pointermove', (e) => {
    pointer.active = true;
    pointer.clientX = e.clientX;
    pointer.clientY = e.clientY;
  });

  canvas.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || app.modalOpen) return;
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

  // Keyboard bindings, Modal Esc & Keybind capture
  window.addEventListener('keydown', (e) => {
    // Modal open: Esc closes cleanly, block all combat/Space hotkeys
    if (app.modalOpen) {
      if (e.code === 'Escape') {
        e.preventDefault();
        closeLoadoutModal();
      }
      return;
    }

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
buildSquadRows();
buildKeybindDrawer();
syncSlideModeUI();
syncPauseUI();
syncVolumeUI();
wireEvents();
resizeCanvas();
startNewMatch();
requestAnimationFrame(frame);
