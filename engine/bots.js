// Pure ES module AI bots for Tank Arena S3 (supports 1v1 and 3v3 squad arenas).
// Strictly uses only observe(state, tankIndex) output — never peeks at raw state.
import { RULES } from '../config/rules.js';
import { WEAPONS } from '../config/weapons.js';
import {
  clamp,
  wrapAngle,
  angleDiff,
  dist,
  raycast,
  hasLineOfSight,
  segmentCircleBoundaryHit,
} from './geometry.js';

const STEER_OFFSETS = [
  0,
  0.42, -0.42,
  0.90, -0.90,
  1.48, -1.48,
];

function weaponScoreForDist(weaponId, d) {
  switch (weaponId) {
    case 'peacekeeper':
      return d < 200 ? 100 : d < 310 ? 64 : 18;
    case 'r99':
      return d < 270 ? 96 : d < 380 ? 58 : 22;
    case 'hemlok':
      return d >= 220 && d <= 900 ? 92 : 76;
    case 'devotion':
      return d >= 140 && d <= 520 ? 92 : 66;
    case 'sentinel':
      return d > 360 ? 98 : d > 230 ? 72 : 36;
    default:
      return 60;
  }
}

function chooseWeaponSlot(self, targetDist, preferCloseBias = 0) {
  const w0 = self.weapons[0];
  const w1 = self.weapons[1];
  if (!w0 || !w1 || w0.id === w1.id) return null;

  const active = self.weapons[self.activeSlot];
  const otherIdx = 1 - self.activeSlot;
  const other = self.weapons[otherIdx];

  if (targetDist < 340 && (active.ammo === 0 || self.reloadTicks > 10) && other.ammo > 0) {
    return otherIdx;
  }

  const dEff = Math.max(60, targetDist - preferCloseBias);
  const s0 = weaponScoreForDist(w0.id, dEff) + (w0.ammo > 0 ? 10 : -20);
  const s1 = weaponScoreForDist(w1.id, dEff) + (w1.ammo > 0 ? 10 : -20);

  if (self.activeSlot === 0 && s1 > s0 + 14) return 1;
  if (self.activeSlot === 1 && s0 > s1 + 14) return 0;
  return null;
}

function chooseHealKind(self, hpThreshold, shieldThreshold) {
  const sup = self.supplies;
  const missingShield = self.maxShield - self.shield;
  const missingHp = self.maxHp - self.hp;

  if (self.shield <= shieldThreshold && missingShield >= 45 && sup.battery > 0) {
    return 'battery';
  }
  if (self.hp <= hpThreshold && missingHp >= 35 && sup.medkit > 0) {
    return 'medkit';
  }
  if (self.shield <= shieldThreshold + 15 && missingShield >= 20 && sup.cell > 0) {
    return 'cell';
  }
  if (self.shield <= 10 && missingShield >= 25 && sup.battery > 0) {
    return 'battery';
  }
  return null;
}

function getSolidRects(map) {
  if (!map._solidRects) {
    map._solidRects = [...(map.walls || []), ...(map.covers || [])];
  }
  return map._solidRects;
}

function steerAroundObstacles(self, map, desiredAngle, allies, mem) {
  const solids = getSolidRects(map);
  const pad = 22;

  // Mild teammate spacing repulsion so 3v3 squadmates fan out instead of clumping
  let baseAngle = desiredAngle;
  if (allies && allies.length > 0) {
    let rx = Math.cos(desiredAngle);
    let ry = Math.sin(desiredAngle);
    for (let i = 0; i < allies.length; i++) {
      const a = allies[i];
      if (!a.alive) continue;
      const dx = self.x - a.x;
      const dy = self.y - a.y;
      const d = Math.hypot(dx, dy);
      if (d > 1 && d < 84) {
        const push = ((84 - d) / 84) * 0.85;
        rx += (dx / d) * push;
        ry += (dy / d) * push;
      }
    }
    if (rx * rx + ry * ry > 0.04) {
      baseAngle = Math.atan2(ry, rx);
    }
  }

  let bestAngle = baseAngle;
  let bestScore = -1e9;

  for (let i = 0; i < STEER_OFFSETS.length; i++) {
    const off = STEER_OFFSETS[i];
    const cand = wrapAngle(baseAngle + off);
    const cos = Math.cos(cand);
    const sin = Math.sin(cand);
    const px = -sin * 14;
    const py = cos * 14;

    const rC = raycast(self.x, self.y, cand, 130, solids);
    let clear = rC.dist;
    if (clear > 34) {
      const rL = raycast(self.x + px, self.y + py, cand, 95, solids);
      const rR = raycast(self.x - px, self.y - py, cand, 95, solids);
      clear = Math.min(clear, rL.dist + 8, rR.dist + 8);
    }

    const nx = self.x + cos * 60;
    const ny = self.y + sin * 60;
    const edgePen = (nx < pad || nx > map.width - pad || ny < pad || ny > map.height - pad) ? -1.4 : 0;

    const align = Math.cos(off);
    const clearScore = Math.min(clear, 120) / 120;
    const blockedPen = clear < 36 ? -2.2 : clear < 58 ? -0.6 : 0;
    const smooth = mem.lastMoveAngle !== undefined ? 0.16 * Math.cos(cand - mem.lastMoveAngle) : 0;

    const score = align * 1.15 + clearScore * 1.1 + blockedPen + edgePen + smooth;
    if (score > bestScore) {
      bestScore = score;
      bestAngle = cand;
    }
  }

  mem.lastMoveAngle = bestAngle;
  return bestAngle;
}

function worldDirToRelative(selfAngle, moveAngle, speedScale = 1) {
  const diff = angleDiff(selfAngle, moveAngle);
  return {
    forward: Math.cos(diff) * speedScale,
    strafe: Math.sin(diff) * speedScale,
  };
}

function turnToward(selfAngle, targetAngle, firing = false) {
  const rate = firing
    ? (RULES.move.fireTurnRadPerSec ?? RULES.move.maxTurnRadPerSec)
    : RULES.move.maxTurnRadPerSec;
  const maxStep = rate * RULES.dt;
  const diff = angleDiff(selfAngle, targetAngle);
  return clamp(diff / maxStep, -1, 1);
}

function isBlockedByDome(self, targetX, targetY, fields) {
  if (!fields || fields.length === 0) return false;
  for (let i = 0; i < fields.length; i++) {
    const f = fields[i];
    if (f.kind !== 'dome') continue;
    if (segmentCircleBoundaryHit(self.x, self.y, targetX, targetY, f.x, f.y, f.radius)) {
      return true;
    }
  }
  return false;
}

function pickBestVisibleEnemy(self, enemies, walls, fields) {
  if (!enemies || enemies.length === 0) return null;
  if (enemies.length === 1) return enemies[0];

  const smokeFields = fields ? fields.filter((f) => f.kind === 'smoke') : [];
  let best = enemies[0];
  let bestScore = -1e9;
  for (let i = 0; i < enemies.length; i++) {
    const e = enemies[i];
    const d = dist(self.x, self.y, e.x, e.y);
    const ehp = e.shield + e.hp;
    const los = hasLineOfSight(self.x, self.y, e.x, e.y, walls, smokeFields);
    const dome = isBlockedByDome(self, e.x, e.y, fields);
    // Prioritize clear-LOS, close, low-EHP targets (focus fire cracked enemies!)
    const score =
      -d * 0.85 +
      (160 - ehp) * 1.45 +
      (los ? 220 : -140) -
      (dome ? 120 : 0) -
      (e.phased ? 280 : 0);
    if (score > bestScore) {
      bestScore = score;
      best = e;
    }
  }
  return best;
}

function findCoverSpot(self, map, threatX, threatY) {
  const rects = [...(map.walls || []), ...(map.covers || [])];
  const walls = map.walls || [];
  let best = null;
  let bestScore = -1e9;

  for (let i = 0; i < rects.length; i++) {
    const r = rects[i];
    const cx = r.x + r.w * 0.5;
    const cy = r.y + r.h * 0.5;
    const dSelf = dist(self.x, self.y, cx, cy);
    if (dSelf > 480) continue;

    const angAway = Math.atan2(cy - threatY, cx - threatX);
    const sx = clamp(cx + Math.cos(angAway) * (r.w * 0.5 + 32), 40, map.width - 40);
    const sy = clamp(cy + Math.sin(angAway) * (r.h * 0.5 + 32), 40, map.height - 40);

    const breaksLos = !hasLineOfSight(sx, sy, threatX, threatY, walls);
    const isLowCover = i >= walls.length;
    const dToSpot = dist(self.x, self.y, sx, sy);
    const score = (breaksLos ? 160 : isLowCover ? 85 : 20) - dToSpot * 0.55;
    if (score > bestScore) {
      bestScore = score;
      best = { x: sx, y: sy, isLowCover, breaksLos };
    }
  }
  return best;
}

function pickPatrolWaypoint(self, obs, mem) {
  const map = obs.map;
  const ring = obs.ring;
  const cx = ring.active ? ring.x : map.width * 0.5;
  const cy = ring.active ? ring.y : map.height * 0.5;
  const rad = ring.active ? Math.min(ring.radius * 0.62, 560) : 520;

  if (
    !mem.patrol ||
    dist(self.x, self.y, mem.patrol.x, mem.patrol.y) < 85 ||
    obs.tick - (mem.patrolTick || 0) > 105
  ) {
    // Spread 3v3 squadmates across North / Mid / South lanes on initial push
    const laneSlot = (self.index ?? 0) % 3;
    if (!mem.patrol && obs.tick < 20) {
      const laneY = laneSlot === 0 ? map.height * 0.22 : laneSlot === 1 ? map.height * 0.5 : map.height * 0.78;
      const pushX = self.team === 0 ? map.width * 0.44 : map.width * 0.56;
      mem.patrol = { x: pushX, y: laneY };
    } else {
      mem.patrolIdx = ((mem.patrolIdx || 0) + 1) % 4;
      const baseAngle = (mem.patrolIdx * Math.PI * 0.5) + (laneSlot * 0.75) + (self.team === 0 ? 0.35 : 1.9);
      mem.patrol = {
        x: clamp(cx + Math.cos(baseAngle) * rad * 0.65, 90, map.width - 90),
        y: clamp(cy + Math.sin(baseAngle) * rad * 0.55, 90, map.height - 90),
      };
    }
    mem.patrolTick = obs.tick;
  }
  return mem.patrol;
}

function updateMemoryAndStuck(obs, mem, primaryEnemy) {
  const self = obs.self;
  if (!mem.init) {
    mem.init = true;
    mem.strafeDir = ((self.index ?? 0) & 1) === 0 ? 1 : -1;
    mem.strafeFlipTick = 0;
    mem.stuckX = self.x;
    mem.stuckY = self.y;
    mem.stuckTick = obs.tick;
    mem.unstuckTicks = 0;
    mem.slideHoldTicks = 0;
    mem.slideJumpOnRelease = false;
  }

  // Stuck detector
  if (obs.tick - mem.stuckTick >= 16) {
    if (dist(self.x, self.y, mem.stuckX, mem.stuckY) < 18 && !self.heal) {
      mem.unstuckTicks = 18;
      mem.strafeDir *= -1;
      mem.unstuckAngle = wrapAngle(self.angle + mem.strafeDir * 1.7);
    }
    mem.stuckX = self.x;
    mem.stuckY = self.y;
    mem.stuckTick = obs.tick;
  }
  if (mem.unstuckTicks > 0) mem.unstuckTicks--;

  if (primaryEnemy) {
    mem.lastEnemy = {
      x: primaryEnemy.x,
      y: primaryEnemy.y,
      vx: primaryEnemy.vx,
      vy: primaryEnemy.vy,
      tick: obs.tick,
      shield: primaryEnemy.shield,
      hp: primaryEnemy.hp,
      source: 'sight',
    };
  } else {
    if (obs.footprints && obs.footprints.length > 0) {
      let freshest = obs.footprints[0];
      for (let i = 1; i < obs.footprints.length; i++) {
        if (obs.footprints[i].ageTicks < freshest.ageTicks) freshest = obs.footprints[i];
      }
      if (!mem.lastEnemy || obs.tick - mem.lastEnemy.tick > 15) {
        mem.lastEnemy = {
          x: clamp(freshest.x + Math.cos(freshest.angle) * 60, 60, obs.map.width - 60),
          y: clamp(freshest.y + Math.sin(freshest.angle) * 60, 60, obs.map.height - 60),
          vx: 0,
          vy: 0,
          tick: obs.tick - freshest.ageTicks,
          source: 'footprint',
        };
      }
    }

    if (obs.sounds && obs.sounds.length > 0) {
      let bestSound = obs.sounds[0];
      const prio = { fire: 4, heal: 3, slide: 2, tactical: 2, sprint: 1 };
      for (let i = 1; i < obs.sounds.length; i++) {
        if ((prio[obs.sounds[i].kind] || 0) > (prio[bestSound.kind] || 0)) {
          bestSound = obs.sounds[i];
        }
      }
      const estDist = bestSound.bucket === 'close' ? 160 : bestSound.bucket === 'mid' ? 360 : 620;
      mem.lastEnemy = {
        x: clamp(self.x + Math.cos(bestSound.dirAngle) * estDist, 60, obs.map.width - 60),
        y: clamp(self.y + Math.sin(bestSound.dirAngle) * estDist, 60, obs.map.height - 60),
        vx: 0,
        vy: 0,
        tick: obs.tick,
        source: 'sound',
        soundDir: bestSound.dirAngle,
      };
    }
  }

  if (mem.lastEnemy && obs.tick - mem.lastEnemy.tick > 140) {
    mem.lastEnemy = null;
  }

  if (obs.tick - mem.strafeFlipTick > 26) {
    mem.strafeDir *= -1;
    mem.strafeFlipTick = obs.tick + ((self.index ?? 0) * 5);
  }
}

function decideArchetype(obs, mem, cfg) {
  const self = obs.self;
  const action = {
    forward: 0,
    strafe: 0,
    turn: 0,
    fire: false,
    ads: false,
    reload: false,
    weapon: null,
    slide: false,
    crouch: false,
    jump: false,
    tactical: false,
    dash: false,
    heal: null,
    chargeWeapon: false,
    cancelCharge: false,
  };

  if (!self || !self.alive) return action;

  const walls = obs.map.walls || [];
  const smokeFields = (obs.fields || []).filter((f) => f.kind === 'smoke');
  const enemy = pickBestVisibleEnemy(self, obs.enemies, walls, obs.fields);
  updateMemoryAndStuck(obs, mem, enemy);

  const allies = obs.allies || [];
  const ring = obs.ring;
  const flags = obs.flags;

  const activeSlot = self.weapons[self.activeSlot];
  const wCfg = WEAPONS[activeSlot.id] || WEAPONS.hemlok;
  const enemyDist = enemy
    ? dist(self.x, self.y, enemy.x, enemy.y)
    : mem.lastEnemy
      ? dist(self.x, self.y, mem.lastEnemy.x, mem.lastEnemy.y)
      : 500;
  const hasDirectLos = enemy ? hasLineOfSight(self.x, self.y, enemy.x, enemy.y, walls, smokeFields) : false;

  // 1. Ring safety check
  const distToRingCenter = dist(self.x, self.y, ring.x, ring.y);
  const ringDanger =
    ring.active &&
    (distToRingCenter > ring.radius * 0.88 ||
      (ring.state === 'shrink' && distToRingCenter > ring.targetRadius * 0.94 && ring.targetRadius > 40));

  // 2. Healing decision (with Slide-Heal & cover retreat!)
  let wantHeal = null;
  if (flags.healing && !self.phased) {
    if (self.heal) {
      const panicCancel = enemy && hasDirectLos && enemyDist < cfg.healPanicDist && !enemy.phased && activeSlot.ammo > 0;
      if (!panicCancel) {
        wantHeal = self.heal.kind;
      }
    } else {
      const candidate = chooseHealKind(self, cfg.healHpThresh, cfg.healShieldThresh);
      if (candidate) {
        const safeEnough =
          !enemy ||
          !hasDirectLos ||
          enemyDist > cfg.safeHealDist ||
          isBlockedByDome(self, enemy.x, enemy.y, obs.fields) ||
          self.slideTicks > 0;
        if (safeEnough) {
          wantHeal = candidate;
        } else {
          mem.retreatToHeal = true;
        }
      } else {
        mem.retreatToHeal = false;
      }
    }
  }
  if (!wantHeal && self.shield > cfg.healShieldThresh + 15 && self.hp > cfg.healHpThresh + 15) {
    mem.retreatToHeal = false;
  }

  // 2b. Sentinel Shield-Cell Amp charging when safe behind cover with spare cells (>= 3)
  let wantCharge = false;
  if (wCfg.id === 'sentinel' && !wantHeal && !self.phased && self.reloadTicks === 0 && self.swapTicks === 0) {
    if (self.ampChannel) {
      // Keep channeling unless rushed close in direct LOS
      if (enemy && hasDirectLos && enemyDist < 240 && !enemy.phased) {
        action.cancelCharge = true;
      } else {
        wantCharge = true;
      }
    } else if (
      self.supplies.cell >= 3 &&
      (self.sentinelAmpTicks || 0) < 100 &&
      self.shield >= 50 &&
      self.hp >= 75 &&
      (!enemy || !hasDirectLos || enemyDist > 520)
    ) {
      action.chargeWeapon = true;
      wantCharge = true;
    }
  }

  // 3. Hero tactical & passive triggers (avoid self-interrupting active heals or Sentinel charge!)
  if (flags.heroes && self.tactical.phase === 'ready' && !self.heal && !wantCharge) {
    const lowVitals = self.shield <= 15 || self.hp <= 60;
    const nearbyHurtAlly = allies.some((a) => a.alive && (a.shield <= 10 || a.hp <= 55) && dist(self.x, self.y, a.x, a.y) < 110);

    if (self.heroId === 'wraith') {
      if ((lowVitals && (enemy || self.dangerSense)) || (self.hp <= 45)) {
        action.tactical = true;
      }
    } else if (self.heroId === 'gibraltar') {
      if ((lowVitals || nearbyHurtAlly) && (enemy || mem.retreatToHeal)) {
        action.tactical = true;
      }
    } else if (self.heroId === 'bangalore') {
      if ((lowVitals && enemy) || (enemy && enemyDist > 260 && self.shield <= 25)) {
        action.tactical = true;
      }
    } else if (self.heroId === 'bloodhound') {
      if (!enemy && (mem.lastEnemy || obs.tick % 90 === 45)) {
        action.tactical = true;
      }
    } else if (self.heroId === 'ash') {
      if (enemy && hasDirectLos && !enemy.phased && enemyDist > 120 && enemyDist < 470) {
        const angToE = Math.atan2(enemy.y - self.y, enemy.x - self.x);
        if (Math.abs(angleDiff(self.angle, angToE)) < 0.24) {
          action.tactical = true;
        }
      }
    } else if (self.heroId === 'rampart') {
      if (enemy && hasDirectLos && !enemy.phased && enemyDist > 200 && enemyDist < 540 && !wantHeal) {
        const angToE = Math.atan2(enemy.y - self.y, enemy.x - self.x);
        if (Math.abs(angleDiff(self.angle, angToE)) < 0.35) {
          action.tactical = true;
        }
      }
    }
  }

  // Ash passive Dash (triggered via jump key, replacing normal jump)
  if (flags.heroes && self.heroId === 'ash' && self.dashCd === 0) {
    if (cfg.aggressiveDash && enemy && enemyDist > 190 && enemyDist < 440 && !wantHeal) {
      action.jump = true;
    } else if ((self.shield <= 15 || mem.retreatToHeal) && enemy) {
      action.jump = true;
    }
  }

  // 4. Weapon selection (when weaponSwitch enabled)
  if (flags.weaponSwitch && !wantHeal && self.swapTicks === 0) {
    const sw = chooseWeaponSlot(self, enemyDist, cfg.closeWeaponBias);
    if (sw !== null) action.weapon = sw;
  }

  if (!enemy && !wantHeal && activeSlot.ammo < Math.ceil(activeSlot.magSize * 0.45) && self.reloadTicks === 0) {
    action.reload = true;
  }

  // 5. Aim, ADS & Fire (with weapon-specific mastery: ADS spread, PK ADS choke, Devotion spin, Gibraltar Gun Shield)
  let aimAngle = self.angle;
  const domeBlocked = enemy ? isBlockedByDome(self, enemy.x, enemy.y, obs.fields) : false;

  if (enemy) {
    const leadT = clamp(enemyDist / Math.max(400, wCfg.bulletSpeed), 0, 0.32);
    const predX = enemy.x + enemy.vx * leadT;
    const predY = enemy.y + enemy.vy * leadT;
    aimAngle = Math.atan2(predY - self.y, predX - self.x);

    const aimErr = Math.abs(angleDiff(self.angle, aimAngle));
    const maxFireErr = wCfg.id === 'peacekeeper' ? 0.22 : wCfg.id === 'sentinel' ? 0.07 : 0.14;

    const adsThresh =
      wCfg.id === 'sentinel' ? 100
        : wCfg.id === 'devotion' ? 135
          : wCfg.id === 'hemlok' ? 145
            : wCfg.id === 'peacekeeper' ? 165
              : 210;
    const gibbyShieldAds =
      flags.heroes &&
      self.heroId === 'gibraltar' &&
      (self.gunShield || 0) > 0 &&
      enemyDist < 540;
    const canAdsNow =
      !wantHeal &&
      !wantCharge &&
      !self.phased &&
      !enemy.phased &&
      self.reloadTicks === 0 &&
      self.swapTicks === 0 &&
      hasDirectLos &&
      !domeBlocked &&
      enemyDist <= wCfg.range * 1.02;

    if (canAdsNow && (enemyDist > adsThresh || gibbyShieldAds)) {
      action.ads = true;
    }

    // Peacekeeper: wait briefly for ADS choke at mid-range (210-390px) for tight pellet cluster
    const pkWaitChoke = action.ads && wCfg.id === 'peacekeeper' && enemyDist > 210 && enemyDist < 390 && (self.choke || 0) < 0.48;
    // Sentinel: wait for ADS to finish so we don't waste a bolt on wide hipfire spread
    const sniperWaitAds = action.ads && wCfg.id === 'sentinel' && (self.adsProgress || 0) < 0.88;
    // Devotion: once spinning up, hold fire smoothly even at wider aim tolerance
    const devoErr = wCfg.id === 'devotion' && (self.spin || 0) > 0.25 ? 0.19 : maxFireErr;

    if (
      !wantHeal &&
      !wantCharge &&
      !self.phased &&
      !enemy.phased &&
      hasDirectLos &&
      !domeBlocked &&
      !pkWaitChoke &&
      !sniperWaitAds &&
      aimErr <= devoErr &&
      enemyDist <= wCfg.range * 1.02
    ) {
      action.fire = true;
    }
    action.turn = turnToward(self.angle, aimAngle, action.fire || (self.adsProgress || 0) >= 0.5);
  } else if (mem.lastEnemy) {
    aimAngle = Math.atan2(mem.lastEnemy.y - self.y, mem.lastEnemy.x - self.x);
    action.turn = turnToward(self.angle, aimAngle, false);
  } else {
    const patrol = pickPatrolWaypoint(self, obs, mem);
    const patrolAng = Math.atan2(patrol.y - self.y, patrol.x - self.x);
    const sweep = Math.sin(obs.tick * 0.055 + (self.index ?? 0)) * 0.55;
    aimAngle = wrapAngle(patrolAng + sweep);
    action.turn = turnToward(self.angle, aimAngle, false);
  }

  // 6. Movement target selection
  let moveTargetAngle = aimAngle;
  let wantSprint = false;
  let wantSlide = false;
  let wantJump = false;

  if (mem.unstuckTicks > 0) {
    moveTargetAngle = steerAroundObstacles(self, obs.map, mem.unstuckAngle, allies, mem);
    wantSprint = true;
  } else if (ringDanger) {
    const toRing = Math.atan2(ring.y - self.y, ring.x - self.x);
    moveTargetAngle = steerAroundObstacles(self, obs.map, toRing, allies, mem);
    wantSprint = !action.fire && !wantHeal;
  } else if (wantHeal || mem.retreatToHeal || self.phased) {
    const threatX = enemy ? enemy.x : (mem.lastEnemy ? mem.lastEnemy.x : obs.map.width * 0.5);
    const threatY = enemy ? enemy.y : (mem.lastEnemy ? mem.lastEnemy.y : obs.map.height * 0.5);
    const cover = findCoverSpot(self, obs.map, threatX, threatY);
    if (cover) {
      const dCov = dist(self.x, self.y, cover.x, cover.y);
      if (dCov > 26) {
        const toCov = Math.atan2(cover.y - self.y, cover.x - self.x);
        moveTargetAngle = steerAroundObstacles(self, obs.map, toCov, allies, mem);
        wantSprint = !wantHeal;
        if (
          flags.slideJump &&
          self.speed >= RULES.move.slideMinSpeed &&
          self.slideCd === 0 &&
          dCov < 220
        ) {
          // Hold slide longer to glide behind cover & brake while popping heal
          wantSlide = true;
          mem.slideHoldTicks = 10;
          mem.slideJumpOnRelease = false;
        }
      } else {
        if (!wantHeal && mem.retreatToHeal) {
          wantHeal = chooseHealKind(self, cfg.healHpThresh, cfg.healShieldThresh);
        }
      }
    } else {
      const away = Math.atan2(self.y - threatY, self.x - threatX);
      moveTargetAngle = steerAroundObstacles(self, obs.map, away, allies, mem);
      wantSprint = !wantHeal;
    }
  } else if (enemy) {
    const toEnemy = Math.atan2(enemy.y - self.y, enemy.x - self.x);
    if (domeBlocked || !hasDirectLos) {
      moveTargetAngle = steerAroundObstacles(self, obs.map, toEnemy, allies, mem);
      wantSprint = true;
    } else if (enemyDist > cfg.idealDist + 65) {
      const approach = wrapAngle(toEnemy + mem.strafeDir * 0.22);
      moveTargetAngle = steerAroundObstacles(self, obs.map, approach, allies, mem);
      // Peacekeeper avoids sprinting at mid-close range so choke charges smoothly
      const holdForChoke = wCfg.id === 'peacekeeper' && enemyDist < 380 && hasDirectLos;
      if (enemyDist > cfg.idealDist + 130 && !action.fire && !holdForChoke) {
        wantSprint = true;
      }
    } else if (enemyDist < cfg.idealDist - 75) {
      const retreat = wrapAngle(toEnemy + Math.PI + mem.strafeDir * 0.5);
      moveTargetAngle = steerAroundObstacles(self, obs.map, retreat, allies, mem);
    } else {
      const strafeAng = wrapAngle(toEnemy + mem.strafeDir * (Math.PI * 0.5));
      moveTargetAngle = steerAroundObstacles(self, obs.map, strafeAng, allies, mem);
    }
  } else if (mem.lastEnemy) {
    const toLast = Math.atan2(mem.lastEnemy.y - self.y, mem.lastEnemy.x - self.x);
    moveTargetAngle = steerAroundObstacles(self, obs.map, toLast, allies, mem);
    wantSprint = true;
  } else {
    const patrol = pickPatrolWaypoint(self, obs, mem);
    const toPatrol = Math.atan2(patrol.y - self.y, patrol.x - self.x);
    moveTargetAngle = steerAroundObstacles(self, obs.map, toPatrol, allies, mem);
    wantSprint = true;
  }

  // 7. Hold-to-Slide & early timing Slide-Jump chaining (Ash uses jump for Dash instead)
  const isAsh = flags.heroes && self.heroId === 'ash';
  if (flags.slideJump) {
    if (mem.slideHoldTicks > 0) {
      mem.slideHoldTicks--;
      if (self.state === 'slide' || wantSlide) {
        wantSlide = true;
      }
      if (mem.slideHoldTicks === 0 && mem.slideJumpOnRelease) {
        mem.slideJumpOnRelease = false;
        if (!isAsh && !wantHeal && self.state === 'slide') {
          wantJump = true;
          wantSlide = false;
        }
      }
    } else if (
      wantSprint &&
      self.speed >= RULES.move.slideMinSpeed &&
      self.slideCd === 0 &&
      self.airTicks === 0 &&
      cfg.useSlideJump &&
      (obs.tick % cfg.slideCadence === 0)
    ) {
      // Hold slide for 2-3 ticks (420 -> 404 -> 388) then early Slide-Jump!
      wantSlide = true;
      mem.slideHoldTicks = isAsh ? 7 : 3;
      mem.slideJumpOnRelease = !isAsh;
    }
  }

  if (wantSprint && !action.fire && !wantHeal) {
    action.ads = false;
    if (!enemy) {
      action.turn = turnToward(self.angle, moveTargetAngle);
    }
    const rel = worldDirToRelative(self.angle, moveTargetAngle, 1.0);
    action.forward = rel.forward;
    action.strafe = rel.strafe;
  } else if (wantHeal && !wantSlide && enemy && dist(self.x, self.y, enemy.x, enemy.y) > 200) {
    const rel = worldDirToRelative(self.angle, moveTargetAngle, 0.7);
    action.forward = rel.forward;
    action.strafe = rel.strafe;
  } else {
    const rel = worldDirToRelative(self.angle, moveTargetAngle, 1.0);
    action.forward = rel.forward;
    action.strafe = rel.strafe;
  }

  if (wantSlide) {
    action.slide = true;
    action.crouch = true;
  }

  if (wantJump) {
    action.jump = true;
  }

  if (wantHeal) {
    action.heal = wantHeal;
    action.fire = false;
    action.ads = false;
  }

  if (wantCharge) {
    action.fire = false;
    action.ads = false;
  }

  if (action.reload || self.reloadTicks > 0 || self.phased) {
    action.ads = false;
  }

  return action;
}

const ARCHETYPES = {
  rusher: {
    id: 'rusher',
    name: '突进强攻',
    shortName: '突进',
    role: '贴脸滑铲冲锋',
    idealDist: 145,
    closeWeaponBias: 55,
    healHpThresh: 45,
    healShieldThresh: 0,
    safeHealDist: 280,
    healPanicDist: 230,
    useSlideJump: true,
    slideCadence: 18,
    aggressiveDash: true,
    crouchPeek: false,
  },
  tactical: {
    id: 'tactical',
    name: '拉电控场',
    shortName: '拉电',
    role: '掩体换血拉电',
    idealDist: 275,
    closeWeaponBias: 0,
    healHpThresh: 60,
    healShieldThresh: 20,
    safeHealDist: 230,
    healPanicDist: 165,
    useSlideJump: true,
    slideCadence: 24,
    aggressiveDash: false,
    crouchPeek: true,
  },
  marksman: {
    id: 'marksman',
    name: '架枪游走',
    shortName: '架枪',
    role: '中远拉枪控圈',
    idealDist: 425,
    closeWeaponBias: -85,
    healHpThresh: 65,
    healShieldThresh: 25,
    safeHealDist: 250,
    healPanicDist: 175,
    useSlideJump: true,
    slideCadence: 30,
    aggressiveDash: false,
    crouchPeek: true,
  },
};

export const BOTS = {
  rusher: {
    ...ARCHETYPES.rusher,
    decide(obs, mem = {}) {
      return decideArchetype(obs, mem, ARCHETYPES.rusher);
    },
  },
  tactical: {
    ...ARCHETYPES.tactical,
    decide(obs, mem = {}) {
      return decideArchetype(obs, mem, ARCHETYPES.tactical);
    },
  },
  marksman: {
    ...ARCHETYPES.marksman,
    decide(obs, mem = {}) {
      return decideArchetype(obs, mem, ARCHETYPES.marksman);
    },
  },
};

export const BOT_LIST = [BOTS.rusher, BOTS.tactical, BOTS.marksman];

export function createBot(id = 'tactical') {
  const tpl = BOTS[id] || BOTS.tactical;
  const ownMem = {};
  return {
    id: tpl.id,
    name: tpl.name,
    shortName: tpl.shortName,
    role: tpl.role,
    mem: ownMem,
    decide(obs, extMem) {
      return tpl.decide(obs, extMem || ownMem);
    },
  };
}
