export const meta = {"name":"钻石","version":"v4","lineup":[{"hero":"rampart","weapon":"sentinel"},{"hero":"bloodhound","weapon":"devotion"},{"hero":"gibraltar","weapon":"hemlok"}]}
const LEVEL = 4

const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x))
const wrap = a => Math.atan2(Math.sin(a), Math.cos(a))
const gap = (a, b) => Math.hypot(a.x - b.x, a.y - b.y)
const bearing = (a, b) => Math.atan2(b.y - a.y, b.x - a.x)
const reach = { r99: 640, hemlok: 1350, peacekeeper: 460, devotion: 920, sentinel: Infinity }
const spacing = { r99: 155, hemlok: 390, peacekeeper: 83, devotion: 235, sentinel: 475 }
const entryHero = { wraith: 42, ash: 36, bangalore: 32, gibraltar: 24, bloodhound: 12, rampart: -18 }
const entryGun = { r99: 24, peacekeeper: 20, hemlok: 8, devotion: -4, sentinel: -30 }

// 计算位置 p 暴露在多少名可见敌车的有效射界内（切角控暴露的核心度量）。
function countExposure(o, p) {
  let n = 0
  for (const e of o.enemies) {
    if (!e.phased && e.state !== 'heal' && gap(e, p) < reach[e.activeWeapon] + 35 && shotClear(o, e, p)) n++
  }
  return n
}

// 仅在钻石及以上启用：统一评估仇恨、暴露数、破甲拉扯、残血补枪与动态突破手（只读公开观测）。
function assessTactics(o, m, allies) {
  const s = o.self, life = s.hp + s.shield
  if (life < (m.prevLife ?? 999)) m.dmgTick = o.tick
  m.prevLife = life
  const recentlyHit = o.tick - (m.dmgTick ?? -99) < 15

  // 猎杀：用公开的本车累计伤害 s.damageDealt 精确追踪刚被我打残的敌车，果断补刀不轻易换目标。
  if (LEVEL === 6) {
    const dealt = s.damageDealt - (m.lastDealt ?? s.damageDealt)
    m.lastDealt = s.damageDealt
    m.eDmg ??= {}
    if (dealt > 0 && m.mark != null) {
      const rec = m.eDmg[m.mark]
      const prev = rec && o.tick - rec.tick < 160 ? rec.val : 0
      m.eDmg[m.mark] = { val: prev + dealt, tick: o.tick }
    }
    for (const e of o.enemies) {
      if (e.state === 'heal' && m.eDmg[e.index]) m.eDmg[e.index].tick = o.tick
    }
  }

  let bulletsAtMe = 0
  if (o.observedTick != null && o.bullets.length) {
    const delay = (o.tick - o.observedTick) / 30
    for (const b of o.bullets) {
      if (b.team === s.team) continue
      const x = s.x - b.x, y = s.y - b.y, v = Math.hypot(b.vx, b.vy)
      if (v < 1) continue
      const ux = b.vx / v, uy = b.vy / v
      const t = (x * ux + y * uy) / v - delay
      if (t > 0.02 && t < 0.45 && Math.abs(y * ux - x * uy) < 42 && shotClear(o, b, s)) bulletsAtMe++
    }
  }

  let entry = null, bestEntry = -Infinity
  if (LEVEL >= 5 && allies.length) {
    for (const u of [s, ...allies]) {
      const uLife = u.hp + u.shield
      const healthy = !u.phased && !u.heal && u.shield > 20 && uLife >= 115
      let sc = (entryHero[u.heroId] || 0) + (entryGun[u.activeWeapon] || 0) + u.shield * 1.4 + u.hp * 0.6 - u.index * 0.01
      if (!healthy) sc -= 300
      if (o.enemies.length) {
        let minE = Infinity
        for (const e of o.enemies) if (!e.phased) minE = Math.min(minE, gap(u, e))
        if (minE < Infinity) sc -= minE * 0.06
      }
      if (sc > bestEntry) { bestEntry = sc; entry = u }
    }
    if (bestEntry < -100) entry = null
  }
  const isEntry = !!entry && entry.index === s.index

  const aggro = new Map()
  let incomingCount = 0, losToMe = 0, closeThreat = 0, allyFighting = false
  let entryEngaged = false, entryTargetIdx = -1
  let frontIdx = -1, frontDist = Infinity
  for (const e of o.enemies) {
    if (e.phased) continue
    let teamDist = gap(s, e)
    for (const a of allies) teamDist += gap(a, e)
    if (teamDist < frontDist) { frontDist = teamDist; frontIdx = e.index }
    if (e.state === 'heal') continue
    const dMe = gap(e, s)
    const canHitMe = dMe < reach[e.activeWeapon] + 35 && shotClear(o, e, s)
    const errMe = Math.abs(wrap(bearing(e, s) - e.angle))
    const aimMe = canHitMe && errMe < (dMe < 230 ? 0.60 : 0.42)
    if (canHitMe) {
      losToMe++
      if (dMe < (LEVEL === 6 ? 225 : 195) && errMe < 1.0) closeThreat++
    }
    if (aimMe) incomingCount++

    let aimAlly = null, bestErr = Infinity
    for (const a of allies) {
      if (a.phased) continue
      const dA = gap(e, a)
      if (dA >= reach[e.activeWeapon] + 45 || !shotClear(o, e, a)) continue
      const errA = Math.abs(wrap(bearing(e, a) - e.angle))
      if (errA < (dA < 230 ? 0.56 : 0.40) && errA < bestErr) { bestErr = errA; aimAlly = a }
    }
    if (aimAlly && (!aimMe || bestErr + 0.12 < errMe)) allyFighting = true
    if (entry && !isEntry) {
      const entryShoots = gap(entry, e) < reach[entry.activeWeapon] + 60 && shotClear(o, entry, e)
      if (aimAlly?.index === entry.index || entryShoots) {
        entryEngaged = true
        if (aimAlly?.index === entry.index || entryTargetIdx < 0) entryTargetIdx = e.index
      }
    }
    aggro.set(e.index, { aimMe, canHitMe, aimAlly, errMe, errA: bestErr })
  }

  const incoming = incomingCount + (s.dangerSense && !incomingCount && losToMe ? 1 : 0)
  const underFire = incoming > 0 || bulletsAtMe > 0 || (recentlyHit && losToMe > 0)
  // 真正破甲才触发换位拉扯，分层体现段位意识差异。
  const cracked = LEVEL === 6 ? (s.shield === 0 && life <= 95)
    : LEVEL === 5 ? (s.shield === 0 && life <= 88)
    : (s.shield === 0 && life <= 80)
  const critical = life < (LEVEL === 6 ? 64 : LEVEL === 5 ? 58 : 52)
  const healthyAllies = allies.filter(a => !a.phased && !a.heal && a.hp + a.shield >= life + 25 && a.hp + a.shield >= 100)
  const canSwapBack = healthyAllies.length > 0
  const threatened = underFire || (cracked && (closeThreat > 0 || losToMe >= 2))

  if (!cracked || (!threatened && !critical && allyFighting && !s.heal)) m.kiteUntil = 0
  else if (allies.length && ((threatened && (canSwapBack || critical)) || (critical && losToMe > 0 && !allyFighting))) {
    const hold = LEVEL === 6 ? 15 : LEVEL === 5 ? 12 : 9
    m.kiteUntil = Math.max(m.kiteUntil || 0, o.tick + hold)
  }
  const stillKiting = (m.kiteUntil || 0) > o.tick && (losToMe > 0 || s.heal || critical) && (canSwapBack || critical)
  const retreating = allies.length > 0 && cracked && ((threatened && (canSwapBack || critical)) || stillKiting)
  // 残血但没人瞄我、敌人在打队友且自己未暴露给多敌时，果断探头补枪帮队友。
  const assisting = allies.length > 0 && cracked && !critical && !retreating && !s.heal && !threatened && allyFighting

  const minAllyDist = allies.length ? Math.min(...allies.map(a => gap(s, a))) : Infinity
  const entrySupported = isEntry && minAllyDist < 500
  const entryAbort = isEntry && (cracked || (incoming >= 2 && life < 125))

  return {
    life, recentlyHit, bulletsAtMe, aggro, incoming, losToMe, underFire, allyFighting, frontIdx,
    cracked, critical, healthyAllies, retreating, assisting,
    entry, isEntry, entryEngaged, entryTargetIdx, entrySupported, entryAbort,
  }
}

// Team members independently rank the same contacts using only their observations.
function selectContact(o, m, allies, gun, tac) {
  const s = o.self
  let best = Infinity, target = null, clear = false
  for (const e of o.enemies) {
    if (e.phased && LEVEL >= 3) continue
    const d = gap(s, e)
    const open = shotClear(o, s, e)
    let score = d + (open ? 0 : 440) + (d > reach[gun] ? 180 : 0)
    if (LEVEL >= 4) {
      const canShootSelf = open && d < reach[gun] && (LEVEL !== 6 || (!s.phased && !s.heal))
      let lines = canShootSelf ? 1 : 0
      let sum = d
      let rescue = 0
      let crossBonus = 0
      const shooterBearings = canShootSelf ? [bearing(e, s)] : []
      for (const friend of allies) {
        const r = gap(friend, e)
        sum += r
        const fReady = !friend.phased && !friend.heal
        if (r < reach[friend.activeWeapon] && (LEVEL !== 6 || fReady) && shotClear(o, friend, e)) {
          lines++
          if (LEVEL === 6 && fReady) shooterBearings.push(bearing(e, friend))
        }
        // 优先截住正在瞄准残血、治疗或突破队友的敌人。
        if (!friend.phased && r < Math.min(520, reach[e.activeWeapon]) &&
            Math.abs(wrap(bearing(e, friend) - e.angle)) < 0.34 && shotClear(o, e, friend)) {
          const hurt = friend.heal || friend.hp + friend.shield < (LEVEL === 6 ? 95 : 85)
          if (hurt) rescue = Math.max(rescue, LEVEL === 6 ? 250 : LEVEL === 5 ? 160 : 90)
          else if (LEVEL >= 5 && tac.entry && friend.index === tac.entry.index) rescue = Math.max(rescue, LEVEL === 6 ? 180 : 110)
          else if (tac.assisting) rescue = Math.max(rescue, LEVEL === 6 ? 260 : LEVEL === 5 ? 175 : 100)
        }
      }
      if (LEVEL === 6 && shooterBearings.length >= 2) {
        for (let i = 0; i < shooterBearings.length && !crossBonus; i++) {
          for (let j = i + 1; j < shooterBearings.length; j++) {
            if (Math.abs(wrap(shooterBearings[i] - shooterBearings[j])) > 0.48) { crossBonus = 75; break }
          }
        }
      }
      // 猎杀：优先切掉最突前可隔离的前排敌车、被束缚目标和已被打破甲的残敌。
      const snared = LEVEL === 6 && o.gadgets.some(g => g.kind === 'snare' && g.phase === 'tethered' && gap(e, g) <= g.radius + 25)
      const dmgRec = LEVEL === 6 ? m.eDmg?.[e.index] : null
      const enemyCracked = !!(dmgRec && o.tick - dmgRec.tick < 150 && dmgRec.val >= 60)
      const frontBonus = LEVEL === 6 && e.index === tac.frontIdx && lines >= 2 ? 75 : 0
      const lineWeight = LEVEL === 6 ? 270 : LEVEL === 5 ? 245 : 235
      score = sum / (allies.length + 1) - lines * lineWeight - rescue - crossBonus - frontBonus -
        (snared ? 150 : 0) - (enemyCracked ? 140 : 0)
      if (LEVEL === 4 && lines >= 2) score -= 75
      if (LEVEL === 5 && lines >= 2) score -= 110
      if (LEVEL === 6) score -= (lines >= 2 ? 170 : 0) + (lines >= 3 ? 110 : 0)
      if (!open || d > reach[gun]) score += LEVEL === 4 ? 320 : 545
      if (e.state === 'heal') score -= LEVEL === 6 ? 135 : 95
      if (e.gunShieldActive && LEVEL >= 5) score += 45
      if (LEVEL === 5 && gun === 'peacekeeper' && open) {
        // 大师优先打近身目标，避免为追随队友的远处枪线而错过齐射。
        if (d < 145) score -= 320
        score += d * 1.25
      } else if (LEVEL === 6 && open && d < 135) score -= 95
    }
    if (m.mark === e.index) score -= LEVEL === 6 ? 115 : LEVEL === 5 ? 100 : 35
    if (score < best) { best = score; target = e; clear = open }
  }
  if (target) {
    m.mark = target.index
    m.last = { x: target.x, y: target.y, vx: target.vx, vy: target.vy, tick: o.tick }
  }
  return { target, clear }
}

function travel(o, m, allies, slot, advance) {
  const s = o.self, r = o.ring
  if (advance) return navAngle(o, m, r.x, r.y)
  const last = m.last
  // 首次接敌前先穿同一侧的开阔通道。先到者放慢并望向前方，给远端出生位留出跟进时间。
  if (LEVEL === 6 && !last && allies.length && o.tick < 145) {
    const sign = s.team === 0 ? 1 : -1
    const x = o.map.width / 2 - sign * 930
    const y = (r.y > o.map.height * 0.52 ? 1415 : 818) + (slot - 1) * 45
    if (sign * (x-s.x) > 130 || allies.some(a => sign * (x-a.x) > 130)) {
      if (gap(s,{x,y}) > 115) return navAngle(o,m,x,y)
      m.rallyTick = o.tick
      return Math.atan2(r.y-s.y, sign * 900)
    }
  }
  if (last && o.tick - last.tick < 65 && LEVEL >= 2) {
    const lead = LEVEL >= 5 ? 0.22 : 0
    if (gap(s, last) > 50) return navAngle(o, m, last.x + lead * last.vx, last.y + lead * last.vy)
  }
  if (LEVEL >= 3 && o.sounds.length) {
    const noise = o.sounds[o.sounds.length - 1]
    if (noise.bucket !== 'far') return noise.dirAngle
  }
  // Lower tiers follow their lanes. Upper tiers rendezvous then fan out.
  const spread = [0, 350, 300, 260, 156, 70, 50][LEVEL]
  const sign = s.team === 0 ? 1 : -1
  const lane = slot - 1
  const offset = Math.min(spread, 0.42 * r.radius)
  let x = r.x - sign * Math.min(100, r.radius * 0.16)
  let y = r.y + offset * lane
  if (LEVEL >= 4 && allies.length && o.tick < 240) {
    const trailing = allies.find(a => sign * (s.x - a.x) > 450)
    if (trailing) y = (trailing.y + y) * 0.5
  }
  if (gap(s, {x, y}) < 100 || m.searchUntil > o.tick) {
    if (!(m.searchUntil > o.tick)) m.searchUntil = o.tick + 100
    const arc = Math.min(r.radius * 0.5, 330)
    x = r.x + sign * arc * Math.cos(o.tick / 83)
    y = r.y + arc * Math.sin(o.tick / 83 + lane * 0.7)
  }
  return navAngle(o, m, x, y)
}

// 每车只根据当前可见的火线判断局部人数；读条或相位中的队友暂时不能掩护。
function squadSupport(o, target, allies) {
  const s = o.self
  let incoming = 0, helpers = 0, closest = Infinity, partner
  for (const e of o.enemies) {
    if (!e.phased && e.state !== 'heal' && gap(s,e) < reach[e.activeWeapon] &&
        Math.abs(wrap(bearing(e,s)-e.angle)) < 0.55 && shotClear(o,e,s)) incoming++
  }
  for (const a of allies) {
    if (a.phased || a.heal) continue
    const covers = gap(a,target) < reach[a.activeWeapon] && shotClear(o,a,target)
    if (covers && !helpers) closest = Infinity
    if (covers) helpers++
    else if (helpers) continue
    const cost = gap(s,a)
    if (cost < closest) { closest = cost; partner = a }
  }
  return {incoming, helpers, partner}
}

// 在附近实体墙体上寻找精确的「藏身点 H ↔ 探头点 P」（小掩体两侧皆可时支持左右换边骗枪）。
function findPeekAnchor(o, m, target, allies, gun, desired, maxDist) {
  const s = o.self, r = o.ring
  const cached = m.anchor
  if (cached && cached.until > o.tick && cached.tid === target.index &&
      gap(cached.tpos, target) < 85 && gap(s, cached.O) < maxDist + 55) {
    const side = cached.sides[m.peekSide ? Math.min(1, cached.sides.length - 1) : 0]
    if (gap(side.P, r) < r.radius - 26 && gap(side.H, r) < r.radius - 26 &&
        shotClear(o, side.P, target) && !shotClear(o, target, side.H)) return cached
  }

  let best = null, bestScore = Infinity
  const pad = 26
  const minRange = gun === 'peacekeeper' ? 92 : 140

  function buildEdge(O, E) {
    if (!shotClear(o, E, target)) return null
    let lo = 0, hi = 1
    for (let k = 0; k < 5; k++) {
      const mid = (lo + hi) * 0.5
      const pt = { x: O.x + (E.x - O.x) * mid, y: O.y + (E.y - O.y) * mid }
      if (shotClear(o, target, pt)) hi = mid
      else lo = mid
    }
    const len = gap(O, E)
    if (len < 20) return null
    const ux = (E.x - O.x) / len, uy = (E.y - O.y) / len
    const gx = O.x + (E.x - O.x) * hi, gy = O.y + (E.y - O.y) * hi
    const P = { x: gx + ux * 20, y: gy + uy * 20 }
    const tH = Math.max(0, lo - 24 / len)
    const H = { x: O.x + (E.x - O.x) * tH, y: O.y + (E.y - O.y) * tH }
    const dP = gap(P, target)
    const reachDist = Math.min(gap(s, H), gap(s, P))
    if (reachDist > maxDist) return null
    if (dP > reach[gun] * 0.94 || dP < minRange) return null
    if (gap(P, r) >= r.radius - 28 || gap(H, r) >= r.radius - 28) return null
    if (!shotClear(o, P, target) || shotClear(o, target, H)) return null
    if (!pathClear(o, H, P)) return null
    if (!pathClear(o, s, H) && !pathClear(o, s, P)) return null

    let extraLos = 0
    if (LEVEL >= 5) {
      for (const e2 of o.enemies) {
        if (e2.index !== target.index && !e2.phased && e2.state !== 'heal' &&
            gap(e2, P) < reach[e2.activeWeapon] + 30 && shotClear(o, e2, P)) extraLos++
      }
    }
    let sc = reachDist + Math.abs(dP - desired) * 0.35 + extraLos * (LEVEL === 6 ? 95 : 65)
    if (LEVEL >= 5) {
      const rayP = bearing(target, P)
      for (const a of allies) {
        if (a.phased || a.heal || gap(a, target) > reach[a.activeWeapon] + 80) continue
        const sep = Math.abs(wrap(rayP - bearing(target, a)))
        if (sep >= 0.55 && sep <= 1.75) { sc -= 55; break }
      }
    }
    return { H, P, sc, extraLos }
  }

  for (const w of o.map.walls) {
    if (navRectDist2(s, w) > maxDist * maxDist) continue
    const cx = w.x + w.w * 0.5, cy = w.y + w.h * 0.5
    if (gap({ x: cx, y: cy }, target) > reach[gun] + Math.max(w.w, w.h)) continue
    const x0 = w.x - pad, x1 = w.x + w.w + pad, y0 = w.y - pad, y1 = w.y + w.h + pad
    const inX = target.x >= w.x && target.x <= w.x + w.w
    const inY = target.y >= w.y && target.y <= w.y + w.h
    let O, E1, E2
    if (inX && !inY) {
      const by = target.y < cy ? y1 : y0
      O = { x: clamp(target.x, w.x + 8, w.x + w.w - 8), y: by }
      E1 = { x: x0 - 26, y: by }; E2 = { x: x1 + 26, y: by }
    } else if (inY && !inX) {
      const bx = target.x < cx ? x1 : x0
      O = { x: bx, y: clamp(target.y, w.y + 8, w.y + w.h - 8) }
      E1 = { x: bx, y: y0 - 26 }; E2 = { x: bx, y: y1 + 26 }
    } else {
      const bx = target.x < cx ? x1 : x0, by = target.y < cy ? y1 : y0
      const ox = target.x < cx ? x0 : x1, oy = target.y < cy ? y0 : y1
      O = { x: bx, y: by }
      E1 = { x: ox + (ox < bx ? -26 : 26), y: by }
      E2 = { x: bx, y: oy + (oy < by ? -26 : 26) }
    }
    if (gap(O, r) >= r.radius - 24 || shotClear(o, target, O)) continue
    const e1 = buildEdge(O, E1), e2 = buildEdge(O, E2)
    if (!e1 && !e2) continue
    const twoSided = !!(e1 && e2 && gap(e1.H, O) + gap(O, e2.H) <= 200 &&
      pathClear(o, e1.H, O) && pathClear(o, O, e2.H))
    const sides = twoSided ? (e1.sc <= e2.sc ? [e1, e2] : [e2, e1])
      : [e1 && e2 ? (e1.sc <= e2.sc ? e1 : e2) : (e1 || e2)]
    const sc = sides[0].sc - (twoSided && LEVEL === 6 ? 38 : 0)
    if (sc < bestScore) {
      bestScore = sc
      best = { O, sides, twoSided, tid: target.index, tpos: { x: target.x, y: target.y }, until: o.tick + 18 }
    }
  }
  m.anchor = best
  if (!best) m.peekSide = 0
  return best
}

// 破甲或受压撤退：优先找能断视线且靠健康队友身后的掩体，否则绕到健康队友后方换位。
function findRetreatAngle(o, m, target, allies, tac) {
  const s = o.self, r = o.ring, dir = bearing(s, target)
  const guard = tac.healthyAllies.length
    ? tac.healthyAllies.reduce((a, b) => gap(s, a) < gap(s, b) ? a : b)
    : allies.length ? allies.reduce((a, b) => (a.hp + a.shield > b.hp + b.shield ? a : b)) : null

  if (!m.cover || o.tick >= m.cover.until) {
    let cost = Infinity
    m.cover = { until: o.tick + 10 }
    for (const angle of [dir + 2.2, dir - 2.2, dir + 1.5, dir - 1.5, dir + 2.9, dir - 2.9, dir + Math.PI]) {
      for (const length of [78, 148]) {
        const p = { x: s.x + Math.cos(angle) * length, y: s.y + Math.sin(angle) * length }
        if (gap(p, r) >= r.radius - 22 || !pathClear(o, s, p) || shotClear(o, target, p)) continue
        let extra = 0
        for (const e of o.enemies) {
          if (e.index !== target.index && !e.phased && gap(e, p) < reach[e.activeWeapon] && shotClear(o, e, p)) extra += 140
        }
        let guardBias = 0
        if (guard) {
          guardBias = gap(p, guard) * 0.4
          if (gap(guard, target) < gap(p, target)) guardBias -= 55
        }
        const value = length + extra + guardBias + gap(p, r) * 0.18
        if (value < cost) { cost = value; m.cover = { ...p, until: o.tick + 10 } }
      }
    }
  }
  if (m.cover.x && gap(s, m.cover) > 15) return { ang: bearing(s, m.cover), quickCover: gap(s, m.cover) <= 115 }
  if (m.cover.x) return { ang: bearing(s, m.cover), quickCover: true, arrived: true }
  if (guard && gap(s, guard) > 90) {
    const back = bearing(target, guard)
    const behind = { x: guard.x + Math.cos(back) * 105, y: guard.y + Math.sin(back) * 105 }
    if (gap(behind, r) < r.radius - 26 && pathClear(o, guard, behind)) return { ang: navAngle(o, m, behind.x, behind.y), quickCover: false }
    return { ang: navAngle(o, m, guard.x, guard.y), quickCover: false }
  }
  return { ang: dir + Math.PI, quickCover: false }
}

// 切角隔离搜索：当自身暴露给 >=2 名敌人时，主动寻找附近「能打到 target 且仅暴露给 <=1 名敌人」的掩体切角点。
function findSliceSpot(o, m, target, allies, gun, desired) {
  const s = o.self, r = o.ring, dir = bearing(s, target)
  const cached = m.slice
  if (cached && cached.until > o.tick && cached.tid === target.index && gap(cached.tpos, target) < 75 &&
      gap(cached.p, r) < r.radius - 26 && pathClear(o, s, cached.p) &&
      shotClear(o, cached.p, target) && countExposure(o, cached.p) <= 1) {
    return cached.p
  }
  const radii = LEVEL === 6 ? [76, 130, 182] : [76]
  const angles = [dir + 1.25, dir - 1.25, dir + 1.85, dir - 1.85, dir + 2.45, dir - 2.45, dir + 0.72, dir - 0.72, dir + Math.PI]
  let best = null, bestScore = Infinity
  for (const ang of angles) {
    for (const len of radii) {
      const p = { x: s.x + Math.cos(ang) * len, y: s.y + Math.sin(ang) * len }
      if (gap(p, r) >= r.radius - 26 || !pathClear(o, s, p)) continue
      const dp = gap(p, target)
      if (dp > reach[gun] * 0.94 || dp < (gun === 'peacekeeper' ? 75 : 120)) continue
      if (!shotClear(o, p, target)) continue
      const exp = countExposure(o, p)
      if (exp > 1) continue
      let sc = len + Math.abs(dp - desired) * 0.35
      // 优先选择能和队友拉出交叉枪线的切角点。
      const rayP = bearing(target, p)
      for (const a of allies) {
        if (a.phased || a.heal || gap(a, target) > reach[a.activeWeapon] + 80) continue
        const sep = Math.abs(wrap(rayP - bearing(target, a)))
        if (sep >= 0.55 && sep <= 1.8) { sc -= 45; break }
      }
      if (sc < bestScore) { bestScore = sc; best = p }
    }
  }
  // 猎杀进一步检查附近墙角精准探头点，卡出刚好 1v1 的紧贴墙角。
  if (LEVEL === 6) {
    const anchor = findPeekAnchor(o, m, target, allies, gun, desired, 180)
    if (anchor) {
      for (const side of anchor.sides) {
        if (side.extraLos === 0 && pathClear(o, s, side.P)) {
          const sc = gap(s, side.P) + Math.abs(gap(side.P, target) - desired) * 0.35 - 25
          if (sc < bestScore) { bestScore = sc; best = side.P }
        }
      }
    }
  }
  m.slice = best ? { p: best, tid: target.index, tpos: { x: target.x, y: target.y }, until: o.tick + 10 } : null
  return best
}

function combatAngle(o, m, target, allies, slot, gun, clear, tac) {
  const s = o.self, r = o.ring, d = gap(s, target)
  const dir = bearing(s, target)
  const wide = LEVEL >= 5
  const exposed = s.heal || s.ampChannel || s.phased || (s.reloadTicks > 6 && d < 430)
  const weak = s.hp + s.shield < 58
  const close = wide && gun === 'peacekeeper'
  const pincer = LEVEL === 5 && close
  const cycling = close && s.fireCd > 17 && d < 270 && clear && !exposed

  // 钻石及以上：破甲受压拉扯躲到小队后面 / 掩体后；读条、相位、换弹时也果断断视线。
  if (LEVEL >= 4 && (exposed || tac.retreating || (weak && allies.length && !tac.assisting))) {
    const ret = findRetreatAngle(o, m, target, allies, tac)
    // 钻石没有躲弹机动，若附近无实体墙遮挡且非近距暴露/极残，不盲目空地背身跑。
    if (LEVEL === 4 && !ret.quickCover && !weak && !(exposed && clear && d < 280)) {
      // fall through to combat strafe
    } else {
      // 只有真正贴近掩体或已断视线时才关闭躲弹，避免在空地直线走位挨满枪。
      m.inCoverMove = !clear || exposed || (ret.quickCover && m.cover?.x && gap(s, m.cover) <= 68)
      if (ret.arrived && !clear && !tac.losToMe) m.tucked = true
      return ret.ang
    }
  }

  // 钻石及以上：分层掩体 Peek（钻石仅慢枪长冷却基础藏身；大师单角晃身位；猎杀支持小掩体双侧左右换边骗枪与反探头惩罚）。
  const slowGun = gun === 'sentinel' || gun === 'peacekeeper'
  const slowCdGate = gun === 'peacekeeper' ? (LEVEL === 6 ? 13 : LEVEL === 5 ? 16 : 20)
    : (LEVEL === 6 ? 9 : LEVEL === 5 ? 15 : 22)
  const reloadGate = LEVEL === 6 ? 5 : 6
  const needSlowHide = slowGun && s.fireCd > slowCdGate
  const enemySlow = target.activeWeapon === 'sentinel' || target.activeWeapon === 'peacekeeper'
  const manAdvantage = LEVEL >= 4 && allies.length + 1 > o.enemies.length && !tac.cracked && tac.incoming <= 1
  const devoSpun = LEVEL >= 4 && gun === 'devotion' && s.spin > 0.25 && !tac.cracked && tac.incoming <= 1
  const hasActiveAnchor = !!(m.anchor && m.anchor.until > o.tick && m.anchor.tid === target.index)
  const slowContinue = slowGun && (needSlowHide || (hasActiveAnchor && (m.peekMode === 'hide' || m.peekMode === 'out')))
  // 多敌集火时自动武器借助贴身掩体晃身位骗枪；单挑慢枪手直接压进打满输出，不白给对面喘息节奏。
  const wantCycleAuto = LEVEL >= 5 && !slowGun && !devoSpun && !manAdvantage && d > 175 && tac.incoming >= 2
  const wantPeek = LEVEL >= 4 && !exposed && d > (gun === 'peacekeeper' ? 102 : 155) &&
    (slowContinue || (LEVEL >= 5 && s.reloadTicks > reloadGate) || wantCycleAuto)

  if (wantPeek) {
    const searchDist = (slowGun || s.reloadTicks > reloadGate) ? (LEVEL === 6 ? 155 : LEVEL === 5 ? 115 : 90)
      : (LEVEL === 6 ? 105 : 80)
    const anchor = findPeekAnchor(o, m, target, allies, gun, spacing[gun], searchDist)
    if (anchor) {
      const idx = anchor.twoSided && LEVEL === 6 ? (m.peekSide ? 1 : 0) : 0
      const active = anchor.sides[idx]
      const mustHide = needSlowHide || s.reloadTicks > reloadGate
      const baitedSlow = LEVEL === 6 && enemySlow &&
        o.bullets.some(b => b.ownerIndex === target.index && gap(b, target) < 280)
      const targetLookAway = !tac.aggro.get(target.index)?.aimMe

      if (mustHide) {
        if (m.peekMode !== 'hide' && anchor.twoSided && LEVEL === 6 && slowGun && s.fireCd > 18) {
          m.peekSide = 1 - idx
          m.peekSwap = true
        }
        m.peekMode = 'hide'
        m.peekDwell = 0
        m.peekAge = 0
      } else if (m.peekMode === 'hide') {
        m.peekAge = (m.peekAge || 0) + 1
        if (!clear) m.peekDwell = (m.peekDwell || 0) + 1
        const swapDone = !m.peekSwap || gap(s, anchor.O) < 42 || pathClear(o, s, active.H)
        const maxHide = LEVEL === 6 ? 7 : 8
        const timeoutHide = LEVEL === 6 ? 13 : 15
        const readySlow = slowGun && !needSlowHide
        const earlyOut = LEVEL === 6 && (m.peekDwell || 0) >= 3 && swapDone && (baitedSlow || (targetLookAway && !tac.bulletsAtMe))
        if (readySlow || earlyOut || ((m.peekDwell || 0) >= maxHide && swapDone) || m.peekAge >= timeoutHide ||
            (!tac.underFire && (m.peekDwell || 0) >= 4)) {
          m.peekMode = 'out'
          m.peekSwap = false
          m.peekDwell = 0
          m.peekAge = 0
        }
      } else {
        m.peekMode = 'out'
        m.peekAge = (m.peekAge || 0) + 1
        if (clear) m.peekDwell = (m.peekDwell || 0) + 1
        const burstTicks = slowGun ? 24 : LEVEL === 6 ? 18 : 20
        const cutEarly = !slowGun && (m.peekDwell || 0) >= 10 &&
          (tac.bulletsAtMe >= 2 || (tac.recentlyHit && tac.incoming >= 2))
        if (!slowGun && ((m.peekDwell || 0) >= burstTicks || cutEarly)) {
          if (tac.incoming >= 2) {
            m.peekMode = 'hide'
            m.peekDwell = 0
            m.peekAge = 0
            if (anchor.twoSided && LEVEL === 6 && gap(anchor.sides[0].H, anchor.sides[1].H) <= 145) {
              m.peekSide = 1 - idx
              m.peekSwap = true
            }
          } else {
            m.peekDwell = 0
            m.peekAge = 0
          }
        }
      }

      const cur = anchor.sides[anchor.twoSided && LEVEL === 6 ? (m.peekSide ? 1 : 0) : 0]
      if (m.peekMode === 'hide') {
        const dest = m.peekSwap && gap(s, anchor.O) > 24 && !pathClear(o, s, cur.H) ? anchor.O : cur.H
        if (dest === cur.H) m.peekSwap = false
        // 只有已进墙后或贴近墙边（<=58px）时才关闭躲弹，远距离回掩体过程中仍保持躲弹走位。
        m.inCoverMove = !clear || gap(s, dest) <= 58
        if (gap(s, cur.H) <= 15 && !clear) {
          m.tucked = true
          return bearing(s, target)
        }
        return pathClear(o, s, dest) ? bearing(s, dest) : navAngle(o, m, dest.x, dest.y)
      } else {
        if (gap(s, cur.P) > 15) {
          return pathClear(o, s, cur.P) ? bearing(s, cur.P) : navAngle(o, m, cur.P.x, cur.P.y)
        }
        const outDir = bearing(cur.H, cur.P)
        const micro = Math.floor((o.tick + slot * 5) / 10) % 2 ? 1 : -1
        const p = { x: s.x + Math.cos(outDir + micro * 1.15) * 32, y: s.y + Math.sin(outDir + micro * 1.15) * 32 }
        if (gap(p, r) < r.radius - 22 && pathClear(o, s, p) && shotClear(o, p, target)) return outDir + micro * 1.15
        return outDir
      }
    }
  } else if (LEVEL >= 4) {
    m.peekMode = null
    m.peekDwell = 0
    m.peekAge = 0
  }

  // 猎杀：暴露给 >=2 名敌人即全程主动大范围切角单挑；钻石：仅在遭多枪瞄准时做基础近距（76px）切角避多枪。
  if ((LEVEL === 6 || (LEVEL === 4 && tac.incoming >= 2)) && clear && tac.losToMe >= 2 && !exposed) {
    const slice = findSliceSpot(o, m, target, allies, gun, spacing[gun])
    if (slice && gap(s, slice) > 14) return bearing(s, slice)
  }

  // 和平捍卫者冷却回缩的兜底（无合适墙角掩体时沿用原近战找遮挡）。
  if (LEVEL >= 4 && cycling) {
    if (!m.cover || o.tick >= m.cover.until) {
      let cost = Infinity
      const until = o.tick + Math.min(12, s.fireCd - 15)
      m.cover = { until }
      for (const angle of [dir+2,dir-2,dir+1.35,dir-1.35,dir+2.7,dir-2.7]) {
        for (const length of [52,90]) {
          const p = {x:s.x + Math.cos(angle)*length, y:s.y + Math.sin(angle)*length}
          if (gap(p, r) >= r.radius || !pathClear(o,s,p) || shotClear(o,target,p)) continue
          const value = length + gap(p,r)*0.25
          if (value < cost) { cost=value; m.cover = {...p,until} }
        }
      }
    }
    if (m.cover.x && gap(s, m.cover) > 15) return bearing(s, m.cover)
  }

  const squad = LEVEL >= 5 && allies.length ? squadSupport(o, target, allies) : null
  if (squad?.partner) {
    const a = squad.partner, dist = gap(s, a)
    // 被交叉火力孤立时退回同伴射程；隔墙无法输出时借正在集火的队友一侧快速探出交叉线。
    const isolated = squad.incoming > squad.helpers + 1 ||
      (tac.isEntry && !tac.entrySupported && squad.incoming > 0) ||
      (!squad.helpers && squad.incoming && (weak || exposed))
    const rejoin = !clear && squad.helpers && dist < d && dist > 135
    if ((isolated && dist > 185 && gap(a, target) > d) || rejoin) {
      const ray = bearing(a, target)
      const pref = (s.y - a.y) * Math.cos(ray) > (s.x - a.x) * Math.sin(ray) ? 1 : -1
      const spread = LEVEL === 6 ? 94 : 76
      let bestP = null, bestExp = 99
      for (const side of [pref, -pref]) {
        const p = { x: a.x - side * spread * Math.sin(ray), y: a.y + side * spread * Math.cos(ray) }
        if (gap(p, r) >= r.radius - 22 || !pathClear(o, a, p) || (rejoin && !shotClear(o, p, target))) continue
        const exp = LEVEL === 6 ? countExposure(o, p) : 0
        if (exp < bestExp) { bestExp = exp; bestP = p }
      }
      if (bestP) return navAngle(o, m, bestP.x, bestP.y)
    }
  }

  if (!clear || d > reach[gun] * 0.94) {
    const flank = wide && allies.length && d < 720 ? (slot - 1) * 112 : 0
    return navAngle(o, m, target.x - Math.sin(dir) * flank, target.y + Math.cos(dir) * flank)
  }

  const stride = [0, 38, 34, 29, 24, 14, 11][LEVEL]
  let side = Math.floor((o.tick + slot * 7) / stride) % 2 ? 1 : -1
  let desired = spacing[gun]
  if (LEVEL === 1) return dir + side * 0.65
  if (wide) {
    const advantage = squad ? squad.helpers > 0 && squad.helpers >= squad.incoming :
      allies.length + 1 > o.enemies.length
    if (advantage && !weak && !tac.cracked && LEVEL !== 6) desired *= 0.68
    else if (LEVEL === 6 && ((advantage || tac.entryEngaged) && !tac.underFire && !tac.cracked)) desired *= 0.88
    if (tac.isEntry && tac.entrySupported && !tac.entryAbort) desired *= LEVEL === 6 ? 0.86 : 0.90
    if (tac.assisting) desired = Math.max(desired * 1.15, gun === 'peacekeeper' ? 140 : 215)
    if (squad && !squad.helpers && squad.incoming && !weak) desired *= 1.35
    if (weak || (LEVEL === 6 && allies.length + 1 < o.enemies.length)) desired *= 1.32

    // 两枪间隔约 40 步。刚开火时侧退，让队友接枪；余下十几步重新贴近。
    if (close && !exposed) {
      const retreat = clamp((s.fireCd - 13) / 16, 0, 1)
      if (pincer) {
        desired = (weak ? 82 : 65) + retreat * (allies.length ? 98 : 82)
        // 大师在下一枪就绪前切向对手朝向的另一侧，前方受阻时继续用常规走位。
        if (s.fireCd <= 10 && d > 140) {
          const sideAngle = clamp(wrap(target.angle - dir - Math.PI), -0.45, 0.45)
          const rush = dir - sideAngle * 0.56
          if (pathClear(o, s, { x: s.x + Math.cos(rush) * 80, y: s.y + Math.sin(rush) * 80 })) return rush
        }
      } else {
        desired = (weak ? 86 : 61) + retreat * (allies.length ? 140 : 105)
      }
    }

    // 在保持有枪线的前提下主动展开交叉枪线，不为了绕角度而丢掉视线。
    const minSep = LEVEL === 6 ? 0.85 : 0.50
    const myRay = bearing(target, s)
    let closestSep = Infinity, repel = 0
    for (const ally of allies) {
      if (ally.phased || ally.heal) continue
      const closeBody = gap(s, ally) < 105
      const sameTarget = gap(ally, target) < reach[ally.activeWeapon] + 100 && shotClear(o, ally, target)
      if (!closeBody && !sameTarget) continue
      const diff = wrap(myRay - bearing(target, ally))
      const absDiff = Math.abs(diff)
      if (closeBody || absDiff < minSep) {
        if (absDiff < closestSep) {
          closestSep = absDiff
          repel = absDiff > 0.08 ? (diff > 0 ? -1 : 1) : (slot % 2 ? 1 : -1)
        }
      }
    }
    if (repel) {
      const testAng = dir + repel * Math.acos(clamp((d - desired) / (pincer ? 72 : 145), -0.72, 1))
      const tp = { x: s.x + Math.cos(testAng) * 58, y: s.y + Math.sin(testAng) * 58 }
      if (gap(tp, r) < r.radius - 20 && pathClear(o, s, tp) && shotClear(o, tp, target)) side = repel
    }
  }
  const forward = clamp((d - desired) / (pincer ? 72 : 145), -0.72, 1)
  const angle = dir + side * Math.acos(forward)
  if (LEVEL >= 4) {
    const p = { x: s.x + Math.cos(angle) * 66, y: s.y + Math.sin(angle) * 66 }
    const reverse = dir - side * Math.acos(forward)
    const q = { x: s.x + Math.cos(reverse) * 66, y: s.y + Math.sin(reverse) * 66 }
    const pOk = gap(p, r) <= r.radius && pathClear(o, s, p)
    const qOk = gap(q, r) <= r.radius && pathClear(o, s, q)
    // 绝不主动从 1v1 切角位横移踩进 >=2 名敌人的交叉火力。
    if (pOk && qOk && o.enemies.length >= 2) {
      const ep = countExposure(o, p), eq = countExposure(o, q)
      if (ep > eq && (ep >= 2 || (tac.cracked && ep > 0))) return reverse
    }
    if (!pOk) {
      if (qOk) return reverse
      return navAngle(o, m, target.x, target.y)
    }
  }
  return angle
}

export function decide(obs, mem) {
  const s = obs.self, r = obs.ring, gun = s.weapons[s.activeSlot].id
  const slot = s.index % 3
  const allies = obs.allies.filter(t => t.alive)
  const tac = LEVEL >= 4 ? assessTactics(obs, mem, allies) : null
  mem.inCoverMove = false
  mem.tucked = false
  const { target, clear } = selectContact(obs, mem, allies, gun, tac)
  const margin = Math.min(r.radius * 0.55, [0, 15, 28, 65, 105, 135, 165][LEVEL])
  const advance = gap(s, r) > r.radius - margin
  const tuckedPk = LEVEL >= 5 && gun === 'peacekeeper' && !advance && !clear && s.fireCd > 15 &&
    mem.cover?.x && mem.cover.until > obs.tick && !s.phased && !s.reloadTicks
  let moveAngle = tuckedPk ? bearing(s, mem.last) : target && !advance ? combatAngle(obs, mem, target, allies, slot, gun, clear, tac)
    : travel(obs, mem, allies, slot, advance)
  const pincer = LEVEL === 5 && gun === 'peacekeeper'
  const pressing = pincer && s.fireCd <= 10 && !s.reloadTicks
  // 猎杀全程启用控暴露躲弹；大师在换弹、低血或被多枪瞄准时启用，清晰拉开两档梯度。
  const needDodge = LEVEL === 6 || (LEVEL === 5 && (s.reloadTicks || s.hp < 80 || (tac && tac.incoming >= 2)))
  if (!pressing && !mem.inCoverMove && needDodge && target && !advance) {
    moveAngle = dodge(obs, mem, target, moveAngle, gun)
  }
  const firingLine = !!target && clear && gap(s, target) <= reach[gun] + 24
  const action = aimShot(obs, mem, target, firingLine, moveAngle, tac)
  if (advance && !action.fire) action.ads = false
  if (LEVEL >= 5 && gun === 'peacekeeper' && action.fire) {
    // 未收束时外侧弹丸偏离约 11.5°，冲刺刚进射程就开枪会浪费一次齐射。
    // 用延迟和弹速估算命中距离。敌人退离时提前开枪，避免白白失去窗口。
    const d = gap(s, target)
    const radial = ((target.x - s.x) * target.vx + (target.y - s.y) * target.vy) / d
    const impact = d + radial * ((obs.tick - obs.observedTick) / 30 + (d - 23) / 1230) / (1 - radial / 1230)
    const limit = (pincer ? 114 : 143) + 235 * s.choke ** 2 + (radial > 70 ? 70 : 0)
    if (d > (pincer ? 106 : 128) && impact > limit && s.hp + s.shield > 42) {
      action.fire = false
      if (d > 140) action.ads = true
    }
  }
  const cap = action.fire || s.recoilResetTicks < 4 || (s.adsProgress || 0) >= 0.5 ? 4.8 : 6.2
  const next = s.angle + (s.angularVelocity + clamp(action.turn * cap - s.angularVelocity, -1.6, 1.6)) / 30
  const delta = moveAngle - next
  const tucked = tuckedPk || mem.tucked
  const speed = tucked ? 0 : LEVEL === 6 && mem.rallyTick === obs.tick ? 0.18 :
    target && !advance ? [0, 0.60, 0.71, 0.87, 1, 1, 1][LEVEL] : 1
  action.forward = Math.cos(delta) * speed
  action.strafe = Math.sin(delta) * speed
  if (LEVEL >= 5 && !s.heal && !s.ampChannel && !s.phased) {
    if (s.state === 'slide' && s.heroId !== 'ash') {
      action.slide = true
      if (s.speed > 355) action.jump = true
    } else if (s.speed >= 255 && !s.slideCd && !s.airTicks && action.forward > 0.86 && (!target || gap(s, target) > 385)) {
      action.slide = true
      action.ads = false
    }
  }
  useSkills(obs, mem, target, firingLine, action, tac)
  return action
}

// Segment against a rectangle, optionally swept by a circular hull.
function navHit(ax, ay, bx, by, r, radius = 0) {
  if (r.shape === 'circle') {
    const rad = r.r + radius;
    const dx = bx - ax, dy = by - ay;
    const len2 = dx * dx + dy * dy;
    const t = len2 > 1e-9 ? clamp(((r.cx - ax) * dx + (r.cy - ay) * dy) / len2, 0, 1) : 0;
    const ex = ax + dx * t - r.cx, ey = ay + dy * t - r.cy;
    return ex * ex + ey * ey <= rad * rad;
  }
  if (r.angle) {
    const ox = r.x + r.w * 0.5, oy = r.y + r.h * 0.5;
    const cos = Math.cos(r.angle), sin = Math.sin(r.angle);
    const daX = ax - ox, daY = ay - oy, dbX = bx - ox, dbY = by - oy;
    return navHit(
      daX * cos + daY * sin, -daX * sin + daY * cos,
      dbX * cos + dbY * sin, -dbX * sin + dbY * cos,
      { x: -r.w * 0.5, y: -r.h * 0.5, w: r.w, h: r.h }, radius
    );
  }
  const right = r.x + r.w, bottom = r.y + r.h;
  if ((ax < r.x - radius && bx < r.x - radius) || (ax > right + radius && bx > right + radius) ||
      (ay < r.y - radius && by < r.y - radius) || (ay > bottom + radius && by > bottom + radius)) return false;
  const dx = bx - ax, dy = by - ay;
  const gap = Math.abs((r.x + right - 2 * ax) * dy - (r.y + bottom - 2 * ay) * dx)
    - r.w * Math.abs(dy) - r.h * Math.abs(dx);
  if (!radius) return gap <= 0;
  if (gap > 0 && gap * gap > 4 * radius * radius * (dx * dx + dy * dy)) return false;
  // If the closest point is an endpoint, use its true distance to the rounded corner.
  const ux = ax - clamp(ax, r.x, right), uy = ay - clamp(ay, r.y, bottom);
  if (ux * dx + uy * dy >= 0) return ux * ux + uy * uy < radius * radius;
  const vx = bx - clamp(bx, r.x, right), vy = by - clamp(by, r.y, bottom);
  if (vx * dx + vy * dy <= 0) return vx * vx + vy * vy < radius * radius;
  return true;
}

function pathClear(obs, a, b) {
  const { width, height, walls, covers } = obs.map;
  if (b.x < 19 || b.y < 19 || b.x > width - 19 || b.y > height - 19) return false;
  for (const r of walls) if (navHit(a.x, a.y, b.x, b.y, r, 18.999)) return false;
  for (const r of covers) if (navHit(a.x, a.y, b.x, b.y, r, 18.999)) return false;
  return true;
}

function navRectDist2(p, r) {
  if (r.shape === 'circle') {
    const d = Math.hypot(p.x - r.cx, p.y - r.cy) - r.r;
    return d <= 0 ? 0 : d * d;
  }
  if (r.angle) {
    const ox = r.x + r.w * 0.5, oy = r.y + r.h * 0.5;
    const cos = Math.cos(r.angle), sin = Math.sin(r.angle);
    const dx = p.x - ox, dy = p.y - oy;
    const lx = dx * cos + dy * sin, ly = -dx * sin + dy * cos;
    const hw = r.w * 0.5, hh = r.h * 0.5;
    return (lx - clamp(lx, -hw, hw)) ** 2 + (ly - clamp(ly, -hh, hh)) ** 2;
  }
  return (p.x - clamp(p.x, r.x, r.x + r.w)) ** 2 + (p.y - clamp(p.y, r.y, r.y + r.h)) ** 2;
}

function shotClear(obs, a, b) {
  for (const r of obs.map.walls) if (navHit(a.x, a.y, b.x, b.y, r)) return false;
  const near = obs.self.nearbyBarrier;
  for (const r of obs.map.barriers) {
    const gate = near && near.x === r.x && near.y === r.y ? near : r;
    if (!gate.open && gate.hp > 0 && navHit(a.x, a.y, b.x, b.y, r)) return false;
  }
  if (b.crouching || b.state === 'slide') {
    for (const r of obs.map.covers) {
      if (r.kind !== 'rail' && navRectDist2(b, r) <= 115 ** 2 && navRectDist2(a, r) > 34 ** 2 &&
          navHit(a.x, a.y, b.x, b.y, r)) return false;
    }
  }
  if (!obs.fields.length && !obs.gadgets.length) return true;
  const dx = b.x - a.x, dy = b.y - a.y, length = Math.sqrt(dx * dx + dy * dy);
  const start = a.radius ? a.radius + 4 : 0, end = length - (b.radius || 0);
  if (end <= start) return true;
  const ux = dx / length, uy = dy / length;
  for (const f of obs.fields) {
    if (f.kind !== 'dome') continue;
    const x = f.x - a.x, y = f.y - a.y;
    const half2 = f.radius ** 2 - (x * uy - y * ux) ** 2;
    if (half2 < 0) continue;
    const mid = x * ux + y * uy, half = Math.sqrt(half2);
    if ((mid - half >= start && mid - half <= end) || (mid + half >= start && mid + half <= end)) return false;
  }
  for (const g of obs.gadgets) {
    if (g.kind !== 'ampwall' || g.team === (a.team ?? obs.self.team) || g.hp <= 0) continue;
    const nx = Math.cos(g.angle), ny = Math.sin(g.angle);
    const x = g.x - a.x, y = g.y - a.y, dot = ux * nx + uy * ny;
    if (Math.abs(dot) < 1e-9) continue;
    const t = (x * nx + y * ny) / dot;
    if (t >= start && t <= end && Math.abs(x * uy - y * ux) <= 37 * Math.abs(dot)) return false;
  }
  return true;
}

// Static 40 px grid. The extra clearance at turns allows for ground acceleration.
function navGrid(map) {
  const w = map.width / 40 + 2, h = map.height / 40 + 2;
  const blocked = new Uint8Array(w * h);
  blocked.fill(1, 0, w);
  blocked.fill(1, -w);
  for (let y = 1; y < h - 1; y++) blocked[y * w] = blocked[y * w + w - 1] = 1;
  for (const r of map.walls.concat(map.covers)) {
    if (r.shape === 'circle' || r.angle) {
      let minX, maxX, minY, maxY;
      if (r.shape === 'circle') {
        minX = r.cx - r.r; maxX = r.cx + r.r; minY = r.cy - r.r; maxY = r.cy + r.r;
      } else {
        const ox = r.x + r.w * 0.5, oy = r.y + r.h * 0.5;
        const c = Math.abs(Math.cos(r.angle)), s = Math.abs(Math.sin(r.angle));
        const ex = r.w * 0.5 * c + r.h * 0.5 * s;
        const ey = r.w * 0.5 * s + r.h * 0.5 * c;
        minX = ox - ex; maxX = ox + ex; minY = oy - ey; maxY = oy + ey;
      }
      const left = Math.max(1, Math.ceil((minX - 28 + 20) / 40));
      const right = Math.min(w - 2, Math.floor((maxX + 28 + 20) / 40));
      const top = Math.max(1, Math.ceil((minY - 28 + 20) / 40));
      const bot = Math.min(h - 2, Math.floor((maxY + 28 + 20) / 40));
      for (let gy = top; gy <= bot; gy++) {
        const py = gy * 40 - 20;
        for (let gx = left; gx <= right; gx++) {
          if (navRectDist2({ x: gx * 40 - 20, y: py }, r) <= 28 * 28) blocked[gy * w + gx] = 1;
        }
      }
      continue;
    }
    const left = Math.max(1, Math.ceil((r.x - 28 + 20) / 40));
    const right = Math.min(w - 2, Math.floor((r.x + r.w + 28 + 20) / 40));
    const top = Math.max(1, Math.ceil((r.y - 28 + 20) / 40));
    const bot = Math.min(h - 2, Math.floor((r.y + r.h + 28 + 20) / 40));
    for (let y = top; y <= bot; y++) {
      blocked.fill(1, y * w + left, y * w + right + 1);
    }
  }
  return { w, h, blocked, parent: new Int16Array(w * h), queue: new Int16Array(w * h), steps: [-1, 1, -w, w] };
}

function navPoint(grid, i) {
  return { x: (i % grid.w) * 40 - 20, y: Math.floor(i / grid.w) * 40 - 20 };
}

function navCell(grid, p, obs) {
  const { w, h, blocked } = grid;
  const cx = clamp(Math.floor(p.x / 40) + 1, 1, w - 2), cy = clamp(Math.floor(p.y / 40) + 1, 1, h - 2);
  let best = Infinity, cell = 0;
  for (let k = 0; !cell && k < w; k++) {
    for (let j = Math.max(1, cy - k); j <= Math.min(h - 2, cy + k); j++) {
      for (let i = Math.max(1, cx - k); i <= Math.min(w - 2, cx + k); i++) {
        const n = j * w + i;
        if (blocked[n]) continue;
        const q = navPoint(grid, n), d = (q.x - p.x) ** 2 + (q.y - p.y) ** 2;
        if (d < best && (!obs || pathClear(obs, p, q))) {
          best = d;
          cell = n;
        }
      }
    }
  }
  return cell;
}

function navAngle(obs, mem, x, y) {
  const s = obs.self;
  if (pathClear(obs, s, { x, y })) return Math.atan2(y - s.y, x - s.x);
  const grid = mem.nav ??= navGrid(obs.map);
  let via = grid.via;
  if (!via || (x - grid.x) ** 2 + (y - grid.y) ** 2 > 60 ** 2 ||
      (s.x - via.x) ** 2 + (s.y - via.y) ** 2 < 40 ** 2 || !pathClear(obs, s, via)) {
    const { parent, blocked, queue, steps } = grid;
    const goal = navCell(grid, { x, y });
    // Expand backwards only as far as needed, retaining the field for the same goal.
    if (grid.goal !== goal) {
      grid.goal = goal;
      parent.fill(0);
      parent[goal] = goal;
      queue[0] = goal;
      grid.head = 0;
      grid.tail = 1;
    }
    let cell = navCell(grid, s, obs);
    while (!parent[cell] && grid.head < grid.tail) {
      const cur = queue[grid.head++];
      for (const step of steps) {
        const next = cur + step;
        if (!blocked[next] && !parent[next]) {
          parent[next] = cur;
          queue[grid.tail++] = next;
        }
      }
    }
    via = navPoint(grid, cell);
    while (cell !== goal && parent[cell]) {
      cell = parent[cell];
      const q = navPoint(grid, cell);
      if (!pathClear(obs, s, q)) break;
      via = q;
    }
    grid.x = x;
    grid.y = y;
    grid.via = via;
  }
  return Math.atan2(via.y - s.y, via.x - s.x);
}

function shotRecoil(id, step) {
  if (id === 'r99') return [0, 0.5, -0.6, 0.9, -1.1, 1.3, -1.4, 1.2, -1,
    1.5, -1.6, 1.4, -1.2, 1, -1.3, 1.5, -1.1, 0.8][step % 18]
  if (id === 'devotion') return [0, -1.8, 2.2, -2.5, 2.4, -1.9, 1.4, -1, 0.8,
    -0.7, 0.6, -0.6, 0.5, -0.5, 0.4, -0.4, 0.4, -0.4][step % 18]
  return 0
}

// 每步角速度最多改变 1.6 rad/s。按离散刹车距离反推能停在目标方向的转速。
function shotTurnRate(diff) {
  const span = Math.abs(diff) * 30
  const n = span <= 1.6 ? 1 : span <= 4.8 ? 2 : span <= 9.6 ? 3 : 4
  return Math.sign(diff) * (span / n + 0.8 * (n - 1))
}

function aimShot(obs, mem, target, targetClear, moveAngle, tac) {
  const s = obs.self
  const weapon = s.weapons[s.activeSlot]
  const id = weapon.id
  const sniper = id === 'sentinel'
  const shotgun = id === 'peacekeeper'
  const lmg = id === 'devotion'
  const burst = id === 'hemlok'
  const adsIn = sniper ? 8 : lmg ? 6 : burst ? 5 : 4
  const canOperate = !s.heal && !s.ampChannel && !s.phased && s.reloadTicks <= 1 && s.swapTicks <= 1 &&
    s.tactical.phase !== 'windup' && !(s.heroId === 'wraith' && s.tactical.phase === 'recovery')
  let rate
  let fire = false
  let ads = false
  if (!target) {
    mem.aimIndex = -1
    const preAim = LEVEL >= 5 && mem.last && obs.tick - mem.last.tick < 22 &&
      (mem.tucked || (mem.anchor && mem.anchor.until > obs.tick))
    const wantAngle = preAim ? Math.atan2(mem.last.y - s.y, mem.last.x - s.x) : moveAngle
    rate = shotTurnRate(wrap(wantAngle - s.angle))
    if (preAim && canOperate && mem.peekMode === 'out' && (sniper || burst || lmg) &&
        !(sniper && s.fireCd > adsIn + 2)) {
      ads = true
    }
  } else {
    if (mem.aimIndex !== target.index) {
      mem.aimIndex = target.index
      mem.aimSince = obs.tick
      mem.aimVx = target.vx
      mem.aimVy = target.vy
    }
    const age = obs.tick - mem.aimSince
    const speed = sniper ? 2900 : shotgun ? 1230 : lmg ? 2025 : id === 'r99' ? 1440 : 1800
    const range = sniper ? Infinity : shotgun ? 460 : lmg ? 920 : id === 'r99' ? 640 : 1350
    const x = target.x - s.x
    const y = target.y - s.y
    const muzzle = s.radius + 4
    const rank = LEVEL - 1

    // 敌车位置滞后，枪口从本车移动前的位置起算。猎杀结合近期走位抑制左右变向时的过度提前。
    const delay = (obs.tick - obs.observedTick) / 30
    const lead = shotgun && LEVEL === 5 && x*x + y*y < 220**2 ? 0.62 : [0, 0.16, 0.36, 0.57, 0.78, 1][rank]
    let vx = target.vx
    let vy = target.vy
    if (LEVEL === 6) {
      const weight = target.state === 'walk' ? 0.2 : 1
      mem.aimVx += (vx - mem.aimVx) * weight
      mem.aimVy += (vy - mem.aimVy) * weight
      vx = 0.4 * vx + 0.6 * mem.aimVx
      vy = 0.4 * vy + 0.6 * mem.aimVy
    }
    let d = Math.sqrt(x * x + y * y)
    let dx = x
    let dy = y
    for (let i = 0; i < (LEVEL >= 5 ? 2 : 1); i++) {
      let t = delay + Math.max(1 / 30, (d - muzzle) / speed)
      if (LEVEL >= 5 && target.state === 'slide') t *= Math.max(0.5, 1 - 0.55 * t)
      dx = x + vx * t * lead
      dy = y + vy * t * lead
      d = Math.max(muzzle, Math.sqrt(dx * dx + dy * dy))
    }
    let angle = Math.atan2(dy, dx)
    if (LEVEL < 6) {
      const phase = obs.tick + (s.index % 3) * 29
      const sway = 0.78 * Math.sin(phase * 0.22) + 0.48 * Math.sin(phase * 0.57)
      const error = [0.163, 0.125, 0.09, 0.059, 0.018][rank] + [43, 32, 24, 18, 5][rank] / d
      const panic = LEVEL <= 2 && (age < 24 || d < 135) ? (LEVEL === 2 ? 1.1 : 1.27) : 1
      angle += sway * Math.min(0.65, error * panic)
    }
    const control = [0, 0.1, 0.35, 0.65, 0.95, 1][rank]
    angle -= shotRecoil(id, s.recoilStep) * (Math.PI / 180) * control * (1 - muzzle / d)

    // 用开火/开镜时的角速度上限预演本步转向，慢射武器等准星进入车身再扣扳机。
    const diff = wrap(angle - s.angle)
    rate = shotTurnRate(diff)
    const next = s.angularVelocity + clamp(clamp(rate, -4.8, 4.8) - s.angularVelocity, -1.6, 1.6)
    const tolerance = [0.155, 0.085, 0.046, 0.022, 0.007, 0][rank] + (sniper ? 0.48 : 0.75) * target.radius / d
    const ready = s.fireCdSec <= 1 / 30 + 1e-6
    const inRange = !target.phased && d <= range + muzzle + target.radius
    fire = targetClear && inRange &&
      age >= [15, 11, 8, 5, 2, 0][rank] && Math.abs(diff - next / 30) <= tolerance &&
      canOperate

    // 分层开镜（ADS）决策：白银几乎纯腰射；黄金/白金按距离反应式开镜；
    // 钻石起掌握腰射高移速/开镜高精准权衡、直布罗陀开镜枪盾与和平开镜收束；
    // 大师/猎杀精确同步探头预开镜与慢枪冷却收镜提速。
    const adsP = s.adsProgress || 0
    const nextAdsP = Math.min(1, adsP + 1 / adsIn)
    if (canOperate && inRange) {
      const gibbyShield = obs.flags.heroes && s.heroId === 'gibraltar' && (s.gunShield || 0) > 0 &&
        !tac?.retreating && targetClear && d < 540
      if (LEVEL === 1) {
        ads = sniper && fire && d > 380
      } else if (LEVEL === 2) {
        const th = sniper ? 220 : lmg ? 260 : burst ? 270 : shotgun ? 250 : 330
        ads = targetClear && d > th && Math.abs(diff) < 0.28
      } else if (LEVEL === 3) {
        const th = sniper ? 115 : lmg ? 165 : burst ? 175 : shotgun ? 195 : 245
        ads = targetClear && d > th
      } else {
        const th = LEVEL === 6
          ? (sniper ? 70 : lmg ? 105 : burst ? 125 : shotgun ? 150 : 195)
          : LEVEL === 5
            ? (sniper ? 80 : lmg ? 115 : burst ? 130 : shotgun ? 155 : 200)
            : (sniper ? 90 : lmg ? 125 : burst ? 140 : shotgun ? 170 : 215)
        const retreating = !!tac?.retreating
        const hideWait = mem.peekMode === 'hide' && !(LEVEL === 6 && s.fireCd <= adsIn + 1 && !s.reloadTicks)
        const slowCooling = (sniper && s.fireCd > adsIn + (LEVEL === 6 ? 1 : 3)) ||
          (shotgun && s.fireCd > (LEVEL === 6 ? 5 : 7))
        const prePeekAds = LEVEL >= 5 && mem.peekMode === 'out' && d > th && !slowCooling
        const shieldTrade = gibbyShield && (LEVEL === 6
          ? ((tac?.underFire || d < 480) && (s.fireCd <= adsIn + 8 || tac?.incoming > 0))
          : (tac?.underFire || d < 460))
        if (!retreating && !hideWait) {
          if (targetClear) {
            ads = ((d > th) && !slowCooling) || shieldTrade
          } else if (prePeekAds) {
            ads = true
          }
        }
      }
    }

    if (sniper || shotgun) {
      fire = fire && ready
      if (sniper && ads) {
        const minAds = LEVEL === 6 ? 0.99 : LEVEL === 5 ? 0.98 : LEVEL === 4 ? 0.94 : LEVEL === 3 ? 0.72 : 0
        if (nextAdsP < minAds) fire = false
      }
      if (shotgun && LEVEL >= 4 && ads && d > 200 && s.choke < 0.9) fire = false
    } else if (burst) {
      fire = fire && ready && !s.burstRemaining
      if (ads && LEVEL >= 4 && d > (LEVEL === 6 ? 210 : LEVEL === 5 ? 235 : 290)) {
        const minAds = LEVEL === 6 ? 0.88 : LEVEL === 5 ? 0.85 : 0.78
        if (nextAdsP < minAds) fire = false
      }
    } else if (lmg) {
      if (ads && LEVEL >= 4 && s.spin < 0.35 && d > (LEVEL === 6 ? 185 : LEVEL === 5 ? 210 : 260)) {
        const minAds = LEVEL === 6 ? 0.78 : LEVEL === 5 ? 0.72 : 0.65
        if (nextAdsP < minAds) fire = false
      }
      if (LEVEL >= 4 && !ready && d > 285 && s.spin > 0.68 && s.bloomDeg > 1.2) fire = false
    } else {
      if (ads && LEVEL >= 5 && d > (LEVEL === 6 ? 265 : 285) && nextAdsP < (LEVEL === 6 ? 0.80 : 0.75)) fire = false
      // 在两发之间松开扳机可恢复散布，仍按浮点射击间隔打出下一发。
      if (!ready && (LEVEL >= 5 || (LEVEL >= 3 && s.bloomDeg > (LEVEL === 3 ? 2.5 : 1.3)))) fire = false
      if (LEVEL >= 5 && id === 'r99' && d > 325 && s.bloomDeg > 1.2) fire = false
    }
  }

  const recent = (s.recoilStep > 0 || s.fireCdSec > 0) &&
    s.recoilResetTicks < Math.min(8, Math.round(1800 / s.currentRpm) + 2)
  const turn = clamp(rate / (fire || recent || (s.adsProgress || 0) >= 0.5 ? 4.8 : 6.2), -1, 1)
  return { turn, fire, ads }
}

function useSkills(obs, mem, target, targetClear, action, tac) {
  const { self: s, tick, ring } = obs
  const { heroId: hero, supplies, tactical } = s
  const gun = s.weapons[s.activeSlot]
  const sniper = gun.id === 'sentinel'
  const slow = sniper || gun.id === 'peacekeeper'
  const life = s.hp + s.shield
  const dist = target ? gap(s, target) : Infinity
  const facing = !!target && Math.abs(wrap(bearing(s, target) - s.angle)) < 0.42
  const edge = ring.active ? ring.radius - gap(s, ring) : Infinity
  const team = LEVEL >= 4
  const expert = LEVEL >= 5
  const elite = LEVEL === 6
  if (life < mem.skillLife) mem.skillHit = tick
  mem.skillLife = life
  if (targetClear) mem.skillContact = tick
  const hit = tick - (mem.skillHit ?? -100) < 18
  const quiet = tick - (mem.skillContact ?? -100) > (expert ? 6 : team ? 12 : 26)
  const busy = s.reloadTicks > 6 || s.fireCd > 6
  const vulnerable = life < (elite ? 115 : expert ? 97 : 78)
  const dome = team && obs.fields.find(f => f.kind === 'dome' && gap(s, f) < f.radius - 16)
  const protectedByDome = dome && !obs.enemies.some(e => gap(e, dome) < dome.radius + 32)
  const missing = s.maxShield - s.shield
  const emptyCharge = expert && sniper && !gun.ammo && s.reloadTicks > 80 &&
    (supplies.cell > 1 || (supplies.cell === 1 && s.shield > 45 && s.sentinelAmpTicks < 460))
  // targetClear 含我方射程。补给或救援前反向检查敌方射程、单向墙和圆顶。
  const exposed = expert && (s.heal || s.ampChannel || (!targetClear && (missing || s.hp < s.maxHp || hero === 'gibraltar'))) &&
    obs.enemies.some(e => !e.phased && gap(e, s) < reach[e.activeWeapon] + 46 && shotClear(obs, e, s))
  const safeEdge = edge > (expert && ring.state === 'shrink' ? 115 : 40)

  // 冲刺沿主逻辑选定的移动方向。高段保留给横移避弹、换弹转移和抢圈。
  if (obs.flags.heroes && hero === 'ash' && !s.dashCd && !s.snareTicks) {
    const move = Math.hypot(action.forward, action.strafe)
    if (!(expert && protectedByDome && (busy || s.heal)) && move > 0.2 && (LEVEL < 3 ? dist < 850 : edge < 15 || hit || (targetClear &&
        (busy || Math.abs(action.strafe) > 0.65 || (gun.id === 'peacekeeper' && dist > 150))))) {
      const rate = s.angularVelocity + clamp(action.turn * (action.fire || (s.adsProgress || 0) >= 0.5 ? 4.8 : 6.2) - s.angularVelocity, -1.6, 1.6)
      const a = s.angle + rate / 30 + Math.atan2(action.strafe, action.forward)
      const end = { x: s.x + 105 * Math.cos(a), y: s.y + 105 * Math.sin(a) }
      action.dash = !team || ((!ring.active || gap(end, ring) < Math.max(ring.radius, ring.radius - edge)) &&
        pathClear(obs, s, end))
    }
  }

  // 银、金见敌即交技能。更高段利用栓动间隔和换弹窗口，防御技等到受压再用。
  if (obs.flags.heroes && tactical.phase === 'ready' && !s.heal && !s.ampChannel) {
    const aid = team && (hero === 'gibraltar' || hero === 'bangalore') && obs.allies.some(a =>
      a.alive && (a.heal || a.hp + a.shield < 80) && gap(s, a) < (hero === 'gibraltar' ? 88 : 250))
    const window = busy || !action.fire || (!slow && !expert)
    if (LEVEL <= 2) {
      action.tactical = dist < (LEVEL === 1 ? 940 : 540) && (LEVEL === 1 || facing)
    } else if (hero === 'wraith') {
      action.tactical = (expert && s.reloadTicks > 20 && s.dangerSense && (hit || vulnerable)) ||
        (team && edge < -35 && (ring.dps >= 16 || s.hp < 35)) ||
        (s.dangerSense || hit || s.snareTicks > 0) && (life < (team ? 73 : 48) ||
          (expert && (s.snareTicks > 0 || (busy && vulnerable) || (elite && hit && obs.enemies.length > 1 && vulnerable))))
    } else if (hero === 'gibraltar') {
      const far = expert ? !obs.enemies.some(e => !e.phased && gap(s, e) < 175) : dist > 160
      action.tactical = !dome && far && (targetClear || !!exposed || (hit && edge > 0)) &&
        (aid || (vulnerable && (busy || hit || !targetClear)) || (elite && s.reloadTicks > 36 && hit))
    } else if (hero === 'rampart') {
      action.tactical = (!slow || window) && facing && targetClear && dist > 105 &&
        dist < (sniper ? 1450 : team ? 870 : 540)
    } else if (hero === 'ash') {
      action.tactical = window && facing && targetClear && dist < (team ? 480 : 320) &&
        (!expert || busy || (dist > 210 && target.state !== 'heal'))
    } else if (hero === 'bangalore') {
      const combo = team && target && obs.allies.some(a => a.alive && a.heroId === 'bloodhound' &&
        gap(a, target) < 600)
      action.tactical = facing && dist > 350 && dist < 900 && !s.scanRevealTicks &&
        (aid || (vulnerable && hit) || (window && !!combo && (target.scanned || (expert && dist < 635))))
    } else if (hero === 'bloodhound') {
      const smoke = team && (obs.fields.some(f => f.kind === 'smoke' && gap(s, f) < 720) ||
        obs.gadgets.some(g => g.kind === 'smokeCanister' && g.team === s.team && (!expert || g.ticksLeft <= 45)))
      const noise = obs.sounds.some(n => n.bucket !== 'far' && Math.abs(wrap(n.dirAngle - s.angle)) < 0.92)
      action.tactical = !!(window && ((smoke && (noise || (facing && dist < 605))) ||
        (!targetClear && (noise || (expert && obs.footprints.some(p => p.ageTicks < 24 &&
          Math.abs(wrap(Math.atan2(p.y - s.y, p.x - s.x) - s.angle)) < 0.85)))) ||
        (facing && dist < 520 && (LEVEL === 3 || (busy && obs.enemies.length < 3)))))
    }
  }
  if (action.tactical || tactical.phase === 'windup') {
    if (tactical.ticksLeft !== 1 || hero === 'ash' || hero === 'wraith') action.fire = false
    action.ads = false
    if (expert && hero === 'rampart' && targetClear && safeEdge && tactical.phase === 'windup' && tactical.ticksLeft <= 4) {
      action.forward = action.strafe = 0
      action.slide = action.jump = false
    }
    if (expert && hero === 'ash' && target) {
      const lead = 0.1 + Math.min((dist - 27) / 460, elite ? 0.72 : 0.44)
      const angle = Math.atan2(target.y + target.vy * lead - s.y, target.x + target.vx * lead - s.x)
      action.turn = clamp(wrap(angle - s.angle) * 30 / 6.2, -1, 1)
    }
    if (!s.reloadTicks && ((team && hero === 'wraith' && gun.ammo < gun.magSize) ||
        (expert && !slow && gun.ammo <= gun.magSize * 0.18))) action.reload = true
    return
  }
  if (s.phased) {
    action.fire = false
    action.ads = false
    return
  }

  // 强化掩体宽 74，枪口前伸 23。站在能穿墙增伤的位置，敌人绕过侧面时放弃。
  if (team && (expert || action.fire) && targetClear && facing && dist > 130 && safeEdge && !s.reloadTicks && !s.heal && !tac?.retreating) {
    for (const wall of obs.gadgets) {
      if (wall.kind !== 'ampwall' || wall.team !== s.team || (!expert && wall.ownerIndex !== s.index)) continue
      const x = wall.x - s.x, y = wall.y - s.y
      const dx = (target.x - s.x) / dist, dy = (target.y - s.y) / dist
      if (x * dx + y * dy > 29 && x * dx + y * dy < 85 && Math.abs(x * dy - y * dx) < 24 &&
          Math.cos(wall.angle - s.angle) > 0.72) {
        action.forward = action.strafe = 0
        action.slide = action.jump = action.dash = false
        break
      }
    }
  }

  // 进入掩体后不要跟着刚丢失的目标再探头。缩圈时按读条所需时间预留距离。
  const shelter = protectedByDome && dome.ticksLeft > 94 && edge > 60
  if (s.heal || s.ampChannel) {
    action.ads = false
    const left = (s.heal || s.ampChannel).ticksLeft
    if ((protectedByDome && dome.ticksLeft > left && edge > 40) ||
        (expert && s.heal && safeEdge && !exposed && !hit && !targetClear && (target || tick - mem.skillContact < 100))) {
      action.forward = action.strafe = 0
      action.slide = action.jump = action.dash = action.fire = false
    } else if ((s.ampChannel && !gun.ammo) ||
        (team && left <= (elite ? 12 : 7) && (dist > 180 || left <= 3))) {
      action.fire = false
    } else if ((LEVEL >= 3 && targetClear && (hit || dist < (expert ? 650 : team ? 280 : 175))) ||
        (expert && ((exposed && (hit || targetClear)) || (edge < 0 && left > 25)))) {
      if (s.heal) action.heal = 'cancel'
      else action.cancelCharge = true
    }
    return
  }

  // 空仓时哨兵充能 75 步同时装满，快于 108 步空仓换弹。低盾时保留最后一颗小电。
  const rest = quiet && !hit && !action.fire && edge > (expert && ring.state === 'shrink' ? 115 : 15)
  if (emptyCharge || (sniper && LEVEL >= 2 && (team || gun.ammo < gun.magSize) && rest && !exposed &&
      supplies.cell > (expert && s.shield <= 45 ? 1 : 0) && s.sentinelAmpTicks < (expert ? 460 : 1) &&
      (!expert || !s.reloadTicks || s.reloadTicks > 75))) {
    action.fire = false
    action.ads = false
    action.chargeWeapon = true
    return
  }
  if (s.reloadTicks) {
    action.ads = false
    if (expert && protectedByDome && safeEdge && s.reloadTicks > 6) {
      action.forward = action.strafe = 0
      action.slide = action.jump = action.dash = false
    }
    return
  }

  // R-99 保留最后一发可缩短约一半换弹时间。慢换弹武器优先保证下一轮输出。
  const quick = gun.id === 'r99'
  const refill = expert ? (quick ? 0.75 : 0.50) : team ? 0.7 : LEVEL * 0.15
  if (gun.ammo < gun.magSize && (!gun.ammo ||
      (rest && gun.ammo <= gun.magSize * refill && !(expert && shelter && missing >= 25 && supplies.cell)) ||
      (team && gun.ammo === 1 && quick && (!targetClear || dist > (elite ? 125 : expert ? 185 : 290))))) {
    action.reload = true
    action.fire = false
    action.ads = false
    return
  }
  if (!obs.flags.healing || !(rest || shelter)) return
  if (life === s.maxHp + s.maxShield || (LEVEL <= 2 && life > (LEVEL === 1 ? 55 : 94))) return
  if (exposed && !shelter) return
  if (team && !shelter && life >= 100 && obs.allies.some(a => a.alive && a.heal && a.hp + a.shield < life)) return
  // 残血但没人瞄我且敌人在打队友时，先出枪帮队友收掉，不躲着拉药看戏。
  if (team && tac?.assisting && targetClear && dist <= reach[gun]) return
  const closing = expert && ring.state === 'shrink' ? (ring.radius - ring.targetRadius) / ring.ticksLeft : 0
  if (supplies.battery && missing >= (expert ? 49 : 63) && !shelter && edge > closing * 150) action.heal = 'battery'
  else if (supplies.cell && missing >= (elite ? 16 : team ? 21 : 25) && edge > closing * 90) action.heal = 'cell'
  else if (supplies.medkit && s.hp < (expert ? 70 : 50) && !shelter && edge > Math.max(200, closing * 240)) action.heal = 'medkit'
  if (action.heal) { action.fire = false; action.ads = false }
}

// 先扣除敌弹观测延迟。只保留即将经过本车、且落点仍能受横移影响的弹道。
function dodgeShots(o) {
  const s = o.self, delay = (o.tick - o.observedTick) / 30
  const shots = []
  for (const b of o.bullets) {
    if (b.team === s.team) continue
    const x = s.x - b.x, y = s.y - b.y
    const v = Math.sqrt(b.vx * b.vx + b.vy * b.vy)
    const ux = b.vx / v, uy = b.vy / v
    const time = (x * ux + y * uy) / v - delay
    const miss = y * ux - x * uy
    if (time < 0.04 || time > 0.46 || Math.abs(miss) > 25 + time * 230 || !shotClear(o, b, s)) continue
    const damage = b.weaponId === 'sentinel' ? 70 : b.weaponId === 'hemlok' ? 21 :
      b.weaponId === 'devotion' ? 15 : b.weaponId === 'r99' ? 12 : 11
    shots.push({ux, uy, v, time, miss, weight: damage * (b.amped ? 1.25 : 1) / (1 + 2 * time)})
  }
  return shots
}

function dodge(o, mem, target, moveAngle, gun) {
  const s = o.self
  if (s.phased || s.airTicks || s.state === 'slide' || s.heal || s.ampChannel ||
      (mem.cover?.x && mem.cover.until > o.tick) || !shotClear(o, s, target)) return moveAngle

  // 优先横切正在瞄准自己的近敌枪线，不要求该敌人正是小队集火目标。
  const shots = dodgeShots(o)
  let source
  for (const e of o.enemies) {
    if (e.phased || e.state === 'heal') continue
    const dx = s.x - e.x, dy = s.y - e.y
    const nx = Math.cos(e.angle), ny = Math.sin(e.angle), along = dx * nx + dy * ny
    if (along > 0 && along < reach[e.activeWeapon] + 40 &&
        Math.abs(dx * ny - dy * nx) < 33 + along * 0.19 && shotClear(o, e, s)) {
      source = e
      break
    }
  }
  const curExp = LEVEL >= 5 && o.enemies.length >= 2 ? countExposure(o, s) : 0
  if (!source && !shots.length && curExp < 2) return moveAngle
  const axis = bearing(s, source || target)
  const push = gun === 'peacekeeper' && gap(s, target) > 165
  const spread = Math.acos(clamp(Math.cos(moveAngle - axis), -0.43, push ? 0.85 : 0.55))
  const side = Math.floor((o.tick + (s.index % 3) * 7) / (LEVEL === 6 ? 11 : 14)) % 2 ? 1 : -1
  const adsMult = gun === 'r99' ? 0.75 : gun === 'peacekeeper' ? 0.90 : gun === 'devotion' ? 0.40 :
    gun === 'sentinel' ? 0.35 : 0.50
  const speed = 173 * (1 + (adsMult - 1) * (s.adsProgress || 0)) * (s.doubleTimeTicks ? 1.28 : 1)
  const cands = curExp >= 2
    ? [moveAngle, axis + side * spread, axis - side * spread, axis + Math.PI / 2, axis - Math.PI / 2, axis + 2.25, axis - 2.25]
    : [moveAngle, axis + side * spread, axis - side * spread, axis + Math.PI / 2, axis - Math.PI / 2]
  let best = Infinity, angle = moveAngle
  for (const a of cands) {
    const ux = Math.cos(a), uy = Math.sin(a)
    const p = {x: s.x + ux * 52, y: s.y + uy * 52, team: s.team}
    if (gap(p, o.ring) > o.ring.radius || !pathClear(o, s, p)) continue
    let cost = (push ? 5 : 2.5) * (1 - Math.cos(a - moveAngle))
    if (source) {
      cost += 6 * Math.max(0, (push ? 0.5 : 0.8) - Math.abs(Math.sin(a - axis)))
      if (source !== target && !shotClear(o, source, p)) cost -= 3
    }
    if (!s.reloadTicks && !shotClear(o, p, target)) cost += 4
    // 大师/猎杀每一步躲弹都同步控暴露：绝不横移踏进多名敌人交叉火力，优先切角把暴露人数降到 <=1。
    if (LEVEL >= 5 && o.enemies.length >= 2) {
      const exp = countExposure(o, p)
      if (exp > 1) cost += (exp - 1) * (LEVEL === 6 ? 15 : 5)
      if (curExp >= 2 && exp <= 1) cost -= LEVEL === 6 ? 17 : 6
      if (curExp <= 1 && exp >= 2) cost += LEVEL === 6 ? 20 : 7
    }
    for (const ally of o.allies) if (ally.alive && gap(p, ally) < 50) cost += 4

    // 匀加速到目标速度，再沿新方向行驶。纵向位移也会提前或延后交会。
    const vx = ux * speed, vy = uy * speed
    const ax = s.vx - vx, ay = s.vy - vy
    const ramp = Math.max(0, Math.sqrt(ax * ax + ay * ay) / 1500 - 1/30)
    for (const b of shots) {
      const t = b.time / (1 - (vx * b.ux + vy * b.uy) / b.v) + 1/60
      const lag = t < ramp ? t * (1 - t / (2 * ramp)) : ramp / 2
      const miss = b.miss + (vy * t + ay * lag) * b.ux - (vx * t + ax * lag) * b.uy
      cost += b.weight * clamp((25 - Math.abs(miss)) / 10, 0, 1)
    }
    if (cost < best) { best = cost; angle = a }
  }
  return angle
}
