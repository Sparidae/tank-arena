export { contact, rectangle, surface, buildSurfaceGrid, nearbySurfaces, hitsLine, move }

export const rules = {
  cell: 120, radius: 19, muzzle: 30, speed: 126, reverse: 88, turnRate: 3.6,
  shotSpeed: 310, shotRadius: 5, ammo: 10, cooldown: 0.15, lifetime: 10, duration: 60, hz: 20
}

// Segments are in grid coordinates. A half turn exchanges the two starting positions.
const layouts = [
  { name: '林地哨站', cols: 13, rows: 7, segments: [
    [0,2,1,2], [2,0,2,1], [2,1,4,1], [3,2,3,4], [1,4,3,4],
    [2,5,2,6], [2,5,4,5], [4,5,4,7], [5,0,5,2], [5,2,7,2],
    [5,3,5,4], [5,4,6,4], [7,0,7,1], [0,6,1,6]
  ] },
  { name: '赤砂峡谷', cols: 10, rows: 6, segments: [
    [0,1,1,0], [0,5,1,6], [0,3,.75,3],
    [2,0,3.5,1.5], [3.5,1.5,4.75,1.5],
    [2.25,2.5,3.25,3.25], [2,4.5,3.25,3.25],
    [5.5,0,5.5,1], [4.5,2.5,5.5,3.5]
  ] },
  { name: '深港船坞', cols: 17, rows: 9, segments: [
    [0,1.5,1.5,0], [0,7.5,1.5,9], [0,4.5,.75,4.5],
    [2.5,1,2.5,2.5], [2.5,2.5,4.5,3.5], [4.5,3.5,5.5,3.5],
    [4,0,4,1.5], [4,1.5,6,1.5], [6,1.5,7,2.5],
    [2.5,5.5,3.5,4.5], [2.5,5.5,2.5,7], [2.5,7,4.5,7],
    [4.5,7,5.5,6], [5.5,6,5.5,5], [6.5,9,6.5,8],
    [7,4,8,3], [7,4,7,5], [7,5,8,6],
    [8.5,0,8.5,1.5]
  ] }
]
export const maps = layouts.map(layout => layout.name)
export const sizes = layouts.map(({cols,rows}) => ({width:cols*rules.cell,height:rows*rules.cell}))
export const density = { easy: 0.06, standard: 0.105, complex: 0.15 }

export function randomInt(seed) {
  return n => {
    seed = (1664525*seed+1013904223)>>>0
    return Math.floor(n*seed/4294967296)
  }
}

// Clockwise in screen space. Cache bounds and outward unit normals once per round.
function surface(points) {
  const xs = points.map(p=>p.x), ys = points.map(p=>p.y)
  const edges = points.map(({x,y},i) => {
    const p=points[(i+1)%points.length], dx=p.x-x, dy=p.y-y
    const length=Math.hypot(dx,dy)
    return {x,y,nx:dy/length,ny:-dx/length,length}
  })
  return {left:Math.min(...xs),right:Math.max(...xs),top:Math.min(...ys),bottom:Math.max(...ys),edges}
}

function rectangle({x,y,w,h,angle}) {
  const c=Math.cos(angle), s=Math.sin(angle)
  return surface([[-1,-1],[1,-1],[1,1],[-1,1]].map(([i,j])=>({
    x:x+w/2+(i*w*c-j*h*s)/2, y:y+h/2+(i*w*s+j*h*c)/2
  })))
}

function segWall(x1, y1, x2, y2) {
  let dx=x2-x1, dy=y2-y1
  if (Math.abs(dx)<1e-6) return { x: x1-8, y: Math.min(y1,y2)-8, w: 16, h: Math.abs(dy)+16, angle: 0 }
  if (Math.abs(dy)<1e-6) return { x: Math.min(x1,x2)-8, y: y1-8, w: Math.abs(dx)+16, h: 16, angle: 0 }
  if (dx<0) { dx=-dx; dy=-dy }
  const w=Math.hypot(dx,dy)+16
  return { x: (x1+x2-w)/2, y: (y1+y2-16)/2, w, h: 16, angle: Math.atan2(dy,dx) }
}

function hitsLine(ax, ay, bx, by, shape) {
  let lo=0, hi=1
  const dx=bx-ax, dy=by-ay
  for (const e of shape.edges) {
    const num=(ax-e.x)*e.nx+(ay-e.y)*e.ny, den=dx*e.nx+dy*e.ny
    if (Math.abs(den)<1e-9) { if (num>0) return false }
    else if (den>0) hi=Math.min(hi,-num/den)
    else lo=Math.max(lo,-num/den)
    if (lo>hi) return false
  }
  return true
}

function fillMap(rand, width, height, tanks, walls, polygons, surfaces, complexity) {
  const unit=()=>rand(2**32)/2**32
  const gap=92, spawnClear=112, step=20, navR=30
  const seg=40
  const gw=Math.floor(width/step), gh=Math.floor(height/step)
  const blocked=new Uint8Array(gw*gh), seen=new Uint16Array(gw*gh), queue=new Int32Array(gw*gh)
  let freeCount=0, stamp=0
  for (let gy=0; gy<gh; gy++) {
    const cy=(gy+0.5)*step
    for (let gx=0; gx<gw; gx++) {
      const cx=(gx+0.5)*step
      if (cx<8+navR || cx>width-8-navR || cy<8+navR || cy>height-8-navR) blocked[gy*gw+gx]=1
      else freeCount++
    }
  }
  const spawns=tanks.map(t=>Math.floor(t.y/step)*gw+Math.floor(t.x/step))
  function separated(a,b) {
    return a.edges.some(e=>b.edges.every(p=>(p.x-e.x)*e.nx+(p.y-e.y)*e.ny>=gap))
  }
  function overlaps(a,b) {
    return a.left<b.right+gap && a.right>b.left-gap && a.top<b.bottom+gap && a.bottom>b.top-gap
      && !separated(a,b) && !separated(b,a)
  }
  const zones=Array.from({length:9},(_,id)=>({id,count:0}))
  const pickAngle=()=>{
    const r=unit()
    if (r<0.45) return rand(2)*Math.PI/2
    if (r<0.70) return (rand(2) ? 1 : -1)*Math.PI/4
    return (unit()-0.5)*Math.PI
  }
  const toWall=(w,skip=0)=>({wall:w,shape:rectangle(w),skip})

  function tryPlace(items, blockPair=null) {
    if (blockPair && !items.some(it=>hitsLine(blockPair[0].x,blockPair[0].y,blockPair[1].x,blockPair[1].y,it.shape))) return false
    for (let i=0; i<items.length; i++) {
      const {shape,skip}=items[i]
      if (shape.left<-9 || shape.top<-9 || shape.right>width+9 || shape.bottom>height+9) return false
      if (tanks.some(t=>contact(t.x,t.y,spawnClear,shape))) return false
      for (let j=0; j<surfaces.length; j++) {
        if (j<4 && (skip&(1<<j))) continue
        if (overlaps(shape,surfaces[j])) return false
      }
      for (let j=i+2; j<items.length; j++) if (overlaps(shape,items[j].shape)) return false
    }
    const added=[]
    for (const {shape} of items) {
      const x0=Math.max(0,Math.floor((shape.left-navR)/step))
      const x1=Math.min(gw-1,Math.floor((shape.right+navR)/step))
      const y0=Math.max(0,Math.floor((shape.top-navR)/step))
      const y1=Math.min(gh-1,Math.floor((shape.bottom+navR)/step))
      for (let gy=y0; gy<=y1; gy++) {
        const cy=(gy+0.5)*step
        for (let gx=x0; gx<=x1; gx++) {
          const idx=gy*gw+gx
          if (blocked[idx] || !contact((gx+0.5)*step,cy,navR,shape)) continue
          blocked[idx]=1
          added.push(idx)
        }
      }
    }
    let ok=spawns.every(s=>!blocked[s])
    if (ok) {
      stamp++
      let head=0, tail=0
      seen[spawns[0]]=stamp
      queue[tail++]=spawns[0]
      while (head<tail) {
        const cur=queue[head++], gx=cur%gw
        if (gx>0) { const n=cur-1; if (!blocked[n] && seen[n]!==stamp) { seen[n]=stamp; queue[tail++]=n } }
        if (gx+1<gw) { const n=cur+1; if (!blocked[n] && seen[n]!==stamp) { seen[n]=stamp; queue[tail++]=n } }
        if (cur>=gw) { const n=cur-gw; if (!blocked[n] && seen[n]!==stamp) { seen[n]=stamp; queue[tail++]=n } }
        if (cur+gw<gw*gh) { const n=cur+gw; if (!blocked[n] && seen[n]!==stamp) { seen[n]=stamp; queue[tail++]=n } }
      }
      ok=tail===freeCount-added.length && spawns.every(s=>seen[s]===stamp)
    }
    if (!ok) {
      for (const idx of added) blocked[idx]=0
      return false
    }
    freeCount-=added.length
    let sx=0, sy=0
    for (const it of items) {
      if (it.points) polygons.push(it.points)
      else walls.push(it.wall)
      surfaces.push(it.shape)
      sx+=(it.shape.left+it.shape.right)/2
      sy+=(it.shape.top+it.shape.bottom)/2
    }
    const zx=Math.min(2,Math.max(0,Math.floor(sx/items.length*3/width)))
    const zy=Math.min(2,Math.max(0,Math.floor(sy/items.length*3/height)))
    zones[zx+3*zy].count++
    return true
  }

  function makePoly(x, y, compact=false) {
    const n=4+rand(4), angle=pickAngle(), regular=unit()<0.35
    const rx=compact ? 48+rand(14) : 50+rand(22)
    const area2=compact ? 14000+rand(3500) : 15500+rand(7000)
    const ry=Math.min(compact ? 66 : 76,Math.max(42,area2/(n*rx*Math.sin(2*Math.PI/n))))
    const c=Math.cos(angle), s=Math.sin(angle)
    const points=Array.from({length:n},(_,j)=>{
      const a=2*Math.PI*(j+(regular ? 0.5 : unit()*0.32))/n
      const u=rx*Math.cos(a), v=ry*Math.sin(a)
      return {x:x+u*c-v*s,y:y+u*s+v*c}
    })
    return [{points,shape:surface(points),skip:0}]
  }

  function makeComposite(cx, cy, anchorMid=false) {
    const kind=rand(4), a0=pickAngle(), sign=rand(2) ? 1 : -1
    let angles, lens
    if (kind===0) {
      angles=[a0,a0+sign*Math.PI/2]
      lens=[(3+rand(3))*seg,(3+rand(2))*seg]
    } else if (kind===1) {
      const turn=(rand(2) ? 98+unit()*17 : 45+unit()*15)*Math.PI/180
      angles=[a0,a0+sign*turn]
      lens=[(3+rand(2))*seg,(3+rand(2))*seg]
    } else if (kind===2) {
      const r=unit(), turn=r<0.45 ? Math.PI/2 : r<0.75 ? Math.PI/4 : (50+unit()*45)*Math.PI/180
      angles=[a0,a0+sign*turn,a0]
      lens=[(2+rand(2))*seg,(3+rand(2))*seg,(2+rand(2))*seg]
    } else {
      const turn=rand(2) ? Math.PI/2 : Math.PI/4
      angles=[a0,a0+sign*turn,a0+2*sign*turn]
      lens=[(2+rand(2))*seg,(3+rand(2))*seg,(2+rand(2))*seg]
    }
    const pts=[{x:0,y:0}]
    for (let i=0; i<lens.length; i++) {
      const p=pts[i]
      pts.push({x:p.x+Math.cos(angles[i])*lens[i],y:p.y+Math.sin(angles[i])*lens[i]})
    }
    const ref=anchorMid ? pts[1] : {
      x:pts.reduce((s,p)=>s+p.x,0)/pts.length, y:pts.reduce((s,p)=>s+p.y,0)/pts.length
    }
    const dx=cx-ref.x, dy=cy-ref.y
    return lens.map((_,i)=>toWall(segWall(pts[i].x+dx,pts[i].y+dy,pts[i+1].x+dx,pts[i+1].y+dy)))
  }

  function makeStick(cx, cy, len, forcedAngle) {
    const a=forcedAngle ?? pickAngle()
    const dx=Math.cos(a)*len/2, dy=Math.sin(a)*len/2
    return [toWall(segWall(cx-dx,cy-dy,cx+dx,cy+dy))]
  }

  function makeChamfer(corner) {
    const a=120+rand(4)*20, b=unit()<0.7 ? a : 120+rand(4)*20
    const m=6
    const [points,skip]=[
      [[{x:m,y:m},{x:m+a,y:m},{x:m,y:m+b}],1|4],
      [[{x:width-m-a,y:m},{x:width-m,y:m},{x:width-m,y:m+b}],1|8],
      [[{x:width-m,y:height-m-b},{x:width-m,y:height-m},{x:width-m-a,y:height-m}],2|8],
      [[{x:m,y:height-m-b},{x:m+a,y:height-m},{x:m,y:height-m}],2|4]
    ][corner]
    return [{points,shape:surface(points),skip}]
  }

  function makeSpur(border) {
    const angled=unit()<0.4, hook=unit()<0.35
    const tilt=angled ? (rand(2) ? 1 : -1)*(15+unit()*10)*Math.PI/180 : 0
    const inset=angled ? 3 : 0, len1=(hook ? 4+rand(2) : 3+rand(3))*seg, margin=gap+48
    let x0, y0, base
    if (border===0) { x0=margin+unit()*(width-2*margin); y0=inset; base=Math.PI/2 }
    else if (border===1) { x0=margin+unit()*(width-2*margin); y0=height-inset; base=-Math.PI/2 }
    else if (border===2) { x0=inset; y0=margin+unit()*(height-2*margin); base=0 }
    else { x0=width-inset; y0=margin+unit()*(height-2*margin); base=Math.PI }
    const a1=base+tilt, x1=x0+Math.cos(a1)*len1, y1=y0+Math.sin(a1)*len1
    const items=[toWall(segWall(x0,y0,x1,y1),1<<border)]
    if (hook) {
      const a2=a1+(rand(2) ? 1 : -1)*(unit()<0.7 ? Math.PI/2 : Math.PI/4), len2=(2+rand(2))*seg
      items.push(toWall(segWall(x1,y1,x1+Math.cos(a2)*len2,y1+Math.sin(a2)*len2)))
    }
    return items
  }

  const total=Math.round(width*height*density[complexity]/rules.cell**2)
  const placed={composites:0,polys:0,sticks:0}
  // Interrupt direct spawn-to-spawn shot lines first.
  const losPairs=[]
  if (tanks.length>2) {
    for (let i=0; i<tanks.length; i++) for (let j=i+1; j<tanks.length; j++) losPairs.push([i,j])
    losPairs.sort(([a,b],[c,d])=>
      ((tanks[a].x-tanks[b].x)**2+(tanks[a].y-tanks[b].y)**2)-((tanks[c].x-tanks[d].x)**2+(tanks[c].y-tanks[d].y)**2))
  } else losPairs.push([0,1])
  for (const [ia,ib] of losPairs) {
    const ta=tanks[ia], tb=tanks[ib]
    if (tanks.length>2 && surfaces.slice(4).some(s=>hitsLine(ta.x,ta.y,tb.x,tb.y,s))) continue
    for (let att=0; att<100; att++) {
      const wide=tanks.length>2 && att>=50
      const f=wide ? 0.22+unit()*0.56 : 0.36+unit()*0.28
      const x=ta.x+(tb.x-ta.x)*f, y=ta.y+(tb.y-ta.y)*f
      const r=att>=50 ? (tanks.length>2 && att>=75 ? 1 : 0) : unit()
      let items, kind
      if (r<0.35) { items=makePoly(x,y,att>=50); kind='polys' }
      else if (r<0.72) { items=makeComposite(x,y,true); kind='composites' }
      else {
        const perp=Math.atan2(tb.y-ta.y,tb.x-ta.x)+Math.PI/2+(unit()-0.5)*0.9
        items=makeStick(x,y,(wide ? 3+rand(2) : 4+rand(3))*seg,perp)
        kind='sticks'
      }
      if (tryPlace(items,[ta,tb])) { placed[kind]++; break }
    }
  }

  const nChamfers=Math.min(4,Math.max(1,Math.round(total*0.14)))
  const nSpurs=Math.max(1,Math.round(total*0.20))
  const nComposites=Math.max(0,Math.max(1,Math.round(total*0.22))-placed.composites)
  const nPolys=Math.max(0,Math.max(1,Math.round(total*0.16))-placed.polys)
  const used=placed.composites+placed.polys+placed.sticks
  const nSticks=Math.max(1-placed.sticks,total-used-nChamfers-nSpurs-nComposites-nPolys)

  const corners=[0,1,2,3]
  for (let i=corners.length-1; i>0; i--) { const j=rand(i+1); [corners[i],corners[j]]=[corners[j],corners[i]] }
  for (let i=0; i<nChamfers; i++) tryPlace(makeChamfer(corners[i]))

  const borderUse=[0,0,0,0]
  for (let i=0; i<nSpurs; i++) {
    for (let att=0; att<60; att++) {
      const minB=Math.min(...borderUse)
      const bPool=[0,1,2,3].filter(b=>att>=25 || borderUse[b]===minB)
      const b=bPool[rand(bPool.length)]
      if (tryPlace(makeSpur(b))) { borderUse[b]++; break }
    }
  }

  function placeInterior(build) {
    const least=Math.min(...zones.map(z=>z.count))
    const sparse=zones.filter(z=>z.count===least)
    for (let att=0; att<90; att++) {
      const pool=att<35 ? sparse : zones
      const {id}=pool[rand(pool.length)]
      const x=(id%3+unit())*width/3, y=(Math.floor(id/3)+unit())*height/3
      if (tryPlace(build(x,y))) return
    }
  }
  for (let i=0; i<nComposites; i++) placeInterior((x,y)=>makeComposite(x,y))
  for (let i=0; i<nPolys; i++) placeInterior((x,y)=>makePoly(x,y))
  for (let i=0; i<nSticks; i++) {
    const len=(nSticks<=1 ? 4 : Math.round(6-3*i/(nSticks-1)))*seg
    placeInterior((x,y)=>makeStick(x,y,Math.max(3*seg,len)))
  }
}

const templateCache = new Map()
const TEMPLATE_CACHE_MAX = typeof window !== 'undefined' ? 16 : 512

function buildSurfaceGrid(surfaces, width, height) {
  const cell = rules.cell
  const cols = Math.ceil(width / cell)
  const rows = Math.ceil(height / cell)
  const cells = Array.from({ length: cols * rows }, () => [])
  // Pad by 40 (> max tank radius 19 + max single-substep push 19) so any surface
  // contacted before or after a substep wall-push stays in the same cell, in exact
  // ascending surface index order for bit-for-bit physics parity.
  const pad = 40
  for (let i = 0; i < surfaces.length; i++) {
    const s = surfaces[i]
    const gx0 = Math.max(0, Math.floor((s.left - pad) / cell))
    const gx1 = Math.min(cols - 1, Math.floor((s.right + pad) / cell))
    const gy0 = Math.max(0, Math.floor((s.top - pad) / cell))
    const gy1 = Math.min(rows - 1, Math.floor((s.bottom + pad) / cell))
    for (let gy = gy0; gy <= gy1; gy++) {
      const rowOff = gy * cols
      for (let gx = gx0; gx <= gx1; gx++) {
        cells[rowOff + gx].push(s)
      }
    }
  }
  for (let i = 0; i < cells.length; i++) Object.freeze(cells[i])
  return Object.freeze({ cols, rows, cell, width, height, cells: Object.freeze(cells) })
}

function deepFreezeTemplate(tpl) {
  Object.freeze(tpl.rules)
  for (const w of tpl.walls) Object.freeze(w)
  Object.freeze(tpl.walls)
  for (const pts of tpl.polygons) {
    for (const p of pts) Object.freeze(p)
    Object.freeze(pts)
  }
  Object.freeze(tpl.polygons)
  for (const s of tpl.surfaces) {
    for (const e of s.edges) Object.freeze(e)
    Object.freeze(s.edges)
    Object.freeze(s)
  }
  Object.freeze(tpl.surfaces)
  for (const t of tpl.tanks) Object.freeze(t)
  Object.freeze(tpl.tanks)
  return Object.freeze(tpl)
}

export function createRound(map, round = 1, seed, complexity = 'standard', options) {
  const { cell, ammo } = rules
  const brawl = !!options?.brawl
  const random = map==='random' || brawl
  if (random) {
    seed ??= Math.floor(Math.random()*4294967296)
    if (map==='random') map = seed%maps.length
  }
  const count = brawl ? Math.min(4, Math.max(2, Number.isInteger(options.players) ? options.players : 4)) : 2
  const teamSize = brawl && Number.isInteger(options?.teamSize) && options.teamSize > 1 ? Math.min(2, options.teamSize) : 1
  const cacheKey = random
    ? `R:${brawl ? 1 : 0}:${count}${teamSize > 1 ? `x${teamSize}` : ''}:${seed}:${complexity}`
    : `F:${map}:${(round-1)%5}`
  let tpl = templateCache.get(cacheKey)
  if (tpl) {
    templateCache.delete(cacheKey)
    templateCache.set(cacheKey, tpl)
  } else {
    const rand = randomInt(seed)
    const rows = random ? 10+rand(3) : layouts[map].rows
    const cols = random ? rows*2-3 : layouts[map].cols
    const width=cols*cell, height=rows*cell
    const walls = []
    function wall(x, y, u, v) {
      const dx = (u-x)*cell, dy = (v-y)*cell
      const angle = dx && dy ? Math.atan2(dy,dx) : 0
      const w = (angle ? Math.hypot(dx,dy) : Math.abs(dx))+16
      const h = (angle ? 0 : Math.abs(dy))+16
      // x,y describe the rectangle before rotation about its center.
      walls.push({ x: ((x+u)*cell-w)/2, y: ((y+v)*cell-h)/2, w, h, angle })
    }
    wall(0,0,cols,0)
    wall(0,rows,cols,rows)
    wall(0,0,0,rows)
    wall(cols,0,cols,rows)
    function pair(x,y,u,v) {
      wall(x,y,u,v)
      if (x+u!==cols || y+v!==rows) wall(cols-u,rows-v,cols-x,rows-y)
    }
    if (!random) for (const segment of layouts[map].segments) pair(...segment)
    let tanks
    if (brawl) {
      const margin = 1.5*cell, spanX = width - 2*margin, spanY = height - 2*margin
      if (teamSize > 1) {
        const totalTanks = count * teamSize
        const thresholds = [0.32, 0.27, 0.22, 0.17].map(f => Math.min(width, height) * f)
        let pts = null
        for (const md of thresholds) {
          const md2 = md * md
          const cand = []
          for (let i = 0; i < totalTanks; i++) {
            let found = null
            for (let att = 0; att < 150; att++) {
              const x = margin + rand(spanX), y = margin + rand(spanY)
              if (cand.every(p => (x - p.x)**2 + (y - p.y)**2 >= md2)) { found = { x, y }; break }
            }
            if (!found) break
            cand.push(found)
          }
          if (cand.length === totalTanks) { pts = cand; break }
        }
        if (!pts) {
          const cw = spanX / 4, ch = spanY / 2
          const jx = Math.max(1, Math.floor(cw * 0.6)), jy = Math.max(1, Math.floor(ch * 0.6))
          pts = []
          for (let cy = 0; cy < 2; cy++) {
            for (let cx = 0; cx < 4; cx++) {
              pts.push({
                x: margin + cx * cw + cw * 0.2 + rand(jx),
                y: margin + cy * ch + ch * 0.2 + rand(jy)
              })
            }
          }
        }
        for (let i = pts.length - 1; i > 0; i--) {
          const j = rand(i + 1)
          ;[pts[i], pts[j]] = [pts[j], pts[i]]
        }
        tanks = pts.slice(0, totalTanks).map(({ x, y }, id) => ({
          id, team: Math.floor(id / teamSize), x, y, angle: rand(2**32)/2**32 * 2*Math.PI, ammo, cooldown: 0, alive: true
        }))
      } else {
        const baseMin = Math.min(width, height)*0.42
        let pts = []
        for (let i = 0; i < count; i++) {
          let found = null
          for (let att = 0; att < 300; att++) {
            const md = att < 200 ? baseMin : baseMin * Math.max(0.76, 1 - Math.floor((att - 175)/25)*0.06)
            const x = margin + rand(spanX), y = margin + rand(spanY)
            if (pts.every(p => (x - p.x)**2 + (y - p.y)**2 >= md*md)) { found = { x, y }; break }
          }
          if (!found) { pts = null; break }
          pts.push(found)
        }
        if (!pts) {
          const halfW = width/2, halfH = height/2
          pts = [[0,0],[1,1],[1,0],[0,1]].map(([qx, qy]) => ({
            x: qx*halfW + margin + rand(halfW - 2*margin),
            y: qy*halfH + margin + rand(halfH - 2*margin)
          }))
        }
        for (let i = pts.length - 1; i > 0; i--) {
          const j = rand(i + 1)
          ;[pts[i], pts[j]] = [pts[j], pts[i]]
        }
        tanks = pts.slice(0, count).map(({ x, y }, id) => ({
          id, x, y, angle: rand(2**32)/2**32 * 2*Math.PI, ammo, cooldown: 0, alive: true
        }))
      }
    } else {
      const y = cell*[rows/2-1,rows/2+1,1.5,rows-1.5,rows/2][(round-1)%5]
      tanks = [0,1].map(id => ({
        id, x: id ? width-1.5*cell : 1.5*cell, y: random ? 1.5*cell+rand(height-3*cell) : id ? height-y : y, angle: id*Math.PI,
        ammo, cooldown: 0, alive: true
      }))
    }
    const surfaces=walls.map(rectangle), polygons=[]
    if (random) fillMap(rand,width,height,tanks,walls,polygons,surfaces,complexity)
    const roundRules = brawl
      ? { ...rules, duration: 120, width, height, ...(teamSize > 1 ? { teamSize } : {}) }
      : { ...rules, width, height }
    const grid = buildSurfaceGrid(surfaces, width, height)
    tpl = deepFreezeTemplate({ rules: roundRules, walls, polygons, surfaces, grid, tanks })
    if (templateCache.size >= TEMPLATE_CACHE_MAX) {
      templateCache.delete(templateCache.keys().next().value)
    }
    templateCache.set(cacheKey, tpl)
  }
  return { map, round, seed, complexity: random ? complexity : undefined, rules: tpl.rules,
    walls: tpl.walls, polygons: tpl.polygons, surfaces: tpl.surfaces, _grid: tpl.grid,
    tanks: tpl.tanks.map(t => ({ ...t })), bullets: [], tick: 0, winner: null, events: [] }
}

export function observe(game, side) {
  const { map, round, seed, complexity, tick, rules, tanks, walls, polygons, bullets } = game
  if (tanks.length === 2) {
    return { map, round, seed, complexity, tick, rules, me: tanks[side], enemy: tanks[1-side], walls, polygons, bullets }
  }
  const me = tanks[side]
  if (me.team !== undefined) {
    const enemies = tanks.filter(t => t.team !== me.team).sort((a, b) => {
      if (a.alive !== b.alive) return a.alive ? -1 : 1
      return ((a.x-me.x)**2 + (a.y-me.y)**2) - ((b.x-me.x)**2 + (b.y-me.y)**2)
    })
    const allies = tanks.filter(t => t.team === me.team && t.id !== me.id)
    const visibleBullets = bullets.filter(b => b.owner === me.id || b.team !== me.team)
    return { map, round, seed, complexity, tick, rules, me, enemy: enemies[0], enemies, allies, walls, polygons, bullets: visibleBullets }
  }
  const enemies = tanks.filter(t => t.id !== side).sort((a, b) => {
    if (a.alive !== b.alive) return a.alive ? -1 : 1
    return ((a.x-me.x)**2 + (a.y-me.y)**2) - ((b.x-me.x)**2 + (b.y-me.y)**2)
  })
  return { map, round, seed, complexity, tick, rules, me, enemy: enemies[0], enemies, walls, polygons, bullets }
}

const clamp = n => Number.isFinite(n) ? Math.min(1, Math.max(-1, n)) : 0
const _hit = { nx: 0, ny: 0, depth: 0 }
function contact(x, y, r, shape) {
  if (x<=shape.left-r || x>=shape.right+r || y<=shape.top-r || y>=shape.bottom+r) return
  if (shape.curveContact) return shape.curveContact(x,y,r)
  let distance=-Infinity, face
  const edges = shape.edges
  for (let i = 0; i < edges.length; i++) {
    const edge = edges[i]
    const d=(x-edge.x)*edge.nx+(y-edge.y)*edge.ny
    if (d>=r) return
    if (d>distance) { distance=d; face=edge }
  }
  const {nx,ny,length}=face
  const along=(y-face.y)*nx-(x-face.x)*ny
  if (distance<=0 || (along>=0 && along<=length)) {
    _hit.nx = nx; _hit.ny = ny; _hit.depth = r - distance
    return _hit
  }
  // A circle rounding a corner reflects about the vertex, not the extended face.
  const end=along<0 ? 0 : length
  const dx=x-face.x+ny*end, dy=y-face.y-nx*end, d=Math.hypot(dx,dy)
  if (d<r) {
    _hit.nx = dx/d; _hit.ny = dy/d; _hit.depth = r - d
    return _hit
  }
}

function nearbySurfaces(g, x, y) {
  const grid = g._grid
  if (!grid || !(x >= 0 && x < grid.width && y >= 0 && y < grid.height)) return g.surfaces
  const gx = (x / grid.cell) | 0
  const gy = (y / grid.cell) | 0
  return grid.cells[gy * grid.cols + gx]
}

const BOUNCES = Symbol('bounces')
const isFriendly = (a, b) => a.team !== undefined && a.team === b.team && a.id !== b.id
function jammed(list, sub) {
  list.push(sub)
  while (list.length && sub - list[0] >= 12) list.shift()
  return list.length >= 5
}

function shoot(g, t, sub, aliveStart) {
  const { radius, muzzle, shotSpeed, shotRadius: r, cooldown, lifetime } = rules
  const hitR2 = (radius + r) * (radius + r)
  let x = t.x, y = t.y
  let vx = Math.cos(t.angle)*shotSpeed, vy = Math.sin(t.angle)*shotSpeed
  let armed = false
  const recent = []
  t.cooldown = cooldown
  g.events.push({ type: 'shot', x: t.x + Math.cos(t.angle)*muzzle, y: t.y + Math.sin(t.angle)*muzzle, id: t.id })
  const steps = Math.ceil(muzzle/r), ds = muzzle/steps
  const tanks = g.tanks
  for (let s = 0; s < steps; s++) {
    x += vx/shotSpeed*ds
    y += vy/shotSpeed*ds
    const surfs = nearbySurfaces(g, x, y)
    for (let wi = 0; wi < surfs.length; wi++) {
      const hit = contact(x, y, r, surfs[wi])
      if (!hit) continue
      const { nx, ny, depth } = hit
      const normalSpeed = vx*nx + vy*ny
      if (normalSpeed >= 0) continue
      x += 2*depth*nx
      y += 2*depth*ny
      vx -= 2*normalSpeed*nx
      vy -= 2*normalSpeed*ny
      armed = true
      g.events.push({ type: 'bounce', x, y })
      if (jammed(recent, sub)) return
    }
    let hitTank = false
    for (let ti = 0; ti < tanks.length; ti++) {
      const other = tanks[ti]
      if (aliveStart && !aliveStart[other.id]) continue
      if (other.id === t.id ? !armed : isFriendly(t, other)) continue
      if ((x-other.x)**2 + (y-other.y)**2 <= hitR2) {
        other.alive = false
        g.events.push({ type: 'hit', id: other.id, owner: t.id, x: other.x, y: other.y })
        hitTank = true
      }
    }
    if (hitTank) return
  }
  const bullet = t.team !== undefined
    ? { x, y, vx, vy, owner: t.id, team: t.team, life: lifetime, armed }
    : { x, y, vx, vy, owner: t.id, life: lifetime, armed }
  bullet[BOUNCES] = recent
  g.bullets.push(bullet)
  t.ammo--
}

const _p0 = { x: 0, y: 0 }, _p1 = { x: 0, y: 0 }
const _push = { dx: 0, dy: 0 }
function pushWallsInPlace(g, p, radius) {
  const ox = p.x, oy = p.y
  const surfs = nearbySurfaces(g, ox, oy)
  for (let i = 0; i < surfs.length; i++) {
    const hit = contact(p.x, p.y, radius, surfs[i])
    if (!hit) continue
    p.x += hit.nx*hit.depth
    p.y += hit.ny*hit.depth
  }
  _push.dx = p.x - ox
  _push.dy = p.y - oy
}

function move(g, actions, dt) {
  const { radius, speed, reverse, turnRate } = rules
  const minDist = 2*radius
  const tanks = g.tanks
  if (tanks.length === 2) {
    const t0 = tanks[0], t1 = tanks[1]
    const a0 = actions[0], a1 = actions[1]
    t0.angle = (t0.angle + clamp(a0.turn)*turnRate*dt + 2*Math.PI) % (2*Math.PI)
    const d0 = clamp(a0.move)*(a0.move > 0 ? speed : reverse)*dt
    _p0.x = t0.x + Math.cos(t0.angle)*d0
    _p0.y = t0.y + Math.sin(t0.angle)*d0
    pushWallsInPlace(g, _p0, radius)

    t1.angle = (t1.angle + clamp(a1.turn)*turnRate*dt + 2*Math.PI) % (2*Math.PI)
    const d1 = clamp(a1.move)*(a1.move > 0 ? speed : reverse)*dt
    _p1.x = t1.x + Math.cos(t1.angle)*d1
    _p1.y = t1.y + Math.sin(t1.angle)*d1
    pushWallsInPlace(g, _p1, radius)

    let w0 = false, w1 = false
    for (let pass = 0; pass < 6; pass++) {
      const dx = _p1.x - _p0.x, dy = _p1.y - _p0.y, dist = Math.hypot(dx, dy)
      if (dist >= minDist - 1e-9) break
      let nx, ny
      if (dist > 1e-9) { nx = dx/dist; ny = dy/dist }
      else {
        const pdx = t1.x - t0.x, pdy = t1.y - t0.y, pd = Math.hypot(pdx, pdy)
        nx = pd > 1e-9 ? pdx/pd : 1
        ny = pd > 1e-9 ? pdy/pd : 0
      }
      const gap = minDist - dist
      const f0 = w0 === w1 ? 0.5 : w0 ? 0 : 1, f1 = 1 - f0
      _p0.x -= nx*gap*f0; _p0.y -= ny*gap*f0
      _p1.x += nx*gap*f1; _p1.y += ny*gap*f1
      pushWallsInPlace(g, _p0, radius)
      w0 = _push.dx*nx + _push.dy*ny > 1e-6
      pushWallsInPlace(g, _p1, radius)
      w1 = _push.dx*nx + _push.dy*ny < -1e-6
    }
    if (Math.hypot(_p1.x - _p0.x, _p1.y - _p0.y) >= minDist - 1e-6) {
      t0.x = _p0.x; t0.y = _p0.y
      t1.x = _p1.x; t1.y = _p1.y
    }
    return
  }
  const alive = []
  const next = tanks.map((t, i) => {
    if (!t.alive) return null
    alive.push(i)
    const a = actions[i] ?? { move: 0, turn: 0 }
    t.angle = (t.angle + clamp(a.turn)*turnRate*dt + 2*Math.PI) % (2*Math.PI)
    const d = clamp(a.move)*(a.move > 0 ? speed : reverse)*dt
    const p = { x: t.x + Math.cos(t.angle)*d, y: t.y + Math.sin(t.angle)*d }
    pushWallsInPlace(g, p, radius)
    return p
  })
  const pinned = new Map()
  for (let pass = 0; pass < 6; pass++) {
    let moved = false
    for (let ai = 0; ai < alive.length; ai++) {
      const i = alive[ai]
      for (let aj = ai + 1; aj < alive.length; aj++) {
        const j = alive[aj]
        const dx = next[j].x - next[i].x, dy = next[j].y - next[i].y, dist = Math.hypot(dx, dy)
        if (dist >= minDist - 1e-9) continue
        moved = true
        let nx, ny
        if (dist > 1e-9) { nx = dx/dist; ny = dy/dist }
        else {
          const pdx = tanks[j].x - tanks[i].x, pdy = tanks[j].y - tanks[i].y, pd = Math.hypot(pdx, pdy)
          nx = pd > 1e-9 ? pdx/pd : 1
          ny = pd > 1e-9 ? pdy/pd : 0
        }
        const key = i * tanks.length + j
        const [wi, wj] = pinned.get(key) ?? [false, false]
        const gap = minDist - dist
        const fi = wi === wj ? 0.5 : wi ? 0 : 1, fj = 1 - fi
        next[i].x -= nx*gap*fi; next[i].y -= ny*gap*fi
        next[j].x += nx*gap*fj; next[j].y += ny*gap*fj
        pushWallsInPlace(g, next[i], radius)
        const pi = _push.dx*nx + _push.dy*ny > 1e-6
        pushWallsInPlace(g, next[j], radius)
        const pj = _push.dx*nx + _push.dy*ny < -1e-6
        pinned.set(key, [pi, pj])
      }
    }
    if (!moved) break
  }
  const stuck = new Uint8Array(tanks.length)
  for (let ai = 0; ai < alive.length; ai++) {
    const i = alive[ai]
    for (let aj = ai + 1; aj < alive.length; aj++) {
      const j = alive[aj]
      if (Math.hypot(next[j].x - next[i].x, next[j].y - next[i].y) < minDist - 1e-6) {
        stuck[i] = stuck[j] = 1
      }
    }
  }
  for (let ai = 0; ai < alive.length; ai++) {
    const i = alive[ai]
    if (!stuck[i]) { tanks[i].x = next[i].x; tanks[i].y = next[i].y }
  }
}

const _aliveNow = new Array(8).fill(false)
function projectiles(g, dt, sub) {
  const bullets = g.bullets
  const bLen = bullets.length
  if (bLen === 0) return
  const { radius, shotRadius: r } = rules
  const hitR2 = (radius + r) * (radius + r)
  const tanks = g.tanks
  const tLen = tanks.length
  for (let i = 0; i < tLen; i++) _aliveNow[i] = tanks[i].alive
  let write = 0
  for (let bi = 0; bi < bLen; bi++) {
    const b = bullets[bi]
    let recent = b[BOUNCES]
    if (!recent) b[BOUNCES] = recent = []
    b.x += b.vx*dt
    b.y += b.vy*dt
    const surfs = nearbySurfaces(g, b.x, b.y)
    for (let wi = 0; wi < surfs.length; wi++) {
      const hit = contact(b.x, b.y, r, surfs[wi])
      if (!hit) continue
      const { nx, ny, depth } = hit
      const normalSpeed = b.vx*nx + b.vy*ny
      if (normalSpeed >= 0) continue
      b.x += 2*depth*nx
      b.y += 2*depth*ny
      b.vx -= 2*normalSpeed*nx
      b.vy -= 2*normalSpeed*ny
      b.armed = true
      g.events.push({ type: 'bounce', x: b.x, y: b.y })
      if (jammed(recent, sub)) { b.life = 0; break }
    }
    if (b.life > 0) {
      b.life = (Math.round(b.life/dt)-1)*dt
      const ownerTank = tanks[b.owner]
      for (let ti = 0; ti < tLen; ti++) {
        const t = tanks[ti]
        if (!_aliveNow[t.id]) continue
        if (t.id === b.owner ? !b.armed : isFriendly(ownerTank, t)) continue
        const dx = b.x - t.x, dy = b.y - t.y
        if (dx*dx + dy*dy <= hitR2) {
          t.alive = false
          g.events.push({ type: 'hit', id: t.id, owner: b.owner, x: t.x, y: t.y })
          b.life = 0
        }
      }
    }
    if (b.life <= 0) tanks[b.owner].ammo++
    else bullets[write++] = b
  }
  bullets.length = write
}

function checkWinner(g) {
  const tanks = g.tanks
  if (tanks[0]?.team !== undefined) {
    let survivingTeam = -1, aliveTeams = 0
    for (let i = 0; i < tanks.length; i++) {
      const t = tanks[i]
      if (!t.alive) continue
      if (aliveTeams === 0) { survivingTeam = t.team; aliveTeams = 1 }
      else if (t.team !== survivingTeam) return false
    }
    g.winner = aliveTeams === 1 ? survivingTeam : -1
    return true
  }
  let survivor = -1, aliveCount = 0
  for (let i = 0; i < tanks.length; i++) {
    const t = tanks[i]
    if (t.alive) { survivor = t.id; aliveCount++ }
  }
  if (aliveCount <= 1) {
    g.winner = aliveCount === 1 ? survivor : -1
    return true
  }
  return false
}

const _aliveStart = new Array(8).fill(false)
// All commands belong to the same observation. Resolve all hits in a substep together.
export function step(g, actions) {
  g.events.length = 0
  g.tick++
  const baseSub = g.tick*4
  const tanks = g.tanks
  const tLen = tanks.length
  for (let i = 0; i < tLen; i++) _aliveStart[i] = tanks[i].alive
  for (let i = 0; i < tLen; i++) {
    if (!_aliveStart[i]) continue
    const t = tanks[i]
    t.cooldown = Math.max(0, Math.round(t.cooldown*rules.hz)-1)/rules.hz
    if (actions[i]?.fire && t.ammo && !t.cooldown) shoot(g,t,baseSub,_aliveStart)
  }
  if (checkWinner(g)) return
  const dt = 1/(rules.hz*4)
  for (let i=0; i<4; i++) {
    move(g, actions, dt)
    projectiles(g, dt, baseSub+i)
    if (checkWinner(g)) return
  }
  if (g.tick >= (g.rules?.duration ?? rules.duration)*rules.hz) g.winner = -1
}
