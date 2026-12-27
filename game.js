import { rules, maps, sizes, createRound, observe, step } from './engine.js'
import { terrain, portrait, draw, effects, hasParticles } from './art.js'
import { api, privatePreview } from './api.js'
import './leaderboard.js'

const $ = selector => document.querySelector(selector)
const arenaMain = $('#arenaMain')
const scoreboard = $('.scoreboard')
const brawlBar = $('#brawlBar')
const brawlGrid = $('#brawlGrid')
const teams = [...document.querySelectorAll('.team')]
const brawlCards = [...document.querySelectorAll('.brawlCard')]
const timeEl = $('#time')
const roundEl = $('#round')
const brawlTimeEl = $('#brawlTime')
const brawlRoundEl = $('#brawlRound')
const scoreCanvases = [...document.querySelectorAll('.score canvas')]
const teamAmmoNodes = teams.map(() => [])
const teamAmmoShown = teams.map(() => -1)
const scoreShown = scoreCanvases.map(() => null)
const brawlCardState = brawlCards.map(card => ({
  card,
  ammoEl: card.querySelector('.brawlAmmo'),
  winsEl: card.querySelector('.brawlWins'),
  ammoRows: [],
  ammoNodes: [],
  dead: null,
  winner: null,
  winsText: null,
  unitDead: [],
  unitAmmo: [],
  singleAmmo: -1
}))
let lastTimeText = null, lastRoundText = null
let lastBrawlTimeText = null, lastBrawlRoundText = null
let boardDirty = false
const mode1v1 = $('#mode1v1')
const modeBrawl = $('#modeBrawl')
const countButtons = [...document.querySelectorAll('.brawlCount button')]
const brawlTop4 = $('#brawlTop4')
const top2Match = $('#top2Match')
const toggleNames = $('#toggleNames')
const fullBtn = $('#full')
const fieldFull = $('#fieldFull')
const fsPlay = $('#fsPlay')
const fsNames = $('#fsNames')
const fsRotate = $('#fsRotate')
const fsExit = $('#fsExit')
const level = $('#level')
const complexity = $('#complexity')
const start = $('#start')
const notice = $('#notice')
const ruling = $('#ruling')
const sideNames = ['蓝方','红方','紫方','金方']
let players = []
const playerSeason = p => p.draft ? '草稿' : p.season
const playerLabel = p => [p.name+' '+p.version,playerSeason(p)].filter(Boolean).join(' · ')
const playerOption = p => new Option(playerLabel(p)+(p.completedAt ? ' · '+p.completedAt : ''),p.id)
const playerKey = p => p.id ? p.id.replace(/^draft:/,'') : p.name+'@'+p.version
const digits = [
  ['0111110','1100011','1100011','1100011','1100011','1100011','1100011','1100011','0111110'],
  ['0011000','0111000','0011000','0011000','0011000','0011000','0011000','0011000','1111110'],
  ['0111110','1100011','0000011','0000011','0111110','1100000','1100000','1100000','1111111'],
  ['1111110','0000011','0000011','0000011','0011110','0000011','0000011','0000011','1111110'],
  ['1100011','1100011','1100011','1100011','1111111','0000011','0000011','0000011','0000011'],
  ['1111111','1100000','1100000','1100000','1111110','0000011','0000011','0000011','1111110'],
  ['0111110','1100000','1100000','1100000','1111110','1100011','1100011','1100011','0111110'],
  ['1111111','0000011','0000011','0000110','0001100','0001100','0011000','0011000','0011000'],
  ['0111110','1100011','1100011','1100011','0111110','1100011','1100011','1100011','0111110'],
  ['0111110','1100011','1100011','1100011','0111111','0000011','0000011','0000011','0111110']
]
let mode = '1v1', savedLevel = 'random'
let brawlTargetCount = 4, brawlActiveCount = 4, brawlTeamSize = 1, brawlInitialized = false
let game, memory, score, running, gap, speed=1, elapsed=0
let sound=true, showNames=false, audio
let pair, replay, loading, topLoading = false, roundFaults = []
let pendingMatchup = (() => {
  const params = new URLSearchParams(location.hash.slice(1))
  const a = params.get('blue'), b = params.get('red')
  return a && b ? { a, b } : null
})()

const isBrawl = () => mode==='brawl'
const activeCards = () => brawlCards.slice(0, brawlActiveCount)
const selected = () => (isBrawl() ? activeCards() : teams).map(el=>players[el.querySelector('select').selectedIndex])
const tankLabels = () => pair?.map(p => {
  if (!p) return ''
  const name = p.name.length>18 ? p.name.slice(0,18)+'…' : p.name
  return p.version ? name+' '+p.version : name
})
const formatClock = seconds => {
  const s = Math.max(0, seconds)
  return String(Math.floor(s/60)).padStart(2,'0')+':'+String(s%60).padStart(2,'0')
}
const versionNum = v => Number(String(v).replace(/^v/i,'')) || 0

function shuffleList(items) {
  const list = [...items]
  for (let i=list.length-1; i>0; i--) {
    const j = Math.floor(Math.random()*(i+1))
    ;[list[i],list[j]] = [list[j],list[i]]
  }
  return list
}

function brawlPoolIndices() {
  const s2 = players.reduce((acc, p, idx) => (p.season==='S2' && !p.draft && acc.push(idx), acc), [])
  const pool = s2.length>=2 ? s2 : players.map((_, idx) => idx)
  const latestByName = new Map()
  for (const idx of pool) {
    const p = players[idx], cur = latestByName.get(p.name)
    if (cur===undefined || versionNum(p.version)>versionNum(players[cur].version)) latestByName.set(p.name, idx)
  }
  const flagships = shuffleList([...latestByName.values()])
  const flagshipSet = new Set(flagships)
  const rest = shuffleList(pool.filter(idx => !flagshipSet.has(idx)))
  return [...flagships, ...rest]
}

function syncBrawlAmmoMarkup() {
  const units = brawlTeamSize > 1 ? brawlTeamSize : 1
  brawlCardState.forEach(st => {
    const ammo = st.ammoEl
    if (Number(ammo.dataset.units) === units) return
    ammo.dataset.units = String(units)
    ammo.classList.toggle('multi', units > 1)
    ammo.replaceChildren()
    st.ammoRows = []
    st.ammoNodes = []
    st.unitDead = []
    st.unitAmmo = []
    st.singleAmmo = -1
    if (units > 1) {
      for (let u = 0; u < units; u++) {
        const row = document.createElement('div')
        row.className = 'brawlUnit'
        const bars = []
        for (let j = 0; j < rules.ammo; j++) {
          const bar = document.createElement('i')
          row.append(bar)
          bars.push(bar)
        }
        ammo.append(row)
        st.ammoRows.push(row)
        st.ammoNodes.push(bars)
        st.unitDead.push(null)
        st.unitAmmo.push(-1)
      }
    } else {
      for (let j = 0; j < rules.ammo; j++) {
        const bar = document.createElement('i')
        ammo.append(bar)
        st.ammoNodes.push(bar)
      }
    }
  })
}

function syncBrawlSlots() {
  brawlActiveCount = brawlTeamSize > 1
    ? brawlTargetCount
    : (players.length>=2 ? Math.min(brawlTargetCount, players.length) :
        players.length===1 ? 2 : brawlTargetCount)
  brawlGrid.style.setProperty('--slots', brawlActiveCount)
  brawlCards.forEach((card, i) => { card.hidden = i>=brawlActiveCount })
  countButtons.forEach(btn => {
    const active = Number(btn.dataset.count)===brawlTargetCount && (Number(btn.dataset.team) || 1)===brawlTeamSize
    btn.setAttribute('aria-pressed', String(active))
  })
  syncBrawlAmmoMarkup()
}

function rollBrawlPlayers() {
  syncBrawlSlots()
  if (!players.length) return
  const picks = brawlPoolIndices()
  brawlCards.forEach((card, i) => {
    card.querySelector('select').selectedIndex = picks[i % picks.length]
  })
  brawlInitialized = true
}

function updateBoard() {
  boardDirty = false
  const left = Math.ceil(game.rules.duration-game.tick/game.rules.hz)
  const clockText = formatClock(left)
  const roundText = '第 '+game.round+' 回合'
  if (isBrawl()) {
    if (lastBrawlTimeText !== clockText) {
      lastBrawlTimeText = clockText
      brawlTimeEl.textContent = clockText
    }
    if (lastBrawlRoundText !== roundText) {
      lastBrawlRoundText = roundText
      brawlRoundEl.textContent = roundText
    }
    for (let i = 0; i < brawlActiveCount; i++) {
      const st = brawlCardState[i]
      if (brawlTeamSize > 1) {
        const base = i * brawlTeamSize
        if (base >= game.tanks.length) continue
        let allDead = true
        for (let u = 0; u < brawlTeamSize; u++) {
          const t = game.tanks[base + u]
          const alive = !!t?.alive
          if (alive) allDead = false
          const dead = !alive
          if (st.unitDead[u] !== dead) {
            st.unitDead[u] = dead
            st.ammoRows[u].classList.toggle('unitDead', dead)
          }
          const shownAmmo = alive ? t.ammo : 0
          if (st.unitAmmo[u] !== shownAmmo) {
            st.unitAmmo[u] = shownAmmo
            const bars = st.ammoNodes[u]
            for (let j = 0; j < bars.length; j++) bars[j].classList.toggle('empty', j >= shownAmmo)
          }
        }
        if (st.dead !== allDead) {
          st.dead = allDead
          st.card.classList.toggle('dead', allDead)
        }
      } else {
        const t = game.tanks[i]
        if (!t) continue
        const dead = !t.alive
        if (st.dead !== dead) {
          st.dead = dead
          st.card.classList.toggle('dead', dead)
        }
        const ammo = t.ammo
        if (st.singleAmmo !== ammo) {
          st.singleAmmo = ammo
          const bars = st.ammoNodes
          for (let j = 0; j < bars.length; j++) bars[j].classList.toggle('empty', j >= ammo)
        }
      }
      const win = gap > 0 && game.winner === i
      if (st.winner !== win) {
        st.winner = win
        st.card.classList.toggle('winner', win)
      }
      const text = String(score[i] ?? 0)
      if (st.winsText !== text) {
        st.winsText = text
        st.winsEl.textContent = text
        st.winsEl.setAttribute('aria-label', sideNames[i]+' '+text+' 胜')
      }
    }
    return
  }
  if (lastTimeText !== clockText) {
    lastTimeText = clockText
    timeEl.textContent = clockText
  }
  if (lastRoundText !== roundText) {
    lastRoundText = roundText
    roundEl.textContent = roundText
  }
  for (let i = 0; i < scoreCanvases.length; i++) {
    const ammo = game.tanks[i].ammo
    if (teamAmmoShown[i] !== ammo) {
      teamAmmoShown[i] = ammo
      const bars = teamAmmoNodes[i]
      for (let j = 0; j < bars.length; j++) bars[j].classList.toggle('empty', j >= ammo)
    }
    const text = String(score[i])
    if (scoreShown[i] === text) continue
    scoreShown[i] = text
    const canvas = scoreCanvases[i]
    canvas.dataset.score = text
    canvas.width = 8*text.length-1
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = getComputedStyle(teams[i]).color
    for (let j=0; j<text.length; j++) {
      digits[text[j]].forEach((row,y) => [...row].forEach((bit,x) => {
        if (bit==='1') ctx.fillRect(x+j*8,y,1,1)
      }))
    }
    canvas.setAttribute('aria-label',(i?'红方 ':'蓝方 ')+score[i]+' 分')
  }
}

function nextRound(round,seed) {
  if (isBrawl()) {
    syncBrawlSlots()
    complexity.hidden = false
    game = createRound('random',round,seed,complexity.value,{
      brawl: true, players: brawlActiveCount,
      ...(brawlTeamSize > 1 ? { teamSize: brawlTeamSize } : {})
    })
    pair = selected()
    replay = null
    loading = false
    roundFaults = []
    ruling.hidden = true
    $('.location span').textContent = '随机 · '+maps[game.map]
    level.title = game.rules.width+' × '+game.rules.height+'  #'+game.seed
    memory = Array.from({ length: game.tanks.length }, () => ({}))
  } else {
    const mapMode = level.value
    const map = mapMode==='rotate' ? round%maps.length : mapMode==='random' ? mapMode : Number(mapMode)
    complexity.hidden = mapMode!=='random'
    game = createRound(map,round,seed,complexity.value)
    pair = selected()
    replay = null
    loading = false
    $('.location span').textContent = (mapMode==='random' ? '随机 · ' : mapMode==='rotate' ? '轮换 · ' : '')+maps[game.map]
    level.title = game.rules.width+' × '+game.rules.height+(mapMode==='random' ? '  #'+game.seed : '')
    memory = [{},{}]
  }
  gap = 0
  notice.hidden = true
  terrain(game)
  effects(game)
  draw(game,0,showNames ? tankLabels() : null)
  updateBoard()
}

function setPlaying(value) {
  const wasRunning = running
  running = Boolean(value)
  document.body.classList.toggle('battle-running', running)
  const icon = running ? '#pause' : '#play'
  const label = running ? '暂停对战' :
    game.round>1 || game.tick ? '继续对战' : '开始对战'
  start.querySelector('use').setAttribute('href', icon)
  start.querySelector('span').textContent = label
  fsPlay.querySelector('use').setAttribute('href', icon)
  fsPlay.title = fsPlay.ariaLabel = label
  if (wasRunning && !running) window.dispatchEvent(new Event('boardflush'))
}

function showTeams() {
  if (isBrawl()) {
    syncBrawlSlots()
    activeCards().forEach((card, i) => {
      const select = card.querySelector('select')
      select.disabled = !players.length
      select.title = select.selectedOptions[0]?.text ?? '等待选手'
      card.querySelector('strong').textContent = players.length && pair[i] ? pair[i].name+' '+pair[i].version : '等待选手'
    })
    start.disabled = fsPlay.disabled = !players.length
    brawlTop4.disabled = topLoading || !players.length
    return
  }
  teams.forEach((team,i) => {
    const select = team.querySelector('select')
    select.disabled = !players.length
    select.title = select.selectedOptions[0]?.text ?? '等待选手'
    team.querySelector('strong').textContent = players.length && pair[i] ? pair[i].name+' '+pair[i].version : '等待选手'
    team.querySelector('.ammo').dataset.season = players.length && pair[i] ? playerSeason(pair[i]) ?? '' : ''
  })
  start.disabled = fsPlay.disabled = !players.length
  top2Match.disabled = topLoading || !players.length
}

function reset() {
  score = isBrawl() ? Array(brawlCards.length).fill(0) : [0,0]
  elapsed = 0
  ruling.hidden = true
  nextRound(1)
  showTeams()
  setPlaying(false)
}

function applyModeUI(nextMode) {
  mode = nextMode
  const brawl = isBrawl()
  mode1v1.setAttribute('aria-pressed', !brawl)
  modeBrawl.setAttribute('aria-pressed', brawl)
  arenaMain.classList.toggle('brawl', brawl)
  scoreboard.hidden = brawl
  brawlBar.hidden = !brawl
  top2Match.hidden = brawl
  if (brawl) {
    savedLevel = level.value
    level.value = 'random'
    level.disabled = true
  } else {
    level.disabled = false
    level.value = savedLevel
  }
}

function setMode(nextMode) {
  if (nextMode===mode) return
  setPlaying(false)
  applyModeUI(nextMode)
  if (isBrawl()) rollBrawlPlayers()
  reset()
}

function wakeAudio() {
  try {
    audio ??= new AudioContext()
    if (audio.state === 'suspended') audio.resume().catch(() => {})
  } catch {}
}

function effect(type) {
  if (!audio || audio.state !== 'running') return
  const tone = audio.createOscillator(), gain = audio.createGain()
  const now = audio.currentTime
  const [freq,duration] = type==='shot' ? [170,.12] : type==='hit' ? [100,.45] : [760,.045]
  tone.type = type==='hit' ? 'sawtooth' : 'triangle'
  tone.frequency.setValueAtTime(freq,now)
  tone.frequency.exponentialRampToValueAtTime(freq/4,now+duration)
  gain.gain.setValueAtTime(.13,now)
  gain.gain.exponentialRampToValueAtTime(.001,now+duration)
  tone.connect(gain).connect(audio.destination)
  tone.start()
  tone.stop(now+duration)
}

async function loadReplay(current) {
  loading = true
  notice.textContent = '正在准备对战…'
  notice.hidden = false
  try {
    const result = isBrawl()
      ? await api('brawl',{
          players: pair.map(p=>p.id), map: 'random',
          seed: current.seed, round: current.round, complexity: complexity.value,
          ...(brawlTeamSize > 1 ? { teamSize: brawlTeamSize } : {})
        })
      : await api('watch',{
          a: pair[0].id, b: pair[1].id, map: current.seed===undefined ? current.map : 'random',
          seed: current.seed, round: current.round, complexity: complexity.value
        })
    if (game!==current) return
    replay = result
    notice.hidden = true
  } catch (error) {
    if (game!==current) return
    setPlaying(false)
    notice.textContent = error.message
  } finally {
    if (game===current) loading = false
  }
}

function showRuling(side) {
  const {ticks,opening,error,winner,actions} = replay
  const names = pair.map((p,i)=>side[i]+' '+p.name+' '+p.version)
  const reason = error.replaceAll('执行超过硬时限','执行超过硬时限（3 秒无响应）')
    .replace(/[AB] 方/g, label => names[label==='A 方' ? 0 : 1]+' ')
  const result = winner<0 ? '双方判平' : side[1-winner]+'判负，'+names[winner]+' 获胜'
  notice.textContent = winner<0 ? '裁判判平' : side[1-winner]+'判负，'+side[winner]+'得分'
  ruling.textContent = '第 '+game.round+' 回合 · 第 '+(ticks+1)+' 步（tick '+ticks+'） · 种子 '+opening.seed+
    ' · '+reason+'，'+result+(actions ? '' : '。本局未能保存回放。')
  ruling.hidden = false
}

function showBrawlFaults() {
  if (!roundFaults.length) return
  const parts = roundFaults.map(f => {
    const team = game.tanks[f.side]?.team ?? f.side
    const p = pair[team]
    const unit = brawlTeamSize > 1 ? ' #' + ((f.side % brawlTeamSize) + 1) : ''
    const label = (sideNames[team] ?? '')+(p ? ' '+p.name+' '+p.version : '')+unit
    return label+'（tick '+f.tick+'：'+f.error+'）'
  })
  ruling.textContent = '第 '+game.round+' 回合 · 异常淘汰：'+parts.join('；')
  ruling.hidden = false
}

function advance() {
  if (gap>0) {
    if (--gap===0) nextRound(game.round+1)
    return
  }
  if (!privatePreview && !replay) {
    loadReplay(game)
    return
  }
  if (isBrawl() && replay?.faults?.length) {
    let faulted = false
    for (const f of replay.faults) {
      if (f.tick===game.tick && game.tanks[f.side]?.alive) {
        game.tanks[f.side].alive = false
        roundFaults.push(f)
        faulted = true
      }
    }
    if (faulted) showBrawlFaults()
  }
  const actions = privatePreview
    ? game.tanks.map((t, idx) => t.alive ? pair[t.team ?? idx].decide(observe(game, idx), memory[idx]) : { move: 0, turn: 0, fire: false })
    : replay.actions?.[game.tick]
  if (actions) {
    step(game, actions)
    effects(game)
    if (sound && game.events.length) [...new Set(game.events.map(e => e.type))].forEach(effect)
  } else if (replay?.error || (isBrawl() && replay && game.tick>=replay.ticks)) {
    game.winner = replay.winner
  } else {
    setPlaying(false)
    notice.hidden = false
    notice.textContent = '回放与对局不同步，请重置比赛'
    return
  }
  if (game.winner!==null) {
    if (game.winner>=0) score[game.winner]++
    if (isBrawl()) {
      if (replay?.error) {
        ruling.textContent = '第 '+game.round+' 回合 · '+replay.error
        ruling.hidden = false
        notice.textContent = game.winner<0 ? '平局' : sideNames[game.winner]+'获胜'
      } else if (game.winner<0) {
        notice.textContent = '平局'
      } else {
        const w = pair[game.winner]
        notice.textContent = sideNames[game.winner]+'获胜'+(w ? ' · '+w.name+' '+w.version : '')
      }
    } else {
      const selfHit = game.events.some(e => e.type==='hit' && e.owner===e.id)
      const side = ['蓝方','红方']
      if (replay?.error) showRuling(side)
      else notice.textContent = game.winner<0 ? '平局' : selfHit
        ? side[1-game.winner]+'误伤自己，'+side[game.winner]+'得分'
        : side[game.winner]+'赢下本回合'
    }
    notice.hidden = false
    gap = rules.hz*2
  }
  boardDirty = true
}

let last=performance.now()
function frame(now) {
  const dt = Math.min(.1,(now-last)/1000)
  last = now
  let stepped = false
  if (running && !loading) {
    elapsed += dt*speed*rules.hz
    while (elapsed>=1 && running && !loading) {
      elapsed--
      advance()
      stepped = true
    }
  }
  if (boardDirty) updateBoard()
  if (running && !loading && (stepped || hasParticles())) {
    draw(game,dt*speed,showNames ? tankLabels() : null)
  }
  requestAnimationFrame(frame)
}

function findPlayerIndex(id) {
  const exact = players.findIndex(p=>p.id===id)
  if (exact>=0) return exact
  const canonical = id.replace(/^draft:/,'')
  return players.findIndex(p=>playerKey(p)===canonical)
}

function watchMatchup(a, b, autoplay = true) {
  const ia = findPlayerIndex(a), ib = findPlayerIndex(b)
  if (ia<0 || ib<0) return false
  if (isBrawl()) {
    setPlaying(false)
    applyModeUI('1v1')
  }
  teams[0].querySelector('select').selectedIndex = ia
  teams[1].querySelector('select').selectedIndex = ib
  reset()
  if (autoplay) {
    wakeAudio()
    setPlaying(true)
  }
  if (window.innerWidth < 1100) window.scrollTo({ top: 0, behavior: 'smooth' })
  return true
}

level.add(new Option('随机地图','random'))
level.add(new Option('轮换固定','rotate'))
maps.forEach((name,i) => level.add(new Option(name+'  '+sizes[i].width+' × '+sizes[i].height,i)))
level.onchange = () => nextRound(game.round+(gap>0 ? 1 : 0))
complexity.onchange = () => nextRound(game.round+(gap>0 ? 1 : 0),gap ? undefined : game.seed)
$('#shuffle').onclick = () => {
  if (!isBrawl()) level.value = 'random'
  nextRound(game.round+(gap>0 ? 1 : 0))
}
mode1v1.onclick = () => setMode('1v1')
modeBrawl.onclick = () => setMode('brawl')
countButtons.forEach(btn => btn.onclick = () => {
  const nextCount = Number(btn.dataset.count)
  const nextTeam = Number(btn.dataset.team) || 1
  if (nextCount===brawlTargetCount && nextTeam===brawlTeamSize) return
  brawlTargetCount = nextCount
  brawlTeamSize = nextTeam
  const prevActive = brawlActiveCount
  syncBrawlSlots()
  if (brawlActiveCount>prevActive && players.length) {
    const used = new Set(brawlCards.slice(0, prevActive).map(c => c.querySelector('select').selectedIndex))
    const candidates = brawlPoolIndices().filter(idx => !used.has(idx))
    for (let i=prevActive; i<brawlActiveCount; i++) {
      brawlCards[i].querySelector('select').selectedIndex = candidates.shift() ?? (i % players.length)
    }
  }
  reset()
})
async function pickTopEntrants(n) {
  let ranked = []
  if (!privatePreview) {
    try {
      const snapshot = await api('leaderboard')
      const seen = new Set()
      for (const row of snapshot.rows ?? []) {
        const idx = findPlayerIndex(row.id)
        if (idx>=0 && !seen.has(idx)) { seen.add(idx); ranked.push(idx) }
      }
    } catch {}
  }
  if (ranked.length>=2) return ranked.slice(0, n)
  return players.length===1 ? [0, 0] : players.slice(0, n).map((_, i) => i)
}

$('#brawlRoll').onclick = () => {
  rollBrawlPlayers()
  reset()
}
brawlTop4.onclick = async () => {
  if (topLoading || !players.length) return
  topLoading = true
  brawlTop4.disabled = true
  try {
    const picked = await pickTopEntrants(4)
    if (!isBrawl() || !players.length) return
    brawlTargetCount = brawlTeamSize > 1 ? 4 : Math.max(2, Math.min(4, picked.length))
    syncBrawlSlots()
    for (let i=0; i<brawlActiveCount; i++) {
      brawlCards[i].querySelector('select').selectedIndex = picked[i % picked.length]
    }
    brawlInitialized = true
    reset()
    wakeAudio()
    setPlaying(true)
  } finally {
    topLoading = false
    showTeams()
  }
}
top2Match.onclick = async () => {
  if (topLoading || !players.length) return
  topLoading = true
  top2Match.disabled = true
  try {
    const picked = await pickTopEntrants(2)
    if (isBrawl() || !players.length) return
    teams[0].querySelector('select').selectedIndex = picked[0]
    teams[1].querySelector('select').selectedIndex = picked[1] ?? picked[0]
    reset()
    wakeAudio()
    setPlaying(true)
  } finally {
    topLoading = false
    showTeams()
  }
}
teams.forEach((team,i) => {
  const select = team.querySelector('select')
  select.onchange = reset
  portrait(team.querySelector('canvas'),i)
  const ammo = team.querySelector('.ammo')
  for (let j=0; j<rules.ammo; j++) {
    const bar = document.createElement('i')
    ammo.append(bar)
    teamAmmoNodes[i].push(bar)
  }
})
brawlCards.forEach((card,i) => {
  const select = card.querySelector('select')
  select.onchange = reset
  portrait(card.querySelector('canvas'),i)
})
syncBrawlAmmoMarkup()

let rosterKey, rosterRequest = 0
function updatePlayers(list) {
  const filtered = privatePreview ? list : list.filter(p=>p.season==='S2' || p.draft)
  const next = filtered.length ? filtered : list
  const key = JSON.stringify(next)
  if (key===rosterKey) return
  const teamSelects = teams.map(team=>team.querySelector('select'))
  const brawlSelects = brawlCards.map(card=>card.querySelector('select'))
  let missing1v1 = false, missingBrawl = false
  const s2 = next.reduce((acc, p, idx) => (p.season==='S2' && acc.push(idx), acc), [])
  const defaults = s2.length>=2 ? s2 : s2.length===1 && next.length>1 ? [s2[0], s2[0] ? 0 : 1] : [0, Math.min(1, next.length-1)]
  teamSelects.forEach((select,i) => {
    const previous = players[select.selectedIndex]
    const index = previous ? next.findIndex(p=>playerKey(p)===playerKey(previous)) : -1
    if (previous && index<0) missing1v1 = true
    select.replaceChildren(...next.map(playerOption))
    select.selectedIndex = index>=0 ? index : (next.length ? defaults[i] : -1)
  })
  brawlSelects.forEach((select,i) => {
    const previous = brawlInitialized ? players[select.selectedIndex] : null
    const index = previous ? next.findIndex(p=>playerKey(p)===playerKey(previous)) : -1
    if (previous && index<0 && i<brawlActiveCount) missingBrawl = true
    select.replaceChildren(...next.map(playerOption))
    select.selectedIndex = index>=0 ? index : (next.length ? i % next.length : -1)
  })
  players = next
  rosterKey = key
  if (pendingMatchup) {
    const { a, b } = pendingMatchup
    pendingMatchup = null
    if (watchMatchup(a, b, false)) return
  }
  if (isBrawl()) {
    if (!brawlInitialized || missingBrawl) {
      rollBrawlPlayers()
      reset()
      return
    }
  } else if (missing1v1) {
    reset()
    return
  }
  pair = selected()
  showTeams()
  if (game && showNames && !running) draw(game,0,tankLabels())
}

async function loadPlayers() {
  const token = ++rosterRequest
  try {
    const {players:entries} = await api('players')
    if (token!==rosterRequest) return
    updatePlayers(entries)
  } catch {}
}

function togglePlay() {
  if (start.disabled) return
  wakeAudio()
  setPlaying(!running)
}
let battleFullscreen = false, battleRotated = false
let nativeFullscreenOwned = false, nativeFullscreenActive = false
const nativeFullscreenEl = () => document.fullscreenElement || document.webkitFullscreenElement || null

function exitNativeFullscreen() {
  const exit = document.exitFullscreen ?? document.webkitExitFullscreen
  if (!exit || !nativeFullscreenEl()) return
  try {
    const res = exit.call(document)
    if (res && typeof res.catch === 'function') res.catch(() => {})
  } catch {}
}

function syncFullscreenOrientation() {
  const portrait = window.innerHeight > window.innerWidth
  fsRotate.hidden = !portrait
  if (!portrait && battleRotated) {
    battleRotated = false
    document.body.classList.remove('battle-rotated')
  }
  fsRotate.setAttribute('aria-pressed', String(battleRotated))
  fsRotate.title = fsRotate.ariaLabel = battleRotated ? '还原竖屏' : '横屏旋转 90°'
}

function setBattleFullscreen(on) {
  const next = Boolean(on)
  if (next === battleFullscreen) return
  battleFullscreen = next
  document.body.classList.toggle('battle-fullscreen', next)
  const label = next ? '退出全屏' : '全屏观看战斗'
  for (const btn of [fullBtn, fieldFull]) {
    btn.setAttribute('aria-pressed', String(next))
    btn.title = btn.ariaLabel = label
  }
  battleRotated = false
  document.body.classList.remove('battle-rotated')
  syncFullscreenOrientation()
  if (next) {
    const root = document.documentElement
    const req = root.requestFullscreen ?? root.webkitRequestFullscreen
    if (req && !nativeFullscreenEl()) {
      nativeFullscreenOwned = true
      try {
        const res = req.call(root)
        if (res && typeof res.catch === 'function') {
          res.catch(() => { nativeFullscreenOwned = false })
        }
      } catch {
        nativeFullscreenOwned = false
      }
    }
  } else {
    nativeFullscreenOwned = false
    nativeFullscreenActive = false
    if (nativeFullscreenEl()) exitNativeFullscreen()
    window.dispatchEvent(new Event('boardflush'))
  }
}

function onFullscreenChange() {
  const active = !!nativeFullscreenEl()
  if (active) {
    if (battleFullscreen) {
      nativeFullscreenActive = true
    } else if (nativeFullscreenOwned) {
      nativeFullscreenOwned = false
      exitNativeFullscreen()
    }
  } else if (battleFullscreen && (nativeFullscreenActive || nativeFullscreenOwned)) {
    nativeFullscreenActive = false
    nativeFullscreenOwned = false
    setBattleFullscreen(false)
  } else {
    nativeFullscreenActive = false
  }
}

start.onclick = fsPlay.onclick = togglePlay
window.addEventListener('keydown', event => {
  if (event.key==='Escape' && battleFullscreen && !document.querySelector('dialog[open]')) {
    event.preventDefault()
    setBattleFullscreen(false)
    return
  }
  if (event.code!=='Space' || event.ctrlKey || event.altKey || event.metaKey || start.disabled) return
  if (document.querySelector('dialog[open]')) return
  const ignore = 'input,textarea,select,#matrix td,#leagueHost button,#leagueHost a'
  if ([event.target, document.activeElement].some(el => el instanceof Element && (el.isContentEditable || el.closest(ignore)))) return
  event.preventDefault()
  if (!event.repeat) togglePlay()
})
$('#restart').onclick = reset
const rates = document.querySelectorAll('.rates button')
rates.forEach((button,i) => button.onclick = () => {
  speed = 2**i
  rates.forEach(el => el.setAttribute('aria-pressed',el===button))
})
function toggleTankNames() {
  showNames = !showNames
  const label = showNames ? '隐藏坦克名称' : '显示坦克名称'
  for (const btn of [toggleNames, fsNames]) {
    btn.setAttribute('aria-pressed', String(showNames))
    btn.title = btn.ariaLabel = label
  }
  if (game) draw(game,0,showNames ? tankLabels() : null)
}
toggleNames.onclick = fsNames.onclick = toggleTankNames
$('#volume').onclick = () => {
  sound = !sound
  $('#volume use').setAttribute('href',sound ? '#sound' : '#mute')
  $('#volume').ariaLabel = $('#volume').title = sound ? '静音' : '开启音效'
}
fullBtn.onclick = fieldFull.onclick = () => setBattleFullscreen(!battleFullscreen)
fsExit.onclick = () => setBattleFullscreen(false)
fsRotate.onclick = () => {
  if (!battleFullscreen || window.innerHeight <= window.innerWidth) return
  battleRotated = !battleRotated
  document.body.classList.toggle('battle-rotated', battleRotated)
  syncFullscreenOrientation()
}
document.addEventListener('fullscreenchange', onFullscreenChange)
document.addEventListener('webkitfullscreenchange', onFullscreenChange)
window.addEventListener('resize', syncFullscreenOrientation)
syncFullscreenOrientation()

window.addEventListener('watchmatchup', ({ detail }) => watchMatchup(detail.a, detail.b))

reset()
if (privatePreview) {
  updatePlayers((await import('./agents/roster.js')).players)
} else {
  window.addEventListener('rosterchange',loadPlayers)
  loadPlayers()
  setInterval(() => {
    if (!document.hidden) loadPlayers()
  },30000)
}
requestAnimationFrame(frame)
