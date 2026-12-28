// Pure ES module deterministic 30 Hz simulation engine for Tank Arena S3 (Apex Tanks).
// Supports 1-tank Firing Range ('range') and N-tank team Arenas (default 3v3 on 'fragment').
import { DEFAULT_FLAGS, RULES } from '../config/rules.js';
import { WEAPONS } from '../config/weapons.js';
import { HEROES } from '../config/heroes.js';
import { getMap } from '../config/maps/index.js';
import {
  createRng,
  clamp,
  wrapAngle,
  angleDiff,
  dist,
  distSq,
  resolveCircleRects,
  segmentRectHit,
  segmentCircleHit,
  segmentCircleBoundaryHit,
  segmentSegmentHit,
  hasLineOfSight,
  isInFov,
} from './geometry.js';

export const DEFAULT_3V3_ROSTER = [
  { team: 0, hero: 'wraith', weapons: ['r99', 'hemlok'], botId: 'rusher', name: 'BLUE-1' },
  { team: 0, hero: 'gibraltar', weapons: ['peacekeeper', 'hemlok'], botId: 'tactical', name: 'BLUE-2' },
  { team: 0, hero: 'bloodhound', weapons: ['hemlok', 'r99'], botId: 'marksman', name: 'BLUE-3' },
  { team: 1, hero: 'ash', weapons: ['hemlok', 'r99'], botId: 'rusher', name: 'RED-1' },
  { team: 1, hero: 'bangalore', weapons: ['devotion', 'r99'], botId: 'tactical', name: 'RED-2' },
  { team: 1, hero: 'rampart', weapons: ['sentinel', 'hemlok'], botId: 'marksman', name: 'RED-3' },
];

const DEFAULT_RANGE_SIDE = [
  { team: 0, hero: 'wraith', weapons: ['hemlok', 'r99'], name: 'BLUE' },
];

function makeWeaponSlot(weaponId) {
  const cfg = WEAPONS[weaponId] || WEAPONS.hemlok;
  return {
    id: cfg.id,
    ammo: cfg.magSize,
    magSize: cfg.magSize,
  };
}

function makeStats() {
  return {
    shotsFired: 0,
    bulletsFired: 0,
    shotsHit: 0,
    damageDealt: 0,
    shieldBroken: 0,
    healsStarted: 0,
    healsCompleted: 0,
    healsInterrupted: 0,
    slides: 0,
    jumps: 0,
    tacticalsUsed: 0,
    dashesUsed: 0,
    ringDamageTaken: 0,
    kills: 0,
  };
}

function createTank(index, team, cfg, spawn, rules, flags) {
  const heroId = cfg.hero || cfg.heroId || (team === 0 ? 'wraith' : 'ash');
  const hero = HEROES[heroId] || HEROES.wraith;
  let w0 = 'hemlok';
  let w1 = 'r99';
  if (Array.isArray(cfg.weapons) && cfg.weapons.length >= 1) {
    w0 = cfg.weapons[0] || 'hemlok';
    w1 = cfg.weapons[1] || w0;
  } else if (typeof cfg.weapon === 'string') {
    w0 = cfg.weapon;
    w1 = cfg.weapon;
  }
  const slot0 = makeWeaponSlot(w0);
  const slot1 = makeWeaponSlot(w1);
  const wCfg0 = WEAPONS[slot0.id] || WEAPONS.hemlok;

  const maxShield = rules.vitals.maxShield;
  const maxHp = rules.vitals.maxHp;
  const gunShieldMax = (flags.heroes && hero.id === 'gibraltar') ? (hero.params.gunShieldHp || 25) : 0;

  return {
    index,
    team,
    side: team,
    name: cfg.name || `${team === 0 ? 'BLUE' : 'RED'}-${index + 1}`,
    heroId: hero.id,
    botId: cfg.botId || 'tactical',
    x: spawn.x,
    y: spawn.y,
    vx: 0,
    vy: 0,
    angle: spawn.angle,
    angularVelocity: 0,
    radius: rules.tankRadius,
    alive: true,

    hp: maxHp,
    maxHp,
    shield: maxShield,
    maxShield,

    state: 'walk',
    crouching: false,
    speed: 0,

    // Movement timers
    sliding: false,
    slideBaseSpeed: 0,
    slideSpeed: 0,
    slideTicksElapsed: 0,
    slideTicks: 0,
    slideDirX: 0,
    slideDirY: 0,
    slideCd: 0,
    wasSlideJump: false,
    airTicks: 0,
    airTotalTicks: 0,
    jumpBuffer: 0,
    wasCrouch: false,
    wasJump: false,
    wasDash: false,
    wasTactical: false,
    wasInteract: false,
    wasMelee: false,
    meleeCd: 0,

    // Weapons
    weapons: [slot0, slot1],
    activeSlot: 0,
    fireCdSec: 0,
    fireCd: 0,
    burstRemaining: 0,
    firingTicks: 0,
    firing: false,
    reloadTicks: 0,
    reloadTotalTicks: 0,
    swapTicks: 0,
    swapTotalTicks: 0,
    ads: false,
    adsProgress: 0,

    // Recoil, bloom & signature weapon mechanics
    recoilStep: 0,
    recoilResetTicks: 0,
    recoilOffsetDeg: 0,
    bloomDeg: 0,
    choke: 0,
    ampChannel: null,
    sentinelAmpTicks: 0,
    sentinelAmpMaxTicks: WEAPONS.sentinel?.ampDurationTicks ?? 3600,
    wasChargeWeapon: false,
    spin: 0,
    currentRpm: wCfg0.rpm ?? 600,

    // Supplies & Healing
    supplies: {
      battery: rules.supplies.battery,
      cell: rules.supplies.cell,
      medkit: rules.supplies.medkit,
    },
    heal: null,
    healProgress: 0,

    // Hero tactical & passives
    tactical: {
      phase: 'ready',
      ticksLeft: 0,
      totalTicks: 0,
    },
    phased: false,
    phaseTrail: [],
    dangerSense: false,

    dashCd: 0,
    dashTicks: 0,
    dashDirX: 0,
    dashDirY: 0,
    snareTicks: 0,
    snareX: 0,
    snareY: 0,
    snareRadius: 75,

    gunShield: gunShieldMax,
    maxGunShield: gunShieldMax,
    gunShieldRegenCd: 0,
    gunShieldActive: false,

    doubleTimeTicks: 0,
    doubleTimeCd: 0,

    scanRevealByTeam: [0, 0],
    scanRevealTicks: 0,
    hitFlashTicks: 0,
    footprintDist: 0,

    // Per-tank scoreboard stats
    damageDealt: 0,
    kills: 0,
  };
}

function createInitialRing(map, rules, rng, active) {
  const anchors = map.ringAnchors && map.ringAnchors.length > 0
    ? map.ringAnchors
    : [{ x: map.width * 0.5, y: map.height * 0.5 }];
  const anchor = anchors[Math.floor(rng() * anchors.length)];
  const corners = [
    dist(anchor.x, anchor.y, 0, 0),
    dist(anchor.x, anchor.y, map.width, 0),
    dist(anchor.x, anchor.y, 0, map.height),
    dist(anchor.x, anchor.y, map.width, map.height),
  ];
  const initialRadius = Math.max(...corners) * 1.02;
  const p0 = rules.ring.phases[0] || { waitTicks: 690, shrinkTicks: 450, targetRadiusRatio: 0.64, dps: 4 };
  const targetRadius = initialRadius * p0.targetRadiusRatio;

  return {
    active: !!active,
    phase: 0,
    state: 'wait',
    ticksLeft: p0.waitTicks,
    totalTicks: p0.waitTicks,
    x: anchor.x,
    y: anchor.y,
    initialRadius,
    radius: initialRadius,
    startRadius: initialRadius,
    targetRadius,
    nextRadius: targetRadius,
    dps: p0.dps,
  };
}

function createRangeTargets(map, rules) {
  if (!Array.isArray(map.targets)) return [];
  const defaultShield = rules?.vitals?.maxShield ?? 75;
  const defaultHp = rules?.vitals?.maxHp ?? 100;
  return map.targets.map((t, idx) => {
    const maxShield = t.maxShield ?? defaultShield;
    const maxHp = t.maxHp ?? defaultHp;
    return {
      id: t.id || `target-${idx + 1}`,
      label: t.label || `T${idx + 1}`,
      distLabel: t.distLabel || '',
      x: t.x,
      y: t.y,
      spawnX: t.x,
      spawnY: t.y,
      vx: 0,
      vy: 0,
      radius: t.radius ?? 20,
      shield: maxShield,
      maxShield,
      hp: maxHp,
      maxHp,
      alive: true,
      respawnTicks: 0,
      respawnMaxTicks: t.respawnTicks ?? 75,
      patrol: t.patrol ? { ...t.patrol } : null,
      patrolDir: 1,
      firstHitTick: null,
      hitFlashTicks: 0,
      scanRevealTicks: 0,
      snareTicks: 0,
      snareX: 0,
      snareY: 0,
      snareRadius: 75,
    };
  });
}

function makeRangeStats() {
  return {
    shots: 0,
    hits: 0,
    kills: 0,
    totalDamage: 0,
    lastDamage: 0,
    lastTtkSec: null,
  };
}

export function resetTargets(state) {
  if (!state || !state.isRange) return state;
  state.targets = createRangeTargets(state.map, state.rules);
  state.rangeStats = makeRangeStats();
  state.bullets = [];
  return state;
}

function resolveSpawnForTank(map, team, slotInTeam, totalOnTeam, pair) {
  if (totalOnTeam > 1 && map.spawns3v3) {
    const list = team === 0 ? map.spawns3v3.team0 : map.spawns3v3.team1;
    if (Array.isArray(list) && list.length > 0) {
      return list[slotInTeam % list.length];
    }
  }
  const base = team === 0 ? pair.a : pair.b;
  if (totalOnTeam <= 1) return base;
  const offsetY = (slotInTeam - (totalOnTeam - 1) * 0.5) * 180;
  return {
    x: base.x,
    y: clamp(base.y + offsetY, 80, map.height - 80),
    angle: base.angle,
  };
}

export function createMatch({
  mapId = 'fragment',
  seed = 1,
  flags = {},
  rules = RULES,
  sides = null,
} = {}) {
  const rng = createRng(seed);
  const layout = getMap(mapId);
  const barriers = (layout.barriers || []).map(b => {
    const hp = b.kind === 'door' ? 160 : 80;
    return { ...b, open: !!b.open, hp, maxHp: hp, readyTick: 0 };
  });
  const map = { ...layout, barriers };
  const isRange = map.mode === 'range';
  const mergedFlags = { ...DEFAULT_FLAGS, ...flags };
  const spawns = map.spawns && map.spawns.length > 0
    ? map.spawns
    : [{ a: { x: 180, y: map.height / 2, angle: 0 }, b: { x: map.width - 180, y: map.height / 2, angle: Math.PI } }];
  const pair = spawns[Math.floor(rng() * spawns.length)];

  let tanks = [];
  if (isRange) {
    const s0 = (Array.isArray(sides) && sides[0]) ? sides[0] : DEFAULT_RANGE_SIDE[0];
    tanks = [createTank(0, 0, s0, pair.a, rules, mergedFlags)];
  } else {
    const roster = Array.isArray(sides) && sides.length > 0 ? sides : DEFAULT_3V3_ROSTER;
    const half = Math.ceil(roster.length / 2);
    const teamCounts = [0, 0];
    const teamAssigns = roster.map((cfg, idx) => {
      const t = cfg.team !== undefined ? (cfg.team ? 1 : 0)
        : cfg.side !== undefined ? (cfg.side ? 1 : 0)
          : (idx < half ? 0 : 1);
      teamCounts[t]++;
      return t;
    });
    const teamSlots = [0, 0];
    tanks = roster.map((cfg, idx) => {
      const team = teamAssigns[idx];
      const slot = teamSlots[team]++;
      const sp = resolveSpawnForTank(map, team, slot, teamCounts[team], pair);
      return createTank(idx, team, cfg, sp, rules, mergedFlags);
    });
  }

  const state = {
    tick: 0,
    time: 0,
    seed,
    rng,
    nextId: 1,
    map,
    isRange,
    flags: mergedFlags,
    rules,
    tanks,
    targets: isRange ? createRangeTargets(map, rules) : [],
    rangeStats: isRange ? makeRangeStats() : null,
    bullets: [],
    fields: [],
    gadgets: [],
    footprints: [],
    sounds: [],
    hitAlerts: [],
    observationHistory: [],
    observedIds: tanks.map(() => new Map()),
    events: [],
    ring: createInitialRing(map, rules, rng, isRange ? false : mergedFlags.ring),
    stats: [makeStats(), makeStats()],
    winner: null,
    done: false,
  };
  refreshBarriers(state);
  return state;
}

// Rebuild only when the physical layout changes. Glass blocks projectiles but not sight.
function refreshBarriers(state) {
  const { walls, covers, barriers } = state.map;
  const closed = barriers.filter(b => b.hp > 0 && !b.open);
  state.visionWalls = walls.concat(closed.filter(b => b.kind === 'door'));
  state.projectileWalls = walls.concat(closed);
  state.solidRects = state.projectileWalls.concat(covers);
}

export function nearbyBarrier(state, tank) {
  if (!tank.alive || tank.phased) return null;
  let nearest = null;
  let best = 72 * 72;
  for (const b of state.map.barriers) {
    if (b.hp <= 0) continue;
    const x = clamp(tank.x, b.x, b.x + b.w);
    const y = clamp(tank.y, b.y, b.y + b.h);
    const d = distSq(tank.x, tank.y, x, y);
    if (d > best) continue;
    if (state.map.walls.some(w => {
      const hit = segmentRectHit(tank.x, tank.y, x, y, w);
      return hit && hit.t < 1;
    })) continue;
    best = d;
    nearest = b;
  }
  return nearest;
}

function barrierEvent(state, barrier, op, x = barrier.x + barrier.w / 2, y = barrier.y + barrier.h / 2) {
  state.events.push({ kind: 'barrier', op, barrierIndex: state.map.barriers.indexOf(barrier), x, y });
}

function damageBarrier(state, b, damage, x, y) {
  b.hp = Math.max(0, b.hp - damage);
  if (b.hp === 0) refreshBarriers(state);
  barrierEvent(state, b, b.hp ? 'hit' : 'break', x, y);
}

function stepInteraction(state, tank, action) {
  if (tank.meleeCd > 0) tank.meleeCd--;
  const melee = action.melee && !tank.wasMelee && !tank.meleeCd;
  const interact = action.interact && !tank.wasInteract;
  tank.wasMelee = !!action.melee;
  tank.wasInteract = !!action.interact;
  if (!melee && !interact) return;
  const b = nearbyBarrier(state, tank);
  if (!b) return;
  if (melee) {
    tank.meleeCd = 15;
    damageBarrier(state, b, 80);
    return;
  }
  if (b.kind !== 'door' || state.tick < b.readyTick) return;

  // Linked gates swap atomically. A destroyed gate no longer participates.
  const gates = b.link ? state.map.barriers.filter(g => g.link === b.link && g.hp > 0) : [b];
  for (const g of gates) {
    if (!g.open) continue;
    for (const t of state.tanks) {
      if (!t.alive) continue;
      const x = clamp(t.x, g.x, g.x + g.w);
      const y = clamp(t.y, g.y, g.y + g.h);
      if (distSq(t.x, t.y, x, y) < t.radius * t.radius) return;
    }
  }
  for (const g of gates) {
    g.open = !g.open;
    g.readyTick = state.tick + 8;
    barrierEvent(state, g, g.open ? 'open' : 'close');
  }
  refreshBarriers(state);
}

function addSound(state, ownerIndex, team, kind, x, y, range) {
  const dur = state.rules.vision.soundDurationTicks || 27;
  state.sounds.push({
    id: state.nextId++,
    ownerIndex,
    team,
    side: team,
    kind,
    x,
    y,
    range,
    ticksLeft: dur,
    maxTicks: dur,
  });
}

function cancelHeal(state, tank) {
  if (!tank.heal) return;
  const kind = tank.heal.kind;
  tank.heal = null;
  tank.healProgress = 0;
  state.stats[tank.team].healsInterrupted++;
  state.events.push({
    kind: 'healCancel',
    side: tank.team,
    tankIndex: tank.index,
    ownerIndex: tank.index,
    healKind: kind,
    x: tank.x,
    y: tank.y,
  });
}

function cancelAmpChannel(state, tank) {
  if (!tank.ampChannel) return;
  tank.ampChannel = null;
  state.events.push({
    kind: 'ampCancel',
    side: tank.team,
    tankIndex: tank.index,
    ownerIndex: tank.index,
    x: tank.x,
    y: tank.y,
  });
}

function canUseHeal(tank, kind) {
  if (!tank.supplies[kind] || tank.supplies[kind] <= 0) return false;
  if (kind === 'cell' || kind === 'battery') return tank.shield < tank.maxShield;
  if (kind === 'medkit') return tank.hp < tank.maxHp;
  return false;
}

function getSmokeFields(state) {
  const res = [];
  for (let i = 0; i < state.fields.length; i++) {
    if (state.fields[i].kind === 'smoke') res.push(state.fields[i]);
  }
  return res;
}

function startReload(state, tank, slot, wCfg) {
  const empty = slot.ammo <= 0;
  const ticks = empty
    ? (wCfg.emptyReloadTicks ?? wCfg.reloadTicks ?? 60)
    : (wCfg.reloadTicks ?? 45);
  tank.reloadTicks = ticks;
  tank.reloadTotalTicks = ticks;
  tank.burstRemaining = 0;
  cancelAmpChannel(state, tank);
  tank.choke = 0;
  state.events.push({
    kind: 'reloadStart',
    side: tank.team,
    tankIndex: tank.index,
    ownerIndex: tank.index,
    weaponId: wCfg.id,
    empty,
    x: tank.x,
    y: tank.y,
  });
}

function resetWeaponDynamics(tank, wCfg) {
  tank.fireCdSec = 0;
  tank.fireCd = 0;
  tank.burstRemaining = 0;
  tank.recoilStep = 0;
  tank.recoilResetTicks = 0;
  tank.recoilOffsetDeg = 0;
  tank.bloomDeg = 0;
  tank.choke = 0;
  tank.ampChannel = null;
  tank.spin = 0;
  tank.currentRpm = wCfg.rpm ?? 600;
  tank.ads = false;
  tank.adsProgress = 0;
}

function stepTankActionsAndMovement(state, tank, act) {
  if (!tank.alive) return;
  const rules = state.rules;
  const move = rules.move;
  const dt = rules.dt;
  const flags = state.flags;
  const hero = HEROES[tank.heroId] || HEROES.wraith;

  const action = act || {};
  const wantsFire = !!action.fire;
  const wantsAds = !!action.ads;
  if (!state.isRange) stepInteraction(state, tank, action);

  // Decrement generic timers
  if (tank.slideCd > 0) tank.slideCd--;
  if (tank.fireCdSec > 0) tank.fireCdSec -= dt;
  if (tank.firingTicks > 0) tank.firingTicks--;
  if (tank.dashCd > 0) tank.dashCd--;
  if (tank.doubleTimeTicks > 0) tank.doubleTimeTicks--;
  if (tank.doubleTimeCd > 0) tank.doubleTimeCd--;
  if (tank.sentinelAmpTicks > 0) tank.sentinelAmpTicks--;
  if (tank.scanRevealByTeam[0] > 0) tank.scanRevealByTeam[0]--;
  if (tank.scanRevealByTeam[1] > 0) tank.scanRevealByTeam[1]--;
  tank.scanRevealTicks = Math.max(tank.scanRevealByTeam[0], tank.scanRevealByTeam[1]);
  if (tank.hitFlashTicks > 0) tank.hitFlashTicks--;
  if (tank.snareTicks > 0) tank.snareTicks--;
  if (tank.jumpBuffer > 0) tank.jumpBuffer--;

  // Gibraltar gun shield regeneration
  if (flags.heroes && tank.heroId === 'gibraltar') {
    if (tank.gunShieldRegenCd > 0) {
      tank.gunShieldRegenCd--;
      if (tank.gunShieldRegenCd === 0) {
        tank.gunShield = tank.maxGunShield;
      }
    }
  }

  // Weapon swap countdown
  if (tank.swapTicks > 0) {
    tank.swapTicks--;
    if (tank.swapTicks === 0) tank.swapTotalTicks = 0;
  }

  // Reload countdown
  if (tank.reloadTicks > 0) {
    tank.reloadTicks--;
    if (tank.reloadTicks === 0) {
      const slot = tank.weapons[tank.activeSlot];
      slot.ammo = slot.magSize;
      tank.reloadTotalTicks = 0;
      state.events.push({
        kind: 'reloadDone',
        side: tank.team,
        tankIndex: tank.index,
        ownerIndex: tank.index,
        weaponId: slot.id,
        x: tank.x,
        y: tank.y,
      });
    }
  }

  // Weapon switch (locked to slot 0 when weaponSwitch flag is disabled)
  if (!flags.weaponSwitch) {
    if (tank.activeSlot !== 0) {
      tank.activeSlot = 0;
      const w0 = WEAPONS[tank.weapons[0].id] || WEAPONS.hemlok;
      tank.swapTicks = 0;
      tank.swapTotalTicks = 0;
      tank.reloadTicks = 0;
      tank.reloadTotalTicks = 0;
      cancelAmpChannel(state, tank);
      resetWeaponDynamics(tank, w0);
    }
  } else if ((action.weapon === 0 || action.weapon === 1) && action.weapon !== tank.activeSlot) {
    tank.activeSlot = action.weapon;
    const wCfgSw = WEAPONS[tank.weapons[tank.activeSlot].id] || WEAPONS.hemlok;
    tank.swapTicks = wCfgSw.swapTicks ?? 12;
    tank.swapTotalTicks = tank.swapTicks;
    tank.reloadTicks = 0;
    tank.reloadTotalTicks = 0;
    cancelAmpChannel(state, tank);
    resetWeaponDynamics(tank, wCfgSw);
    if (tank.heal) cancelHeal(state, tank);
  }

  const activeSlot = tank.weapons[tank.activeSlot];
  const wCfg = WEAPONS[activeSlot.id] || WEAPONS.hemlok;

  // Turn rate: slower while actively firing or ADSing (move.fireTurnRadPerSec), faster otherwise
  const isFiringTurn =
    tank.firingTicks > 0 ||
    tank.adsProgress >= 0.5 ||
    (wantsFire &&
      !tank.phased &&
      tank.tactical.phase !== 'windup' &&
      tank.swapTicks === 0 &&
      tank.reloadTicks === 0 &&
      !tank.heal &&
      !tank.ampChannel &&
      activeSlot.ammo > 0);
  const turnRate = isFiringTurn
    ? (move.fireTurnRadPerSec ?? move.maxTurnRadPerSec)
    : move.maxTurnRadPerSec;
  const turnInput = clamp(Number(action.turn) || 0, -1, 1);
  const maxTurnDelta = move.angularAcceleration * dt;
  tank.angularVelocity += clamp(turnInput * turnRate - tank.angularVelocity, -maxTurnDelta, maxTurnDelta);
  tank.angle = wrapAngle(tank.angle + tank.angularVelocity * dt);

  // Tactical state machine
  stepTactical(state, tank, action, hero);

  // Healing handling
  if (wantsFire && tank.heal) {
    cancelHeal(state, tank);
  }

  if (flags.healing && !tank.phased && tank.tactical.phase !== 'windup') {
    const reqHeal = action.heal;
    if (reqHeal === null || reqHeal === false || reqHeal === 'cancel') {
      if (tank.heal) cancelHeal(state, tank);
    } else if (reqHeal === 'cell' || reqHeal === 'battery' || reqHeal === 'medkit') {
      if (tank.heal && tank.heal.kind !== reqHeal) {
        cancelHeal(state, tank);
      }
      if (!tank.heal && !wantsFire && canUseHeal(tank, reqHeal)) {
        const baseTicks = rules.healTicks[reqHeal] || 90;
        const scale = rules.healScale > 0 ? rules.healScale : 1.0;
        const totalTicks = Math.max(1, Math.round(baseTicks * scale));
        tank.heal = { kind: reqHeal, ticksLeft: totalTicks, totalTicks };
        tank.healProgress = 0;
        tank.burstRemaining = 0;
        tank.reloadTicks = 0;
        tank.reloadTotalTicks = 0;
        cancelAmpChannel(state, tank);
        state.stats[tank.team].healsStarted++;
        state.events.push({
          kind: 'healStart',
          side: tank.team,
          tankIndex: tank.index,
          ownerIndex: tank.index,
          healKind: reqHeal,
          x: tank.x,
          y: tank.y,
        });
        addSound(state, tank.index, tank.team, 'heal', tank.x, tank.y, rules.vision.soundHealRange);
      }
    }
  } else if (tank.heal && (tank.phased || tank.tactical.phase === 'windup')) {
    cancelHeal(state, tank);
  }

  // Advance active heal
  if (tank.heal) {
    tank.heal.ticksLeft--;
    tank.healProgress = clamp(1 - tank.heal.ticksLeft / tank.heal.totalTicks, 0, 1);
    if (tank.heal.ticksLeft > 0 && tank.heal.ticksLeft % 18 === 0) {
      addSound(state, tank.index, tank.team, 'heal', tank.x, tank.y, rules.vision.soundHealRange);
    }
    if (tank.heal.ticksLeft <= 0) {
      const hKind = tank.heal.kind;
      tank.supplies[hKind] = Math.max(0, tank.supplies[hKind] - 1);
      if (hKind === 'cell') {
        tank.shield = Math.min(tank.maxShield, tank.shield + rules.vitals.shieldCellSize);
      } else if (hKind === 'battery') {
        tank.shield = tank.maxShield;
      } else if (hKind === 'medkit') {
        tank.hp = tank.maxHp;
      }
      tank.heal = null;
      tank.healProgress = 0;
      state.stats[tank.team].healsCompleted++;
      state.events.push({
        kind: 'healDone',
        side: tank.team,
        tankIndex: tank.index,
        ownerIndex: tank.index,
        healKind: hKind,
        x: tank.x,
        y: tank.y,
      });
    }
  } else {
    tank.healProgress = 0;
  }

  // Sentinel Shield-Cell Amp channel (allowed even at ammo === 0 / interrupts reload; auto-reloads mag on finish)
  const wantsCharge = !!action.chargeWeapon;
  if (wCfg.id === 'sentinel') {
    if (
      tank.ampChannel &&
      (wantsFire ||
        action.reload ||
        action.cancelCharge ||
        tank.heal ||
        tank.phased ||
        tank.tactical.phase === 'windup' ||
        tank.swapTicks > 0)
    ) {
      cancelAmpChannel(state, tank);
    }
    const cellCost = wCfg.ampCellCost ?? 1;
    if (
      wantsCharge &&
      !tank.wasChargeWeapon &&
      !tank.ampChannel &&
      !wantsFire &&
      !tank.heal &&
      !tank.phased &&
      tank.tactical.phase !== 'windup' &&
      tank.swapTicks === 0 &&
      tank.supplies.cell >= cellCost
    ) {
      const total = wCfg.ampChargeTicks ?? 75;
      tank.ampChannel = { ticksLeft: total, totalTicks: total };
      tank.reloadTicks = 0;
      tank.reloadTotalTicks = 0;
      state.events.push({
        kind: 'ampStart',
        side: tank.team,
        tankIndex: tank.index,
        ownerIndex: tank.index,
        x: tank.x,
        y: tank.y,
      });
      addSound(state, tank.index, tank.team, 'heal', tank.x, tank.y, rules.vision.soundHealRange);
    }
    if (tank.ampChannel) {
      tank.ampChannel.ticksLeft--;
      if (tank.ampChannel.ticksLeft > 0 && tank.ampChannel.ticksLeft % 23 === 0) {
        addSound(state, tank.index, tank.team, 'heal', tank.x, tank.y, rules.vision.soundHealRange);
      }
      if (tank.ampChannel.ticksLeft <= 0) {
        tank.supplies.cell = Math.max(0, tank.supplies.cell - cellCost);
        tank.sentinelAmpMaxTicks = wCfg.ampDurationTicks ?? 3600;
        tank.sentinelAmpTicks = tank.sentinelAmpMaxTicks;
        if (wCfg.ampReloadsMag) {
          activeSlot.ammo = wCfg.magSize;
          tank.reloadTicks = 0;
          tank.reloadTotalTicks = 0;
        }
        tank.ampChannel = null;
        state.events.push({
          kind: 'ampReady',
          side: tank.team,
          tankIndex: tank.index,
          ownerIndex: tank.index,
          x: tank.x,
          y: tank.y,
        });
      }
    }
  } else {
    cancelAmpChannel(state, tank);
  }
  tank.wasChargeWeapon = wantsCharge;

  // Explicit reload request (tactical vs empty reload)
  if (
    action.reload &&
    tank.reloadTicks === 0 &&
    tank.swapTicks === 0 &&
    !tank.heal &&
    !tank.phased &&
    activeSlot.ammo < activeSlot.magSize
  ) {
    startReload(state, tank, activeSlot, wCfg);
  }

  // Firing & ADS gate
  const canFire =
    !tank.phased &&
    tank.tactical.phase !== 'windup' &&
    !(tank.heroId === 'wraith' && tank.tactical.phase === 'recovery') &&
    tank.swapTicks === 0 &&
    tank.reloadTicks === 0 &&
    !tank.heal &&
    !tank.ampChannel;

  // ADS transition progress (0 = hipfire, 1 = full ADS)
  const canAds = canFire && tank.dashTicks === 0;
  const adsInTicks = Math.max(1, wCfg.adsInTicks ?? 5);
  const adsOutTicks = Math.max(1, wCfg.adsOutTicks ?? 3);
  if (wantsAds && canAds) {
    tank.adsProgress = Math.min(1, tank.adsProgress + 1 / adsInTicks);
  } else {
    tank.adsProgress = Math.max(0, tank.adsProgress - 1 / adsOutTicks);
  }
  tank.ads = wantsAds && canAds && tank.adsProgress >= 0.5;

  // Devotion Spin-Up / Spin-Down
  if (wCfg.id === 'devotion') {
    const upSec = wCfg.spinUpSec ?? 1.5;
    const downSec = wCfg.spinDownSec ?? 0.65;
    if (wantsFire && canFire && activeSlot.ammo > 0) {
      tank.spin = Math.min(1, tank.spin + dt / upSec);
    } else {
      tank.spin = Math.max(0, tank.spin - dt / downSec);
    }
    const rpmMin = wCfg.rpmMin ?? 300;
    const rpmMax = wCfg.rpmMax ?? 900;
    tank.currentRpm = rpmMin + (rpmMax - rpmMin) * tank.spin;
  } else {
    tank.spin = 0;
    tank.currentRpm = wCfg.rpm ?? 600;
  }

  // Float-time fire accumulator + discrete 30 Hz burst sequencer (e.g. Hemlok 3-round burst)
  tank.firing = false;
  if (wCfg.burstCount > 1) {
    if (!canFire || activeSlot.ammo <= 0) {
      tank.burstRemaining = 0;
    }
    if (canFire && activeSlot.ammo <= 0 && wantsFire) {
      startReload(state, tank, activeSlot, wCfg);
      if (tank.fireCdSec < 0) tank.fireCdSec = 0;
    } else if (canFire && activeSlot.ammo > 0 && (wantsFire || tank.burstRemaining > 0)) {
      if (tank.fireCdSec <= 1e-6) {
        if (tank.burstRemaining <= 0) {
          tank.burstRemaining = wCfg.burstCount;
        }
        fireWeapon(state, tank, activeSlot, wCfg);
        tank.burstRemaining = Math.max(0, tank.burstRemaining - 1);
        if (activeSlot.ammo <= 0) {
          tank.burstRemaining = 0;
          tank.fireCdSec = 0;
        } else {
          const nextTicks = tank.burstRemaining > 0
            ? (wCfg.burstIntervalTicks ?? 2)
            : (wCfg.burstDelayTicks ?? 8);
          tank.fireCdSec = nextTicks * dt;
        }
      }
    } else if (tank.fireCdSec < 0) {
      tank.fireCdSec = 0;
    }
  } else {
    tank.burstRemaining = 0;
    if (wantsFire && canFire) {
      if (activeSlot.ammo <= 0) {
        startReload(state, tank, activeSlot, wCfg);
        if (tank.fireCdSec < 0) tank.fireCdSec = 0;
      } else {
        if (tank.fireCdSec < -dt) tank.fireCdSec = 0;
        while (tank.fireCdSec <= 1e-6 && activeSlot.ammo > 0) {
          fireWeapon(state, tank, activeSlot, wCfg);
          const intervalSec = 60 / Math.max(1, tank.currentRpm);
          tank.fireCdSec += intervalSec;
        }
      }
    } else if (tank.fireCdSec < 0) {
      tank.fireCdSec = 0;
    }
  }
  tank.fireCd = tank.fireCdSec > 1e-6 ? Math.ceil(tank.fireCdSec / dt - 1e-6) : 0;

  // Recoil & dynamic bloom recovery when not firing (avoid decaying between cyclic shots or mid-burst)
  if (!tank.firing) {
    tank.recoilResetTicks++;
    const holdingAuto = wCfg.burstCount > 1
      ? (tank.burstRemaining > 0 && canFire && activeSlot.ammo > 0)
      : (wantsFire && canFire && activeSlot.ammo > 0);
    if (!holdingAuto || tank.recoilResetTicks >= 6) {
      const bloomDecay = wCfg.bloomDecayDegPerSec ?? 12;
      tank.bloomDeg = Math.max(0, tank.bloomDeg - bloomDecay * dt);
    }
    if (tank.recoilResetTicks >= 6) {
      tank.recoilStep = 0;
      const rDecay = 20 * dt;
      if (Math.abs(tank.recoilOffsetDeg) <= rDecay) {
        tank.recoilOffsetDeg = 0;
      } else {
        tank.recoilOffsetDeg -= Math.sign(tank.recoilOffsetDeg) * rDecay;
      }
    }
  }

  // Movement inputs relative to aim angle
  let fwd = clamp(Number(action.forward) || 0, -1, 1);
  let str = clamp(Number(action.strafe) || 0, -1, 1);
  const mag = Math.hypot(fwd, str);
  if (mag > 1) {
    fwd /= mag;
    str /= mag;
  }

  const fx = Math.cos(tank.angle);
  const fy = Math.sin(tank.angle);
  const rx = -Math.sin(tank.angle);
  const ry = Math.cos(tank.angle);
  const wishX = fx * fwd + rx * str;
  const wishY = fy * fwd + ry * str;
  const wishMag = Math.hypot(wishX, wishY);

  // Ash passive Dash replaces normal Jump (when heroes flag enabled)
  const isAshDash = flags.heroes && tank.heroId === 'ash';
  const wantsJump = !!action.jump;
  if (isAshDash) {
    const wantsDash = wantsJump || !!action.dash;
    if (wantsDash && !tank.wasDash && tank.dashCd === 0) {
      const p = hero.params;
      const dx = wishMag > 0.1 ? wishX / wishMag : fx;
      const dy = wishMag > 0.1 ? wishY / wishMag : fy;
      tank.dashDirX = dx;
      tank.dashDirY = dy;
      tank.dashTicks = p.dashTicks || 8;
      tank.dashCd = p.dashCdTicks || 105;
      if (tank.sliding) tank.slideCd = move.slideCooldownTicks;
      tank.sliding = false;
      tank.slideSpeed = 0;
      tank.slideTicks = 0;
      tank.slideTicksElapsed = 0;
      tank.jumpBuffer = 0;
      state.stats[tank.team].dashesUsed++;
      state.events.push({ kind: 'dash', side: tank.team, ownerIndex: tank.index, x: tank.x, y: tank.y });
      addSound(state, tank.index, tank.team, 'slide', tank.x, tank.y, rules.vision.soundSlideRange);
    }
    tank.wasDash = wantsDash;
    tank.wasJump = wantsJump;
  } else {
    tank.wasDash = false;
    if (flags.slideJump && wantsJump && !tank.wasJump) {
      tank.jumpBuffer = move.inputBufferTicks || 5;
    }
    tank.wasJump = wantsJump;
  }

  // Hold-to-Slide with committed ramp-up + linear decay to 0 + post-exit/post-landing CD
  const wantsSlide = !!(action.slide || action.crouch);
  const curSpeed = Math.hypot(tank.vx, tank.vy);
  const rampTicks = Math.max(1, move.slideRampTicks ?? 5);
  const peakSpeed = move.slidePeakSpeed ?? 390;
  const slideDecel = move.slideDecelPerSec ?? 320;

  if (
    flags.slideJump &&
    tank.airTicks === 0 &&
    !tank.sliding &&
    tank.slideCd === 0 &&
    wantsSlide &&
    !tank.wasCrouch &&
    curSpeed >= move.slideMinSpeed
  ) {
    const dirX = curSpeed > 1 ? tank.vx / curSpeed : fx;
    const dirY = curSpeed > 1 ? tank.vy / curSpeed : fy;
    const tick0Speed = curSpeed + (peakSpeed - curSpeed) * (1 / rampTicks);
    tank.sliding = true;
    tank.slideDirX = dirX;
    tank.slideDirY = dirY;
    tank.slideBaseSpeed = curSpeed;
    tank.slideSpeed = tick0Speed;
    tank.slideTicksElapsed = 0;
    tank.slideTicks = Math.max(1, rampTicks + Math.ceil(peakSpeed / Math.max(1, slideDecel * dt)));
    tank.vx = dirX * tick0Speed;
    tank.vy = dirY * tick0Speed;
    state.stats[tank.team].slides++;
    state.events.push({ kind: 'slide', side: tank.team, ownerIndex: tank.index, x: tank.x, y: tank.y });
    addSound(state, tank.index, tank.team, 'slide', tank.x, tank.y, rules.vision.soundSlideRange);
  } else if (tank.sliding && !wantsSlide && !(flags.slideJump && !isAshDash && tank.jumpBuffer > 0)) {
    // Release Slide (without jumping) -> stand up immediately and start full post-exit cooldown
    tank.sliding = false;
    tank.slideSpeed = 0;
    tank.slideTicks = 0;
    tank.slideTicksElapsed = 0;
    tank.slideCd = move.slideCooldownTicks;
  }
  tank.wasCrouch = wantsSlide;

  // Execute buffered jump (Slide-Jump latches current tick's actual speed; CD starts on landing!)
  if (!isAshDash && flags.slideJump && tank.jumpBuffer > 0 && tank.airTicks === 0) {
    tank.jumpBuffer = 0;
    tank.airTicks = move.airTimeTicks;
    tank.airTotalTicks = move.airTimeTicks;
    if (tank.sliding) {
      tank.vx = tank.slideDirX * tank.slideSpeed;
      tank.vy = tank.slideDirY * tank.slideSpeed;
      tank.sliding = false;
      tank.slideSpeed = 0;
      tank.slideTicks = 0;
      tank.slideTicksElapsed = 0;
      tank.wasSlideJump = true;
    } else {
      tank.wasSlideJump = false;
    }
    state.stats[tank.team].jumps++;
    state.events.push({ kind: 'jump', side: tank.team, ownerIndex: tank.index, x: tank.x, y: tank.y });
  }

  // Velocity update by movement state
  tank.crouching = false;
  if (tank.dashTicks > 0) {
    const dashSpeed = hero.params.dashSpeed || 393.75;
    tank.vx = tank.dashDirX * dashSpeed;
    tank.vy = tank.dashDirY * dashSpeed;
    tank.dashTicks--;
    tank.state = tank.airTicks > 0 ? 'air' : 'slide';
  } else if (tank.airTicks > 0) {
    // Airborne: zero ground friction, zero firing slowdown, free aim/shoot,
    // weak side airControl + gentle reverse air-brake when holding opposite flight vector.
    tank.state = 'air';
    if (wishMag > 0.05) {
      const wx = wishX / wishMag;
      const wy = wishY / wishMag;
      const prevSpeed = Math.hypot(tank.vx, tank.vy);
      if (prevSpeed > 1) {
        const vxDir = tank.vx / prevSpeed;
        const vyDir = tank.vy / prevSpeed;
        const dot = wx * vxDir + wy * vyDir;
        if (dot < -0.35) {
          const brake = (move.airReverseDecelPerSec ?? 220) * dt;
          const nextSpeed = Math.max(0, prevSpeed - brake);
          tank.vx = vxDir * nextSpeed;
          tank.vy = vyDir * nextSpeed;
        } else {
          const airAccel = move.accel * move.airControl * dt;
          const maxAirSpeed = Math.max(prevSpeed, move.walkSpeed);
          tank.vx += wx * airAccel;
          tank.vy += wy * airAccel;
          const newSpeed = Math.hypot(tank.vx, tank.vy);
          if (newSpeed > maxAirSpeed && newSpeed > 0) {
            tank.vx = (tank.vx / newSpeed) * maxAirSpeed;
            tank.vy = (tank.vy / newSpeed) * maxAirSpeed;
          }
        }
      } else {
        const airAccel = move.accel * move.airControl * dt;
        tank.vx += wx * airAccel;
        tank.vy += wy * airAccel;
        const newSpeed = Math.hypot(tank.vx, tank.vy);
        if (newSpeed > move.walkSpeed && newSpeed > 0) {
          tank.vx = (tank.vx / newSpeed) * move.walkSpeed;
          tank.vy = (tank.vy / newSpeed) * move.walkSpeed;
        }
      }
    }
    tank.airTicks--;
    if (tank.airTicks === 0) {
      tank.airTotalTicks = 0;
      if (tank.wasSlideJump) {
        // Touchdown from Slide-Jump: start full 2.0s post-landing CD and cap speed to <= sprintSpeed
        tank.wasSlideJump = false;
        tank.slideCd = move.slideCooldownTicks;
        const landSpd = Math.hypot(tank.vx, tank.vy);
        if (landSpd > move.sprintSpeed && landSpd > 0) {
          tank.vx = (tank.vx / landSpd) * move.sprintSpeed;
          tank.vy = (tank.vy / landSpd) * move.sprintSpeed;
        }
      }
    }
  } else if (tank.sliding) {
    // Committed ramp-up (base -> 390), then linear decay to 0
    if (tank.slideTicksElapsed < rampTicks) {
      const frac = (tank.slideTicksElapsed + 1) / rampTicks;
      tank.slideSpeed = tank.slideBaseSpeed + (peakSpeed - tank.slideBaseSpeed) * frac;
    } else {
      tank.slideSpeed = Math.max(0, tank.slideSpeed - slideDecel * dt);
    }
    tank.slideTicksElapsed++;
    if (tank.slideSpeed <= 0) {
      tank.vx = 0;
      tank.vy = 0;
      tank.sliding = false;
      tank.slideTicks = 0;
      tank.slideTicksElapsed = 0;
      tank.slideCd = move.slideCooldownTicks;
      tank.state = tank.heal ? 'heal' : 'walk';
    } else {
      tank.state = 'slide';
      tank.crouching = true;
      tank.vx = tank.slideDirX * tank.slideSpeed;
      tank.vy = tank.slideDirY * tank.slideSpeed;
      tank.slideTicks = Math.max(1, Math.ceil(tank.slideSpeed / Math.max(1, slideDecel * dt)));
    }
  } else {
    // Grounded movement (auto-sprint active when moving forward without firing/channeling/ADS)
    const isFiringState = wantsFire || tank.firingTicks > 0;
    const isChanneling = !!(tank.heal || tank.ampChannel);
    const isAdsing = tank.adsProgress > 0.05 || (wantsAds && canAds);
    const canSprint =
      fwd > 0.55 &&
      Math.abs(str) <= 0.75 &&
      !isFiringState &&
      !isChanneling &&
      !isAdsing;

    let maxSpeed = move.walkSpeed;
    if (canSprint) {
      maxSpeed = move.sprintSpeed;
      tank.state = 'sprint';
    } else {
      if (wishMag > 1e-4) {
        const fwdScale = fwd >= 0 ? 1.0 : move.backMult;
        const scaledMag = Math.hypot(fwd * fwdScale, str * move.strafeMult);
        maxSpeed *= scaledMag / wishMag;
      }
      if (isChanneling) {
        maxSpeed *= move.healMult;
        tank.state = 'heal';
      } else {
        tank.state = 'walk';
      }
      if (tank.adsProgress > 0) {
        const adsMult = wCfg.adsMoveMult ?? wCfg.fireMoveMult ?? 1.0;
        maxSpeed *= 1 + (adsMult - 1) * tank.adsProgress;
      }
    }

    // Hero speed buffs
    if (flags.heroes) {
      if (tank.phased) maxSpeed *= (hero.params.speedMult || 1.28);
      if (tank.doubleTimeTicks > 0) maxSpeed *= (hero.params.doubleTimeMult || 1.28);
    }

    const targetVx = wishX * maxSpeed;
    const targetVy = wishY * maxSpeed;
    const dvx = targetVx - tank.vx;
    const dvy = targetVy - tank.vy;
    const dv = Math.hypot(dvx, dvy);
    const curSpd = Math.hypot(tank.vx, tank.vy);
    // Smoothly brake excess speed (e.g. releasing Slide early above sprintSpeed) using decel
    const rate = (wishMag > 0.05 && curSpd <= maxSpeed + 1 ? move.accel : move.decel) * dt;
    if (dv <= rate) {
      tank.vx = targetVx;
      tank.vy = targetVy;
    } else if (dv > 0) {
      tank.vx += (dvx / dv) * rate;
      tank.vy += (dvy / dv) * rate;
    }
  }

  tank.crouching = tank.state === 'slide';

  // Integrate position & resolve map collisions
  const prevX = tank.x;
  const prevY = tank.y;
  tank.x += tank.vx * dt;
  tank.y += tank.vy * dt;

  // Ash Snare tether clamp (Wraith phase breaks tether)
  if (tank.phased) {
    tank.snareTicks = 0;
  } else if (tank.snareTicks > 0) {
    const sdx = tank.x - tank.snareX;
    const sdy = tank.y - tank.snareY;
    const sd = Math.hypot(sdx, sdy);
    if (sd > tank.snareRadius && sd > 1e-6) {
      const nx = sdx / sd;
      const ny = sdy / sd;
      tank.x = tank.snareX + nx * tank.snareRadius;
      tank.y = tank.snareY + ny * tank.snareRadius;
      const outDot = tank.vx * nx + tank.vy * ny;
      if (outDot > 0) {
        tank.vx -= outDot * nx;
        tank.vy -= outDot * ny;
      }
    }
  }

  const col = resolveCircleRects(tank.x, tank.y, tank.radius, state.solidRects, state.map);
  if (col.hit) {
    const actualDx = col.x - prevX;
    const actualDy = col.y - prevY;
    tank.x = col.x;
    tank.y = col.y;
    const stepVx = actualDx / dt;
    const stepVy = actualDy / dt;
    if (Math.hypot(stepVx, stepVy) < Math.hypot(tank.vx, tank.vy)) {
      tank.vx = stepVx;
      tank.vy = stepVy;
    }
  }

  // Firing Range bounded player zone clamp
  if (state.isRange && state.map.playerZone) {
    const pz = state.map.playerZone;
    const minX = pz.x + tank.radius;
    const maxX = pz.x + pz.w - tank.radius;
    const minY = pz.y + tank.radius;
    const maxY = pz.y + pz.h - tank.radius;
    const cx = clamp(tank.x, minX, maxX);
    const cy = clamp(tank.y, minY, maxY);
    if (cx !== tank.x) {
      tank.x = cx;
      tank.vx = 0;
    }
    if (cy !== tank.y) {
      tank.y = cy;
      tank.vy = 0;
    }
  }

  tank.speed = Math.hypot(tank.vx, tank.vy);

  // Peacekeeper Precision Choke (charges ONLY while in ADS & ready; decays when exiting ADS/reloading/healing)
  if (wCfg.id === 'peacekeeper') {
    if (!tank.firing) {
      const canChoke =
        wantsAds &&
        canAds &&
        tank.adsProgress >= 0.85 &&
        activeSlot.ammo > 0 &&
        tank.fireCdSec <= 1e-6 &&
        tank.state !== 'sprint';
      if (canChoke) {
        tank.choke = Math.min(1, tank.choke + dt / (wCfg.chokeChargeSec ?? 1.2));
      } else {
        tank.choke = Math.max(0, tank.choke - dt / (wCfg.chokeDecaySec ?? 0.5));
      }
    }
  } else {
    tank.choke = 0;
  }

  // Gibraltar gun shield active flag (active ONLY while in ADS)
  if (flags.heroes && tank.heroId === 'gibraltar') {
    tank.gunShieldActive = tank.gunShield > 0 && wantsAds && canAds && tank.adsProgress >= 0.65;
  } else {
    tank.gunShieldActive = false;
  }

  // Sprint footstep sound
  if (tank.state === 'sprint' && tank.speed > 160 && state.tick % 12 === 0) {
    addSound(state, tank.index, tank.team, 'sprint', tank.x, tank.y, rules.vision.soundSprintRange);
  }

  // Wraith phase trail
  if (tank.phased) {
    tank.phaseTrail.push({ x: tank.x, y: tank.y, ticksLeft: 21, maxTicks: 21 });
    if (tank.phaseTrail.length > 20) tank.phaseTrail.shift();
  }
  for (let i = tank.phaseTrail.length - 1; i >= 0; i--) {
    tank.phaseTrail[i].ticksLeft--;
    if (tank.phaseTrail[i].ticksLeft <= 0) tank.phaseTrail.splice(i, 1);
  }

  // Footprints for Bloodhound passive
  const moved = dist(prevX, prevY, tank.x, tank.y);
  if (tank.airTicks === 0 && moved > 0.5) {
    tank.footprintDist += moved;
    if (tank.footprintDist >= 42) {
      tank.footprintDist -= 42;
      const maxAge = HEROES.bloodhound?.params?.footprintMaxAgeTicks || 180;
      state.footprints.push({
        ownerIndex: tank.index,
        team: tank.team,
        side: tank.team,
        x: tank.x,
        y: tank.y,
        angle: Math.atan2(tank.y - prevY, tank.x - prevX),
        tick: state.tick,
        ageTicks: 0,
        maxAgeTicks: maxAge,
      });
    }
  }
}

function stepTactical(state, tank, action, hero) {
  const tac = tank.tactical;
  const wantsTac = !!action.tactical;
  const infiniteQ = state.isRange && !!state.flags.infiniteTactical;

  if (infiniteQ && tac.phase === 'cd') {
    tac.phase = 'ready';
    tac.ticksLeft = 0;
    tac.totalTicks = 0;
  }

  if (state.flags.heroes && wantsTac && !tank.wasTactical && tac.phase === 'ready') {
    if (tank.heal) cancelHeal(state, tank);
    tac.phase = 'windup';
    tac.ticksLeft = Math.max(1, hero.windupTicks || 5);
    tac.totalTicks = tac.ticksLeft;
    state.stats[tank.team].tacticalsUsed++;
  }
  tank.wasTactical = wantsTac;

  if (tac.phase === 'ready') return;

  tac.ticksLeft--;
  if (tac.ticksLeft > 0) return;

  if (tac.phase === 'windup') {
    tac.phase = 'active';
    const actTicks = (infiniteQ && tank.heroId !== 'wraith')
      ? Math.min(hero.activeTicks || 6, 6)
      : (hero.activeTicks || 6);
    tac.ticksLeft = Math.max(1, actTicks);
    tac.totalTicks = tac.ticksLeft;
    activateHeroTactical(state, tank, hero);
  } else if (tac.phase === 'active') {
    if (tank.heroId === 'wraith') {
      tank.phased = false;
    }
    tac.phase = 'recovery';
    tac.ticksLeft = Math.max(1, hero.recoveryTicks || 5);
    tac.totalTicks = tac.ticksLeft;
  } else if (tac.phase === 'recovery') {
    if (infiniteQ) {
      tac.phase = 'ready';
      tac.ticksLeft = 0;
      tac.totalTicks = 0;
    } else {
      tac.phase = 'cd';
      tac.ticksLeft = Math.max(1, hero.cooldownTicks || 270);
      tac.totalTicks = tac.ticksLeft;
    }
  } else if (tac.phase === 'cd') {
    tac.phase = 'ready';
    tac.ticksLeft = 0;
    tac.totalTicks = 0;
  }
}

function activateHeroTactical(state, tank, hero) {
  const p = hero.params || {};
  const cos = Math.cos(tank.angle);
  const sin = Math.sin(tank.angle);
  const muzzleX = tank.x + cos * (tank.radius + 8);
  const muzzleY = tank.y + sin * (tank.radius + 8);

  if (hero.id === 'wraith') {
    tank.phased = true;
    tank.snareTicks = 0;
    state.events.push({ kind: 'phase', side: tank.team, ownerIndex: tank.index, x: tank.x, y: tank.y });
    addSound(state, tank.index, tank.team, 'tactical', tank.x, tank.y, 260);
  } else if (hero.id === 'ash') {
    const speed = p.snareSpeed || 460;
    state.gadgets.push({
      id: state.nextId++,
      kind: 'snare',
      ownerIndex: tank.index,
      team: tank.team,
      side: tank.team,
      x: muzzleX,
      y: muzzleY,
      vx: cos * speed,
      vy: sin * speed,
      phase: 'flying',
      distTraveled: 0,
      maxTravel: 540,
      radius: p.snareRadius || 75,
      armTicks: p.snareArmTicks || 120,
      tetherTicks: p.snareDurationTicks || 66,
      ticksLeft: 90,
      maxTicks: 90,
      targetIndex: null,
      targetSide: null,
      targetId: null,
    });
    state.events.push({ kind: 'snare', side: tank.team, ownerIndex: tank.index, x: muzzleX, y: muzzleY, phase: 'throw' });
    addSound(state, tank.index, tank.team, 'tactical', tank.x, tank.y, 320);
  } else if (hero.id === 'gibraltar') {
    const dur = p.domeDurationTicks || 135;
    const rad = p.domeRadius || 110;
    state.fields.push({
      id: state.nextId++,
      kind: 'dome',
      ownerIndex: tank.index,
      team: tank.team,
      side: tank.team,
      x: tank.x,
      y: tank.y,
      radius: rad,
      ticksLeft: dur,
      maxTicks: dur,
    });
    state.events.push({ kind: 'dome', side: tank.team, ownerIndex: tank.index, x: tank.x, y: tank.y, radius: rad });
    addSound(state, tank.index, tank.team, 'tactical', tank.x, tank.y, 380);
  } else if (hero.id === 'bangalore') {
    const speed = p.smokeSpeed || 540;
    state.gadgets.push({
      id: state.nextId++,
      kind: 'smokeCanister',
      ownerIndex: tank.index,
      team: tank.team,
      side: tank.team,
      x: muzzleX,
      y: muzzleY,
      vx: cos * speed,
      vy: sin * speed,
      distTraveled: 0,
      maxTravel: 420,
      smokeRadius: p.smokeRadius || 105,
      smokeDuration: p.smokeDurationTicks || 180,
      ticksLeft: 60,
    });
    addSound(state, tank.index, tank.team, 'tactical', tank.x, tank.y, 360);
  } else if (hero.id === 'bloodhound') {
    const coneDeg = p.scanConeDeg || 120;
    const range = p.scanRange || 620;
    const revealTicks = p.revealTicks || 90;
    // Team-wide scan reveal of ALL enemy tanks in cone
    for (let i = 0; i < state.tanks.length; i++) {
      const other = state.tanks[i];
      if (!other.alive || other.team === tank.team) continue;
      if (isInFov(tank.x, tank.y, tank.angle, other.x, other.y, coneDeg, range)) {
        other.scanRevealByTeam[tank.team] = Math.max(other.scanRevealByTeam[tank.team], revealTicks);
        other.scanRevealTicks = Math.max(other.scanRevealByTeam[0], other.scanRevealByTeam[1]);
      }
    }
    if (state.isRange && state.targets.length > 0) {
      for (let i = 0; i < state.targets.length; i++) {
        const tgt = state.targets[i];
        if (tgt.alive && isInFov(tank.x, tank.y, tank.angle, tgt.x, tgt.y, coneDeg, range)) {
          tgt.scanRevealTicks = Math.max(tgt.scanRevealTicks, revealTicks);
        }
      }
    }
    state.events.push({
      kind: 'scan',
      side: tank.team,
      ownerIndex: tank.index,
      x: tank.x,
      y: tank.y,
      angle: tank.angle,
      coneDeg,
      range,
    });
    addSound(state, tank.index, tank.team, 'tactical', tank.x, tank.y, 520);
  } else if (hero.id === 'rampart') {
    const placeDist = p.placeDist || 44;
    const halfW = (p.wallWidth || 74) * 0.5;
    const dur = p.wallDurationTicks || 360;
    const hp = p.wallHp || 90;
    const cx = clamp(tank.x + cos * placeDist, 24, state.map.width - 24);
    const cy = clamp(tank.y + sin * placeDist, 24, state.map.height - 24);
    const px = -sin;
    const py = cos;

    // Cap at 2 active ampwalls per Rampart owner
    const existing = [];
    for (let i = 0; i < state.gadgets.length; i++) {
      const g = state.gadgets[i];
      if (g.kind === 'ampwall' && g.ownerIndex === tank.index) existing.push(i);
    }
    if (existing.length >= 2) {
      state.gadgets.splice(existing[0], 1);
    }

    state.gadgets.push({
      id: state.nextId++,
      kind: 'ampwall',
      ownerIndex: tank.index,
      team: tank.team,
      side: tank.team,
      x: cx,
      y: cy,
      angle: tank.angle,
      x1: cx - px * halfW,
      y1: cy - py * halfW,
      x2: cx + px * halfW,
      y2: cy + py * halfW,
      width: halfW * 2,
      hp,
      maxHp: hp,
      ampDamageMult: p.ampDamageMult || 1.25,
      ticksLeft: dur,
      maxTicks: dur,
    });
    state.events.push({ kind: 'ampwall', side: tank.team, ownerIndex: tank.index, x: cx, y: cy, angle: tank.angle });
    addSound(state, tank.index, tank.team, 'tactical', cx, cy, 300);
  }
}

function fireWeapon(state, tank, slot, wCfg) {
  slot.ammo = Math.max(0, slot.ammo - 1);
  const dt = state.rules.dt;
  const intervalTicks = wCfg.burstCount > 1
    ? (wCfg.burstIntervalTicks ?? 2)
    : Math.max(1, Math.round((60 / Math.max(1, tank.currentRpm)) / dt));
  tank.firingTicks = Math.min(intervalTicks + 3, 9);
  tank.firing = true;
  state.stats[tank.team].shotsFired++;
  if (state.isRange && state.rangeStats) {
    state.rangeStats.shots++;
  }

  // Deterministic recoil pattern lookup
  const pat = wCfg.recoilPatternDeg;
  const recDeg = Array.isArray(pat) && pat.length > 0 ? pat[tank.recoilStep % pat.length] : 0;
  tank.recoilOffsetDeg = recDeg;
  tank.recoilStep++;
  tank.recoilResetTicks = 0;

  // Sentinel Shield-Cell Amp
  const isSentinelAmp = wCfg.id === 'sentinel' && tank.sentinelAmpTicks > 0;
  const baseDamage = isSentinelAmp ? (wCfg.ampedDamage ?? 88) : wCfg.damage;
  const bulletColor = isSentinelAmp ? (wCfg.ampedColor ?? '#38e8ff') : wCfg.color;
  if (isSentinelAmp) {
    tank.sentinelAmpTicks = Math.max(0, tank.sentinelAmpTicks - (wCfg.ampDrainPerShotTicks ?? 450));
  }

  const cos = Math.cos(tank.angle);
  const sin = Math.sin(tank.angle);
  const muzzleX = tank.x + cos * (tank.radius + 4);
  const muzzleY = tank.y + sin * (tank.radius + 4);

  const hasPelletOffsets = Array.isArray(wCfg.pelletOffsets) && wCfg.pelletOffsets.length > 0;
  const pellets = hasPelletOffsets ? wCfg.pelletOffsets.length : Math.max(1, wCfg.pellets || 1);
  state.stats[tank.team].bulletsFired += pellets;

  const chokeVal = wCfg.id === 'peacekeeper' ? tank.choke : 0;
  const halfSpreadDeg = hasPelletOffsets
    ? (wCfg.spreadHalfDeg ?? 11.5) + ((wCfg.chokeMinHalfDeg ?? 2.2) - (wCfg.spreadHalfDeg ?? 11.5)) * chokeVal
    : 0;

  // Dual spread system: quadratic blend from wide random hipfire spread (adsProgress=0)
  // to tight ADS spread + controlled recoil pattern (adsProgress=1).
  const adsT = clamp(tank.adsProgress ?? 0, 0, 1);
  const spreadBlend = adsT * adsT;
  const hipBase = wCfg.hipBaseSpreadDeg ?? wCfg.baseSpreadDeg ?? 0;
  const adsBase = wCfg.adsBaseSpreadDeg ?? wCfg.baseSpreadDeg ?? 0;
  const hipBloom = wCfg.hipBloomPerShotDeg ?? wCfg.bloomPerShotDeg ?? 0;
  const adsBloom = wCfg.adsBloomPerShotDeg ?? wCfg.bloomPerShotDeg ?? 0;
  const hipMaxBloom = wCfg.hipMaxBloomDeg ?? wCfg.maxBloomDeg ?? 4.0;
  const adsMaxBloom = wCfg.adsMaxBloomDeg ?? wCfg.maxBloomDeg ?? 4.0;
  const curBaseSpread = hipBase + (adsBase - hipBase) * spreadBlend;
  const curBloomPerShot = hipBloom + (adsBloom - hipBloom) * spreadBlend;
  const curMaxBloom = hipMaxBloom + (adsMaxBloom - hipMaxBloom) * spreadBlend;
  const effBloom = Math.min(tank.bloomDeg, curMaxBloom);

  for (let i = 0; i < pellets; i++) {
    let totalDeg = recDeg;
    if (hasPelletOffsets) {
      const baseJit = curBaseSpread > 0 ? (state.rng() - 0.5) * 2 * curBaseSpread : 0;
      totalDeg += wCfg.pelletOffsets[i] * halfSpreadDeg + baseJit;
    } else {
      const spreadDeg = curBaseSpread + effBloom;
      if (spreadDeg > 0) {
        totalDeg += (state.rng() - 0.5) * 2 * spreadDeg;
      }
    }
    const a = tank.angle + (totalDeg * Math.PI) / 180;
    state.bullets.push({
      id: state.nextId++,
      ownerIndex: tank.index,
      team: tank.team,
      side: tank.team,
      weaponId: wCfg.id,
      spawnX: tank.x,
      spawnY: tank.y,
      x: muzzleX,
      y: muzzleY,
      prevX: muzzleX,
      prevY: muzzleY,
      vx: Math.cos(a) * wCfg.bulletSpeed,
      vy: Math.sin(a) * wCfg.bulletSpeed,
      angle: a,
      speed: wCfg.bulletSpeed,
      damage: baseDamage,
      distTraveled: 0,
      maxRange: wCfg.range,
      falloffStart: wCfg.falloffStart,
      falloffMinMult: wCfg.falloffMinMult,
      color: bulletColor,
      tracerLen: wCfg.tracerLen,
      amped: isSentinelAmp,
      rampartAmped: false,
    });
  }

  if (wCfg.id === 'peacekeeper') {
    tank.choke = 0;
  } else if (curBloomPerShot > 0) {
    tank.bloomDeg = Math.min(curMaxBloom, effBloom + curBloomPerShot);
  } else {
    tank.bloomDeg = effBloom;
  }

  state.events.push({
    kind: 'shot',
    side: tank.team,
    ownerIndex: tank.index,
    weaponId: wCfg.id,
    x: muzzleX,
    y: muzzleY,
    angle: tank.angle,
    pellets,
    choke: chokeVal,
    amped: isSentinelAmp,
    spin: tank.spin,
    rpm: tank.currentRpm,
  });
  addSound(state, tank.index, tank.team, 'fire', tank.x, tank.y, state.rules.vision.soundFireRange);

  if (slot.ammo === 0) {
    startReload(state, tank, slot, wCfg);
  }
}

function isProtectedByLowCover(spawnX, spawnY, hitX, hitY, enemy, covers) {
  if (!covers || covers.length === 0) return null;
  if (!enemy.crouching && enemy.state !== 'slide') return null;

  let bestCoverHit = null;
  for (let i = 0; i < covers.length; i++) {
    const r = covers[i];
    if (r.kind === 'rail') continue;
    const h = segmentRectHit(spawnX, spawnY, hitX, hitY, r);
    if (!h) continue;

    const ecx = clamp(enemy.x, r.x, r.x + r.w);
    const ecy = clamp(enemy.y, r.y, r.y + r.h);
    const enemyDist = dist(enemy.x, enemy.y, ecx, ecy);

    const scx = clamp(spawnX, r.x, r.x + r.w);
    const scy = clamp(spawnY, r.y, r.y + r.h);
    const shooterDist = dist(spawnX, spawnY, scx, scy);

    if (enemyDist <= 115 && shooterDist > 34) {
      if (!bestCoverHit || h.t < bestCoverHit.t) {
        bestCoverHit = h;
      }
    }
  }
  return bestCoverHit;
}

function triggerBangaloreDoubleTime(state, tank) {
  if (!state.flags.heroes || tank.heroId !== 'bangalore') return;
  if (tank.doubleTimeCd > 0) return;
  const p = HEROES.bangalore.params;
  tank.doubleTimeTicks = p.doubleTimeTicks || 48;
  tank.doubleTimeCd = p.doubleTimeCdTicks || 150;
}

function applyBulletDamage(state, bullet, target, hitX, hitY, totalDist) {
  let mult = 1.0;
  if (
    Number.isFinite(bullet.falloffStart) &&
    Number.isFinite(bullet.maxRange) &&
    bullet.falloffMinMult < 1.0 &&
    totalDist > bullet.falloffStart &&
    bullet.maxRange > bullet.falloffStart
  ) {
    const frac = clamp((totalDist - bullet.falloffStart) / (bullet.maxRange - bullet.falloffStart), 0, 1);
    mult = 1.0 + (bullet.falloffMinMult - 1.0) * frac;
  }
  let remaining = Math.max(1, Math.round(bullet.damage * mult * 10) / 10);
  let gunShieldDmg = 0;
  let shieldDmg = 0;
  let hpDmg = 0;

  // Gibraltar frontal Gun Shield check
  if (state.flags.heroes && target.heroId === 'gibraltar' && target.gunShieldActive && target.gunShield > 0) {
    const incomingAngle = Math.atan2(bullet.spawnY - target.y, bullet.spawnX - target.x);
    const halfArc = (((HEROES.gibraltar.params.gunShieldArcDeg || 110) * Math.PI) / 180) * 0.5;
    if (Math.abs(angleDiff(target.angle, incomingAngle)) <= halfArc) {
      gunShieldDmg = Math.min(target.gunShield, remaining);
      target.gunShield = Math.max(0, target.gunShield - gunShieldDmg);
      remaining -= gunShieldDmg;
      target.gunShieldRegenCd = HEROES.gibraltar.params.gunShieldRegenTicks || 210;
    }
  }

  const prevShield = target.shield;
  if (remaining > 0 && target.shield > 0) {
    shieldDmg = Math.min(target.shield, remaining);
    target.shield = Math.max(0, target.shield - shieldDmg);
    remaining -= shieldDmg;
  }

  if (remaining > 0) {
    hpDmg = Math.min(target.hp, remaining);
    target.hp = Math.max(0, target.hp - hpDmg);
  }

  const totalApplied = gunShieldDmg + shieldDmg + hpDmg;
  target.hitFlashTicks = 6;

  const teamStats = state.stats[bullet.team];
  if (teamStats) {
    teamStats.shotsHit++;
    teamStats.damageDealt += totalApplied;
  }
  const shooter = state.tanks[bullet.ownerIndex];
  if (shooter) {
    shooter.damageDealt += totalApplied;
  }

  if (prevShield > 0 && target.shield === 0) {
    if (teamStats) teamStats.shieldBroken++;
    state.events.push({
      kind: 'crack',
      side: target.team,
      targetIndex: target.index,
      x: target.x,
      y: target.y,
      maxShield: target.maxShield,
    });
  }

  state.events.push({
    kind: 'hit',
    side: bullet.team,
    ownerIndex: bullet.ownerIndex,
    targetSide: target.team,
    targetIndex: target.index,
    x: hitX,
    y: hitY,
    damage: Math.round(totalApplied),
    shieldDmg: Math.round(shieldDmg + gunShieldDmg),
    hpDmg: Math.round(hpDmg),
    gunShieldDmg: Math.round(gunShieldDmg),
    amped: bullet.amped,
  });

  // Squad-shared quantized incoming-hit alert (fixed world sector, no shooter position/distance)
  const alertDur = state.rules.vision.hitAlertDurationTicks ?? 24;
  const sectorRad = ((state.rules.vision.hitAlertSectorDeg ?? 30) * Math.PI) / 180;
  const rawIncoming = Math.atan2(-bullet.vy, -bullet.vx);
  const alertDir = wrapAngle(Math.round(rawIncoming / sectorRad) * sectorRad);
  const roundedApplied = Math.round(totalApplied);
  let mergedAlert = null;
  for (let ai = state.hitAlerts.length - 1; ai >= 0; ai--) {
    const a = state.hitAlerts[ai];
    if (
      a.team === target.team &&
      a.victimIndex === target.index &&
      a.weaponId === bullet.weaponId &&
      a.dirAngle === alertDir &&
      a.ticksLeft === alertDur
    ) {
      mergedAlert = a;
      break;
    }
  }
  if (mergedAlert) {
    mergedAlert.damage += roundedApplied;
  } else {
    state.hitAlerts.push({
      team: target.team,
      victimIndex: target.index,
      dirAngle: alertDir,
      weaponId: bullet.weaponId,
      damage: roundedApplied,
      ticksLeft: alertDur,
    });
  }

  triggerBangaloreDoubleTime(state, target);

  if (target.hp <= 0 && target.alive) {
    target.alive = false;
    target.vx = 0;
    target.vy = 0;
    target.speed = 0;
    if (target.heal) cancelHeal(state, target);
    if (target.ampChannel) cancelAmpChannel(state, target);
    if (shooter) shooter.kills++;
    if (teamStats) teamStats.kills++;
    state.events.push({
      kind: 'kill',
      killerSide: bullet.team,
      killerIndex: bullet.ownerIndex,
      victimSide: target.team,
      victimIndex: target.index,
      tankIndex: target.index,
      x: target.x,
      y: target.y,
      weaponId: bullet.weaponId,
    });
  }
}

function applyBulletDamageToTarget(state, bullet, target, hitX, hitY, totalDist) {
  let mult = 1.0;
  if (
    Number.isFinite(bullet.falloffStart) &&
    Number.isFinite(bullet.maxRange) &&
    bullet.falloffMinMult < 1.0 &&
    totalDist > bullet.falloffStart &&
    bullet.maxRange > bullet.falloffStart
  ) {
    const frac = clamp((totalDist - bullet.falloffStart) / (bullet.maxRange - bullet.falloffStart), 0, 1);
    mult = 1.0 + (bullet.falloffMinMult - 1.0) * frac;
  }
  let remaining = Math.max(1, Math.round(bullet.damage * mult * 10) / 10);
  let shieldDmg = 0;
  let hpDmg = 0;

  if (target.firstHitTick === null) {
    target.firstHitTick = state.tick;
  }

  const prevShield = target.shield;
  if (remaining > 0 && target.shield > 0) {
    shieldDmg = Math.min(target.shield, remaining);
    target.shield = Math.max(0, target.shield - shieldDmg);
    remaining -= shieldDmg;
  }
  if (remaining > 0) {
    hpDmg = Math.min(target.hp, remaining);
    target.hp = Math.max(0, target.hp - hpDmg);
  }

  const totalApplied = shieldDmg + hpDmg;
  const roundedDmg = Math.round(totalApplied);
  target.hitFlashTicks = 6;

  const teamStats = state.stats[bullet.team];
  if (teamStats) {
    teamStats.shotsHit++;
    teamStats.damageDealt += totalApplied;
  }
  const shooter = state.tanks[bullet.ownerIndex];
  if (shooter) shooter.damageDealt += totalApplied;

  if (state.rangeStats) {
    state.rangeStats.hits++;
    state.rangeStats.totalDamage += roundedDmg;
    state.rangeStats.lastDamage = roundedDmg;
  }

  if (prevShield > 0 && target.shield === 0) {
    if (teamStats) teamStats.shieldBroken++;
    state.events.push({
      kind: 'crack',
      side: bullet.team,
      targetSide: 1,
      targetId: target.id,
      x: target.x,
      y: target.y,
      maxShield: target.maxShield,
    });
  }

  state.events.push({
    kind: 'hit',
    side: bullet.team,
    ownerIndex: bullet.ownerIndex,
    targetSide: 1,
    targetId: target.id,
    x: hitX,
    y: hitY,
    damage: roundedDmg,
    shieldDmg: Math.round(shieldDmg),
    hpDmg: Math.round(hpDmg),
    gunShieldDmg: 0,
    amped: bullet.amped,
  });

  if (target.hp <= 0 && target.alive) {
    target.alive = false;
    target.respawnTicks = target.respawnMaxTicks;
    const ttkSec = Number(((state.tick - target.firstHitTick) * state.rules.dt).toFixed(2));
    if (state.rangeStats) {
      state.rangeStats.kills++;
      state.rangeStats.lastTtkSec = ttkSec;
    }
    if (shooter) shooter.kills++;
    state.events.push({
      kind: 'kill',
      killerSide: bullet.team,
      killerIndex: bullet.ownerIndex,
      side: bullet.team,
      victimSide: 1,
      targetId: target.id,
      x: target.x,
      y: target.y,
      weaponId: bullet.weaponId,
      ttkSec,
    });
  }
}

function stepTargets(state) {
  if (!state.isRange || !state.targets || state.targets.length === 0) return;
  const dt = state.rules.dt;
  for (let i = 0; i < state.targets.length; i++) {
    const t = state.targets[i];
    if (t.hitFlashTicks > 0) t.hitFlashTicks--;
    if (t.scanRevealTicks > 0) t.scanRevealTicks--;
    if (t.snareTicks > 0) t.snareTicks--;

    if (!t.alive) {
      t.vx = 0;
      t.vy = 0;
      t.respawnTicks--;
      if (t.respawnTicks <= 0) {
        t.alive = true;
        t.shield = t.maxShield;
        t.hp = t.maxHp;
        t.firstHitTick = null;
        t.snareTicks = 0;
      }
      continue;
    }

    if (t.patrol && t.patrol.speed > 0) {
      const axis = t.patrol.axis === 'x' ? 'x' : 'y';
      const step = t.patrol.speed * dt * t.patrolDir;
      let next = t[axis] + step;
      if (next >= t.patrol.max) {
        next = t.patrol.max;
        t.patrolDir = -1;
      } else if (next <= t.patrol.min) {
        next = t.patrol.min;
        t.patrolDir = 1;
      }
      const prevX = t.x;
      const prevY = t.y;
      t[axis] = next;

      if (t.snareTicks > 0) {
        const sdx = t.x - t.snareX;
        const sdy = t.y - t.snareY;
        const sd = Math.hypot(sdx, sdy);
        if (sd > t.snareRadius && sd > 1e-6) {
          t.x = t.snareX + (sdx / sd) * t.snareRadius;
          t.y = t.snareY + (sdy / sd) * t.snareRadius;
        }
      }
      t.vx = (t.x - prevX) / dt;
      t.vy = (t.y - prevY) / dt;
    } else {
      t.vx = 0;
      t.vy = 0;
    }
  }
}

function stepBullets(state) {
  const dt = state.rules.dt;
  const covers = state.map.covers || [];

  for (let i = state.bullets.length - 1; i >= 0; i--) {
    const b = state.bullets[i];
    b.prevX = b.x;
    b.prevY = b.y;
    const nx = b.x + b.vx * dt;
    const ny = b.y + b.vy * dt;
    const stepLen = dist(b.x, b.y, nx, ny);

    let bestT = 1.0001;
    let hitType = null;
    let hitObj = null;
    let hitX = nx;
    let hitY = ny;

    // 1. High walls
    const walls = state.projectileWalls;
    for (let w = 0; w < walls.length; w++) {
      const h = segmentRectHit(b.x, b.y, nx, ny, walls[w]);
      if (h && h.t < bestT) {
        bestT = h.t;
        hitType = 'wall';
        hitObj = walls[w];
        hitX = h.x;
        hitY = h.y;
      }
    }

    // 2. Gibraltar Dome boundary (blocks ALL bullets crossing in or out)
    for (let f = 0; f < state.fields.length; f++) {
      const field = state.fields[f];
      if (field.kind !== 'dome') continue;
      const h = segmentCircleBoundaryHit(b.x, b.y, nx, ny, field.x, field.y, field.radius);
      if (h && h.t < bestT) {
        bestT = h.t;
        hitType = 'dome';
        hitX = h.x;
        hitY = h.y;
      }
    }

    // 3. Rampart Ampwalls (enemy blocks & takes dmg; ALL friendly bullets gain amp boost!)
    let ampHitT = 2;
    let ampWall = null;
    for (let g = 0; g < state.gadgets.length; g++) {
      const gad = state.gadgets[g];
      if (gad.kind !== 'ampwall' || gad.hp <= 0) continue;
      const h = segmentSegmentHit(b.x, b.y, nx, ny, gad.x1, gad.y1, gad.x2, gad.y2);
      if (!h) continue;
      if (gad.team === b.team) {
        if (!b.rampartAmped && h.t < ampHitT) {
          ampHitT = h.t;
          ampWall = gad;
        }
      } else if (h.t < bestT) {
        bestT = h.t;
        hitType = 'ampwall';
        hitObj = gad;
        hitX = h.x;
        hitY = h.y;
      }
    }

    // 4. All alive enemy tanks (bullets NEVER hit teammates)
    for (let ti = 0; ti < state.tanks.length; ti++) {
      const enemy = state.tanks[ti];
      if (!enemy.alive || enemy.phased || enemy.team === b.team) continue;
      const h = segmentCircleHit(b.x, b.y, nx, ny, enemy.x, enemy.y, enemy.radius);
      if (h && h.t < bestT) {
        const coverBlock = isProtectedByLowCover(b.spawnX, b.spawnY, h.x, h.y, enemy, covers);
        if (coverBlock) {
          bestT = h.t;
          hitType = 'cover';
          hitObj = null;
          hitX = coverBlock.x;
          hitY = coverBlock.y;
        } else {
          bestT = h.t;
          hitType = 'tank';
          hitObj = enemy;
          hitX = h.x;
          hitY = h.y;
        }
      } else if (state.flags.heroes && enemy.heroId === 'bangalore' && enemy.doubleTimeCd === 0) {
        const near = segmentCircleHit(b.x, b.y, nx, ny, enemy.x, enemy.y, enemy.radius + 32);
        if (near && near.t < bestT) {
          triggerBangaloreDoubleTime(state, enemy);
        }
      }
    }

    // 5. Firing Range targets
    if (state.isRange && state.targets.length > 0) {
      for (let ti = 0; ti < state.targets.length; ti++) {
        const tgt = state.targets[ti];
        if (!tgt.alive) continue;
        const h = segmentCircleHit(b.x, b.y, nx, ny, tgt.x, tgt.y, tgt.radius);
        if (h && h.t < bestT) {
          bestT = h.t;
          hitType = 'target';
          hitObj = tgt;
          hitX = h.x;
          hitY = h.y;
        }
      }
    }

    // Apply friendly amp boost if bullet passed through ampwall before hitting anything
    if (ampWall && ampHitT < bestT) {
      b.amped = true;
      b.rampartAmped = true;
      b.damage *= ampWall.ampDamageMult;
    }

    if (hitType === 'tank') {
      const totalDist = b.distTraveled + stepLen * bestT;
      applyBulletDamage(state, b, hitObj, hitX, hitY, totalDist);
      state.bullets.splice(i, 1);
      continue;
    }

    if (hitType === 'target') {
      const totalDist = b.distTraveled + stepLen * bestT;
      applyBulletDamageToTarget(state, b, hitObj, hitX, hitY, totalDist);
      state.bullets.splice(i, 1);
      continue;
    }

    if (hitType === 'ampwall' && hitObj) {
      hitObj.hp -= b.damage;
      state.events.push({
        kind: 'hit',
        side: b.team,
        ownerIndex: b.ownerIndex,
        targetSide: hitObj.team,
        x: hitX,
        y: hitY,
        damage: Math.round(b.damage),
        shieldDmg: Math.round(b.damage),
        hpDmg: 0,
        gunShieldDmg: 0,
        amped: b.amped,
      });
      state.bullets.splice(i, 1);
      continue;
    }

    if (hitType === 'wall' || hitType === 'dome' || hitType === 'cover') {
      if (hitType === 'wall' && hitObj.kind === 'glass') {
        damageBarrier(state, hitObj, b.damage, hitX, hitY);
      }
      state.bullets.splice(i, 1);
      continue;
    }

    b.x = nx;
    b.y = ny;
    b.distTraveled += stepLen;

    if (
      b.distTraveled >= b.maxRange ||
      b.x < 0 || b.x > state.map.width ||
      b.y < 0 || b.y > state.map.height
    ) {
      state.bullets.splice(i, 1);
    }
  }
}

function stepGadgetsAndFields(state) {
  const dt = state.rules.dt;
  const walls = state.projectileWalls;

  for (let i = state.gadgets.length - 1; i >= 0; i--) {
    const g = state.gadgets[i];

    if (g.kind === 'ampwall') {
      g.ticksLeft--;
      if (g.hp <= 0) {
        state.events.push({
          kind: 'ampwallBreak',
          side: g.team,
          ownerIndex: g.ownerIndex,
          x: g.x,
          y: g.y,
        });
        state.gadgets.splice(i, 1);
      } else if (g.ticksLeft <= 0) {
        state.gadgets.splice(i, 1);
      }
      continue;
    }

    if (g.kind === 'smokeCanister') {
      const nx = g.x + g.vx * dt;
      const ny = g.y + g.vy * dt;
      let hitWall = null;
      for (let w = 0; w < walls.length; w++) {
        const h = segmentRectHit(g.x, g.y, nx, ny, walls[w]);
        if (h && (!hitWall || h.t < hitWall.t)) hitWall = h;
      }
      g.distTraveled += dist(g.x, g.y, nx, ny);
      g.ticksLeft--;

      const outOfBounds = nx < 16 || nx > state.map.width - 16 || ny < 16 || ny > state.map.height - 16;
      if (hitWall || g.distTraveled >= g.maxTravel || g.ticksLeft <= 0 || outOfBounds) {
        const px = hitWall ? hitWall.x - Math.sign(g.vx) * 6 : clamp(nx, 24, state.map.width - 24);
        const py = hitWall ? hitWall.y - Math.sign(g.vy) * 6 : clamp(ny, 24, state.map.height - 24);
        state.fields.push({
          id: state.nextId++,
          kind: 'smoke',
          ownerIndex: g.ownerIndex,
          team: g.team,
          side: g.team,
          x: px,
          y: py,
          radius: g.smokeRadius,
          ticksLeft: g.smokeDuration,
          maxTicks: g.smokeDuration,
        });
        state.events.push({ kind: 'smoke', side: g.team, ownerIndex: g.ownerIndex, x: px, y: py, radius: g.smokeRadius });
        state.gadgets.splice(i, 1);
      } else {
        g.x = nx;
        g.y = ny;
      }
      continue;
    }

    if (g.kind === 'snare') {
      const candidates = [];
      for (let ti = 0; ti < state.tanks.length; ti++) {
        const t = state.tanks[ti];
        if (t.alive && !t.phased && t.team !== g.team) {
          candidates.push({ obj: t, isTarget: false });
        }
      }
      if (state.isRange && state.targets.length > 0) {
        for (let ti = 0; ti < state.targets.length; ti++) {
          if (state.targets[ti].alive) candidates.push({ obj: state.targets[ti], isTarget: true });
        }
      }

      if (g.phase === 'flying') {
        const nx = g.x + g.vx * dt;
        const ny = g.y + g.vy * dt;
        let hitWall = null;
        for (let w = 0; w < walls.length; w++) {
          const h = segmentRectHit(g.x, g.y, nx, ny, walls[w]);
          if (h && (!hitWall || h.t < hitWall.t)) hitWall = h;
        }

        let bestDirect = null;
        let bestVictim = null;
        for (let c = 0; c < candidates.length; c++) {
          const v = candidates[c].obj;
          const dh = segmentCircleHit(g.x, g.y, nx, ny, v.x, v.y, v.radius + 16);
          if (dh && (!bestDirect || dh.t < bestDirect.t)) {
            bestDirect = dh;
            bestVictim = candidates[c];
          }
        }

        g.distTraveled += dist(g.x, g.y, nx, ny);
        const outOfBounds = nx < 16 || nx > state.map.width - 16 || ny < 16 || ny > state.map.height - 16;

        if (bestDirect && (!hitWall || bestDirect.t <= hitWall.t)) {
          const v = bestVictim.obj;
          g.x = bestDirect.x;
          g.y = bestDirect.y;
          g.vx = 0;
          g.vy = 0;
          g.phase = 'tethered';
          g.targetIndex = bestVictim.isTarget ? null : v.index;
          g.targetSide = bestVictim.isTarget ? null : v.team;
          g.targetId = bestVictim.isTarget ? v.id : null;
          g.ticksLeft = g.tetherTicks;
          g.maxTicks = g.tetherTicks;
          v.snareTicks = g.tetherTicks;
          v.snareX = g.x;
          v.snareY = g.y;
          v.snareRadius = g.radius;
          state.events.push({ kind: 'snare', side: g.team, ownerIndex: g.ownerIndex, x: g.x, y: g.y, phase: 'tether' });
        } else if (hitWall || g.distTraveled >= g.maxTravel || outOfBounds) {
          g.x = hitWall ? hitWall.x : clamp(nx, 24, state.map.width - 24);
          g.y = hitWall ? hitWall.y : clamp(ny, 24, state.map.height - 24);
          g.vx = 0;
          g.vy = 0;
          g.phase = 'armed';
          g.ticksLeft = g.armTicks;
          g.maxTicks = g.armTicks;
          state.events.push({ kind: 'snare', side: g.team, ownerIndex: g.ownerIndex, x: g.x, y: g.y, phase: 'armed' });
        } else {
          g.x = nx;
          g.y = ny;
        }
      } else if (g.phase === 'armed') {
        g.ticksLeft--;
        let caught = null;
        let bestD = Infinity;
        for (let c = 0; c < candidates.length; c++) {
          const v = candidates[c].obj;
          const d = dist(g.x, g.y, v.x, v.y);
          if (d <= g.radius && d < bestD) {
            bestD = d;
            caught = candidates[c];
          }
        }
        if (caught) {
          const v = caught.obj;
          g.phase = 'tethered';
          g.targetIndex = caught.isTarget ? null : v.index;
          g.targetSide = caught.isTarget ? null : v.team;
          g.targetId = caught.isTarget ? v.id : null;
          g.ticksLeft = g.tetherTicks;
          g.maxTicks = g.tetherTicks;
          v.snareTicks = g.tetherTicks;
          v.snareX = g.x;
          v.snareY = g.y;
          v.snareRadius = g.radius;
          state.events.push({ kind: 'snare', side: g.team, ownerIndex: g.ownerIndex, x: g.x, y: g.y, phase: 'tether' });
        } else if (g.ticksLeft <= 0) {
          state.gadgets.splice(i, 1);
        }
      } else if (g.phase === 'tethered') {
        g.ticksLeft--;
        const victim = g.targetId
          ? state.targets.find((t) => t.id === g.targetId)
          : (g.targetIndex !== null && g.targetIndex !== undefined ? state.tanks[g.targetIndex] : null);
        if ((victim && (!victim.alive || victim.phased)) || g.ticksLeft <= 0) {
          state.gadgets.splice(i, 1);
        }
      }
    }
  }

  // Fields (smoke, dome)
  for (let i = state.fields.length - 1; i >= 0; i--) {
    state.fields[i].ticksLeft--;
    if (state.fields[i].ticksLeft <= 0) {
      state.fields.splice(i, 1);
    }
  }

  // Footprints aging
  for (let i = state.footprints.length - 1; i >= 0; i--) {
    const fp = state.footprints[i];
    fp.ageTicks++;
    if (fp.ageTicks >= fp.maxAgeTicks) {
      state.footprints.splice(i, 1);
    }
  }

  // Sounds aging
  for (let i = state.sounds.length - 1; i >= 0; i--) {
    state.sounds[i].ticksLeft--;
    if (state.sounds[i].ticksLeft <= 0) {
      state.sounds.splice(i, 1);
    }
  }

  // Squad hit alerts aging
  for (let i = state.hitAlerts.length - 1; i >= 0; i--) {
    state.hitAlerts[i].ticksLeft--;
    if (state.hitAlerts[i].ticksLeft <= 0) {
      state.hitAlerts.splice(i, 1);
    }
  }
}

function stepRing(state) {
  const ring = state.ring;
  ring.active = !state.isRange && !!state.flags.ring;
  if (!ring.active) return;

  const phases = state.rules.ring.phases;
  if (ring.state === 'wait') {
    ring.ticksLeft--;
    if (ring.ticksLeft <= 0) {
      const p = phases[ring.phase];
      ring.state = 'shrink';
      ring.startRadius = ring.radius;
      ring.targetRadius = ring.initialRadius * p.targetRadiusRatio;
      ring.nextRadius = ring.targetRadius;
      ring.totalTicks = Math.max(1, p.shrinkTicks);
      ring.ticksLeft = ring.totalTicks;
      ring.dps = p.dps;
    }
  } else if (ring.state === 'shrink') {
    ring.ticksLeft--;
    const frac = clamp(1 - ring.ticksLeft / ring.totalTicks, 0, 1);
    ring.radius = ring.startRadius + (ring.targetRadius - ring.startRadius) * frac;
    if (ring.ticksLeft <= 0) {
      ring.radius = ring.targetRadius;
      ring.phase++;
      if (ring.phase < phases.length) {
        const nextP = phases[ring.phase];
        ring.state = 'wait';
        ring.totalTicks = Math.max(1, nextP.waitTicks);
        ring.ticksLeft = ring.totalTicks;
        ring.nextRadius = ring.initialRadius * nextP.targetRadiusRatio;
        ring.dps = nextP.dps;
      } else {
        ring.state = 'final';
        ring.ticksLeft = 0;
        ring.totalTicks = 0;
        ring.nextRadius = 0;
      }
    }
  }

  // Apply ring damage (bypasses shield, hits HP directly)
  const dt = state.rules.dt;
  const dmg = ring.dps * dt;
  for (let i = 0; i < state.tanks.length; i++) {
    const t = state.tanks[i];
    if (!t.alive || t.phased) continue;
    if (dist(t.x, t.y, ring.x, ring.y) > ring.radius) {
      t.hp = Math.max(0, t.hp - dmg);
      state.stats[t.team].ringDamageTaken += dmg;
      if (state.tick % 15 === 0) {
        state.events.push({ kind: 'ringDmg', side: t.team, targetIndex: t.index, x: t.x, y: t.y, damage: Math.round(ring.dps * 0.5) });
      }
      if (t.hp <= 0) {
        t.alive = false;
        t.vx = 0;
        t.vy = 0;
        t.speed = 0;
        if (t.heal) cancelHeal(state, t);
        if (t.ampChannel) cancelAmpChannel(state, t);
        state.events.push({
          kind: 'kill',
          killerSide: -1,
          killerIndex: -1,
          victimSide: t.team,
          victimIndex: t.index,
          tankIndex: t.index,
          x: t.x,
          y: t.y,
          weaponId: 'ring',
        });
      }
    }
  }
}

function updatePassives(state) {
  const smokeFields = getSmokeFields(state);
  const walls = state.visionWalls;
  const cone = (HEROES.wraith?.params?.dangerSenseConeDeg || 14) * 2;
  const maxRange = state.rules.vision.maxRange;

  for (let i = 0; i < state.tanks.length; i++) {
    const t = state.tanks[i];
    t.dangerSense = false;
    if (!t.alive || !state.flags.heroes || t.heroId !== 'wraith') continue;
    for (let j = 0; j < state.tanks.length; j++) {
      const enemy = state.tanks[j];
      if (!enemy.alive || enemy.team === t.team) continue;
      if (
        isInFov(enemy.x, enemy.y, enemy.angle, t.x, t.y, cone, maxRange) &&
        hasLineOfSight(enemy.x, enemy.y, t.x, t.y, walls, smokeFields)
      ) {
        t.dangerSense = true;
        break;
      }
    }
  }
}

function separateTanks(state) {
  const n = state.tanks.length;
  if (n < 2) return;

  for (let i = 0; i < n; i++) {
    const t0 = state.tanks[i];
    if (!t0.alive || t0.phased) continue;
    for (let j = i + 1; j < n; j++) {
      const t1 = state.tanks[j];
      if (!t1.alive || t1.phased) continue;
      const dx = t1.x - t0.x;
      const dy = t1.y - t0.y;
      const minDist = t0.radius + t1.radius;
      const d2 = dx * dx + dy * dy;
      if (d2 >= minDist * minDist) continue;

      const d = Math.sqrt(d2);
      const nx = d > 1e-6 ? dx / d : 1;
      const ny = d > 1e-6 ? dy / d : 0;
      const push = (minDist - d) * 0.5;
      t0.x -= nx * push;
      t0.y -= ny * push;
      t1.x += nx * push;
      t1.y += ny * push;

      const c0 = resolveCircleRects(t0.x, t0.y, t0.radius, state.solidRects, state.map);
      t0.x = c0.x;
      t0.y = c0.y;
      const c1 = resolveCircleRects(t1.x, t1.y, t1.radius, state.solidRects, state.map);
      t1.x = c1.x;
      t1.y = c1.y;
    }
  }
}

export function stepMatch(state, actions = []) {
  if (state.done) {
    state.events = [];
    return state;
  }

  // Save what was visible before this step, even if a controller skipped observe().
  const delay = state.rules.observationDelayTicks;
  if (!state.isRange && delay > 0) {
    state.observationHistory[state.tick % delay] = state.tanks.map(t => captureSight(state, t));
  }
  state.events = [];
  state.tick++;
  state.time = state.tick * state.rules.dt;

  const n = state.tanks.length;
  if ((state.tick & 1) === 0) {
    for (let i = 0; i < n; i++) {
      stepTankActionsAndMovement(state, state.tanks[i], actions[i]);
    }
  } else {
    for (let i = n - 1; i >= 0; i--) {
      stepTankActionsAndMovement(state, state.tanks[i], actions[i]);
    }
  }

  separateTanks(state);
  stepTargets(state);
  stepBullets(state);
  stepGadgetsAndFields(state);
  stepRing(state);
  updatePassives(state);

  if (state.isRange) {
    return state;
  }

  let alive0 = 0;
  let alive1 = 0;
  let ehp0 = 0;
  let ehp1 = 0;
  for (let i = 0; i < n; i++) {
    const t = state.tanks[i];
    if (!t.alive) continue;
    if (t.team === 0) {
      alive0++;
      ehp0 += t.shield + t.hp;
    } else {
      alive1++;
      ehp1 += t.shield + t.hp;
    }
  }

  if (alive0 === 0 && alive1 === 0) {
    state.done = true;
    state.winner = -1;
  } else if (alive0 === 0) {
    state.done = true;
    state.winner = 1;
  } else if (alive1 === 0) {
    state.done = true;
    state.winner = 0;
  } else if (state.tick >= state.rules.maxMatchTicks) {
    state.done = true;
    if (alive0 !== alive1) {
      state.winner = alive0 > alive1 ? 0 : 1;
    } else if (Math.abs(ehp0 - ehp1) > 0.5) {
      state.winner = ehp0 > ehp1 ? 0 : 1;
    } else {
      state.winner = -1;
    }
  }

  return state;
}

function serializeSelf(t) {
  return {
    index: t.index,
    team: t.team,
    side: t.team,
    name: t.name,
    heroId: t.heroId,
    x: t.x,
    y: t.y,
    vx: t.vx,
    vy: t.vy,
    angle: t.angle,
    angularVelocity: t.angularVelocity,
    radius: t.radius,
    alive: t.alive,
    hp: t.hp,
    maxHp: t.maxHp,
    shield: t.shield,
    maxShield: t.maxShield,
    state: t.state,
    crouching: t.crouching,
    speed: t.speed,
    slideTicks: t.slideTicks,
    slideCd: t.slideCd,
    airTicks: t.airTicks,
    weapons: t.weapons.map((w) => ({ ...w })),
    activeSlot: t.activeSlot,
    fireCdSec: t.fireCdSec,
    fireCd: t.fireCd,
    burstRemaining: t.burstRemaining,
    reloadTicks: t.reloadTicks,
    swapTicks: t.swapTicks,
    ads: t.ads,
    adsProgress: t.adsProgress,
    recoilStep: t.recoilStep,
    recoilResetTicks: t.recoilResetTicks,
    recoilOffsetDeg: t.recoilOffsetDeg,
    bloomDeg: t.bloomDeg,
    choke: t.choke,
    ampChannel: t.ampChannel ? { ...t.ampChannel } : null,
    sentinelAmpTicks: t.sentinelAmpTicks,
    sentinelAmpMaxTicks: t.sentinelAmpMaxTicks,
    spin: t.spin,
    currentRpm: t.currentRpm,
    supplies: { ...t.supplies },
    heal: t.heal ? { ...t.heal } : null,
    tactical: { ...t.tactical },
    phased: t.phased,
    dangerSense: t.dangerSense,
    dashCd: t.dashCd,
    gunShield: t.gunShield,
    gunShieldActive: t.gunShieldActive,
    doubleTimeTicks: t.doubleTimeTicks,
    snareTicks: t.snareTicks,
    snareX: t.snareX,
    snareY: t.snareY,
    snareRadius: t.snareRadius,
    scanRevealTicks: t.scanRevealTicks,
    damageDealt: t.damageDealt,
    kills: t.kills,
  };
}

function serializeAlly(t) {
  return {
    index: t.index,
    team: t.team,
    side: t.team,
    name: t.name,
    heroId: t.heroId,
    x: t.x,
    y: t.y,
    vx: t.vx,
    vy: t.vy,
    angle: t.angle,
    radius: t.radius,
    alive: t.alive,
    hp: t.hp,
    maxHp: t.maxHp,
    shield: t.shield,
    maxShield: t.maxShield,
    state: t.state,
    activeWeapon: t.weapons[t.activeSlot].id,
    ads: t.ads,
    phased: t.phased,
    heal: t.heal ? { ...t.heal } : null,
  };
}

function serializeEnemy(t, scanned) {
  return {
    index: t.index,
    team: t.team,
    side: t.team,
    name: t.name,
    heroId: t.heroId,
    x: t.x,
    y: t.y,
    vx: t.vx,
    vy: t.vy,
    angle: t.angle,
    radius: t.radius,
    state: t.state,
    crouching: t.crouching,
    activeWeapon: t.weapons[t.activeSlot].id,
    ads: t.ads,
    phased: t.phased,
    gunShieldActive: t.gunShieldActive,
    scanned: !!scanned,
  };
}

function serializeBullet(b) {
  return {
    id: b.id, ownerIndex: b.ownerIndex, team: b.team, side: b.team,
    weaponId: b.weaponId, x: b.x, y: b.y, vx: b.vx, vy: b.vy, amped: b.amped,
  };
}

function serializeField(f) {
  return {
    id: f.id, kind: f.kind, ownerIndex: f.ownerIndex, team: f.team, side: f.team,
    x: f.x, y: f.y, radius: f.radius, ticksLeft: f.ticksLeft,
  };
}

function serializeGadget(g) {
  return {
    id: g.id, kind: g.kind, ownerIndex: g.ownerIndex, team: g.team, side: g.team,
    x: g.x, y: g.y, angle: g.angle, phase: g.phase, radius: g.radius, hp: g.hp, ticksLeft: g.ticksLeft,
  };
}

function captureSight(state, self) {
  const myTeam = self.team;
  const fog = !!state.flags.fogOfWar;
  const vision = state.rules.vision;
  const walls = state.visionWalls;
  const smokeFields = getSmokeFields(state);

  // Alive squad observers on myTeam for shared team FOV under Fog of War
  const teamObservers = [];
  for (let i = 0; i < state.tanks.length; i++) {
    const t = state.tanks[i];
    if (t.alive && t.team === myTeam) teamObservers.push(t);
  }

  const canTeamSeePoint = (px, py, blockers = walls) => {
    if (!fog) return true;
    for (let i = 0; i < teamObservers.length; i++) {
      const obs = teamObservers[i];
      if (
        isInFov(obs.x, obs.y, obs.angle, px, py, vision.fovDeg, vision.maxRange) &&
        hasLineOfSight(obs.x, obs.y, px, py, blockers, smokeFields)
      ) {
        return true;
      }
    }
    return false;
  };

  const barriers = state.map.barriers.map(b => {
    // A closed door blocks sight beyond it, but not sight of its own center.
    const blockers = b.kind === 'door' && !b.open && b.hp > 0 ? walls.filter(w => w !== b) : walls;
    return canTeamSeePoint(b.x + b.w / 2, b.y + b.h / 2, blockers)
      ? { open: b.open, hp: b.hp, maxHp: b.maxHp }
      : null;
  });

  // Visible enemies (sorted nearest to self)
  const enemies = [];
  for (let i = 0; i < state.tanks.length; i++) {
    const enemy = state.tanks[i];
    if (!enemy.alive || enemy.team === myTeam) continue;
    const scanned = enemy.scanRevealByTeam[myTeam] > 0;
    if (!fog || scanned || canTeamSeePoint(enemy.x, enemy.y)) {
      enemies.push(serializeEnemy(enemy, scanned));
    }
  }
  if (enemies.length > 1) {
    enemies.sort((a, b) => distSq(self.x, self.y, a.x, a.y) - distSq(self.x, self.y, b.x, b.y));
  }

  // Visible bullets
  const bullets = [];
  for (let i = 0; i < state.bullets.length; i++) {
    const b = state.bullets[i];
    if (b.team !== myTeam && (!fog || dist(self.x, self.y, b.x, b.y) < 130 || canTeamSeePoint(b.x, b.y))) {
      bullets.push(serializeBullet(b));
    }
  }

  // Visible fields (smoke, dome)
  const fields = [];
  for (let i = 0; i < state.fields.length; i++) {
    const f = state.fields[i];
    const d = dist(self.x, self.y, f.x, f.y) - f.radius;
    if (f.team !== myTeam && (!fog || d < 240 || canTeamSeePoint(f.x, f.y))) {
      fields.push(serializeField(f));
    }
  }

  // Visible gadgets
  const gadgets = [];
  for (let i = 0; i < state.gadgets.length; i++) {
    const g = state.gadgets[i];
    if (g.team !== myTeam && (!fog || canTeamSeePoint(g.x, g.y))) {
      gadgets.push(serializeGadget(g));
    }
  }

  // Coarse directional sound cues from enemy team
  const sounds = [];
  for (let i = 0; i < state.sounds.length; i++) {
    const s = state.sounds[i];
    if (s.team === myTeam) continue;
    const d = dist(self.x, self.y, s.x, s.y);
    if (d <= s.range) {
      const rawAngle = Math.atan2(s.y - self.y, s.x - self.x);
      const sector = Math.PI / 12;
      const dirAngle = fog ? Math.round(rawAngle / sector) * sector : rawAngle;
      const bucket = d < 220 ? 'close' : d < 500 ? 'mid' : 'far';
      sounds.push({
        kind: s.kind,
        dirAngle,
        bucket,
        ticksLeft: s.ticksLeft,
      });
    }
  }

  // Squad-shared incoming-hit alerts
  const hitAlerts = [];
  for (let i = 0; i < state.hitAlerts.length; i++) {
    const h = state.hitAlerts[i];
    if (h.team !== myTeam) continue;
    hitAlerts.push({
      victimIndex: h.victimIndex,
      dirAngle: h.dirAngle,
      weaponId: h.weaponId,
      damage: h.damage,
      ticksLeft: h.ticksLeft,
    });
  }

  // Footprints (Bloodhound passive or non-fog)
  const footprints = [];
  const canTrack = !fog || (state.flags.heroes && self.heroId === 'bloodhound');
  if (canTrack) {
    for (let i = 0; i < state.footprints.length; i++) {
      const fp = state.footprints[i];
      if (fp.team === myTeam) continue;
      if (!fog || dist(self.x, self.y, fp.x, fp.y) <= 380) {
        footprints.push({
          x: fp.x,
          y: fp.y,
          angle: fp.angle,
          ageTicks: fp.ageTicks,
          maxAgeTicks: fp.maxAgeTicks,
        });
      }
    }
  }

  // Visible range targets (when in range mode)
  const targets = [];
  if (state.isRange && state.targets.length > 0) {
    for (let i = 0; i < state.targets.length; i++) {
      const t = state.targets[i];
      if (!fog || t.scanRevealTicks > 0 || canTeamSeePoint(t.x, t.y)) {
        targets.push({
          id: t.id,
          label: t.label,
          distLabel: t.distLabel,
          x: t.x,
          y: t.y,
          vx: t.vx,
          vy: t.vy,
          radius: t.radius,
          shield: t.shield,
          maxShield: t.maxShield,
          hp: t.hp,
          maxHp: t.maxHp,
          alive: t.alive,
          respawnTicks: t.respawnTicks,
          scanned: t.scanRevealTicks > 0,
        });
      }
    }
  }

  return { tick: state.tick, barriers, enemies, bullets, fields, gadgets, sounds, hitAlerts, footprints, targets };
}

export function observe(state, tankIndex = 0) {
  const self = state.tanks[tankIndex];
  if (!self) return null;

  const delay = state.isRange ? 0 : state.rules.observationDelayTicks;
  const sight = delay > 0
    ? state.observationHistory[state.tick % delay]?.[tankIndex]
    : captureSight(state, self);
  const friendly = obj => obj.team === self.team;
  const allies = state.tanks.filter(t => friendly(t) && t.index !== self.index).map(serializeAlly);

  // Assign IDs on delivery so hidden or pending events never advance this tank's numbering.
  const ids = state.observedIds[tankIndex];
  const withObservedId = obj => {
    if (!ids.has(obj.id)) ids.set(obj.id, ids.size + 1);
    return { ...obj, id: ids.get(obj.id) };
  };

  const barriers = state.map.barriers.map(({ open, hp, maxHp, readyTick, ...layout }, i) =>
    Object.assign(layout, sight?.barriers[i]));
  // Only a vehicle within reach gets the gate's interaction cooldown.
  const nearby = nearbyBarrier(state, self);
  const own = serializeSelf(self);
  own.nearbyBarrier = nearby ? { ...nearby } : null;
  own.meleeCd = self.meleeCd;
  return {
    tick: state.tick,
    observedTick: sight?.tick ?? null,
    time: state.time,
    isRange: state.isRange,
    map: {
      id: state.map.id,
      name: state.map.name,
      mode: state.map.mode || 'arena',
      width: state.map.width,
      height: state.map.height,
      walls: state.map.walls,
      covers: state.map.covers,
      barriers,
      playerZone: state.map.playerZone || null,
    },
    ring: { ...state.ring },
    self: own,
    allies,
    enemies: sight?.enemies ?? [],
    targets: sight?.targets ?? [],
    rangeStats: state.rangeStats ? { ...state.rangeStats } : null,
    bullets: state.bullets.filter(friendly).map(serializeBullet).concat(sight?.bullets ?? []).map(withObservedId),
    fields: state.fields.filter(friendly).map(serializeField).concat(sight?.fields ?? []).map(withObservedId),
    gadgets: state.gadgets.filter(friendly).map(serializeGadget).concat(sight?.gadgets ?? []).map(withObservedId),
    sounds: sight?.sounds ?? [],
    hitAlerts: sight?.hitAlerts ?? [],
    footprints: sight?.footprints ?? [],
    flags: { ...state.flags },
  };
}
