import { randomInt } from './engine.js'

const palettes = [
  ['#163569','#205ab7','#238dff','#57ccff','#c2f5ff'],
  ['#762339','#ba3635','#f6553d','#ff8662','#ffdec1'],
  ['#3b1866','#6b21a8','#a855f7','#d8b4fe','#f3e8ff'],
  ['#6b4407','#a16207','#eab308','#fde047','#fef9c3']
]
const ink = '#111921'
const pad = 32
const canvas = document.querySelector('#arena')
const ctx = canvas.getContext('2d')
const ground = document.createElement('canvas')
const groundCtx = ground.getContext('2d')
let lastAspect = 0
const rect = (c,x,y,width,height,color) => {
  c.fillStyle = color
  c.fillRect(x,y,width,height)
}

// Side view for player selectors, drawn at one pixel per square.
export function portrait(canvas, side) {
  const c = canvas.getContext('2d')
  c.clearRect(0,0,canvas.width,canvas.height)
  const [deep,shadow,base,light,shine] = palettes[side] ?? palettes[0]
  const box = (x,y,w,h,color) => rect(c,x,y,w,h,color)
  box(2,12,23,6,ink)
  box(4,17,19,2,ink)
  box(3,13,21,3,'#505868')
  box(4,16,19,2,'#30394a')
  for (let i=0; i<5; i++) {
    box(4+i*4,14,3,3,'#0b101a')
    box(5+i*4,14,2,2,'#8d99a4')
    box(5+i*4,15,2,1,'#485465')
  }
  box(1,9,24,5,ink)
  box(2,10,21,3,shadow)
  box(4,9,18,3,base)
  box(4,9,18,1,light)
  box(1,12,24,1,deep)
  box(8,2,10,7,ink)
  box(6,4,14,5,ink)
  box(9,1,5,2,light)
  box(7,5,12,4,shadow)
  box(9,3,8,5,base)
  box(9,3,8,1,shine)
  box(7,5,3,3,light)
  box(12,5,3,2,deep)
  box(17,5,13,4,ink)
  box(17,6,13,2,base)
  box(19,6,10,1,light)
  box(28,5,3,4,shadow)
  box(28,5,3,2,light)
  box(22,10,2,2,shine)
  box(3,10,2,2,deep)
}

export function terrain(game) {
  const {width:w, height:h} = game.rules
  const gw = (w+pad*2)/2, gh = (h+pad*2)/2
  if (ground.width!==gw || ground.height!==gh) {
    ground.width = gw
    ground.height = gh
  }
  const cw = w+pad*2, ch = h+pad*2
  if (canvas.width!==cw || canvas.height!==ch) {
    canvas.width = cw
    canvas.height = ch
  }
  const aspect = cw/ch
  if (aspect!==lastAspect) {
    lastAspect = aspect
    canvas.parentElement?.style.setProperty('--aspect',aspect)
  }
  ctx.imageSmoothingEnabled = false
  ctx.setTransform(1,0,0,1,pad,pad)
  const c = groundCtx
  const rand = randomInt(game.seed ?? 517+game.map*847)
  const pick = palette => palette[rand(palette.length)]
  const box = (x,y,width,height,color) => rect(c,Math.floor(x/2),Math.floor(y/2),
    Math.ceil(width/2),Math.ceil(height/2),color)
  c.setTransform(1,0,0,1,pad/2,pad/2)
  if (game.map!==0) {
    if (game.map===1) canyon(w,h,box,rand,pick)
    else dock(w,h,box,rand,pick)
    markings(game,box,rand)
    barriers(c,game,box,rand,pick)
    cover(c,game,box,rand,pick)
    return
  }
  const grass = ['#739353','#81a25a','#9aae65','#b8bf75','#5f834b']
  const floor = ['#aab574','#abb775','#a8b473','#acb875','#a8b672']
  box(-pad,-pad,w+pad*2,h+pad*2,'#324d37')
  for (let x=0; x<w; x+=40) for (let y=0; y<h; y+=40) {
    box(x,y,40,40,pick(floor))
    box(x,y,40,2,'#4053330d')
    box(x,y,2,40,'#4053330d')
    box(x+2,y+2,4,2,'#dee19835')
  }
  // Weathered paths and worn grass.
  for (let i=0; i<700; i++) {
    const x=rand(w), y=rand(h)
    const color=pick(['#eece781a','#fbd98b1a','#547e4415','#f7e19417'])
    for (let j=0; j<5; j++) box(x+rand(34),y+rand(26),rand(28)+4,rand(16)+4,color)
  }
  function stoneLayer(paint) {
    for (const {x,y,w,h,angle} of game.walls) {
      c.save()
      c.translate((x+w/2)/2,(y+h/2)/2)
      c.rotate(angle)
      paint(-w/2,-h/2,w,h)
      c.restore()
    }
  }
  stoneLayer((x,y,ww,hh) => {
    for (let i=0; i<(ww+hh)/3; i++) {
      box(x-20+rand(ww+32),y-20+rand(hh+32),rand(16)+6,rand(16)+6,'#497b3f30')
    }
  })
  for (let i=0; i<5400; i++) {
    const x=rand(w), y=rand(h)
    box(x,y,rand(5)+1,2,pick(['#6e874d50','#e0dc8b77','#81994760','#cdc87870']))
    if (i<440) {
      box(x,y,2,4,'#658343')
      box(x-2,y+2,2,2,'#79964b')
      box(x+2,y-2,2,4,'#829b53')
      box(x+2,y+2,2,2,'#d3d87d')
    }
    if (i<95) {
      box(x,y,6,4,'#687950')
      box(x+2,y-2,4,4,'#c7c299')
    }
  }
  markings(game,box,rand)
  stoneLayer((x,y,ww,hh) => {
    box(x+8,y+12,ww+2,hh+4,'#24362842')
    box(x+4,y+6,ww,hh+6,'#20382865')
  })
  stoneLayer((x,y,ww,hh) => {
    box(x-2,y-4,ww+4,hh+10,'#28342c')
    box(x,y,ww,hh+4,'#474d42')
    box(x,y-2,ww,hh+2,'#626653')
  })
  function stone(x,y,ww,hh) {
    box(x,y-4,ww,hh,'#424d40')
    box(x,y-4,ww-2,hh-2,pick(['#999982','#a9a58a','#a09e83','#979680']))
    box(x,y-4,ww-2,2,'#d8ceaa')
    box(x,y-2,2,hh-6,'#bdb698')
    box(x+ww-4,y-2,2,hh-4,'#7e806c')
    box(x+2,y+hh-8,ww-4,2,'#7c7e67')
    for (let i=0; i<4; i++) {
      box(x+2+rand(ww-8),y+rand(hh-10),rand(4)+1,2,pick(['#d4cca366','#565e4a4a']))
    }
  }
  stoneLayer((x,y,ww,hh) => {
    const vertical = hh>ww
    const n = Math.round(((vertical ? hh : ww)-16)/40)
    for (let j=0; j<n; j++) {
      if (vertical) stone(x,y+8+40*j,ww,40)
      else stone(x+8+40*j,y,40,hh)
    }
  })
  function bush(x,y,size) {
    const colors = ['#1c392d','#23523a','#367141','#528d47','#73a64a','#a1c850']
    for (let i=0; i<7; i++) {
      const a = x+rand(size)-size/2, b = y+rand(size)-size/2, r=4+rand(6)
      box(a-r-2,b-r+2,r*2+4,r*2+6,colors[0])
      box(a-r-4,b-r+4,r*2+8,r*2,colors[0])
      box(a-r,b-r,r*2,r*2+4,colors[1])
      box(a-r-2,b-r+2,r*2+4,r*2-2,colors[2])
      box(a-r,b-r,r*2,r,pick(colors.slice(3,5)))
      box(a-r+2,b-r-2,r,4,colors[4])
      box(a-r+2,b-r,4,2,colors[5])
      box(a+2,b+2,4,4,colors[3])
    }
  }
  stoneLayer((x,y,ww,hh) => {
    for (const [a,b] of [[x,y],[x+ww-16,y+hh-16]]) {
      box(a-4,b-6,24,26,'#343f35')
      box(a-2,b-4,20,22,'#676956')
      stone(a-2,b-4,20,20)
      box(a+4,b-2,6,6,'#777961')
      box(a+4,b-2,4,4,'#545e52')
      box(a+4,b+4,6,2,'#bbb190')
      if (!rand(4)) bush(a+5,b+6,14)
    }
    for (let i=0; i<(ww+hh)/12; i++) {
      const a = x+rand(ww), b = y+rand(hh)-4
      box(a,b,4,4,pick(grass))
      box(a-2,b+4,4,2,'#567540')
    }
  })
  for (let x=-28; x<w+50; x+=24) {
    bush(x,-24+rand(8),26)
    bush(x,h+12+rand(10),26)
  }
  for (let y=-20; y<h+24; y+=24) {
    bush(-24+rand(10),y,26)
    bush(w+14+rand(8),y,26)
  }
  cover(c,game,box,rand,pick)
}

function cover(c,game,box,rand,pick) {
  const [edge,shade,light,tiles]=[
    ['#343f35','#646955','#d8ceaa',['#999982','#a9a58a','#a09e83']],
    ['#662e22','#ac4d22','#ffb05d',['#dd6c30','#d3612b','#da7032']],
    ['#0c1a29','#33495a','#b9d7e3',['#496073','#536e84','#51687b']]
  ][game.map]
  for (const points of game.polygons) {
    const path=new Path2D()
    for (const p of points) path.lineTo(p.x/2,p.y/2)
    path.closePath()
    c.save()
    c.translate(3,5)
    c.fillStyle=edge+'77'
    c.fill(path)
    c.restore()
    c.save()
    c.clip(path)
    c.fillStyle=shade
    c.fill(path)
    const left=Math.min(...points.map(p=>p.x)), right=Math.max(...points.map(p=>p.x))
    const top=Math.min(...points.map(p=>p.y)), bottom=Math.max(...points.map(p=>p.y))
    const steel=game.map===2, size=steel ? 44 : 22
    for (let y=top; y<bottom; y+=size) {
      for (let x=left-(steel ? 0 : rand(40)); x<right;) {
        const w=steel ? size : game.map ? 48+rand(60) : 40
        box(x,y,w-2,size-2,pick(tiles))
        box(x,y,w-2,2,light+'9a')
        if (steel) {
          box(x+4,y+4,4,4,edge)
          box(x+4,y+8,4,2,light)
          box(x+10,y+20,22,4,shade)
        } else {
          box(x+rand(w-10),y+4+rand(12),10,2,shade+'80')
        }
        x+=w
      }
    }
    for (let i=0; i<points.length; i++) {
      const p=points[i], q=points[(i+1)%points.length]
      c.beginPath()
      c.moveTo(p.x/2,p.y/2)
      c.lineTo(q.x/2,q.y/2)
      c.strokeStyle=q.x-p.x>q.y-p.y ? light : shade
      c.lineWidth=10
      c.stroke()
    }
    c.lineWidth=4
    c.strokeStyle=edge
    c.stroke(path)
    c.restore()
  }
}

function canyon(w,h,box,rand,pick) {
  box(-pad,-pad,w+2*pad,h+2*pad,'#602d28')
  box(0,0,w,h,'#e9b56e')
  // Sand ripples and small clusters of loose shale.
  for (let i=0; i<320; i++) {
    const x=rand(w), y=rand(h)
    for (let j=0; j<6; j++)
      box(x+j*6,y-j*2,10+rand(38),6+rand(12),j===5 ? '#ffdf912e' : '#cf804318')
  }
  for (let i=0; i<3000; i++) {
    const x=rand(w), y=rand(h)
    box(x,y,rand(5)+2,2,pick(['#cd804753','#fff3b297','#9b573139']))
    if (i<84) {
      box(x,y,8,4,'#ac5e33')
      box(x,y-2,6,4,'#d48647')
      box(x,y-2,4,2,'#ffe19a')
      box(x+10,y+4,4,2,'#bc7541')
    }
  }
  function outcrop(x,y) {
    const a=14+rand(22), b=10+rand(14)
    box(x-a,y-b+6,2*a,2*b,'#542528')
    box(x-a+4,y-b,2*a-8,2*b,'#873629')
    box(x-a,y-b+4,2*a,2*b-12,'#b04f30')
    box(x-a+4,y-b+2,2*a-10,b,'#d76b35')
    box(x-a+8,y-b,2*a-18,4,'#f6a04c')
    box(x-a+2,y-b+6,6,b,'#ef8940')
    box(x-4,y-2,rand(12)+4,4,'#ab482b')
  }
  for (let x=-pad; x<w+64; x+=22) {
    outcrop(x,-20)
    outcrop(x,h+16)
  }
  for (let y=-pad; y<h+54; y+=18) {
    outcrop(-24,y)
    outcrop(w+22,y)
  }
  for (const [u,v] of [[24,34],[w-24,34],[24,h-20],[w-24,h-20]]) {
    for (let j=0; j<4; j++) outcrop(u+(u<w/2?-10:10)+rand(8)-4,v-6+rand(10)-5)
    box(u-4,v-18,8,28,'#254635')
    box(u-2,v-20,4,26,'#84b547')
    box(u-12,v-6,22,6,'#466b31')
    box(u-14,v-12,6,12,'#69953a')
    box(u+8,v-16,6,16,'#658936')
    box(u-2,v-24,6,6,'#ff6164')
  }
}

function dock(w,h,box,rand,pick) {
  box(-pad,-pad,w+2*pad,h+2*pad,'#111f32')
  for (let x=0; x<w; x+=80) for (let y=0; y<h; y+=80) {
    box(x,y,80,80,'#283c50')
    box(x+2,y+2,78,78,pick(['#465d70','#41596d','#42596c','#41586b']))
    box(x+2,y+2,78,2,'#5d788b')
    box(x+2,y+4,2,76,'#506c81')
    for (const a of [6,72]) for (const b of [6,72]) {
      box(x+a,y+b,4,4,'#30465b')
      box(x+a,y+b+4,4,2,'#617d8d')
    }
    if ((x===160 || x===w-240) && y%240===80) {
      box(x+14,y+12,52,56,'#7893a3')
      box(x+16,y+12,48,54,'#203849')
      for (let i=0; i<6; i++) box(x+18,y+16+i*8,44,4,'#4c6679')
    }
  }
  for (let i=0; i<2200; i++) box(rand(w),rand(h),rand(14)+2,2,pick(['#162d4226','#94c7ce20']))
  for (const y of [40,h-40]) {
    box(0,y-8,w,16,'#21394c')
    box(0,y-4,w,8,'#344e63')
    for (let x=0; x<w; x+=40) box(x,y-2,24,4,'#f4c05b98')
  }
  for (const y of [-28,h+10]) {
    box(0,y,w,6,'#537185')
    box(0,y+10,w,4,'#344c67')
    for (let x=0; x<w; x+=80) {
      box(x,y-4,16,24,'#213448')
      box(x+2,y,12,4,'#82939e')
      box(x+24,y+10,40,4,'#45dbef')
    }
  }
  for (const x of [-26,w+12]) for (let y=0; y<h; y+=40) {
    box(x,y,14,32,'#34516c')
    box(x+4,y,4,30,'#6291aa')
  }
}

function barriers(c,game,box,rand,pick) {
  const steel = game.map===2
  // Draw every surface in the same local coordinates used for collisions.
  for (const shadow of [true,false]) for (const wall of game.walls) {
    const len=Math.max(wall.w,wall.h)
    c.save()
    c.translate((wall.x+wall.w/2+(shadow?6:0))/2,(wall.y+wall.h/2+(shadow?10:0))/2)
    c.rotate(wall.h>wall.w ? Math.PI/2 : wall.angle)
    c.translate(-len/4,0)
    if (shadow) {
      box(0,-10,len,22,steel?'#09142388':'#80371e66')
      box(0,-12,len,14,steel?'#0a16204d':'#a3472054')
    } else if (steel) {
      box(-2,-12,len+4,26,'#0c1a29')
      box(0,-10,len,18,'#7791a4')
      box(0,-10,len,4,'#b9d7e3')
      box(0,4,len,4,'#486578')
      box(0,-4,len,6,'#24364a')
      for (let x=6; x<len-16; x+=44) {
        box(x,-10,6,18,'#33495a')
        box(x+8,-4,24,2,'#75e3f7')
      }
      for (const x of [0,len-28]) {
        box(x,-12,28,24,'#152333')
        box(x+2,-10,24,20,'#496073')
        box(x+2,-6,24,12,'#1a2530')
        for (let j=0; j<6; j++) box(x+4+j*2,4-j*2,10,2,'#ffbd42')
      }
    } else {
      box(0,-10,len,22,'#662e22')
      box(0,-6,len,14,'#983d23')
      for (let x=0; x<len-2;) {
        const d=Math.min(len-x,20+rand(19))
        box(x,-10,d-2,14,'#ac4d22')
        box(x+2,-10,d-4,10,pick(['#dd6c30','#d3612b','#da7032']))
        box(x+4,-10,d-8,2,'#ffb05d')
        box(x+2,-6,4,10,'#ec883c')
        box(x+d/2,-4,6,2,'#a94824')
        x+=d
      }
      for (const x of [0,len-18]) {
        box(x,-12,18,24,'#873424')
        box(x,-12,18,16,'#de632c')
        box(x,-10,14,8,'#fa8e39')
        box(x+2,-12,12,4,'#ffc66c')
      }
    }
    c.restore()
  }
}

function markings(game,box,rand) {
  const cx=game.rules.width/2, cy=game.rules.height/2
  function stripe(x,y,w,h) {
    for (let a=0; a<w; a+=2) for (let b=0; b<h; b+=2)
      if (rand(10)>1) box(x+a,y+b,2,2,'#fff4c793')
  }
  for (let i=0; i<360; i+=2) {
    const angle = i*Math.PI/180
    if (i%90>9 && i%90<81) stripe(cx+Math.cos(angle)*54-2,cy+Math.sin(angle)*54-2,4,4)
  }
  stripe(cx-14,cy-2,28,4)
  stripe(cx-2,cy-14,4,28)
  for (let y=12; y<2*cy-12; y+=24) if (Math.abs(y-cy)>55) stripe(cx-2,y,4,14)
  if (game.tanks.length>2) {
    for (let x=12; x<2*cx-12; x+=24) if (Math.abs(x-cx)>55) stripe(x,cy-2,14,4)
  }
  for (const t of game.tanks) {
    for (const sign of [-1,1]) for (const d of [-1,1]) {
      stripe(t.x+sign*36-(sign>0 ? 14 : 0),t.y+d*36,18,4)
      stripe(t.x+sign*36,t.y+d*36-(d>0 ? 14 : 0),4,18)
    }
    const dir = game.tanks.length>2 ? (t.x<cx ? 1 : -1) : (t.id ? -1 : 1)
    for (let i=0; i<6; i++) {
      const x = t.x+dir*(50+2*i)
      stripe(x,t.y-12+i*2,6,4)
      stripe(x,t.y+10-i*2,6,4)
    }
  }
}

export function tank(t, wide, colors) {
  const [deep,shadow,base,light,shine] = colors ?? palettes[t.team ?? t.id] ?? palettes[0]
  const box = (x,y,w,h,color) => rect(ctx,x,y,w,h,color)
  const x = Math.round(t.x), y = Math.round(t.y)
  ctx.save()
  ctx.translate(x,y)
  ctx.rotate(t.angle)
  box(-18,-18,40,40,'#19262177')
  box(-22,-14,43,28,ink)
  for (const edge of [-19,8]) {
    box(-18,edge,36,11,ink)
    box(-20,edge+2,40,7,ink)
    for (let a=-16; a<18; a+=6) {
      box(a,edge+2,4,7,'#465063')
      box(a,edge+2,4,2,'#86959c')
    }
  }
  box(-18,-12,36,24,deep)
  box(-16,-10,32,18,shadow)
  box(-16,-11,30,4,light)
  box(-16,8,30,2,base)
  box(-16,-6,4,12,ink)
  box(12,-10,4,4,shine)
  box(12,6,4,4,shine)
  box(0,-5,31,10,ink)
  box(23,-7,9,14,ink)
  box(6,-3,23,6,shadow)
  box(8,-3,20,3,light)
  box(25,-5,5,9,base)
  box(25,-5,5,3,shine)
  box(-11,-8,23,17,ink)
  box(-8,-11,17,23,ink)
  box(-9,-6,19,13,shadow)
  box(-6,-9,14,18,base)
  box(-7,-8,14,4,light)
  box(-9,-5,4,9,light)
  box(-7,-8,6,2,shine)
  box(-5,-4,9,9,deep)
  box(-4,-4,7,6,shadow)
  box(-4,-4,7,2,light)
  ctx.restore()
  // The pip stays upright while the hull turns.
  if (wide) {
    const y0 = y<52 ? y+33 : y-49
    for (let i=0; i<6; i++) {
      box(x-16+i*2,y0+i*2,32-i*4,6,ink)
      box(x-12+i*2,y0+2+i*2,24-i*4,3,light)
    }
  } else {
    const y0 = y<39 ? y+31 : y-37
    for (let i=0; i<4; i++) {
      box(x-10+i*2,y0+i*2,20-i*4,4,ink)
      box(x-7+i*2,y0+1+i*2,14-i*4,2,light)
    }
  }
}

const particles = []
export const hasParticles = () => particles.length > 0
export function effects(game) {
  if (!game.tick) particles.length = 0
  for (const e of game.events) {
    const burst = e.type==='hit'
    for (let i=0; i<(burst ? 54 : 7); i++) {
      const a = Math.random()*Math.PI*2, d=(burst ? 170 : 85)*Math.random()
      particles.push({ x:e.x, y:e.y, vx:d*Math.cos(a), vy:d*Math.sin(a),
        age:0, life:(burst ? 0.8 : 0.22)*(0.4+Math.random()*0.6), size:burst ? 14 : 5 })
    }
  }
}

function nameTag(t, text, w, h, wide) {
  const color = (palettes[t.team ?? t.id] ?? palettes[0])[3]
  const fontSize = Math.round(Math.max(18, Math.min(34, w/72)))
  const padX = Math.round(fontSize*0.48)
  const pillH = Math.round(fontSize*1.42)
  const gapTop = wide ? 55 : 43
  ctx.save()
  ctx.font = `700 ${fontSize}px "Segoe UI","Microsoft YaHei",sans-serif`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  const pillW = Math.ceil(ctx.measureText(text).width+padX*2)
  const halfW = pillW/2
  const x = Math.round(t.x), y = Math.round(t.y)
  const cx = Math.max(halfW+6, Math.min(w-halfW-6, x))
  const below = y < Math.max(56, gapTop+pillH+6)
  const pipBelow = wide ? y<52 : y<39
  let top = below ? y+(pipBelow ? (wide ? 51 : 47) : 29) : y-gapTop-pillH
  top = Math.max(6, Math.min(h-pillH-6, top))
  const left = Math.round(cx-halfW)
  ctx.beginPath()
  ctx.roundRect(left, top, pillW, pillH, pillH/2)
  ctx.fillStyle = 'rgba(17, 25, 33, 0.84)'
  ctx.fill()
  ctx.lineWidth = Math.max(2, Math.round(fontSize*0.08))
  ctx.strokeStyle = color
  ctx.stroke()
  ctx.fillStyle = '#f3f7fb'
  ctx.fillText(text, left+halfW, top+pillH/2+Math.round(fontSize*0.04))
  ctx.restore()
}

export function draw(game, dt, labels) {
  ctx.drawImage(ground,-pad,-pad,ground.width*2,ground.height*2)
  const wide = game.rules.width>2800
  for (const t of game.tanks) if (t.alive) tank(t, wide)
  for (const b of game.bullets) {
    const colors = palettes[b.team ?? b.owner] ?? palettes[0]
    for (let i=3; i>=1; i--) {
      rect(ctx,b.x-3-b.vx*i*0.016,b.y-3-b.vy*i*0.016,6,6,colors[3]+'a0')
    }
    rect(ctx,b.x-6,b.y-6,12,12,ink)
    rect(ctx,b.x-4,b.y-4,8,8,colors[2])
    rect(ctx,b.x-2,b.y-3,5,5,'#fffbe1')
  }
  let write = 0
  for (let i=0; i<particles.length; i++) {
    const p = particles[i]
    p.x += p.vx*dt
    p.y += p.vy*dt
    p.age += dt
    const k = p.age/p.life
    if (k<1) {
      const d = Math.round((1-k)*p.size)
      if (d>0) rect(ctx,p.x-d/2,p.y-d/2,d,d,k<0.25 ? '#fff8b4' : k<0.5 ? '#ffc13c' : k<0.73 ? '#f15d23' : '#473d35')
      particles[write++] = p
    }
  }
  particles.length = write
  if (labels) {
    const { width: w, height: h } = game.rules
    for (const t of game.tanks) {
      const label = labels[t.team ?? t.id] ?? labels[t.id]
      if (t.alive && label) nameTag(t, label, w, h, wide)
    }
  }
}
