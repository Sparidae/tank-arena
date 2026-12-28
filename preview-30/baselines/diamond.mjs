export const meta = {"name":"钻石","version":"v6","lineup":[{"hero":"rampart","weapon":"sentinel"},{"hero":"bloodhound","weapon":"devotion"},{"hero":"gibraltar","weapon":"hemlok"}]}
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

// 仅在钻石及以上启用：统一评估仇恨、暴露数、破甲拉扯、残血补枪、受击归属与动态突破手（只读 v0.8 公开观测）。
function assessTactics(o, m, allies) {
  const s = o.self, life = s.hp + s.shield
  if (life < (m.prevLife ?? 999)) m.dmgTick = o.tick
  m.prevLife = life
  const recentlyHit = o.tick - (m.dmgTick ?? -99) < 15

  // 追踪可见敌方开火节奏（用于识别慢枪拉栓窗口）；猎杀额外维护多目标近期记忆与己方打残记录。
  m.enemyFire ??= {}
  if (LEVEL === 6) {
    const dealt = s.damageDealt - (m.lastDealt ?? s.damageDealt)
    m.lastDealt = s.damageDealt
    m.eDmg ??= {}
    if (dealt > 0 && m.mark != null) {
      const rec = m.eDmg[m.mark]
      const prev = rec && o.tick - rec.tick < 160 ? rec.val : 0
      m.eDmg[m.mark] = { val: prev + dealt, tick: o.tick }
    }
    m.seen ??= {}
    for (const e of o.enemies) {
      if (e.state === 'heal' && m.eDmg[e.index]) m.eDmg[e.index].tick = o.tick
      m.seen[e.index] = {
        index: e.index, x: e.x, y: e.y, vx: e.vx, vy: e.vy,
        activeWeapon: e.activeWeapon, state: e.state, tick: o.tick,
      }
    }
    for (const key in m.seen) {
      if (o.tick - m.seen[key].tick > 110) delete m.seen[key]
    }
  }
  for (const e of o.enemies) {
    if (e.firing) m.enemyFire[e.index] = o.tick
  }

  // 解析全队共享受击告警 hitAlerts：知道哪个敌人(attackerIndex)打了哪位队友(victimIndex)及 60° 粗方向。
  const hittingMe = new Set()
  const hittingAlly = new Map()
  let recentHitDmgMe = 0
  let blindAlert = null, selfBlindAlert = null
  if (o.hitAlerts?.length) {
    const squadAll = [s, ...o.allies]
    let bestScore = -1
    for (const h of o.hitAlerts) {
      if (h.ticksLeft < 6) continue
      if (h.victimIndex === s.index) {
        if (h.attackerIndex != null) hittingMe.add(h.attackerIndex)
        if (h.ticksLeft >= 12) recentHitDmgMe += h.damage || 0
      } else {
        const ally = allies.find(a => a.index === h.victimIndex)
        if (ally && h.attackerIndex != null) {
          const prev = hittingAlly.get(h.attackerIndex)
          if (!prev || (ally.hp + ally.shield) < (prev.hp + prev.shield)) hittingAlly.set(h.attackerIndex, ally)
        }
      }
      if (LEVEL < 5) continue
      const visible = o.enemies.some(e => e.index === h.attackerIndex)
      if (visible) continue
      const v = squadAll.find(u => u.index === h.victimIndex)
      if (!v) continue
      const isSelf = v.index === s.index
      const memSeen = LEVEL === 6 && h.attackerIndex != null ? m.seen?.[h.attackerIndex] : null
      const seenMatches = !!(memSeen && o.tick - memSeen.tick <= 90 &&
        Math.abs(wrap(bearing(v, memSeen) - h.dirAngle)) < 0.9)
      const selfLook = seenMatches ? bearing(s, memSeen) : h.dirAngle
      if (isSelf && (!selfBlindAlert || h.ticksLeft > selfBlindAlert.ticksLeft)) {
        selfBlindAlert = { ...h, vx: v.x, vy: v.y, lookAngle: selfLook }
      }
      const sc = h.ticksLeft * 10 + (h.damage || 0) + (isSelf ? 120 : 0)
      if (sc > bestScore) {
        bestScore = sc
        let lookAngle = selfLook
        if (!isSelf && !seenMatches) {
          const est = h.weaponId === 'sentinel' ? 680 : h.weaponId === 'peacekeeper' ? 220 :
            h.weaponId === 'r99' ? 340 : 520
          let dEst = est
          for (const step of [est, est * 0.6, est * 0.3]) {
            const p = {
              x: clamp(v.x + Math.cos(h.dirAngle) * step, 24, o.map.width - 24),
              y: clamp(v.y + Math.sin(h.dirAngle) * step, 24, o.map.height - 24),
            }
            if (shotClear(o, v, p)) { dEst = step; break }
          }
          const px = clamp(v.x + Math.cos(h.dirAngle) * dEst, 24, o.map.width - 24)
          const py = clamp(v.y + Math.sin(h.dirAngle) * dEst, 24, o.map.height - 24)
          lookAngle = bearing(s, { x: px, y: py })
        }
        blindAlert = { ...h, vx: v.x, vy: v.y, isSelf, lookAngle }
      }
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
    const hitMe = hittingMe.has(e.index)
    const hittingOther = hittingAlly.has(e.index) && !hitMe
    const aimMe = canHitMe && (hitMe || (s.dangerSense && e.facingSelf) ||
      (!hittingOther && e.facingSelf && (e.firing || e.ads || dMe < 240)))
    if (canHitMe) {
      losToMe++
      if (dMe < (LEVEL === 6 ? 225 : 195) && (e.facingSelf || hitMe)) closeThreat++
    }
    if (aimMe) incomingCount++

    let aimAlly = hittingAlly.get(e.index) || null
    if (aimAlly && (aimAlly.phased || gap(e, aimAlly) >= reach[e.activeWeapon] + 55 || !shotClear(o, e, aimAlly))) {
      aimAlly = null
    }
    if (!aimAlly && e.firing && !e.facingSelf) {
      let bestD = Infinity
      for (const a of allies) {
        if (a.phased) continue
        const dA = gap(e, a)
        if (dA < reach[e.activeWeapon] + 45 && dA < bestD && shotClear(o, e, a)) {
          bestD = dA; aimAlly = a
        }
      }
    }
    if (aimAlly && (!aimMe || hittingAlly.has(e.index))) allyFighting = true
    if (entry && !isEntry) {
      const entryShoots = gap(entry, e) < reach[entry.activeWeapon] + 60 && shotClear(o, entry, e)
      if (aimAlly?.index === entry.index || entryShoots) {
        entryEngaged = true
        if (aimAlly?.index === entry.index || entryTargetIdx < 0) entryTargetIdx = e.index
      }
    }
    aggro.set(e.index, { aimMe, canHitMe, aimAlly, hitMe })
  }

  const blindHitNow = !!(selfBlindAlert && selfBlindAlert.ticksLeft >= 10)
  const incoming = incomingCount + (s.dangerSense && !incomingCount && losToMe ? 1 : 0) + (blindHitNow ? 1 : 0)
  if (blindHitNow) losToMe++
  const underFire = incoming > 0 || hittingMe.size > 0 || (recentlyHit && losToMe > 0) || blindHitNow
  // 真正破甲才触发换位拉扯；猎杀在人数占优时保持压迫不轻易因掉甲放弃围杀。
  const teamUp = allies.length + 1 > o.enemies.length && o.enemies.length > 0
  const soloCleanup = LEVEL === 6 && o.enemies.length === 1 && allies.length >= 1
  const cracked = LEVEL === 6 ? (s.shield === 0 && life <= (soloCleanup ? 42 : teamUp ? 72 : 90))
    : LEVEL === 5 ? (s.shield === 0 && life <= 88)
    : (s.shield === 0 && life <= 80)
  const critical = life < (LEVEL === 6 ? 56 : LEVEL === 5 ? 58 : 52)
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
    life, recentlyHit, recentHitDmgMe, hittingMe, hittingAlly, aggro, incoming, losToMe, underFire, allyFighting, frontIdx,
    cracked, critical, healthyAllies, retreating, assisting,
    entry, isEntry, entryEngaged, entryTargetIdx, entrySupported, entryAbort,
    blindAlert, selfBlindAlert,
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
        // 优先截住正在打伤残血、治疗或突破队友的敌人（优先用 hitAlerts 精准归属，不偷看瞄准角）。
        const hitThisFriend = tac.hittingAlly?.get(e.index)?.index === friend.index
        const firingAtFriend = !e.facingSelf && e.firing && r < Math.min(520, reach[e.activeWeapon]) && shotClear(o, e, friend)
        if (!friend.phased && (hitThisFriend || firingAtFriend)) {
          const hurt = friend.heal || friend.hp + friend.shield < (LEVEL === 6 ? 95 : 85)
          if (hurt) rescue = Math.max(rescue, LEVEL === 6 ? 270 : LEVEL === 5 ? 170 : 95)
          else if (LEVEL >= 5 && tac.entry && friend.index === tac.entry.index) rescue = Math.max(rescue, LEVEL === 6 ? 190 : 115)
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
      const frontBonus = LEVEL === 6 && e.index === tac.frontIdx && lines >= 2 ? 95 : 0
      const lineWeight = LEVEL === 6 ? 340 : LEVEL === 5 ? 245 : 235
      score = sum / (allies.length + 1) - lines * lineWeight - rescue - crossBonus - frontBonus -
        (snared ? (LEVEL === 6 ? 210 : 150) : 0) - (enemyCracked ? (LEVEL === 6 ? 220 : 140) : 0)
      if (LEVEL === 4 && lines >= 2) score -= 75
      if (LEVEL === 5 && lines >= 2) score -= 110
      if (LEVEL === 6) score -= (lines >= 2 ? 220 : 0) + (lines >= 3 ? 160 : 0)
      if (!open || d > reach[gun]) score += LEVEL === 6 ? 1400 : LEVEL === 4 ? 320 : 545
      else if (LEVEL === 6 && (e.vx || e.vy)) {
        // 3 步观测延迟后敌人若已拐入墙后，降低优先级以顺滑切换至仍暴露的目标。
        const nowP = predictPos(o, e, e.vx, e.vy, 0.1)
        if (!shotClear(o, s, { ...e, x: nowP.x, y: nowP.y })) score += 180
      }
      if (e.state === 'heal') score -= LEVEL === 6 ? 210 : 95
      if (e.gunShieldActive && e.facingSelf && LEVEL >= 5) score += 45
      if (LEVEL === 6 && open && d < reach[gun] && tac.hittingMe?.has(e.index)) score -= 60
      if (LEVEL === 5 && gun === 'peacekeeper' && open) {
        // 大师优先打近身目标，避免为追随队友的远处枪线而错过齐射。
        if (d < 145) score -= 320
        score += d * 1.25
      } else if (LEVEL === 6 && gun === 'peacekeeper' && open) {
        if (d < 165) score -= 260
        score += d * 0.95
      } else if (LEVEL === 6 && open && d < 135) score -= 95
    }
    if (m.mark === e.index) score -= LEVEL === 6 ? 65 : LEVEL === 5 ? 100 : 35
    if (score < best) { best = score; target = e; clear = open }
  }
  if (target) {
    m.mark = target.index
    m.last = { x: target.x, y: target.y, vx: target.vx, vy: target.vy, tick: o.tick }
  }
  return { target, clear }
}

function travel(o, m, allies, slot, advance, tac) {
  const s = o.self, r = o.ring
  if (advance) return navAngle(o, m, r.x, r.y)
  // 猎杀：视野外受击告警时，受害者立即横向找遮挡规避来弹方向，队友同步协查并靠拢支援。
  if (LEVEL === 6 && tac?.blindAlert) {
    const ba = tac.blindAlert
    if (ba.isSelf) {
      const dir = ba.dirAngle
      const threat = {
        x: clamp(s.x + Math.cos(dir) * 450, 24, o.map.width - 24),
        y: clamp(s.y + Math.sin(dir) * 450, 24, o.map.height - 24),
      }
      let bestP = null, bestC = Infinity
      for (const ang of [dir + 1.57, dir - 1.57, dir + 2.2, dir - 2.2, dir + 2.8, dir - 2.8]) {
        for (const len of [75, 140]) {
          const p = { x: s.x + Math.cos(ang) * len, y: s.y + Math.sin(ang) * len }
          if (gap(p, r) >= r.radius - 24 || !pathClear(o, s, p) || shotClear(o, threat, p)) continue
          const c = len + gap(p, r) * 0.15
          if (c < bestC) { bestC = c; bestP = p }
        }
      }
      if (bestP) return bearing(s, bestP)
      const side = slot % 2 ? 1 : -1
      const p1 = { x: s.x + Math.cos(dir + side * 1.57) * 65, y: s.y + Math.sin(dir + side * 1.57) * 65 }
      return pathClear(o, s, p1) ? dir + side * 1.57 : dir - side * 1.57
    }
    const distV = gap(s, { x: ba.vx, y: ba.vy })
    if (distV > 220) {
      const side = (s.y - ba.vy) * Math.cos(ba.dirAngle) > (s.x - ba.vx) * Math.sin(ba.dirAngle) ? 1 : -1
      const fx = clamp(ba.vx + Math.cos(ba.dirAngle) * 110 - side * Math.sin(ba.dirAngle) * 95, 24, o.map.width - 24)
      const fy = clamp(ba.vy + Math.sin(ba.dirAngle) * 110 + side * Math.cos(ba.dirAngle) * 95, 24, o.map.height - 24)
      return navAngle(o, m, fx, fy)
    }
  }
  // 猎杀：被寻血猎犬扫描且视野被烟雾遮挡时，立刻横切或躲入实墙后，不硬冲烟雾挨狙。
  if (LEVEL === 6 && s.scanRevealTicks > 0 && o.fields.some(f => f.kind === 'smoke' && gap(s, f) < f.radius + 880 && shotClear(o, f, s))) {
    const sm = o.fields.find(f => f.kind === 'smoke' && gap(s, f) < f.radius + 880 && shotClear(o, f, s))
    const away = bearing(sm, s)
    let bestP = null, bestC = Infinity
    for (const ang of [away, away + 0.9, away - 0.9, away + 1.57, away - 1.57, away + 2.2, away - 2.2]) {
      for (const len of [85, 155]) {
        const p = { x: s.x + Math.cos(ang) * len, y: s.y + Math.sin(ang) * len }
        if (gap(p, r) >= r.radius - 28 || !pathClear(o, s, p) || shotClear(o, sm, p)) continue
        const c = len + gap(p, r) * 0.15
        if (c < bestC) { bestC = c; bestP = p }
      }
    }
    if (bestP) return bearing(s, bestP)
  }
  const last = m.last
  // 首次接敌前先穿同一侧的开阔通道（潮汐转运站集结同进；哈蒙德保持全速抢中庭掩体）。
  if (LEVEL === 6 && !last && allies.length && o.tick < 145 && o.map.id === 'fragment') {
    const sign = s.team === 0 ? 1 : -1
    const x = o.map.width / 2 - sign * 930
    const y = (r.y > o.map.height * 0.52 ? 1415 : 818) + (slot - 1) * 45
    if (sign * (x - s.x) > 130 || allies.some(a => sign * (x - a.x) > 130)) {
      if (gap(s, { x, y }) > 115) return navAngle(o, m, x, y)
      m.rallyTick = o.tick
      return Math.atan2(r.y - s.y, sign * 900)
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

// 每车只根据当前可见的火线与受击状态判断局部人数；读条或相位中的队友暂时不能掩护。
function squadSupport(o, target, allies, tac) {
  const s = o.self
  let incoming = 0, helpers = 0, closest = Infinity, partner
  for (const e of o.enemies) {
    if (!e.phased && e.state !== 'heal' && gap(s, e) < reach[e.activeWeapon] &&
        (e.facingSelf || tac?.hittingMe?.has(e.index)) && shotClear(o, e, s)) incoming++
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

// 在附近实体墙体与圆形柱体上寻找精确的「藏身点 H ↔ 探头点 P」（支持大墙近端四角、圆形大柱切线与双侧换边骗枪）。
function findPeekAnchor(o, m, target, allies, gun, desired, maxDist) {
  const s = o.self, r = o.ring
  const cached = m.anchor
  if (cached && cached.until > o.tick && cached.tid === target.index && gap(cached.tpos, target) < 85) {
    const side = cached.sides[m.peekSide ? Math.min(1, cached.sides.length - 1) : 0]
    const refDist = LEVEL === 6 ? Math.min(gap(s, side.H), gap(s, side.P)) : gap(s, cached.O)
    if (refDist < maxDist + 65 && gap(side.P, r) < r.radius - 26 && gap(side.H, r) < r.radius - 26 &&
        shotClear(o, side.P, target) && !shotClear(o, target, side.H)) return cached
  }

  let best = null, bestScore = Infinity
  const pad = 26
  const minRange = gun === 'peacekeeper' ? 88 : gun === 'r99' ? (LEVEL === 6 ? 100 : 105) : (LEVEL === 6 ? 130 : 135)
  const edgeOff = LEVEL === 6 ? 16 : 20
  const hideOff = LEVEL === 6 ? 18 : 24

  function buildEdge(O, E) {
    if (gap(O, r) >= r.radius - 24 || shotClear(o, target, O)) return null
    if (!shotClear(o, E, target)) return null
    let lo = 0, hi = 1
    for (let k = 0; k < 5; k++) {
      const mid = (lo + hi) * 0.5
      const pt = { x: O.x + (E.x - O.x) * mid, y: O.y + (E.y - O.y) * mid }
      if (shotClear(o, target, pt)) hi = mid
      else lo = mid
    }
    const len = gap(O, E)
    if (len < (LEVEL === 6 ? 18 : 20)) return null
    const ux = (E.x - O.x) / len, uy = (E.y - O.y) / len
    const gx = O.x + (E.x - O.x) * hi, gy = O.y + (E.y - O.y) * hi
    const P = { x: gx + ux * edgeOff, y: gy + uy * edgeOff }
    const tH = Math.max(0, lo - hideOff / len)
    const H = { x: O.x + (E.x - O.x) * tH, y: O.y + (E.y - O.y) * tH }
    const dP = gap(P, target)
    const reachDist = Math.min(gap(s, H), gap(s, P))
    if (reachDist > maxDist) return null
    if (dP > reach[gun] * (LEVEL === 6 ? 0.94 : 0.92) || dP < minRange) return null
    if (gap(P, r) >= r.radius - 28 || gap(H, r) >= r.radius - 28) return null
    if (!shotClear(o, P, target) || shotClear(o, target, H)) return null
    if (!pathClear(o, H, P)) return null
    const direct = pathClear(o, s, H) || pathClear(o, s, P)
    if (!direct && (LEVEL < 6 || reachDist > maxDist * 0.80)) return null

    let extraLos = 0, hideLos = 0
    if (LEVEL >= 5) {
      for (const e2 of o.enemies) {
        if (e2.index !== target.index && !e2.phased && e2.state !== 'heal') {
          const r2 = reach[e2.activeWeapon] + 30
          if (gap(e2, P) < r2 && shotClear(o, e2, P)) extraLos++
          if (LEVEL === 6 && gap(e2, H) < r2 && shotClear(o, e2, H)) hideLos++
        }
      }
    }
    let sc = reachDist * (LEVEL === 6 ? 0.82 : 1) + Math.abs(dP - desired) * (LEVEL === 6 ? 0.38 : 0.35) +
      extraLos * (LEVEL === 6 ? 150 : 65) + hideLos * (LEVEL === 6 ? 55 : 0) + (direct ? 0 : 52)
    if (LEVEL === 6 && extraLos === 0 && hideLos === 0 && o.enemies.length >= 2) sc -= 105
    if (LEVEL === 6 && o.gadgets.length) {
      for (const g of o.gadgets) {
        if (g.kind !== 'ampwall' || g.team === s.team || g.hp <= 0) continue
        const dx = P.x - g.x, dy = P.y - g.y, dg = Math.hypot(dx, dy)
        if (dg < 700 && (dx * Math.cos(g.angle) + dy * Math.sin(g.angle)) / Math.max(1, dg) > 0.35 && shotClear(o, g, P)) {
          sc += 160
        }
      }
    }
    if (LEVEL >= 5) {
      const rayP = bearing(target, P)
      let crossHit = false
      for (const a of allies) {
        if (a.phased || a.heal) continue
        if (LEVEL === 6) {
          const dAlly = gap(P, a)
          if (dAlly < 95) sc += 95
          else if (dAlly < 155) sc += 38
        }
        if (!crossHit && gap(a, target) <= reach[a.activeWeapon] + 80) {
          const sep = Math.abs(wrap(rayP - bearing(target, a)))
          if (sep >= 0.55 && sep <= 1.95) { sc -= LEVEL === 6 ? 82 : 55; crossHit = true }
        }
      }
    }
    return { H, P, sc, extraLos, hideLos }
  }

  for (const w of o.map.walls) {
    if (navRectDist2(s, w) > maxDist * maxDist) continue
    const cx = w.shape === 'circle' ? w.cx : w.x + w.w * 0.5
    const cy = w.shape === 'circle' ? w.cy : w.y + w.h * 0.5
    const extent = w.shape === 'circle' ? w.r * 2 : Math.max(w.w, w.h)
    if (gap({ x: cx, y: cy }, target) > reach[gun] + extent) continue

    if (LEVEL === 6) {
      // 猎杀专用精确掩体几何：圆形柱体用解析切线角，矩形/旋转墙扫全部四个近端墙角及其相邻立面（完美覆盖哈蒙德中轴墙、门墩与圆柱）。
      let candSides = [], Oback = null, swapSpan = 275
      if (w.shape === 'circle') {
        const dT = gap({ x: cx, y: cy }, target)
        if (dT <= w.r + 24) continue
        const Rw = w.r + pad + 2
        const toT = Math.atan2(target.y - cy, target.x - cx)
        const thetaGraze = Math.acos(clamp(w.r / dT, 0, 0.99)) + Math.acos(clamp(w.r / Rw, 0, 0.99))
        const dTh = clamp(24 / Rw, 0.17, 0.36)
        Oback = { x: cx - Math.cos(toT) * Rw, y: cy - Math.sin(toT) * Rw }
        swapSpan = Math.max(290, Rw * 3.1)
        for (const sg of [1, -1]) {
          const aH = toT + sg * Math.min(Math.PI - 0.06, thetaGraze + dTh)
          const aP = toT + sg * Math.max(0.08, thetaGraze - dTh)
          const Os = { x: cx + Math.cos(aH) * Rw, y: cy + Math.sin(aH) * Rw }
          const Es = { x: cx + Math.cos(aP) * Rw, y: cy + Math.sin(aP) * Rw }
          const ed = buildEdge(Os, Es)
          if (ed) candSides.push(ed)
        }
      } else {
        const hw = w.w * 0.5, hh = w.h * 0.5
        const cos = w.angle ? Math.cos(w.angle) : 1
        const sin = w.angle ? Math.sin(w.angle) : 0
        const toW = (lx, ly) => ({ x: cx + lx * cos - ly * sin, y: cy + lx * sin + ly * cos })
        const px = hw + pad, py = hh + pad
        const inXSpan = Math.min(w.w + pad * 0.8, 115)
        const inYSpan = Math.min(w.h + pad * 0.8, 115)
        for (const sx of [-1, 1]) {
          for (const sy of [-1, 1]) {
            const C = toW(sx * px, sy * py)
            if (gap(s, C) > maxDist + 75) continue
            const Hx = toW(sx * (px - inXSpan), sy * py)
            const Ex = toW(sx * (px + 44), sy * py)
            const edX = buildEdge(Hx, Ex)
            if (edX) candSides.push(edX)
            const Hy = toW(sx * px, sy * (py - inYSpan))
            const Ey = toW(sx * px, sy * (py + 44))
            const edY = buildEdge(Hy, Ey)
            if (edY) candSides.push(edY)
          }
        }
      }
      if (!candSides.length) continue
      candSides.sort((a, b) => a.sc - b.sc)
      const s0 = candSides[0]
      let s1 = null
      for (let i = 1; i < candSides.length; i++) {
        if (gap(s0.H, candSides[i].H) >= 48) { s1 = candSides[i]; break }
      }
      const O = Oback || { x: (s0.H.x + (s1 ? s1.H.x : s0.H.x)) * 0.5, y: (s0.H.y + (s1 ? s1.H.y : s0.H.y)) * 0.5 }
      const twoSided = !!(s1 && gap(s0.H, O) + gap(O, s1.H) <= swapSpan &&
        gap(O, r) < r.radius - 24 && !shotClear(o, target, O) &&
        pathClear(o, s0.H, O) && pathClear(o, O, s1.H))
      const sides = twoSided ? [s0, s1] : [s0]
      const sc = s0.sc - (twoSided ? 48 : 0)
      if (sc < bestScore) {
        bestScore = sc
        best = { O, sides, twoSided, tid: target.index, tpos: { x: target.x, y: target.y }, until: o.tick + 16 }
      }
      continue
    }

    let O, E1, E2
    if (w.shape === 'circle') {
      const R = w.r + pad
      const base = Math.atan2(cy - target.y, cx - target.x)
      O = { x: cx + Math.cos(base) * R, y: cy + Math.sin(base) * R }
      E1 = { x: cx + Math.cos(base + 1.32) * (R + 22), y: cy + Math.sin(base + 1.32) * (R + 22) }
      E2 = { x: cx + Math.cos(base - 1.32) * (R + 22), y: cy + Math.sin(base - 1.32) * (R + 22) }
    } else if (w.angle) {
      const hw = w.w * 0.5, hh = w.h * 0.5
      const cos = Math.cos(w.angle), sin = Math.sin(w.angle)
      const tdx = target.x - cx, tdy = target.y - cy
      const tlx = tdx * cos + tdy * sin, tly = -tdx * sin + tdy * cos
      const lx0 = -hw - pad, lx1 = hw + pad, ly0 = -hh - pad, ly1 = hh + pad
      const inX = tlx >= -hw && tlx <= hw, inY = tly >= -hh && tly <= hh
      const toW = (lx, ly) => ({ x: cx + lx * cos - ly * sin, y: cy + lx * sin + ly * cos })
      if (inX && !inY) {
        const by = tly < 0 ? ly1 : ly0
        O = toW(clamp(tlx, -hw + 8, hw - 8), by)
        E1 = toW(lx0 - 26, by); E2 = toW(lx1 + 26, by)
      } else if (inY && !inX) {
        const bx = tlx < 0 ? lx1 : lx0
        O = toW(bx, clamp(tly, -hh + 8, hh - 8))
        E1 = toW(bx, ly0 - 26); E2 = toW(bx, ly1 + 26)
      } else {
        const bx = tlx < 0 ? lx1 : lx0, by = tly < 0 ? ly1 : ly0
        const ox = tlx < 0 ? lx0 : lx1, oy = tly < 0 ? ly0 : ly1
        O = toW(bx, by)
        E1 = toW(ox + (ox < bx ? -26 : 26), by)
        E2 = toW(bx, oy + (oy < by ? -26 : 26))
      }
    } else {
      const x0 = w.x - pad, x1 = w.x + w.w + pad, y0 = w.y - pad, y1 = w.y + w.h + pad
      const inX = target.x >= w.x && target.x <= w.x + w.w
      const inY = target.y >= w.y && target.y <= w.y + w.h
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
    }
    if (gap(O, r) >= r.radius - 24 || shotClear(o, target, O)) continue
    const e1 = buildEdge(O, E1), e2 = buildEdge(O, E2)
    if (!e1 && !e2) continue
    const twoSided = !!(e1 && e2 && gap(e1.H, O) + gap(O, e2.H) <= 200 &&
      pathClear(o, e1.H, O) && pathClear(o, O, e2.H))
    const sides = twoSided ? (e1.sc <= e2.sc ? [e1, e2] : [e2, e1])
      : [e1 && e2 ? (e1.sc <= e2.sc ? e1 : e2) : (e1 || e2)]
    const sc = sides[0].sc
    if (sc < bestScore) {
      bestScore = sc
      best = { O, sides, twoSided, tid: target.index, tpos: { x: target.x, y: target.y }, until: o.tick + 18 }
    }
  }
  m.anchor = best
  if (!best) m.peekSide = 0
  return best
}

// 猎杀：中短枪在开阔大厅向射程外敌人推进时，逐掩体（柱体/墙角）跳跃推进而非空地直冲吃狙。
function findForwardCover(o, target, maxDist) {
  const s = o.self, r = o.ring, curD = gap(s, target)
  let best = null, bestSc = Infinity
  for (const w of o.map.walls) {
    if (navRectDist2(s, w) > maxDist * maxDist) continue
    const cx = w.shape === 'circle' ? w.cx : w.x + w.w * 0.5
    const cy = w.shape === 'circle' ? w.cy : w.y + w.h * 0.5
    const pts = []
    if (w.shape === 'circle') {
      const Rw = w.r + 30
      const back = Math.atan2(cy - target.y, cx - target.x)
      pts.push({ x: cx + Math.cos(back) * Rw, y: cy + Math.sin(back) * Rw })
    } else {
      const hw = w.w * 0.5 + 28, hh = w.h * 0.5 + 28
      const cos = w.angle ? Math.cos(w.angle) : 1, sin = w.angle ? Math.sin(w.angle) : 0
      for (const sx of [-1, 1]) for (const sy of [-1, 1]) {
        pts.push({ x: cx + sx * hw * cos - sy * hh * sin, y: cy + sx * hw * sin + sy * hh * cos })
      }
    }
    for (const p of pts) {
      const ds = gap(s, p), dt = gap(p, target)
      if (ds < 45 || ds > maxDist || dt > curD - 55 || gap(p, r) >= r.radius - 28) continue
      if (shotClear(o, target, p) || !pathClear(o, s, p)) continue
      const sc = dt + ds * 0.45 + countExposure(o, p) * 140
      if (sc < bestSc) { bestSc = sc; best = p }
    }
  }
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
    // 猎杀：优先复用手头精确墙角/柱体藏身点 H，瞬间断视线，避免换弹/破甲时在空地吃满伤。
    if (LEVEL === 6 && m.anchor && m.anchor.until > o.tick && m.anchor.tid === target.index) {
      const side = m.anchor.sides[m.peekSide ? Math.min(1, m.anchor.sides.length - 1) : 0]
      const dh = gap(s, side.H)
      if (dh <= 155 && gap(side.H, r) < r.radius - 24 && pathClear(o, s, side.H) && !shotClear(o, target, side.H)) {
        let extra = 0
        for (const e of o.enemies) {
          if (e.index !== target.index && !e.phased && gap(e, side.H) < reach[e.activeWeapon] && shotClear(o, e, side.H)) extra += 140
        }
        cost = dh * 0.85 + extra + gap(side.H, r) * 0.15
        m.cover = { x: side.H.x, y: side.H.y, until: o.tick + 10 }
      }
    }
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
  const reloadExposed = LEVEL === 6
    ? (s.reloadTicks > 4 && (d < 780 || tac.underFire || tac.losToMe > 0))
    : (s.reloadTicks > 6 && d < 430)
  // 猎杀：仅当被扫描且无可见输出目标同时遭视野外隔烟盲射时，才切向烟雾遮挡死角，避免因己方烟或远烟放弃正面火力。
  const threatSmoke = LEVEL === 6 && s.scanRevealTicks > 0 && !s.phased && !clear && tac.selfBlindAlert
    ? o.fields.find(f => f.kind === 'smoke' && gap(s, f) < f.radius + 780 && shotClear(o, f, s))
    : null
  if (threatSmoke && !s.heal) {
    let bestP = null, bestC = Infinity
    const away = bearing(threatSmoke, s)
    for (const ang of [away, away + 0.85, away - 0.85, away + 1.55, away - 1.55, away + 2.2, away - 2.2]) {
      for (const len of [78, 150]) {
        const p = { x: s.x + Math.cos(ang) * len, y: s.y + Math.sin(ang) * len }
        if (gap(p, r) >= r.radius - 26 || !pathClear(o, s, p) || shotClear(o, threatSmoke, p)) continue
        const c = len + countExposure(o, p) * 140 + gap(p, r) * 0.15
        if (c < bestC) { bestC = c; bestP = p }
      }
    }
    if (bestP) {
      m.inCoverMove = !clear || gap(s, bestP) <= 78
      return bearing(s, bestP)
    }
  }
  const exposed = s.heal || s.ampChannel || s.phased || reloadExposed
  const weak = s.hp + s.shield < 58
  const close = wide && gun === 'peacekeeper'
  const pincer = LEVEL >= 5 && close
  const cycling = close && s.fireCd > 17 && d < 270 && clear && !exposed

  // 猎杀：三连发剩余弹丸会在 2–4 步内自动出膛，非濒危时不在此刻主动缩回墙后导致后两发打墙。
  const burstHold = LEVEL === 6 && s.burstRemaining > 0 && clear && !tac.critical && !s.heal
  if (LEVEL >= 4 && !burstHold && (exposed || tac.retreating || (weak && allies.length && !tac.assisting))) {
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

  // 钻石及以上：分层掩体 Peek；猎杀采用「零停顿滑步靠掩体 + 换弹/慢枪/受压秒缩 H + 圆柱双侧换边 + 满幅边角晃身」。
  const slowGun = gun === 'sentinel' || gun === 'peacekeeper'
  const burstGun = gun === 'hemlok'
  const slowCdGate = gun === 'peacekeeper' ? (LEVEL === 6 ? 12 : LEVEL === 5 ? 16 : 20)
    : (LEVEL === 6 ? 8 : LEVEL === 5 ? 15 : 22)
  const reloadGate = LEVEL === 6 ? 3 : 6
  const rushSolo = LEVEL === 6 && o.enemies.length === 1 && allies.length >= 1 && !tac.cracked
  const pkFinish = LEVEL === 6 && gun === 'peacekeeper' && d < 150 && (rushSolo || target.state === 'heal')
  const needSlowHide = slowGun && s.fireCd > slowCdGate && !pkFinish
  const enemySlow = target.activeWeapon === 'sentinel' || target.activeWeapon === 'peacekeeper'
  const manAdvantage = LEVEL >= 4 && allies.length + 1 > o.enemies.length && !tac.cracked && tac.incoming <= 1
  const devoSpun = LEVEL >= 4 && gun === 'devotion' && s.spin > 0.25 && !tac.cracked && tac.incoming <= 1
  const hasActiveAnchor = !!(m.anchor && m.anchor.until > o.tick && m.anchor.tid === target.index)
  const slowContinue = slowGun && (needSlowHide || (hasActiveAnchor && (m.peekMode === 'hide' || m.peekMode === 'out')))
  // 多敌集火时自动武器借助贴身掩体晃身位骗枪；猎杀全武器全程检索精确掩体支点（墙角/圆柱），但自动武器出角对枪时不锁死原地。
  const wantCycleAuto = LEVEL >= 5 && !slowGun && !devoSpun && !manAdvantage && d > 175 && tac.incoming >= 2
  const pkReadyRush = LEVEL === 6 && gun === 'peacekeeper' && s.fireCd <= 10 && !s.reloadTicks && !tac.cracked
  const eliteCoverTrack = LEVEL === 6 && !exposed && !pkReadyRush &&
    d > (gun === 'peacekeeper' ? 98 : gun === 'r99' ? 110 : 130) && d <= reach[gun] * 0.96
  const wantPeek = LEVEL >= 4 && !exposed && d > (gun === 'peacekeeper' ? 95 : LEVEL === 6 ? 110 : 125) &&
    (eliteCoverTrack || slowContinue || (LEVEL >= 5 && s.reloadTicks > reloadGate) || wantCycleAuto)

  let eliteCoverAnchor = null
  if (wantPeek) {
    let desiredCover = spacing[gun]
    if (LEVEL === 6) {
      if (rushSolo) desiredCover *= target.activeWeapon === 'sentinel' && gun !== 'sentinel' ? 0.56 : 0.68
      else if (target.activeWeapon === 'sentinel' && gun !== 'sentinel') desiredCover *= 0.78
    }
    const bigMap = o.map.width > 3000
    const searchDist = LEVEL === 6
      ? ((gun === 'r99' || gun === 'peacekeeper') ? (s.reloadTicks > reloadGate ? 310 : (bigMap ? 290 : 250)) : (bigMap ? 360 : 300))
      : ((slowGun || s.reloadTicks > reloadGate) ? (LEVEL === 5 ? 115 : 90) : 80)
    const anchor = findPeekAnchor(o, m, target, allies, gun, desiredCover, searchDist)
    if (anchor) {
      const idx = anchor.twoSided && LEVEL === 6 ? (m.peekSide ? 1 : 0) : 0
      const active = anchor.sides[idx]
      const hemJiggleHide = LEVEL === 6 && burstGun && s.burstRemaining === 0 && s.fireCd > 3 &&
        (tac.underFire || tac.losToMe >= 2) && !rushSolo && gap(s, active.H) <= 44
      const devoSpinHide = LEVEL === 6 && gun === 'devotion' && s.spin < 0.10 && tac.incoming >= 2 && gap(s, active.H) <= 60
      const mustHide = needSlowHide || s.reloadTicks > reloadGate || hemJiggleHide || devoSpinHide
      const lastEnemyShot = m.enemyFire?.[target.index] ?? -999
      const baitedSlow = LEVEL === 6 && enemySlow && (o.tick - lastEnemyShot >= 0 && o.tick - lastEnemyShot <= 24)
      const targetLookAway = !tac.aggro.get(target.index)?.aimMe

      // 猎杀：全武器依托附近精准墙角/圆柱打 40/60 卡角作战，对枪时不关闭 dodge 也不站桩，换弹/慢枪/受压瞬间缩回 H 或圆柱换边。
      if (LEVEL === 6) { m.coverAnchorActive = true; m.activeAnchor = active; eliteCoverAnchor = active }
      if (mustHide) {
        if (m.peekMode !== 'hide' && anchor.twoSided && LEVEL === 6 &&
            ((slowGun && s.fireCd > 18) || s.reloadTicks > 18 || (burstGun && tac.recentlyHit && gap(anchor.sides[0].H, anchor.sides[1].H) <= 185))) {
          m.peekSide = 1 - idx
          m.peekSwap = true
        }
        m.peekMode = 'hide'
        m.peekDwell = 0
        m.peekAge = 0
      } else if (m.peekMode === 'hide') {
        m.peekAge = (m.peekAge || 0) + 1
        if (!clear) m.peekDwell = (m.peekDwell || 0) + 1
        const swapDone = !m.peekSwap || gap(s, anchor.O) < 44 || pathClear(o, s, active.H)
        const maxHide = LEVEL === 6 ? (burstGun ? 4 : 6) : 8
        const timeoutHide = LEVEL === 6 ? (burstGun ? 7 : 12) : 15
        const readySlow = slowGun && !needSlowHide
        const readyBurst = LEVEL === 6 && burstGun && s.fireCd <= 3 && s.reloadTicks <= reloadGate
        const earlyOut = LEVEL === 6 && (m.peekDwell || 0) >= 3 && swapDone && (baitedSlow || (targetLookAway && !tac.hittingMe?.size))
        if (readySlow || readyBurst || earlyOut || ((m.peekDwell || 0) >= maxHide && swapDone) || m.peekAge >= timeoutHide ||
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
        const burstTicks = slowGun ? 24 : LEVEL === 6 ? 16 : 20
        const heavyHit = tac.recentHitDmgMe >= 28 || (tac.recentlyHit && tac.incoming >= 2)
        const shouldCycle = (tac.incoming >= 2 && (!devoSpun || tac.recentHitDmgMe >= 24) && !rushSolo) ||
          (LEVEL === 6 && !devoSpun && !rushSolo && tac.recentHitDmgMe >= 34 && gap(s, active.H) <= 72)
        const cutEarly = !slowGun && (m.peekDwell || 0) >= 8 && heavyHit
        if (!slowGun && !burstHold && ((m.peekDwell || 0) >= burstTicks || cutEarly)) {
          if (shouldCycle) {
            m.peekMode = 'hide'
            m.peekDwell = 0
            m.peekAge = 0
            if (anchor.twoSided && LEVEL === 6 && gap(anchor.sides[0].H, anchor.sides[1].H) <= 225) {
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
      if (LEVEL === 6) { m.activeAnchor = cur; eliteCoverAnchor = cur }
      if (m.peekMode === 'hide') {
        const dest = m.peekSwap && gap(s, anchor.O) > 24 && !pathClear(o, s, cur.H) ? anchor.O : cur.H
        if (dest === cur.H) m.peekSwap = false
        m.inCoverMove = !clear || gap(s, dest) <= (LEVEL === 6 ? 76 : 58)
        if (gap(s, cur.H) <= 15 && !clear && (LEVEL < 6 || tac.losToMe === 0)) {
          m.tucked = true
          return bearing(s, target)
        }
        return pathClear(o, s, dest) ? bearing(s, dest) : navAngle(o, m, dest.x, dest.y)
      } else {
        // 慢枪精准卡角 P；自动/连发武器仅在未被当前目标直瞄(自由换位)或需要切多敌角(losToMe>=2)或未露身(!clear)时直走 cur.P，
        // 正在 1v1 吃枪时绝不直线走向远处角点，而是靠非对称垂直 AD 晃身滑入掩体保护圈！
        const freeReposition = !clear || targetLookAway || (tac.losToMe >= 2 && cur.extraLos === 0)
        const farFromLip = gap(s, cur.P) > (LEVEL === 6 && !slowGun ? 52 : 18)
        if (farFromLip && (LEVEL < 6 || slowGun || freeReposition)) {
          if (LEVEL === 6 && !clear && tac.losToMe === 0) m.inCoverMove = true
          return pathClear(o, s, cur.P) ? bearing(s, cur.P) : navAngle(o, m, cur.P.x, cur.P.y)
        }
        if (LEVEL < 6) {
          const outDir = bearing(cur.H, cur.P)
          const micro = Math.floor((o.tick + slot * 5) / 10) % 2 ? 1 : -1
          const p = { x: s.x + Math.cos(outDir + micro * 1.35) * 26, y: s.y + Math.sin(outDir + micro * 1.35) * 26 }
          if (gap(p, r) < r.radius - 22 && pathClear(o, s, p) && shotClear(o, p, target) && gap(p, cur.H) <= 56) {
            return outDir + micro * 1.35
          }
          const hpDist = gap(s, cur.P)
          if (hpDist > 6) return bearing(s, cur.P)
          m.tucked = true
          return bearing(s, target)
        }
        // LEVEL === 6 且已贴近 40/60 掩体角点（<=68px，或慢枪 <=18px）：落入下方常规队形/交叉与满幅 AD 晃身（由 dodge 维持在掩体保护圈内）。
      }
    } else if (LEVEL === 6) {
      m.peekMode = null
      m.peekDwell = 0
      m.peekAge = 0
    }
  } else if (LEVEL >= 4) {
    m.peekMode = null
    m.peekDwell = 0
    m.peekAge = 0
  }

  // 猎杀：暴露给 >=2 名敌人且正在受压/破甲时大范围切角单挑（满血且己方集火优势时不盲目脱节跑远）。
  if (((LEVEL === 6 && (tac.incoming >= 2 || tac.underFire || tac.cracked)) || (LEVEL === 4 && tac.incoming >= 2)) &&
      clear && tac.losToMe >= 2 && !exposed) {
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

  const squad = LEVEL >= 5 && allies.length ? squadSupport(o, target, allies, tac) : null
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
    // 猎杀：中短枪在开阔大厅被远距离敌方架住且自身射程不够时，逐掩体柱/墙角跳跃靠近，绝不裸奔吃狙。
    if (LEVEL === 6 && clear && d > reach[gun] * 0.94 && !tac.retreating) {
      const stepCover = findForwardCover(o, target, 360)
      if (stepCover) return bearing(s, stepCover)
    }
    // 猎杀：队友已贴近另一侧夹击墙后敌人时，中远程架枪位稳住当前卡角压制阵位不放弃交叉枪线。
    const ch = LEVEL === 6 && !clear ? m.cornerHold : null
    const anchorGun = gun === 'hemlok' || gun === 'devotion' || gun === 'sentinel'
    const soloEnemy = o.enemies.length === 1 && allies.length >= 1
    if (ch && anchorGun && !tac.isEntry && !tac.retreating && ch.allyFlanking &&
        (!soloEnemy || ch.dist < 560) &&
        ch.dist <= reach[gun] * 0.85 && ch.dist >= spacing[gun] * 0.55 && gap(s, r) < r.radius - 130) {
      m.holdingCorner = true
      const micro = Math.floor((o.tick + slot * 7) / 16) % 2 ? 1 : -1
      const holdDir = bearing(s, ch.corner) + micro * 1.45
      const hp = { x: s.x + Math.cos(holdDir) * 34, y: s.y + Math.sin(holdDir) * 34 }
      if (gap(hp, r) < r.radius - 30 && pathClear(o, s, hp) && shotClear(o, hp, ch.corner) && countExposure(o, hp) <= 1) {
        return holdDir
      }
      m.tucked = true
      return bearing(s, ch.corner)
    }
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
    const manUp = allies.length + 1 > o.enemies.length
    const rushSniper = LEVEL === 6 && target.activeWeapon === 'sentinel' && gun !== 'sentinel'
    const sniperCooling = rushSniper && (o.tick - (m.enemyFire?.[target.index] ?? -999)) <= 32
    if (advantage && !weak && !tac.cracked && LEVEL !== 6) desired *= 0.68
    else if (LEVEL === 6 && !weak && !tac.cracked) {
      const targetWeak = target.state === 'heal' ||
        (m.eDmg?.[target.index] && o.tick - m.eDmg[target.index].tick < 150 && m.eDmg[target.index].val >= 65)
      if (manUp && (o.enemies.length === 1 || !tac.hittingMe?.size)) desired *= rushSniper ? 0.56 : 0.68
      else if (targetWeak && !tac.hittingMe?.size && gun !== 'sentinel') desired *= 0.74
      else if (advantage || tac.entryEngaged) desired *= 0.78
      if (rushSniper) desired *= sniperCooling ? 0.68 : 0.80
    }
    if (tac.isEntry && tac.entrySupported && !tac.entryAbort) desired *= LEVEL === 6 ? 0.82 : 0.90
    if (tac.assisting) desired = Math.max(desired * 1.15, gun === 'peacekeeper' ? 140 : 215)
    if (squad && !squad.helpers && squad.incoming && !weak) desired *= 1.35
    if (weak || (LEVEL === 6 && allies.length + 1 < o.enemies.length)) desired *= 1.32

    // 两枪间隔约 40 步。刚开火时侧退，让队友接枪；余下十几步重新贴近。
    if (close && !exposed) {
      const retreat = clamp((s.fireCd - 13) / 16, 0, 1)
      if (pincer) {
        desired = (weak ? 82 : 65) + retreat * (allies.length ? 98 : 82)
        // 大师在下一枪就绪前沿对手移动反侧切入，前方受阻时继续用常规走位。
        if (s.fireCd <= 10 && d > 140) {
          const rushSide = target.facingSelf ? ((s.index % 2) ? 1 : -1) : 0
          const rush = dir + rushSide * 0.32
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
    } else if (LEVEL === 6 && eliteCoverAnchor && !rushSolo) {
      // 猎杀滑步靠掩体：仅在未被直瞄或离掩体较远且横移方向与掩体同侧时自然贴角，绝不破坏正在吃弹时的变节奏 AD 晃身。
      const dToP = gap(s, eliteCoverAnchor.P)
      if (dToP > 78 && !tac.aggro.get(target.index)?.aimMe) {
        const angP = bearing(s, eliteCoverAnchor.P)
        const latP = Math.sin(angP - dir)
        if (Math.abs(latP) > 0.25) {
          const coverSide = latP > 0 ? 1 : -1
          const testAng = dir + coverSide * Math.acos(clamp((d - desired) / 145, -0.72, 1))
          const tp = { x: s.x + Math.cos(testAng) * 58, y: s.y + Math.sin(testAng) * 58 }
          if (gap(tp, r) < r.radius - 20 && pathClear(o, s, tp) && shotClear(o, tp, target)) side = coverSide
        }
      }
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
    if (burstHold && pOk && qOk) {
      const cp = shotClear(o, p, target), cq = shotClear(o, q, target)
      if (!cp && cq) return reverse
    }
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
  mem.holdingCorner = false
  mem.coverAnchorActive = false
  mem.activeAnchor = null
  const { target, clear } = selectContact(obs, mem, allies, gun, tac)
  const margin = Math.min(r.radius * 0.55, [0, 15, 28, 65, 105, 135, 165][LEVEL])
  const advance = gap(s, r) > r.radius - margin

  // 猎杀：敌人躲在掩体后（实时被队友/猎犬看见，或刚丢失视野 <= 70 步）时计算精准出角预瞄/压制点。
  mem.cornerHold = null
  if (LEVEL === 6 && !clear && !advance && !s.phased && !s.heal) {
    let hidden = target
    let age = 0
    if (!hidden && mem.seen) {
      let bestSc = -Infinity
      for (const rec of Object.values(mem.seen)) {
        const a = obs.tick - rec.tick
        if (a > 70) continue
        const sc = -a * 4 + (tac.hittingMe?.has(rec.index) ? 160 : 0) +
          (mem.eDmg?.[rec.index] && obs.tick - mem.eDmg[rec.index].tick < 150 && mem.eDmg[rec.index].val >= 60 ? 110 : 0) +
          (mem.mark === rec.index ? 60 : 0) - gap(s, rec) * 0.08
        if (sc > bestSc) { bestSc = sc; hidden = rec; age = a }
      }
    }
    if (hidden) {
      const c = findEnemyPeekCorner(obs, s, hidden, hidden.vx, hidden.vy, gun)
      if (c) {
        const dmgRec = mem.eDmg?.[hidden.index]
        c.live = !!target
        c.age = age
        c.cracked = !!(dmgRec && obs.tick - dmgRec.tick < 150 && dmgRec.val >= 60)
        c.healing = hidden.state === 'heal'
        c.allyFlanking = allies.some(a => !a.phased && !a.heal && gap(a, hidden) < 340 &&
          Math.abs(wrap(bearing(hidden, s) - bearing(hidden, a))) > 0.65)
        const lastShot = mem.enemyFire?.[hidden.index] ?? -999
        const sinceShot = obs.tick - lastShot
        c.repeekSoon = (hidden.activeWeapon === 'sentinel' && sinceShot >= 36 && sinceShot <= 58) ||
          (hidden.activeWeapon === 'peacekeeper' && sinceShot >= 28 && sinceShot <= 46)
        mem.cornerHold = c
      }
    }
  }

  const tuckedPk = LEVEL >= 5 && gun === 'peacekeeper' && !advance && !clear && s.fireCd > 15 &&
    mem.cover?.x && mem.cover.until > obs.tick && !s.phased && !s.reloadTicks
  let moveAngle = tuckedPk ? bearing(s, mem.last) : target && !advance ? combatAngle(obs, mem, target, allies, slot, gun, clear, tac)
    : travel(obs, mem, allies, slot, advance, tac)
  const pincer = LEVEL >= 5 && gun === 'peacekeeper'
  const pressing = pincer && s.fireCd <= 10 && !s.reloadTicks && (LEVEL !== 6 || !tac?.retreating)
  // 猎杀全程启用控暴露走位；大师在换弹、低血或被多枪瞄准时启用，清晰拉开两档梯度。
  const needDodge = LEVEL === 6 || (LEVEL === 5 && (s.reloadTicks || s.hp < 80 || (tac && tac.incoming >= 2)))
  if (!pressing && !mem.inCoverMove && needDodge && target && !advance) {
    moveAngle = dodge(obs, mem, target, moveAngle, gun, tac)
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
    } else if (s.speed >= (LEVEL === 6 && (tac?.retreating || s.reloadTicks > 8 || (gun === 'peacekeeper' && s.fireCd <= 8)) ? 225 : 255) &&
        !s.slideCd && !s.airTicks && action.forward > (LEVEL === 6 ? 0.80 : 0.86) &&
        (!target || gap(s, target) > 385 || (LEVEL === 6 && (tac?.retreating || s.reloadTicks > 8 || (gun === 'peacekeeper' && s.fireCd <= 8 && gap(s, target) > 140))))) {
      action.slide = true
      action.ads = false
    }
  }
  useSkills(obs, mem, target, firingLine, action, tac)
  return action
}

// Axis-aligned segment-vs-rectangle check, optionally swept by a circular hull.
function navHitAabb(ax, ay, bx, by, rx, ry, rw, rh, radius = 0) {
  const right = rx + rw, bottom = ry + rh;
  if ((ax < rx - radius && bx < rx - radius) || (ax > right + radius && bx > right + radius) ||
      (ay < ry - radius && by < ry - radius) || (ay > bottom + radius && by > bottom + radius)) return false;
  const dx = bx - ax, dy = by - ay;
  const gap = Math.abs((rx + right - 2 * ax) * dy - (ry + bottom - 2 * ay) * dx)
    - rw * Math.abs(dy) - rh * Math.abs(dx);
  if (!radius) return gap <= 0;
  if (gap > 0 && gap * gap > 4 * radius * radius * (dx * dx + dy * dy)) return false;
  const ux = ax - clamp(ax, rx, right), uy = ay - clamp(ay, ry, bottom);
  if (ux * dx + uy * dy >= 0) return ux * ux + uy * uy < radius * radius;
  const vx = bx - clamp(bx, rx, right), vy = by - clamp(by, ry, bottom);
  if (vx * dx + vy * dy <= 0) return vx * vx + vy * vy < radius * radius;
  return true;
}

// Segment against any S3 map obstacle (AABB, rotated OBB, circle, or thick arc), optionally swept by hull radius.
function navHit(ax, ay, bx, by, r, radius = 0) {
  if (r.shape === 'circle') {
    const rad = r.r + radius;
    const dx = bx - ax, dy = by - ay;
    const fx = ax - r.cx, fy = ay - r.cy;
    const len2 = dx * dx + dy * dy;
    const t = len2 > 1e-12 ? clamp(-(fx * dx + fy * dy) / len2, 0, 1) : 0;
    const px = fx + dx * t, py = fy + dy * t;
    return px * px + py * py <= rad * rad;
  }
  if (r.shape === 'arc') {
    const halfT = (r.thickness || 24) * 0.5 + radius;
    const maxR = r.r + halfT;
    if ((ax < r.cx - maxR && bx < r.cx - maxR) || (ax > r.cx + maxR && bx > r.cx + maxR) ||
        (ay < r.cy - maxR && by < r.cy - maxR) || (ay > r.cy + maxR && by > r.cy + maxR)) return false;
    const span = r.a1 - r.a0;
    const steps = Math.max(4, Math.ceil(span * r.r / 28));
    for (let i = 0; i <= steps; i++) {
      const ang = r.a0 + (span * i) / steps;
      const cx = r.cx + Math.cos(ang) * r.r, cy = r.cy + Math.sin(ang) * r.r;
      const dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy;
      const t = len2 > 1e-12 ? clamp(-((ax - cx) * dx + (ay - cy) * dy) / len2, 0, 1) : 0;
      const px = ax + dx * t - cx, py = ay + dy * t - cy;
      if (px * px + py * py <= halfT * halfT) return true;
    }
    return false;
  }
  if (r.angle) {
    const cx = r.x + r.w * 0.5, cy = r.y + r.h * 0.5;
    const hw = r.w * 0.5, hh = r.h * 0.5;
    const cos = Math.cos(r.angle), sin = Math.sin(r.angle);
    const dax = ax - cx, day = ay - cy, dbx = bx - cx, dby = by - cy;
    return navHitAabb(
      dax * cos + day * sin, -dax * sin + day * cos,
      dbx * cos + dby * sin, -dbx * sin + dby * cos,
      -hw, -hh, r.w, r.h, radius
    );
  }
  return navHitAabb(ax, ay, bx, by, r.x, r.y, r.w, r.h, radius);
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
  if (r.shape === 'arc') {
    const span = r.a1 - r.a0;
    let dAng = (Math.atan2(p.y - r.cy, p.x - r.cx) - r.a0) % (Math.PI * 2);
    if (dAng < 0) dAng += Math.PI * 2;
    const ang = dAng <= span ? r.a0 + dAng : ((dAng - span) <= (Math.PI * 2 - dAng) ? r.a1 : r.a0);
    const d = Math.hypot(p.x - (r.cx + Math.cos(ang) * r.r), p.y - (r.cy + Math.sin(ang) * r.r)) - (r.thickness || 24) * 0.5;
    return d <= 0 ? 0 : d * d;
  }
  if (r.angle) {
    const cx = r.x + r.w * 0.5, cy = r.y + r.h * 0.5;
    const hw = r.w * 0.5, hh = r.h * 0.5;
    const cos = Math.cos(r.angle), sin = Math.sin(r.angle);
    const dx = p.x - cx, dy = p.y - cy;
    const lx = dx * cos + dy * sin, ly = -dx * sin + dy * cos;
    return (lx - clamp(lx, -hw, hw)) ** 2 + (ly - clamp(ly, -hh, hh)) ** 2;
  }
  return (p.x - clamp(p.x, r.x, r.x + r.w)) ** 2 + (p.y - clamp(p.y, r.y, r.y + r.h)) ** 2;
}

function shotClear(obs, a, b) {
  for (const r of obs.map.walls) if (navHit(a.x, a.y, b.x, b.y, r)) return false;
  const near = obs.self.nearbyBarrier;
  for (const r of obs.map.barriers) {
    const gate = near && near.x === r.x && near.y === r.y ? near : r;
    const blocked = gate.hp === undefined
      ? (LEVEL === 6 && (gate.kind === 'glass' || !!b?.scanned))
      : (!gate.open && gate.hp > 0);
    if (blocked && navHit(a.x, a.y, b.x, b.y, r)) return false;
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

// 猎杀：按实墙与掩体约束外推目标落点，避免提前量穿进目标身后的墙体。
function predictPos(obs, p, vx, vy, t) {
  const q = {
    x: clamp(p.x + vx * t, 19, obs.map.width - 19),
    y: clamp(p.y + vy * t, 19, obs.map.height - 19),
  };
  if (pathClear(obs, p, q)) return q;
  const qx = { x: q.x, y: p.y }, qy = { x: p.x, y: q.y };
  if (Math.abs(vx) > 5 && pathClear(obs, p, qx)) return qx;
  if (Math.abs(vy) > 5 && pathClear(obs, p, qy)) return qy;
  let lo = 0, hi = 1;
  for (let k = 0; k < 5; k++) {
    const mid = (lo + hi) * 0.5;
    const pt = { x: p.x + (q.x - p.x) * mid, y: p.y + (q.y - p.y) * mid };
    if (pathClear(obs, p, pt)) lo = mid; else hi = mid;
  }
  return { x: p.x + (q.x - p.x) * lo, y: p.y + (q.y - p.y) * lo };
}

// 猎杀：沿本步实际出膛角与枪口位置检验弹道是否会被墙、关闭门窗、低掩体、圆顶或敌方强化墙拦截。
function fireRayClear(obs, s, nextAngle, shotAngle, dist, target) {
  const muzzle = s.radius + 4;
  const mx = s.x + Math.cos(nextAngle) * muzzle, my = s.y + Math.sin(nextAngle) * muzzle;
  // 先确认枪口本身未伸进墙角或关闭门窗内。
  for (const r of obs.map.walls) if (navHit(s.x, s.y, mx, my, r)) return false;
  const near = obs.self.nearbyBarrier;
  for (const r of obs.map.barriers) {
    const gate = near && near.x === r.x && near.y === r.y ? near : r;
    const blocked = gate.hp === undefined ? (gate.kind === 'glass' || !!target.scanned) : (!gate.open && gate.hp > 0);
    if (blocked && navHit(s.x, s.y, mx, my, r)) return false;
  }
  const travel = Math.max(1, dist - muzzle - target.radius * 0.65);
  const end = {
    x: mx + Math.cos(shotAngle) * travel,
    y: my + Math.sin(shotAngle) * travel,
    radius: target.radius * 0.35,
    crouching: target.crouching,
    state: target.state,
    scanned: target.scanned,
  };
  return shotClear(obs, { x: mx, y: my, team: s.team }, end);
}

// 猎杀：对遮挡敌人的实墙（矩形、旋转墙、圆形柱），找出敌人最可能露头的边角并向外略偏，作为零打墙预瞄/压制点。
function findEnemyPeekCorner(obs, s, enemyPos, vx, vy, gun) {
  let blockWall = null, bestWDist = Infinity;
  for (const w of obs.map.walls) {
    if (!navHit(s.x, s.y, enemyPos.x, enemyPos.y, w)) continue;
    const d2 = navRectDist2(enemyPos, w);
    if (d2 < bestWDist) { bestWDist = d2; blockWall = w; }
  }
  if (!blockWall || bestWDist > 220 * 220) return null;

  const pad = 26;
  const wcx = blockWall.shape === 'circle' ? blockWall.cx : blockWall.x + blockWall.w * 0.5;
  const wcy = blockWall.shape === 'circle' ? blockWall.cy : blockWall.y + blockWall.h * 0.5;
  let corners;
  if (blockWall.shape === 'circle') {
    const R = blockWall.r + pad + 6;
    const base = Math.atan2(wcy - s.y, wcx - s.x);
    corners = [
      { x: wcx + Math.cos(base + Math.PI * 0.5) * R, y: wcy + Math.sin(base + Math.PI * 0.5) * R },
      { x: wcx + Math.cos(base - Math.PI * 0.5) * R, y: wcy + Math.sin(base - Math.PI * 0.5) * R },
    ];
  } else if (blockWall.angle) {
    const hw = blockWall.w * 0.5 + pad, hh = blockWall.h * 0.5 + pad;
    const cos = Math.cos(blockWall.angle), sin = Math.sin(blockWall.angle);
    corners = [[-hw, -hh], [hw, -hh], [-hw, hh], [hw, hh]].map(([lx, ly]) => ({
      x: wcx + lx * cos - ly * sin,
      y: wcy + lx * sin + ly * cos,
    }));
  } else {
    const x0 = blockWall.x - pad, x1 = blockWall.x + blockWall.w + pad;
    const y0 = blockWall.y - pad, y1 = blockWall.y + blockWall.h + pad;
    corners = [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x0, y: y1 }, { x: x1, y: y1 }];
  }

  const maxReach = reach[gun] * 0.95;
  const spd = Math.hypot(vx || 0, vy || 0);
  const dummy = { radius: 19, crouching: false, state: 'walk', scanned: false };
  let best = null, bestScore = Infinity;

  for (const k of corners) {
    if (k.x < 24 || k.y < 24 || k.x > obs.map.width - 24 || k.y > obs.map.height - 24) continue;
    const distK = gap(enemyPos, k);
    if (distK > 265) continue;
    if (distK > 140 && !pathClear(obs, enemyPos, k)) continue;
    const dSelf = gap(s, k);
    if (dSelf < 68 || dSelf > maxReach) continue;

    // 沿垂直于「本车→墙角」的方向向墙外再偏 16 px，使预瞄/压制弹道彻底擦过墙角外侧而不糊墙。
    const rx = (k.x - s.x) / dSelf, ry = (k.y - s.y) / dSelf;
    const cross = rx * (wcy - s.y) - ry * (wcx - s.x);
    const outSign = cross >= 0 ? -1 : 1;
    const aimPt = {
      x: clamp(k.x - outSign * ry * 16, 24, obs.map.width - 24),
      y: clamp(k.y + outSign * rx * 16, 24, obs.map.height - 24),
    };
    const dAim = gap(s, aimPt);
    if (dAim > maxReach || !shotClear(obs, s, aimPt)) continue;
    const ang = Math.atan2(aimPt.y - s.y, aimPt.x - s.x);
    if (!fireRayClear(obs, s, ang, ang, dAim + 26, dummy)) continue;

    let toward = 0;
    if (spd > 20 && distK > 1) {
      toward = ((vx || 0) * (k.x - enemyPos.x) + (vy || 0) * (k.y - enemyPos.y)) / distK;
    }
    const sc = distK - (toward > 35 ? toward * 0.85 : 0) + (toward < -35 ? -toward * 0.45 : 0) + dAim * 0.05;
    if (sc < bestScore) {
      bestScore = sc;
      const eta = toward > 45 ? Math.max(0, (distK - 18) / toward) : Infinity;
      best = { corner: aimPt, rawCorner: k, wall: blockWall, distToCorner: distK, dist: dAim, toward, eta };
    }
  }
  return best;
}

// Static 40 px grid supporting AABB, rotated OBB, and circular obstacles.
function navGrid(map) {
  const w = Math.ceil(map.width / 40) + 2, h = Math.ceil(map.height / 40) + 2;
  const blocked = new Uint8Array(w * h);
  blocked.fill(1, 0, w);
  blocked.fill(1, -w);
  for (let y = 1; y < h - 1; y++) blocked[y * w] = blocked[y * w + w - 1] = 1;
  const pad = 28;
  for (const r of map.walls.concat(map.covers)) {
    let minX, maxX, minY, maxY;
    if (r.shape === 'circle') {
      minX = r.cx - r.r; maxX = r.cx + r.r; minY = r.cy - r.r; maxY = r.cy + r.r;
    } else if (r.shape === 'arc') {
      const m = r.r + (r.thickness || 24) * 0.5;
      minX = r.cx - m; maxX = r.cx + m; minY = r.cy - m; maxY = r.cy + m;
    } else if (r.angle) {
      const cx = r.x + r.w * 0.5, cy = r.y + r.h * 0.5;
      const c = Math.abs(Math.cos(r.angle)), s = Math.abs(Math.sin(r.angle));
      const ex = (r.w * c + r.h * s) * 0.5, ey = (r.w * s + r.h * c) * 0.5;
      minX = cx - ex; maxX = cx + ex; minY = cy - ey; maxY = cy + ey;
    } else {
      minX = r.x; maxX = r.x + r.w; minY = r.y; maxY = r.y + r.h;
    }
    const left = clamp(Math.ceil((minX - pad + 20) / 40), 1, w - 2);
    const right = clamp(Math.floor((maxX + pad + 20) / 40), 1, w - 2);
    const top = clamp(Math.ceil((minY - pad + 20) / 40), 1, h - 2);
    const bottom = clamp(Math.floor((maxY + pad + 20) / 40), 1, h - 2);
    if (!r.angle && !r.shape) {
      for (let y = top; y <= bottom; y++) blocked.fill(1, y * w + left, y * w + right + 1);
    } else {
      for (let y = top; y <= bottom; y++) {
        const py = y * 40 - 20;
        for (let x = left; x <= right; x++) {
          if (navRectDist2({ x: x * 40 - 20, y: py }, r) <= pad * pad) blocked[y * w + x] = 1;
        }
      }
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
  const maxK = obs ? 6 : w;
  for (let k = 0; !cell && k < maxK; k++) {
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
  if (!cell && obs) return navCell(grid, p);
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
  // 猎杀：对掩体后敌人的边角执行零打墙预瞄、预判露头提前枪与压制火力。
  const ch = LEVEL === 6 && !targetClear ? mem.cornerHold : null
  if (!target) {
    mem.aimIndex = -1
    mem.blockedTicks = 0
    const preAim = LEVEL >= 5 && mem.last && obs.tick - mem.last.tick < 22 &&
      (mem.tucked || (mem.anchor && mem.anchor.until > obs.tick))
    const alertLook = LEVEL === 6 && tac?.blindAlert ? tac.blindAlert.lookAngle : null
    const soundLook = LEVEL === 6 && obs.sounds.length && obs.sounds[obs.sounds.length - 1].bucket !== 'far'
      ? obs.sounds[obs.sounds.length - 1].dirAngle : null
    let wantAngle
    if (alertLook !== null && (tac.blindAlert.isSelf || !ch)) {
      wantAngle = alertLook
    } else if (ch) {
      wantAngle = Math.atan2(ch.corner.y - s.y, ch.corner.x - s.x)
    } else if (preAim) {
      wantAngle = Math.atan2(mem.last.y - s.y, mem.last.x - s.x)
    } else if (soundLook !== null) {
      wantAngle = soundLook
    } else {
      wantAngle = moveAngle
    }
    const diff = wrap(wantAngle - s.angle)
    rate = shotTurnRate(diff)
    const speed = sniper ? 2900 : shotgun ? 1230 : lmg ? 2025 : id === 'r99' ? 1440 : 1800
    const muzzle = s.radius + 4
    if (ch && canOperate && !tac?.retreating) {
      const th = sniper ? 70 : lmg ? 105 : burst ? 125 : shotgun ? 150 : 195
      const slowCooling = (sniper && s.fireCd > adsIn + 1) || (shotgun && s.fireCd > 5)
      const ready = s.fireCdSec <= 1 / 30 + 1e-6
      const next = s.angularVelocity + clamp(clamp(rate, -4.8, 4.8) - s.angularVelocity, -1.6, 1.6)
      const nextAngle = wrap(s.angle + next / 30)
      const recRad = shotRecoil(id, s.recoilStep) * (Math.PI / 180)
      const shotAngle = nextAngle + recRad
      const adsP = s.adsProgress || 0
      const nextAdsP = Math.min(1, adsP + 1 / adsIn)
      const wantPreAds = mem.holdingCorner || sniper || ch.repeekSoon || (ch.age <= 34 && !tac?.isEntry && (ch.cracked || ch.allyFlanking || burst || lmg))
      if (!slowCooling && wantPreAds && ch.dist > th) {
        ads = true
      }
      // 刚消失在掩体边角后（或慢枪手拉栓即将完成再探头时）的边角预判提前枪与压制火力。
      const canSuppress = !sniper && !shotgun && ch.distToCorner <= 150 &&
        (ch.age <= 34 || ch.repeekSoon || (ch.age <= 52 && (ch.cracked || ch.allyFlanking))) &&
        ((lmg && weapon.ammo >= 10) || (burst && weapon.ammo >= 6 && ready && !s.burstRemaining) ||
          (id === 'r99' && weapon.ammo >= 10 && ch.dist < 460))
      const cadenceOk = ch.repeekSoon
        ? (lmg || burst || (obs.tick % 6) < 2)
        : (lmg ? (s.spin < 0.72 || (obs.tick % 14) < 5)
          : burst ? (obs.tick - (mem.supTick ?? -99) >= 20)
          : ((obs.tick % 18) < 2))
      const aligned = Math.abs(wrap(wantAngle - nextAngle)) <= 0.038
      const adsOk = !ads || (burst ? nextAdsP >= 0.85 : lmg ? nextAdsP >= 0.72 : nextAdsP >= 0.75)
      if (canSuppress && cadenceOk && aligned && adsOk) {
        const dummy = { radius: 19, crouching: false, state: 'walk', scanned: false }
        const clearMid = fireRayClear(obs, s, nextAngle, shotAngle, ch.dist + 26, dummy)
        const clearL = clearMid && fireRayClear(obs, s, nextAngle, shotAngle - 0.032, ch.dist + 22, dummy)
        const clearR = clearL && fireRayClear(obs, s, nextAngle, shotAngle + 0.032, ch.dist + 22, dummy)
        if (clearR) {
          fire = true
          if (burst) mem.supTick = obs.tick
        }
      }
    } else if (preAim && canOperate && mem.peekMode === 'out' && (sniper || burst || lmg) &&
        !(sniper && s.fireCd > adsIn + 2)) {
      ads = true
    }
  } else if (ch) {
    // 敌人在墙后被队友/猎犬点亮：锁准掩体边角，预判敌方露头时刻打提前枪，或以压制火力封锁出角。
    mem.aimIndex = target.index
    mem.blockedTicks = 0
    const speed = sniper ? 2900 : shotgun ? 1230 : lmg ? 2025 : id === 'r99' ? 1440 : 1800
    const muzzle = s.radius + 4
    const recRad = shotRecoil(id, s.recoilStep) * (Math.PI / 180)
    const wantAngle = Math.atan2(ch.corner.y - s.y, ch.corner.x - s.x) - recRad * (1 - muzzle / Math.max(muzzle + 1, ch.dist))
    const diff = wrap(wantAngle - s.angle)
    rate = shotTurnRate(diff)
    const next = s.angularVelocity + clamp(clamp(rate, -4.8, 4.8) - s.angularVelocity, -1.6, 1.6)
    const nextAngle = wrap(s.angle + next / 30)
    const shotAngle = nextAngle + recRad
    const ready = s.fireCdSec <= 1 / 30 + 1e-6
    const adsP = s.adsProgress || 0
    const nextAdsP = Math.min(1, adsP + 1 / adsIn)
    if (canOperate && !tac?.retreating) {
      const th = sniper ? 70 : lmg ? 105 : burst ? 125 : shotgun ? 150 : 195
      const slowCooling = (sniper && s.fireCd > adsIn + 1) || (shotgun && s.fireCd > 5)

      // 1) 高命中预判提前枪：敌车正朝该边角移动，且到达角点时刻与延迟+弹道飞行时间重合。
      const flight = Math.max(1 / 30, (ch.dist - muzzle) / speed)
      const trueEta = ch.eta - (obs.tick - obs.observedTick) / 30
      const prefireSoon = ch.toward > 45 && trueEta >= flight - 0.22 && trueEta <= flight + 0.30
      const prefireWindow = ch.toward > 52 && trueEta >= flight - 0.12 && trueEta <= flight + 0.14 &&
        (!sniper || (ready && nextAdsP >= 0.96)) &&
        (!shotgun || (ready && ch.dist < 320 && (ch.dist < 170 || s.choke >= 0.75))) &&
        (!burst || (ready && !s.burstRemaining && (!ads || nextAdsP >= 0.85)))

      // 2) 战术边角压制：敌人贴在边角后（或残血/队友包夹），用高弹容武器封锁边角迫其不敢探头。
      const suppressWindow = !sniper && !shotgun && ch.distToCorner <= 145 &&
        ((lmg && weapon.ammo >= 10 && (s.spin < 0.78 || ch.toward > 15 || (obs.tick % 14) < 6)) ||
          (burst && weapon.ammo >= 6 && ready && !s.burstRemaining && (obs.tick - (mem.supTick ?? -99) >= 18)) ||
          (id === 'r99' && weapon.ammo >= 10 && ch.dist < 460 && (obs.tick % 16) < 2))

      // 仅在架角稳守、狙击架点、即将提前枪或压制时开镜；突进位绕墙包夹时保持预瞄墙角且不开镜，保留全速奔跑/滑跳机动。
      if (!slowCooling && ch.dist > th && (mem.holdingCorner || sniper || prefireSoon || suppressWindow || ch.repeekSoon)) {
        ads = true
      }

      const aligned = Math.abs(wrap(wantAngle - nextAngle)) <= 0.042
      const adsOk = !ads || (burst ? nextAdsP >= 0.85 : lmg ? nextAdsP >= 0.72 : nextAdsP >= 0.75)
      if ((prefireWindow || (suppressWindow && adsOk) || (ch.repeekSoon && !sniper && !shotgun && weapon.ammo >= 6 && adsOk)) && aligned) {
        const dummy = { radius: 19, crouching: target.crouching, state: target.state, scanned: false }
        const clearMid = fireRayClear(obs, s, nextAngle, shotAngle, ch.dist + 26, dummy)
        const clearL = clearMid && fireRayClear(obs, s, nextAngle, shotAngle - 0.032, ch.dist + 22, dummy)
        const clearR = clearL && fireRayClear(obs, s, nextAngle, shotAngle + 0.032, ch.dist + 22, dummy)
        if (clearR) {
          fire = true
          if (burst && !prefireWindow) mem.supTick = obs.tick
        }
      }
    }
  } else {
    if (mem.aimIndex !== target.index) {
      mem.aimIndex = target.index
      mem.aimSince = obs.tick
      mem.aimVx = target.vx
      mem.aimVy = target.vy
      mem.aimLatSign = 0
      mem.aimFlipTick = -99
    }
    const age = obs.tick - mem.aimSince
    const speed = sniper ? 2900 : shotgun ? 1230 : lmg ? 2025 : id === 'r99' ? 1440 : 1800
    const range = sniper ? Infinity : shotgun ? 460 : lmg ? 920 : id === 'r99' ? 640 : 1350
    const x = target.x - s.x
    const y = target.y - s.y
    const muzzle = s.radius + 4
    const rank = LEVEL - 1

    // 敌车位置滞后，枪口从本车移动前的位置起算。猎杀按横向速度过零翻转识别 AD 晃身，并对远距步行目标施加指数衰减提前量抑制反相过冲。
    const delay = (obs.tick - obs.observedTick) / 30
    const lead = shotgun && LEVEL === 5 && x*x + y*y < 220**2 ? 0.62 : [0, 0.16, 0.36, 0.57, 0.78, 1][rank]
    let vx = target.vx
    let vy = target.vy
    let oscillating = false
    if (LEVEL === 6) {
      const dist0 = Math.max(1, Math.hypot(x, y))
      const lat = (vx * (-y) + vy * x) / dist0
      if (Math.abs(lat) > 38) {
        const sg = lat > 0 ? 1 : -1
        if (mem.aimLatSign && sg !== mem.aimLatSign) mem.aimFlipTick = obs.tick
        mem.aimLatSign = sg
      }
      oscillating = target.state === 'walk' && (obs.tick - (mem.aimFlipTick ?? -99)) <= 24
      const weight = target.state !== 'walk' ? 1 : oscillating ? 0.18 : 0.42
      mem.aimVx += (vx - mem.aimVx) * weight
      mem.aimVy += (vy - mem.aimVy) * weight
      const mix = oscillating ? 0.32 : 0.58
      vx = mix * vx + (1 - mix) * mem.aimVx
      vy = mix * vy + (1 - mix) * mem.aimVy
    }
    let d = Math.sqrt(x * x + y * y)
    let dx = x
    let dy = y
    let tLead = delay
    for (let i = 0; i < (LEVEL >= 5 ? 2 : 1); i++) {
      let t = delay + Math.max(1 / 30, (d - muzzle) / speed)
      if (LEVEL >= 5 && target.state === 'slide') t *= Math.max(0.5, 1 - 0.55 * t)
      tLead = t
      if (LEVEL === 6) {
        const pred = predictPos(obs, target, vx, vy, t * lead)
        dx = pred.x - s.x
        dy = pred.y - s.y
      } else {
        dx = x + vx * t * lead
        dy = y + vy * t * lead
      }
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
    const recRad = shotRecoil(id, s.recoilStep) * (Math.PI / 180)
    // 猎杀：当全提前量落点刚好被墙角遮挡、但敌人当前位置（延迟 0.1s 后）仍在墙外晃身时，
    // 将提前量沿障碍物边缘截断至刚好擦过墙角外侧的最大清晰点，既绝不打墙又不丢失架角火力。
    if (LEVEL === 6 && targetClear && canOperate) {
      const aimA = Math.atan2(dy, dx)
      if (!fireRayClear(obs, s, aimA, aimA, d, target)) {
        const nowP = predictPos(obs, target, target.vx, target.vy, delay)
        const nowA = Math.atan2(nowP.y - s.y, nowP.x - s.x)
        const nowD = Math.max(muzzle, gap(s, nowP))
        const clearWithPad = (pa, pd) =>
          fireRayClear(obs, s, pa, pa, pd, target) &&
          fireRayClear(obs, s, pa, pa - 0.018, pd, target) &&
          fireRayClear(obs, s, pa, pa + 0.018, pd, target)
        if (clearWithPad(nowA, nowD)) {
          let lo = 0, hi = 1
          const bx = nowP.x, by = nowP.y, ex = s.x + dx, ey = s.y + dy
          for (let k = 0; k < 5; k++) {
            const mid = (lo + hi) * 0.5
            const px = bx + (ex - bx) * mid, py = by + (ey - by) * mid
            const pa = Math.atan2(py - s.y, px - s.x), pd = Math.max(muzzle, Math.hypot(px - s.x, py - s.y))
            if (clearWithPad(pa, pd)) lo = mid; else hi = mid
          }
          const cx = bx + (ex - bx) * lo, cy = by + (ey - by) * lo
          dx = cx - s.x; dy = cy - s.y
          d = Math.max(muzzle, Math.hypot(dx, dy))
          angle = Math.atan2(dy, dx)
        }
      }
    }
    angle -= recRad * control * (1 - muzzle / d)

    // 用开火/开镜时的角速度上限预演本步转向，慢射武器等准星进入车身再扣扳机。
    const diff = wrap(angle - s.angle)
    rate = shotTurnRate(diff)
    const next = s.angularVelocity + clamp(clamp(rate, -4.8, 4.8) - s.angularVelocity, -1.6, 1.6)
    const tolerance = [0.155, 0.085, 0.046, 0.022, 0.007, 0][rank] + (sniper ? 0.48 : 0.75) * target.radius / d
    const ready = s.fireCdSec <= 1 / 30 + 1e-6
    const inRange = !target.phased && d <= range + muzzle + target.radius
    let rayOk = true
    if (LEVEL === 6 && targetClear && inRange && canOperate) {
      const nextAngle = wrap(s.angle + next / 30)
      const shotAngle = nextAngle + recRad
      rayOk = fireRayClear(obs, s, nextAngle, shotAngle, d, target)
      // 赫姆洛克三连发起手前额外检查己方 2 步位移后是否会缩进墙角，避免后两发打在自己掩体上。
      if (rayOk && burst && ready && !s.burstRemaining) {
        const s2 = { x: s.x + s.vx * (2 / 30), y: s.y + s.vy * (2 / 30), radius: s.radius, team: s.team }
        const p2 = { x: s.x + dx, y: s.y + dy }
        const d2 = Math.max(muzzle, gap(s2, p2))
        const a2 = Math.atan2(p2.y - s2.y, p2.x - s2.x)
        rayOk = fireRayClear(obs, s2, a2, a2, d2, target)
      }
      mem.blockedTicks = rayOk ? 0 : (mem.blockedTicks || 0) + 1
    } else {
      mem.blockedTicks = 0
    }
    fire = targetClear && rayOk && inRange &&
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
          ? (sniper ? 70 : lmg ? 125 : burst ? 115 : shotgun ? 145 : 135)
          : LEVEL === 5
            ? (sniper ? 80 : lmg ? 115 : burst ? 130 : shotgun ? 155 : 200)
            : (sniper ? 90 : lmg ? 125 : burst ? 140 : shotgun ? 170 : 215)
        const retreating = !!tac?.retreating
        const hideWait = mem.peekMode === 'hide' && !(LEVEL === 6 && s.fireCd <= adsIn + 1 && !s.reloadTicks)
        const slowCooling = (sniper && s.fireCd > adsIn + (LEVEL === 6 ? 1 : 3)) ||
          (shotgun && s.fireCd > (LEVEL === 6 ? 5 : 7))
        // 猎杀只在即将探出边角(距 P <= 90px)时才提前预开镜，避免远距离跑向掩体时全程开镜慢走掉队。
        const nearPeekLip = LEVEL < 6 || (!!mem.activeAnchor && gap(s, mem.activeAnchor.P) <= 90)
        const prePeekAds = LEVEL >= 5 && mem.peekMode === 'out' && nearPeekLip && d > th && !slowCooling
        const shieldTrade = gibbyShield && (LEVEL === 6
          ? ((tac?.underFire || d < 480) && (s.fireCd <= adsIn + 8 || tac?.incoming > 0))
          : (tac?.underFire || d < 460))
        const prolongedBlock = LEVEL === 6 && !rayOk && (mem.blockedTicks || 0) >= 4 && !mem.peekMode
        if (LEVEL === 6 && burst && s.burstRemaining > 0 && targetClear && d > th) {
          ads = true
        } else if (!retreating && !hideWait) {
          if (targetClear) {
            ads = ((!prolongedBlock && d > th) && !slowCooling) || shieldTrade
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
      if (LEVEL >= 4 && !ready && d > (LEVEL === 6 ? 560 : 285) && s.spin > 0.68 && s.bloomDeg > 1.2) fire = false
    } else {
      if (ads && LEVEL >= 5 && d > (LEVEL === 6 ? 265 : 285) && nextAdsP < (LEVEL === 6 ? 0.80 : 0.75)) fire = false
      // 在两发之间松开扳机可恢复散布，仍按浮点射击间隔打出下一发。
      if (!ready && (LEVEL >= 5 || (LEVEL >= 3 && s.bloomDeg > (LEVEL === 3 ? 2.5 : 1.3)))) fire = false
      if (LEVEL >= 5 && id === 'r99' && d > (LEVEL === 6 ? 430 : 325) && s.bloomDeg > 1.2) fire = false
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
  const protectedByDome = dome && !obs.enemies.some(e => gap(e, dome) < dome.radius + (elite ? 68 : 32))
  const missing = s.maxShield - s.shield
  const emptyCharge = expert && sniper && !gun.ammo && s.reloadTicks > 80 &&
    (supplies.cell > 1 || (supplies.cell === 1 && s.shield > 45 && s.sentinelAmpTicks < 460))
  // targetClear 含我方射程。补给或救援前反向检查敌方射程、单向墙和圆顶。
  const blindExposed = elite && !!tac?.selfBlindAlert && tac.selfBlindAlert.ticksLeft >= 10
  const exposed = blindExposed || (expert && (s.heal || s.ampChannel || (!targetClear && (missing || s.hp < s.maxHp || hero === 'gibraltar'))) &&
    obs.enemies.some(e => !e.phased && gap(e, s) < reach[e.activeWeapon] + 46 && shotClear(obs, e, s)))
  const safeEdge = edge > (expert && ring.state === 'shrink' ? 115 : 40)

  // 冲刺沿主逻辑选定的移动方向。高段保留给横移避弹、换弹转移、抢圈和猎杀突脸抓狙/残敌。
  if (obs.flags.heroes && hero === 'ash' && !s.dashCd && !s.snareTicks) {
    const move = Math.hypot(action.forward, action.strafe)
    const rushGap = elite && targetClear && !tac?.retreating && !tac?.underFire && life >= 135 && dist > 220 && dist < 500 &&
      (target.activeWeapon === 'sentinel' || target.state === 'heal' ||
        (mem.eDmg?.[target.index] && tick - mem.eDmg[target.index].tick < 150 && mem.eDmg[target.index].val >= 60))
    const pkClose = elite && gun.id === 'peacekeeper' && targetClear && !tac?.retreating && s.fireCd <= 6 && dist > 110 && dist < 240
    const reloadTuck = elite && s.reloadTicks > 10 && targetClear && hit
    if (!(expert && protectedByDome && (busy || s.heal)) && move > 0.2 && (LEVEL < 3 ? dist < 850 : edge < 15 || hit || rushGap || pkClose || reloadTuck || (targetClear &&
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
      const wraithThreat = s.dangerSense || hit || s.snareTicks > 0 || (elite && !!tac?.hittingMe?.size)
      action.tactical = (expert && s.reloadTicks > 20 && s.dangerSense && (hit || vulnerable)) ||
        (team && edge < -35 && (ring.dps >= 16 || s.hp < 35)) ||
        wraithThreat && (life < (elite ? 92 : team ? 73 : 48) ||
          (elite && tac?.incoming >= 2 && life <= 108 && hit) ||
          (expert && (s.snareTicks > 0 || (busy && vulnerable) || (elite && hit && obs.enemies.length > 1 && vulnerable))))
    } else if (hero === 'gibraltar') {
      const far = expert ? !obs.enemies.some(e => !e.phased && gap(s, e) < (elite && life <= 80 ? 115 : 175)) : dist > 160
      const gibbyUrgent = elite ? ((s.shield === 0 && (tac?.underFire || hit || life <= 105)) || (tac?.incoming >= 2 && life <= 130)) : vulnerable
      action.tactical = !dome && far && (targetClear || !!exposed || (hit && edge > 0)) &&
        (aid || (gibbyUrgent && (busy || hit || !targetClear || (elite && tac?.incoming >= 2))) || (elite && s.reloadTicks > 48 && hit && s.shield < 40))
    } else if (hero === 'rampart') {
      action.tactical = (!slow || window) && facing && targetClear && dist > 105 &&
        dist < (sniper ? 1450 : team ? 870 : 540)
    } else if (hero === 'ash') {
      const ch = elite && !targetClear ? mem.cornerHold : null
      const snareCorner = !!(ch && ch.live && ch.toward > 40 && ch.dist < 460 &&
        Math.abs(wrap(bearing(s, ch.corner) - s.angle)) < 0.35)
      action.tactical = window && ((facing && targetClear && dist < (elite ? 540 : team ? 480 : 320) &&
        (!expert || busy || (elite && (target.state === 'heal' || (mem.eDmg?.[target.index]?.val >= 60))) ||
          (dist > 210 && target.state !== 'heal'))) || snareCorner)
    } else if (hero === 'bangalore') {
      const combo = team && target && obs.allies.some(a => a.alive && a.heroId === 'bloodhound' &&
        gap(a, target) < 620)
      const selfSave = elite && s.shield === 0 && life < 90 && hit && dist > 180
      action.tactical = facing && dist > (selfSave || (elite && aid) ? 180 : 350) && dist < 900 && !s.scanRevealTicks &&
        (aid || selfSave || (vulnerable && hit) || (window && !!combo && (target.scanned || (expert && dist < 640))))
    } else if (hero === 'bloodhound') {
      const smoke = team && (obs.fields.some(f => f.kind === 'smoke' && gap(s, f) < 720) ||
        obs.gadgets.some(g => g.kind === 'smokeCanister' && g.team === s.team && (!expert || g.ticksLeft <= 45)))
      const noise = obs.sounds.some(n => n.bucket !== 'far' && Math.abs(wrap(n.dirAngle - s.angle)) < 0.92)
      const alertScan = elite && tac?.blindAlert && Math.abs(wrap(tac.blindAlert.lookAngle - s.angle)) < 0.85
      const eliteScanWindow = elite && (busy || !action.fire || s.fireCd > 2)
      action.tactical = !!((window || eliteScanWindow) && ((smoke && (noise || (facing && dist < 605))) ||
        (!targetClear && (noise || alertScan || (expert && obs.footprints.some(p => p.ageTicks < 24 &&
          Math.abs(wrap(Math.atan2(p.y - s.y, p.x - s.x) - s.angle)) < 0.85)))) ||
        (facing && dist < (elite ? 590 : 520) && (LEVEL === 3 || ((busy || elite) && obs.enemies.length < 3)))))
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
      const ch = elite && !targetClear ? mem.cornerHold : null
      if (ch && ch.live) {
        const angle = Math.atan2(ch.corner.y - s.y, ch.corner.x - s.x)
        action.turn = clamp(wrap(angle - s.angle) * 30 / 6.2, -1, 1)
      } else {
        const lead = 0.1 + Math.min((dist - 27) / 460, elite ? 0.72 : 0.44)
        const angle = Math.atan2(target.y + target.vy * lead - s.y, target.x + target.vx * lead - s.x)
        action.turn = clamp(wrap(angle - s.angle) * 30 / 6.2, -1, 1)
      }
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
        (team && left <= (elite ? 12 : 7) && (dist > 180 || left <= 3)) ||
        (elite && s.heal && !hit && !targetClear && !exposed && left <= 28 && dist > 165)) {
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

  // R-99 保留最后一发可缩短约一半换弹时间。猎杀躲在墙后安全时主动补满低弹匣，哨兵剩 >=2 发时不中断架枪。
  const quick = gun.id === 'r99'
  const safeCoverRefill = elite && !targetClear && !exposed && mem.peekMode === 'hide'
  const eliteCombatRefill = safeCoverRefill
    ? (sniper ? 0.26 : gun.id === 'hemlok' ? 0.38 : gun.id === 'devotion' ? 0.40 : 0.42)
    : (sniper ? 0.26 : gun.id === 'hemlok' ? 0.18 : gun.id === 'devotion' ? 0.23 : 0.25)
  const refill = elite && obs.enemies.length > 0 && tick - (mem.skillContact ?? -100) < 35
    ? eliteCombatRefill
    : (elite && sniper && obs.enemies.length > 0 ? 0.26 : expert ? (quick ? 0.75 : 0.50) : team ? 0.7 : LEVEL * 0.15)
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
  // 残血但没人瞄我且敌人在打队友时，先出枪帮队友收掉，不躲着拉药看戏；猎杀在多打一收尾或近战高血量时不轻易脱战拉药。
  if (team && tac?.assisting && targetClear && dist <= reach[gun]) return
  if (elite && !shelter && life >= 55 && obs.allies.filter(a => a.alive).length >= 1 && obs.enemies.length === 1 && !tac?.hittingMe?.size) return
  if (elite && !shelter && life >= 92 && tick - (mem.skillContact ?? -100) < 25 && dist < 300) return
  const closing = expert && ring.state === 'shrink' ? (ring.radius - ring.targetRadius) / ring.ticksLeft : 0
  const nearFight = elite && mem.last && tick - mem.last.tick < 45 && gap(s, mem.last) < 310
  const quickCell = elite && !shelter && (nearFight || (tick - (mem.skillContact ?? -100) < 55 && s.hp >= 65)) && supplies.cell >= 1
  if (supplies.battery && missing >= (expert ? 49 : 63) && !shelter && !quickCell && edge > closing * 150) action.heal = 'battery'
  else if (supplies.cell && missing >= (elite ? 16 : team ? 21 : 25) && edge > closing * 90) action.heal = 'cell'
  else if (supplies.medkit && s.hp < (expert ? 70 : 50) && !shelter && edge > Math.max(200, closing * 240)) action.heal = 'medkit'
  if (action.heal) { action.fire = false; action.ads = false }
}

// v0.8 真实 FPS 走位：不再读取敌方弹道向量或精确瞄准角，
// 改用控暴露人数切角、垂直枪线不规则 AD 晃身和防队友拥挤来降低受弹率。
function dodge(o, mem, target, moveAngle, gun, tac) {
  const s = o.self
  if (s.phased || s.airTicks || s.state === 'slide' || s.heal || s.ampChannel ||
      (mem.cover?.x && mem.cover.until > o.tick) || !shotClear(o, s, target)) return moveAngle

  // 优先针对正在命中自己或正脸开火/开镜的近敌横向拉扯。
  let source = null, bestThreat = -1
  for (const e of o.enemies) {
    if (e.phased || e.state === 'heal') continue
    const d = gap(s, e)
    if (d >= reach[e.activeWeapon] + 40 || !shotClear(o, e, s)) continue
    const hitMe = !!tac?.hittingMe?.has(e.index)
    const active = hitMe || (e.facingSelf && (e.firing || e.ads || d < (LEVEL === 6 ? 620 : 280)))
    if (!active) continue
    const sc = (hitMe ? 400 : 0) + (e.firing ? 180 : 0) + (e.facingSelf ? 80 : 0) - d * 0.25
    if (sc > bestThreat) { bestThreat = sc; source = e }
  }
  const curExp = LEVEL >= 5 && o.enemies.length >= 2 ? countExposure(o, s) : 0
  if (!source && !s.dangerSense && curExp < 2) return moveAngle

  const axis = bearing(s, source || target)
  const push = gun === 'peacekeeper' && gap(s, target) > 165
  const spread = Math.acos(clamp(Math.cos(moveAngle - axis), -0.43, push ? 0.85 : 0.55))

  // 猎杀按当前武器开镜移速动态标定变节奏 AD 步幅，并采用「朝掩体长步、离掩体短步」的非对称横移：
  // 100% 保持垂直枪线躲弹，同时自然滑入附近墙角/立柱，抵达后在 40/60 掩体沿稳定晃身。
  const anchorCur = LEVEL === 6 && mem.peekMode === 'out' ? mem.activeAnchor : null
  let nearWall = null, nearWallD2 = 340 * 340
  if (LEVEL === 6 && !anchorCur) {
    for (const w of o.map.walls) {
      const d2 = navRectDist2(s, w)
      if (d2 < nearWallD2) { nearWallD2 = d2; nearWall = w }
    }
  }
  let side
  if (LEVEL === 6) {
    const slowAds = (s.adsProgress || 0) >= 0.5 && (gun === 'devotion' || gun === 'hemlok' || gun === 'sentinel')
    const minHold = gun === 'devotion' && slowAds ? 14 : gun === 'hemlok' && slowAds ? 12 : 9
    const held = o.tick - (mem.jukeTick ?? -99)
    const flipNow = tac?.recentlyHit && o.tick === (mem.dmgTick ?? -99) && held >= minHold
    // 计算「哪一侧横移更靠近掩体/墙体」，用于非对称 AD 步幅与边界折返。
    let coverPrefSide = 0, coverDist = 0
    if (anchorCur) {
      coverDist = gap(s, anchorCur.H)
      const latA = Math.sin(bearing(s, anchorCur.P) - axis)
      if (Math.abs(latA) > 0.2) coverPrefSide = latA > 0 ? 1 : -1
    } else if (nearWall) {
      coverDist = Math.sqrt(nearWallD2)
      const wx = nearWall.shape === 'circle' ? nearWall.cx : nearWall.x + nearWall.w * 0.5
      const wy = nearWall.shape === 'circle' ? nearWall.cy : nearWall.y + nearWall.h * 0.5
      const latW = Math.sin(Math.atan2(wy - s.y, wx - s.x) - axis)
      if (Math.abs(latW) > 0.2) coverPrefSide = latW > 0 ? 1 : -1
    }
    const driftFlip = !!(coverPrefSide && held >= minHold && coverDist > 92 && mem.jukeSide && mem.jukeSide !== coverPrefSide)
    if (mem.jukeSide == null || o.tick >= (mem.jukeUntil ?? 0) || flipNow || driftFlip) {
      if (mem.jukeSide == null) mem.jukeSide = coverPrefSide || ((s.index % 2) ? 1 : -1)
      else mem.jukeSide = -mem.jukeSide
      const base = slowAds ? (gun === 'devotion' ? 17 : 14) : ((source?.firing || tac?.underFire) ? 11 : 13)
      const jitter = ((o.tick * 7 + s.index * 13) % 5)
      // 非对称步幅：远离掩体(>68px)时，朝掩体侧延长 +4 步，背离掩体侧缩短 -3 步（仍>=minHold确保跨过车身直径）。
      let bias = 0
      if (coverPrefSide && coverDist > 68) {
        bias = mem.jukeSide === coverPrefSide ? 4 : -3
      }
      mem.jukeUntil = o.tick + Math.max(minHold, base + jitter + bias)
      mem.jukeTick = o.tick
    }
    side = mem.jukeSide
  } else {
    side = Math.floor((o.tick + (s.index % 3) * 7) / 14) % 2 ? 1 : -1
  }

  const cands = curExp >= 2
    ? [moveAngle, axis + side * spread, axis - side * spread, axis + Math.PI / 2, axis - Math.PI / 2, axis + 2.25, axis - 2.25]
    : [moveAngle, axis + side * spread, axis - side * spread, axis + Math.PI / 2, axis - Math.PI / 2]
  const urgent = !!(s.dangerSense || tac?.hittingMe?.size || source?.firing)
  let best = Infinity, angle = moveAngle
  for (const a of cands) {
    const ux = Math.cos(a), uy = Math.sin(a)
    const p = { x: s.x + ux * 52, y: s.y + uy * 52, team: s.team }
    if (gap(p, o.ring) > o.ring.radius || !pathClear(o, s, p)) continue
    let cost = (push ? 5 : 2.2) * (1 - Math.cos(a - moveAngle))
    if (source || s.dangerSense) {
      const perpWeight = urgent ? (LEVEL === 6 ? 9.5 : 6.5) : 5.5
      cost += perpWeight * Math.max(0, (push ? 0.5 : 0.85) - Math.abs(Math.sin(a - axis)))
      // 偏向当前不规则横移方向，避免每步在左右两项间原地抖动不位移。
      const lateral = Math.sin(a - axis) * side
      if (lateral > 0.35) cost -= LEVEL === 6 ? 3.0 : 1.2
      if (source && source !== target && !shotClear(o, source, p)) cost -= 4
    }
    if (!s.reloadTicks && !shotClear(o, p, target)) cost += LEVEL === 6 && s.burstRemaining > 0 ? 14 : 4
    if (anchorCur && shotClear(o, p, target)) {
      const dH = gap(p, anchorCur.H), curDH = gap(s, anchorCur.H)
      // 垂直横移永远优先于径向贴墙：仅在方向同样垂直枪线时（或非吃弹状态）拉向掩体保护圈，既保住极低受弹率又紧贴掩体。
      const isPerp = !urgent || Math.abs(Math.sin(a - axis)) >= 0.65
      if (isPerp) {
        if (curDH > 88 && dH < curDH) cost -= urgent ? 2.4 : 4.0
        else if (dH <= 90) cost -= urgent ? 1.2 : 2.6
        else if (dH > 135) cost += urgent ? 2.6 : 5.2
      }
    } else if (nearWall && shotClear(o, p, target)) {
      const isPerp = !urgent || Math.abs(Math.sin(a - axis)) >= 0.65
      if (isPerp) {
        const nextD = Math.sqrt(navRectDist2(p, nearWall))
        const curD = Math.sqrt(nearWallD2)
        if (curD > 68 && nextD < curD) cost -= urgent ? 2.2 : 3.8
        else if (nextD > 160) cost += urgent ? 1.8 : 3.2
      }
    }
    if (LEVEL === 6 && o.gadgets.length) {
      for (const g of o.gadgets) {
        if (g.kind !== 'ampwall' || g.team === s.team || g.hp <= 0) continue
        const dx = p.x - g.x, dy = p.y - g.y, dg = Math.hypot(dx, dy)
        if (dg < 650 && (dx * Math.cos(g.angle) + dy * Math.sin(g.angle)) / Math.max(1, dg) > 0.35 && shotClear(o, g, p)) {
          cost += 12
        }
      }
    }
    // 大师/猎杀每一步横移都同步控暴露：绝不横移踏进多名敌人交叉火力，优先切角把暴露人数降到 <=1。
    if (LEVEL >= 5 && o.enemies.length >= 2) {
      const exp = countExposure(o, p)
      if (exp > 1) cost += (exp - 1) * (LEVEL === 6 ? 15 : 5)
      if (curExp >= 2 && exp <= 1) cost -= LEVEL === 6 ? 17 : 6
      if (curExp <= 1 && exp >= 2) cost += LEVEL === 6 ? 20 : 7
    }
    for (const ally of o.allies) if (ally.alive && gap(p, ally) < 52) cost += 4
    if (cost < best) { best = cost; angle = a }
  }
  return angle
}
