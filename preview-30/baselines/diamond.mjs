export const meta = {"name":"钻石","version":"v2","lineup":[{"hero":"rampart","weapon":"sentinel"},{"hero":"bloodhound","weapon":"devotion"},{"hero":"gibraltar","weapon":"flatline"}]}
const LEVEL = 4

const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x))
const wrap = a => Math.atan2(Math.sin(a), Math.cos(a))
const gap = (a, b) => Math.hypot(a.x - b.x, a.y - b.y)
const bearing = (a, b) => Math.atan2(b.y - a.y, b.x - a.x)
const reach = { r99: 640, flatline: 980, peacekeeper: 460, devotion: 920, sentinel: 1600 }
const spacing = { r99: 155, flatline: 315, peacekeeper: 83, devotion: 235, sentinel: 475 }

// Team members independently rank the same contacts using only their observations.
function selectContact(o, m, allies, gun) {
  const s = o.self
  let best = Infinity, target = null, clear = false
  for (const e of o.enemies) {
    if (e.phased && LEVEL >= 3) continue
    const d = gap(s, e)
    const open = shotClear(o, s, e)
    let score = d + (open ? 0 : 440) + (d > reach[gun] ? 180 : 0)
    if (LEVEL >= 4) {
      let lines = open && d < reach[gun] && (LEVEL !== 6 || (!s.phased && !s.heal)) ? 1 : 0
      let sum = d
      let rescue = 0
      for (const friend of allies) {
        const r = gap(friend, e)
        sum += r
        if (r < reach[friend.activeWeapon] && (LEVEL !== 6 || (!friend.phased && !friend.heal)) &&
            shotClear(o, friend, e)) lines++
        // 优先截住正在瞄准残血或治疗队友的近敌。
        if (LEVEL === 6 && !friend.phased && (friend.heal || friend.hp + friend.shield < 85) &&
            r < Math.min(500, reach[e.activeWeapon]) && Math.abs(wrap(bearing(e,friend) - e.angle)) < 0.3 &&
            shotClear(o,e,friend)) rescue = 210
      }
      score = sum / (allies.length + 1) - lines * 220
      if (LEVEL === 6) score -= rescue + (lines >= 2 ? 130 : 0)
      if (!open || d > reach[gun]) score += LEVEL === 4 ? 320 : 550
      if (e.state === 'heal') score -= 90
      if (e.gunShieldActive && LEVEL >= 5) score += 45
      if (LEVEL === 5 && gun === 'peacekeeper' && open) {
        // 大师优先打近身目标，避免为追随队友的远处枪线而错过齐射。
        if (d < 145) score -= 320
        score += d * 1.25
      } else if (LEVEL === 6 && open && d < 135) score -= 90
    }
    if (m.mark === e.index) score -= LEVEL >= 5 ? 95 : 35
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

function combatAngle(o, m, target, allies, slot, gun, clear) {
  const s = o.self, r = o.ring, d = gap(s, target)
  const dir = bearing(s, target)
  const wide = LEVEL >= 5
  const exposed = s.heal || s.ampChannel || s.phased || (s.reloadTicks > 6 && d < 430)
  const weak = s.hp + s.shield < 58
  const close = wide && gun === 'peacekeeper'
  const pincer = LEVEL === 5 && close
  const cycling = close && s.fireCd > 17 && d < 270 && clear && !exposed
  // Use a nearby wall to break sight during reload or recovery.
  if (LEVEL >= 4 && (exposed || (weak && allies.length) || cycling)) {
    if (!m.cover || o.tick >= m.cover.until) {
      let cost = Infinity
      const until = o.tick + (cycling ? Math.min(12, s.fireCd - 15) : 12)
      m.cover = {until}
      for (const angle of [dir+2,dir-2,dir+1.35,dir-1.35,dir+2.7,dir-2.7]) {
        for (const length of cycling ? [52,90] : [82,162]) {
          const p = {x:s.x + Math.cos(angle)*length, y:s.y + Math.sin(angle)*length}
          if (gap(p, r) >= r.radius || !pathClear(o,s,p) || shotClear(o,target,p)) continue
          const value = length + gap(p,r)*0.25
          if (value < cost) { cost=value; m.cover = {...p,until} }
        }
      }
    }
    if (m.cover.x && gap(s, m.cover) > 15) return bearing(s,m.cover)
    if (exposed && clear && d < 280) return dir + Math.PI
  }
  const squad = LEVEL === 6 && allies.length ? squadSupport(o,target,allies) : null
  if (squad?.partner) {
    const a = squad.partner, dist = gap(s,a)
    // 被交叉火力孤立时退回同伴射程。隔墙无法输出时，借正在射击的队友一侧重新探头。
    const isolated = squad.incoming > squad.helpers + 1 || (!squad.helpers && squad.incoming && (weak || exposed))
    const rejoin = !clear && squad.helpers && dist < d && dist > 135
    if ((isolated && dist > 185 && gap(a,target) > d) || rejoin) {
      const ray = bearing(a,target)
      const side = (s.y-a.y)*Math.cos(ray) > (s.x-a.x)*Math.sin(ray) ? 1 : -1
      const p = {x:a.x - side*74*Math.sin(ray), y:a.y + side*74*Math.cos(ray)}
      if (gap(p,r) < r.radius && pathClear(o,a,p)) return navAngle(o,m,p.x,p.y)
    }
  }
  if (!clear || d > reach[gun]*0.94) {
    const flank = wide && allies.length && d < 720 ? (slot - 1) * 112 : 0
    return navAngle(o, m, target.x - Math.sin(dir)*flank, target.y + Math.cos(dir)*flank)
  }
  const stride = [0, 38, 34, 29, 24, 14, 11][LEVEL]
  let side = Math.floor((o.tick + slot*7) / stride) % 2 ? 1 : -1
  let desired = spacing[gun]
  if (LEVEL === 1) return dir + side * 0.65
  if (wide) {
    const advantage = squad ? squad.helpers > 0 && squad.helpers >= squad.incoming :
      allies.length + 1 > o.enemies.length
    if (advantage && !weak && LEVEL !== 6) desired *= 0.64
    if (squad && !squad.helpers && squad.incoming && !weak) desired *= 1.35
    if (weak || (LEVEL === 6 && allies.length + 1 < o.enemies.length)) desired *= 1.35
    // 两枪间隔约 40 步。刚开火时侧退，让队友接枪；余下十几步重新贴近。
    if (close && !exposed) {
      const retreat = clamp((s.fireCd - 13) / 16, 0, 1)
      if (pincer) {
        desired = (weak ? 82 : 65) + retreat * (allies.length ? 98 : 82)
        // 大师在下一枪就绪前切向对手朝向的另一侧，前方受阻时继续用常规走位。
        if (s.fireCd <= 10 && d > 140) {
          const sideAngle = clamp(wrap(target.angle - dir - Math.PI), -0.45, 0.45)
          const rush = dir - sideAngle * 0.56
          if (pathClear(o,s,{x:s.x+Math.cos(rush)*80, y:s.y+Math.sin(rush)*80})) return rush
        }
      } else {
        desired = (weak ? 86 : 61) + retreat * (allies.length ? 140 : 105)
      }
    }
    // Separate overlapping friendly firing lanes.
    for (const ally of allies) {
      if (gap(s,ally) > 102) continue
      const cross = (ally.y-s.y)*Math.cos(dir) - (ally.x-s.x)*Math.sin(dir)
      side = cross > 0 ? -1 : 1
      break
    }
  }
  const forward = clamp((d-desired)/(pincer ? 72 : 145),-0.72,1)
  const angle = dir + side * Math.acos(forward)
  if (LEVEL >= 4) {
    const p = {x:s.x+Math.cos(angle)*66, y:s.y+Math.sin(angle)*66}
    if (gap(p,r)>r.radius || !pathClear(o,s,p)) {
      const reverse = dir - side * Math.acos(forward)
      const q = { x:s.x+Math.cos(reverse)*66, y:s.y+Math.sin(reverse)*66 }
      if (gap(q,r)<r.radius && pathClear(o,s,q)) return reverse
      return navAngle(o,m,target.x,target.y)
    }
  }
  return angle
}

export function decide(obs, mem) {
  const s = obs.self, r = obs.ring, gun = s.weapons[s.activeSlot].id
  const slot = s.index % 3
  const allies = obs.allies.filter(t=>t.alive)
  const { target, clear } = selectContact(obs, mem, allies, gun)
  const margin = Math.min(r.radius*0.55, [0,15,28,65,105,135,165][LEVEL])
  const advance = gap(s,r) > r.radius - margin
  const tucked = LEVEL >= 5 && gun === 'peacekeeper' && !advance && !clear && s.fireCd > 15 &&
    mem.cover?.x && mem.cover.until > obs.tick && !s.phased && !s.reloadTicks
  let moveAngle = tucked ? bearing(s,mem.last) : target && !advance ? combatAngle(obs,mem,target,allies,slot,gun,clear)
    : travel(obs,mem,allies,slot,advance)
  const pincer = LEVEL === 5 && gun === 'peacekeeper'
  const pressing = pincer && s.fireCd <= 10 && !s.reloadTicks
  if (!pressing && (LEVEL === 6 || (LEVEL === 5 && (s.reloadTicks || s.hp < 80))) && target && !advance) {
    moveAngle = dodge(obs,mem,target,moveAngle,gun)
  }
  const firingLine = !!target && clear && gap(s,target) <= reach[gun]+24
  const action = aimShot(obs,mem,target,firingLine,moveAngle)
  if (LEVEL >= 5 && gun === 'peacekeeper' && action.fire) {
    // 未收束时外侧弹丸偏离约 11.5°，冲刺刚进射程就开枪会浪费一次齐射。
    // 用延迟和弹速估算命中距离。敌人退离时提前开枪，避免白白失去窗口。
    const d = gap(s,target)
    const radial = ((target.x-s.x)*target.vx + (target.y-s.y)*target.vy) / d
    const impact = d + radial * ((obs.tick-obs.observedTick)/30 + (d-23)/820) / (1-radial/820)
    const limit = (pincer ? 114 : 143) + 235 * s.choke ** 2 + (radial > 70 ? 70 : 0)
    if (d > (pincer ? 106 : 128) && impact > limit && s.hp+s.shield > 42) action.fire = false
  }
  const cap = action.fire || s.recoilResetTicks < 4 ? 4.8 : 6.2
  const next = s.angle + (s.angularVelocity + clamp(action.turn * cap - s.angularVelocity,-1.6,1.6))/30
  const delta = moveAngle - next
  const speed = tucked ? 0 : LEVEL === 6 && mem.rallyTick === obs.tick ? 0.18 :
    target && !advance ? [0,0.60,0.71,0.87,1,1,1][LEVEL] : 1
  action.forward = Math.cos(delta)*speed
  action.strafe = Math.sin(delta)*speed
  if (LEVEL >= 5 && !s.heal && !s.ampChannel && !s.phased) {
    if (s.state === 'slide' && s.heroId !== 'ash') {
      action.slide = true
      if (s.speed > 355) action.jump = true
    } else if (s.speed >= 255 && !s.slideCd && !s.airTicks && action.forward > 0.86 && (!target || gap(s,target)>385)) {
      action.slide = true
    }
  }
  useSkills(obs, mem, target, firingLine, action)
  return action
}

// Segment against a rectangle, optionally swept by a circular hull.
function navHit(ax, ay, bx, by, r, radius = 0) {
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
    const left = Math.ceil((r.x - 28 + 20) / 40), right = Math.floor((r.x + r.w + 28 + 20) / 40);
    for (let y = Math.ceil((r.y - 28 + 20) / 40); y <= (r.y + r.h + 28 + 20) / 40; y++) {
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
  if (id === 'flatline') return [0, -0.6, -1.4, -2, -1.2, 0.4, 1.8, 2.4, 1.6, 0.2,
    -1.2, -2.2, -1.5, -0.2, 1.2, 2, 1.4, 0, -1, -1.6][step % 20]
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

function aimShot(obs, mem, target, targetClear, moveAngle) {
  const s = obs.self
  let rate
  let fire = false
  if (!target) {
    mem.aimIndex = -1
    rate = shotTurnRate(wrap(moveAngle - s.angle))
  } else {
    if (mem.aimIndex !== target.index) {
      mem.aimIndex = target.index
      mem.aimSince = obs.tick
      mem.aimVx = target.vx
      mem.aimVy = target.vy
    }
    const age = obs.tick - mem.aimSince
    const weapon = s.weapons[s.activeSlot]
    const id = weapon.id
    const sniper = id === 'sentinel'
    const shotgun = id === 'peacekeeper'
    const lmg = id === 'devotion'
    const speed = sniper ? 2200 : shotgun ? 820 : lmg ? 1350 : id === 'r99' ? 960 : 1120
    const range = sniper ? 1600 : shotgun ? 460 : lmg ? 920 : id === 'r99' ? 640 : 980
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

    // 用开火时的角速度上限预演本步转向，慢射武器等准星进入车身再扣扳机。
    const diff = wrap(angle - s.angle)
    rate = shotTurnRate(diff)
    const next = s.angularVelocity + clamp(clamp(rate, -4.8, 4.8) - s.angularVelocity, -1.6, 1.6)
    const tolerance = [0.155, 0.085, 0.046, 0.022, 0.007, 0][rank] + (sniper ? 0.48 : 0.75) * target.radius / d
    const ready = s.fireCdSec <= 1 / 30 + 1e-6
    fire = targetClear && !target.phased && d <= range + muzzle + target.radius &&
      age >= [15, 11, 8, 5, 2, 0][rank] && Math.abs(diff - next / 30) <= tolerance &&
      !s.heal && !s.ampChannel && !s.phased && s.reloadTicks <= 1 && s.swapTicks <= 1 &&
      s.tactical.phase !== 'windup' && !(s.heroId === 'wraith' && s.tactical.phase === 'recovery')
    if (sniper || shotgun) {
      fire = fire && ready
      if (shotgun && LEVEL >= 4 && d > 200 && s.state === 'walk' && s.choke < 0.9) fire = false
    } else if (lmg) {
      if (LEVEL >= 4 && !ready && d > 285 && s.spin > 0.68 && s.bloomDeg > 1.2) fire = false
    } else {
      // 在两发之间松开扳机可恢复散布，仍按浮点射击间隔打出下一发。
      if (!ready && (LEVEL >= 5 || (LEVEL >= 3 && s.bloomDeg > (LEVEL === 3 ? 2.5 : 1.3)))) fire = false
      if (LEVEL >= 5 && id === 'r99' && d > 325 && s.bloomDeg > 1.2) fire = false
    }
  }

  const recent = (s.recoilStep > 0 || s.fireCdSec > 0) &&
    s.recoilResetTicks < Math.min(8, Math.round(1800 / s.currentRpm) + 2)
  const turn = clamp(rate / (fire || recent ? 4.8 : 6.2), -1, 1)
  return { turn, fire }
}

function useSkills(obs, mem, target, targetClear, action) {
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
      const rate = s.angularVelocity + clamp(action.turn * (action.fire ? 4.8 : 6.2) - s.angularVelocity, -1.6, 1.6)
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
    return
  }

  // 强化掩体宽 74，枪口前伸 23。站在能穿墙增伤的位置，敌人绕过侧面时放弃。
  if (team && (expert || action.fire) && targetClear && facing && dist > 130 && safeEdge && !s.reloadTicks && !s.heal) {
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
    action.chargeWeapon = true
    return
  }
  if (s.reloadTicks) {
    if (expert && protectedByDome && safeEdge && s.reloadTicks > 6) {
      action.forward = action.strafe = 0
      action.slide = action.jump = action.dash = false
    }
    return
  }

  // 平行、R-99 保留最后一发可缩短约一半换弹时间。慢换弹武器优先保证下一轮输出。
  const quick = gun.id === 'flatline' || gun.id === 'r99'
  const refill = expert ? (quick ? 0.75 : 0.50) : team ? 0.7 : LEVEL * 0.15
  if (gun.ammo < gun.magSize && (!gun.ammo ||
      (rest && gun.ammo <= gun.magSize * refill && !(expert && shelter && missing >= 25 && supplies.cell)) ||
      (team && gun.ammo === 1 && quick && (!targetClear || dist > (elite ? 125 : expert ? 185 : 290))))) {
    action.reload = true
    action.fire = false
    return
  }
  if (!obs.flags.healing || !(rest || shelter)) return
  if (life === s.maxHp + s.maxShield || (LEVEL <= 2 && life > (LEVEL === 1 ? 55 : 94))) return
  if (exposed && !shelter) return
  if (team && !shelter && life >= 100 && obs.allies.some(a => a.alive && a.heal && a.hp + a.shield < life)) return
  const closing = expert && ring.state === 'shrink' ? (ring.radius - ring.targetRadius) / ring.ticksLeft : 0
  if (supplies.battery && missing >= (expert ? 49 : 63) && !shelter && edge > closing * 150) action.heal = 'battery'
  else if (supplies.cell && missing >= (elite ? 16 : team ? 21 : 25) && edge > closing * 90) action.heal = 'cell'
  else if (supplies.medkit && s.hp < (expert ? 70 : 50) && !shelter && edge > Math.max(200, closing * 240)) action.heal = 'medkit'
  if (action.heal) action.fire = false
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
    const damage = b.weaponId === 'sentinel' ? 70 : b.weaponId === 'flatline' ? 20 :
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
  if (!source && !shots.length) return moveAngle
  const axis = bearing(s, source || target)
  const push = gun === 'peacekeeper' && gap(s, target) > 165
  const spread = Math.acos(clamp(Math.cos(moveAngle - axis), -0.43, push ? 0.85 : 0.55))
  const side = Math.floor((o.tick + (s.index % 3) * 7) / (LEVEL === 6 ? 11 : 14)) % 2 ? 1 : -1
  const speed = (s.reloadTicks > 6 || (s.fireCd > 6 && s.recoilResetTicks >= 8) ? 173 :
    gun === 'r99' ? 130 : gun === 'peacekeeper' ? 156 : gun === 'devotion' ? 71 :
    gun === 'sentinel' ? 61 : 87) * (s.doubleTimeTicks ? 1.28 : 1)
  let best = Infinity, angle = moveAngle
  for (const a of [moveAngle, axis + side * spread, axis - side * spread, axis + Math.PI/2, axis - Math.PI/2]) {
    const ux = Math.cos(a), uy = Math.sin(a)
    const p = {x: s.x + ux * 52, y: s.y + uy * 52, team: s.team}
    if (gap(p, o.ring) > o.ring.radius || !pathClear(o, s, p)) continue
    let cost = (push ? 5 : 2.5) * (1 - Math.cos(a - moveAngle))
    if (source) {
      cost += 6 * Math.max(0, (push ? 0.5 : 0.8) - Math.abs(Math.sin(a - axis)))
      if (source !== target && !shotClear(o, source, p)) cost -= 3
    }
    if (!s.reloadTicks && !shotClear(o, p, target)) cost += 4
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
