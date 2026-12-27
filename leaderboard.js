import { initialStandings, readStandings } from './standings.js'
import { api, privatePreview, staticSite, rosterChanged } from './api.js'

const $ = selector => document.querySelector(selector)
const host = $('#leagueHost')
const inArena = !!$('#arena')
const template = new DOMParser().parseFromString(`
  <section id="leaderboard">
    <div class="heading">
      <h2 id="rankingTitle">
        <svg viewBox="0 0 22 22" aria-hidden="true">
          <path fill="#b97622" d="M6 2h10v2h5v6h-2v2h-4v2h-2v3h4v4H5v-4h4v-3H7v-2H3v-2H1V4h5z"/>
          <path fill="#ffcd45" d="M5 1h12v2h4v6h-2v2h-4v2h-3v3h3v2H7v-2h3v-3H7v-2H3V9H1V3h4z"/>
          <path fill="#101319" d="M3 5h2v4H3zm14 0h2v4h-2zM6 18h10v2H6z"/>
          <path fill="#fff1a7" d="M5 1h12v2H5zm2 3h2v5H7z"/>
        </svg>排行榜
      </h2>
      <div class="leagueTools">
        <select id="seasonSelect" aria-label="榜单赛季">
          <option value="current">S2 赛季</option>
          <option value="S1" hidden>S1 存档</option>
          <option value="previous" hidden>旧版存档</option>
        </select>
        <button id="rankRemaining" hidden>补赛</button>
        <button id="openEntry" class="primary" disabled><svg viewBox="0 0 24 24"><path d="M12 4v16M4 12h16"/></svg>报名</button>
      </div>
    </div>
    <div id="publishedStatus" aria-live="polite">读取成绩中…</div>
    <a class="localLink" id="localRanking" href="http://127.0.0.1:34187/#leaderboard" target="_blank" rel="noopener" hidden>打开本机排行榜</a>
    <div class="leagueProgress">
      <span id="leagueStatus" role="status"></span>
      <progress id="leagueProgress" aria-label="已完成对局" hidden></progress>
    </div>
    <div class="tableWrap">
      <table class="standings" aria-labelledby="rankingTitle" aria-describedby="publishedStatus">
        <thead>
          <tr><th>排名</th><th>脚本</th><th>Elo</th><th>胜</th><th>平</th><th>负</th><th>场次</th><th>胜率</th><th>Token</th></tr>
        </thead>
        <tbody id="leagueRows"></tbody>
      </table>
    </div>
    <section id="matchups" hidden>
      <div class="heading">
        <h2>两两胜率</h2>
        <button id="expandMatrix" type="button"><svg viewBox="0 0 24 24"><path d="M4 9V4h5m6 0h5v5M4 15v5h5m6 0h5v-5"/></svg>展开</button>
      </div>
      <div class="tableWrap"><table id="matrix" class="matrixTable" aria-label="两两胜率矩阵"></table></div>
    </section>
  </section>
  <dialog id="matrixDialog" aria-labelledby="matrixDialogTitle">
    <div class="matrixShell">
      <div class="heading">
        <h2 id="matrixDialogTitle">两两胜率</h2>
        <button class="icon" id="closeMatrix" type="button" aria-label="关闭"><svg viewBox="0 0 24 24"><path d="M5 5l14 14M5 19 19 5"/></svg></button>
      </div>
      <div class="matrixWrap"><table id="matrixFull" class="matrixTable" aria-label="两两胜率完整矩阵"></table></div>
    </div>
  </dialog>
  <dialog id="entryDialog" aria-labelledby="entryTitle">
    <div class="heading">
      <h2 id="entryTitle">提交脚本 · S2</h2>
      <button class="icon" id="closeEntry" aria-label="关闭"><svg><use href="#close"/></svg></button>
    </div>
    <form id="leagueForm" class="matchForm">
      <fieldset>
        <label>名称<input id="entryName" maxlength="32" required placeholder="Falcon"></label>
        <label>版本<input id="entryVersion" required value="v1" pattern="v[1-9][0-9]{0,5}" title="例如 v1 或 v2"></label>
        <label>路线<input id="entryRoute" maxlength="40" required placeholder="预判躲弹"></label>
        <div class="entryCost">
          <label>模型<input id="entryModel" pattern="(?=.*\\S)(?!.*\\p{C})\\s*.{1,100}\\s*" title="最多 100 字，不能包含控制字符" required></label>
          <label>消耗（tokens）<input id="entryTokens" type="number" min="0" max="9007199254740991" step="1" required></label>
        </div>
        <div class="sourceTools">
          <label for="entrySource">decide(state, memory)</label>
          <input type="file" id="entryFile" accept=".js,.mjs" hidden>
          <button id="importScript" type="button">导入文件</button>
        </div>
        <textarea id="entrySource" spellcheck="false" required placeholder="export default function decide(state, memory) {&#10;  return { move: 1, turn: 0, fire: true }&#10;}"></textarea>
        <div id="entryMessage" role="alert"></div>
        <div class="formActions">
          <span id="entryRules"></span>
          <button class="primary" type="submit" id="runLeague">参加排位</button>
        </div>
      </fieldset>
    </form>
  </dialog>
`, 'text/html')
host.append(...template.body.children)
const form = $('#leagueForm')
const fields = form.querySelector('fieldset')
const seasons = $('#seasonSelect')
const entry = $('#entryDialog')
const matrixDialog = $('#matrixDialog')
const status = $('#leagueStatus')
const progress = $('#leagueProgress')
const rows = $('#leagueRows')
const published = $('#publishedStatus')
const matrixTable = $('#matrix')
const matrixFull = $('#matrixFull')
const back = $('#backToArena')
const difficulty = { easy:'简单', standard:'标准', complex:'复杂' }
if (privatePreview) {
  seasons.options[2].hidden = false
  seasons.value = 'previous'
  seasons.options[0].disabled = true
  $('#localRanking').hidden = false
}
if (staticSite) {
  $('#openEntry').hidden = true
  $('#openEntry').disabled = true
  $('#rankRemaining').hidden = true
  entry.hidden = true
  seasons.options[2].hidden = true
}
const BOARD_PLAY_INTERVAL = 20000
let mine = new URLSearchParams(location.hash.slice(1)).get('entry')
let request = 0, lastMatrix = null, lastTableKey = '', lastMatrixKey = ''
let lastRefreshAt = 0, pendingBoard = false, throttleTimer = 0

if (back && history.length>1 && [back.href, new URL('./',location.href).href].includes(document.referrer)) {
  back.onclick = event => {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    history.back()
  }
}

function winRate({wins,draws,losses}) {
  const total = wins+draws+losses
  return total ? (100*wins/total).toFixed(1)+'%' : '—'
}

function formatTokens(n) {
  if (n==null) return '—'
  if (n>=1e9) return (n/1e9).toFixed(2)+'B'
  if (n>=1e6) return (n/1e6).toFixed(2)+'M'
  if (n>=1e3) return (n/1e3).toFixed(n>=1e5 ? 0 : 1)+'K'
  return String(n)
}

function showRanking(snapshot) {
  const {games,complexity,done,total,season,totalPlayers,activeLimit} = snapshot
  const count = total ?? games*snapshot.rows.length*(snapshot.rows.length-1)/2
  const label = season ?? '旧版存档'
  const rule = season==='经典 1v1 · S2' ? '锚点 100 · 相邻 200' : '每对 '+games+' 局'
  const scope = season==='经典 1v1 · S2' && totalPlayers>snapshot.rows.length
    ? ` · 前 ${snapshot.rows.length} / 后台前 ${activeLimit ?? 25} · 共 ${totalPlayers} 位`
    : ''
  const nextStatus = label+' · '+difficulty[complexity]+' · '+rule+scope+
    (count ? ' · '+(done ?? count)+'/'+count : '')
  if (published.textContent!==nextStatus) published.textContent = nextStatus
  rows.closest('.tableWrap').hidden = !snapshot.rows.length
  if (!snapshot.rows.length) {
    lastTableKey = ''
    if (rows.childElementCount) rows.replaceChildren()
  } else {
    const tableKey = JSON.stringify({ s: seasons.value, mine, rows: snapshot.rows })
    if (tableKey!==lastTableKey) {
      lastTableKey = tableKey
      rows.replaceChildren()
      snapshot.rows.forEach((player,i) => {
        const {id,name,version,route,completedAt,model,tokens,elo,wins,draws,losses} = player
        const row = rows.insertRow()
        const own = seasons.value==='current' && id && id===mine
        row.classList.toggle('mine',!!own)
        row.insertCell().textContent = i+1
        const script = row.insertCell()
        const tag = document.createElement('small')
        tag.textContent = version+(own ? ' · 本次提交' : '')
        const focus = document.createElement('div')
        focus.textContent = route
        const cost = model ? Object.assign(document.createElement('div'), { textContent: model }) : null
        const time = completedAt ? Object.assign(document.createElement('time'), { textContent: completedAt }) : null
        const played = wins+draws+losses
        const record = document.createElement('div')
        record.className = 'compactStats'
        record.textContent = played+' 场 · '+wins+'胜 '+draws+'平 '+losses+'负'
        script.append(...[name+' ',tag,focus,cost,time,record].filter(Boolean))
        for (const value of [Math.round(elo),wins,draws,losses,played,winRate(player)])
          row.insertCell().textContent = value
        const tokenCell = row.insertCell()
        tokenCell.textContent = formatTokens(tokens)
        if (tokens!=null) tokenCell.title = tokens.toLocaleString('zh-CN')+' tokens'
        else tokenCell.className = 'muted'
      })
    }
  }
  showMatrix(snapshot)
}

function triggerMatchup(a, b) {
  if (inArena) {
    window.dispatchEvent(new CustomEvent('watchmatchup', { detail: { a, b } }))
  } else {
    location.href = './index.html#blue='+encodeURIComponent(a)+'&red='+encodeURIComponent(b)
  }
}

function bindMatrixActions(table) {
  const findCell = event => {
    const cell = event.target?.closest?.('td.matchup')
    return cell?.dataset.a && cell.dataset.b ? cell : null
  }
  const activate = cell => {
    if (matrixDialog.open) matrixDialog.close()
    triggerMatchup(cell.dataset.a, cell.dataset.b)
  }
  table.addEventListener('click', event => {
    const cell = findCell(event)
    if (cell) activate(cell)
  })
  table.addEventListener('keydown', event => {
    if (event.key!=='Enter' && event.key!==' ') return
    const cell = findCell(event)
    if (!cell) return
    event.preventDefault()
    activate(cell)
  })
}
bindMatrixActions(matrixTable)
bindMatrixActions(matrixFull)

function shortHeader(name, limit) {
  if (name.length<=limit) return name
  const suffix = name.match(/[-_]\d{1,2}$/)?.[0] ?? ''
  if (suffix && limit>suffix.length+2)
    return name.slice(0, limit-suffix.length-1).replace(/[-_\s]+$/,'')+'…'+suffix
  return name.slice(0, limit-1).replace(/[-_\s]+$/,'')+'…'
}

function renderMatrix(table, {matrix, rows}, compact) {
  table.replaceChildren()
  const header = table.createTHead().insertRow()
  const body = table.createTBody()
  const corner = document.createElement('th')
  corner.textContent = '选手'
  header.append(corner)
  rows.forEach((p, idx) => {
    const cell = document.createElement('th')
    cell.title = '#'+(idx+1)+' '+p.name+' '+p.version
    const name = document.createElement('span')
    name.className = 'mColName'
    name.textContent = shortHeader(p.name, compact ? 7 : 10)
    const ver = document.createElement('small')
    ver.className = 'mVer'
    ver.textContent = p.version
    cell.append(name, ver)
    header.append(cell)
  })
  const watchable = seasons.value==='current'
  rows.forEach((player, idx) => {
    const row = body.insertRow()
    const label = document.createElement('th')
    label.scope = 'row'
    label.title = '#'+(idx+1)+' '+player.name+' '+player.version
    const wrap = document.createElement('span')
    wrap.className = 'mRow'
    const name = document.createElement('span')
    name.className = 'mName'
    name.textContent = player.name
    const ver = document.createElement('small')
    ver.className = 'mVer'
    ver.textContent = player.version
    wrap.append(name, ver)
    label.append(wrap)
    row.append(label)
    for (const rival of rows) {
      const cell = row.insertCell()
      if (player===rival) {
        cell.textContent = '—'
        cell.className = 'diagonal'
        continue
      }
      const record = matrix[player.id][rival.id]
      const {wins,draws,losses} = record
      const played = wins+draws+losses
      cell.textContent = played ? (compact ? Math.round(100*wins/played)+'%' : winRate(record)) : '—'
      cell.title = player.name+' '+player.version+' vs '+rival.name+' '+rival.version+
        (played ? ' · '+winRate(record)+'（'+wins+'胜 '+draws+'平 '+losses+'负）' : ' · 暂无对局')
      if (played) {
        if (wins!==losses) {
          cell.className = wins>losses ? 'positive' : 'negative'
          const strength = Math.min(1, Math.abs(wins/played-0.5)*2)
          cell.style.setProperty('--p', Math.round(16+strength*42)+'%')
        }
        if (!compact) {
          const stats = document.createElement('small')
          stats.textContent = wins+'-'+draws+'-'+losses
          cell.append(stats)
        }
      }
      if (watchable && player.id && rival.id) {
        cell.classList.add('matchup')
        cell.tabIndex = 0
        cell.setAttribute('role', 'button')
        cell.dataset.a = player.id
        cell.dataset.b = rival.id
      }
    }
  })
}

function showMatrix(snapshot) {
  const {matrix, rows} = snapshot
  const hidden = !matrix || rows.length<2
  $('#matchups').hidden = hidden
  if (hidden) {
    lastMatrix = null
    lastMatrixKey = ''
    matrixTable.replaceChildren()
    matrixFull.replaceChildren()
    if (matrixDialog.open) matrixDialog.close()
    return
  }
  lastMatrix = snapshot
  const matrixKey = JSON.stringify({ s: seasons.value, ids: rows.map(r => r.id), matrix })
  if (matrixKey===lastMatrixKey) return
  lastMatrixKey = matrixKey
  renderMatrix(matrixTable, snapshot, true)
  if (matrixDialog.open) renderMatrix(matrixFull, snapshot, false)
}

function clearThrottle() {
  if (!throttleTimer) return
  clearTimeout(throttleTimer)
  throttleTimer = 0
}

export async function refresh() {
  pendingBoard = false
  clearThrottle()
  lastRefreshAt = Date.now()
  const token = ++request
  const current = seasons.value==='current'
  if (!current || staticSite) $('#rankRemaining').hidden = true
  $('#openEntry').hidden = staticSite || !current
  $('#localRanking').hidden = !privatePreview
  if (seasons.value==='previous') {
    progress.hidden = true
    status.textContent = ''
    try {
      const snapshot = await readStandings()
      if (token===request) showRanking(snapshot)
    } catch {
      if (token!==request) return
      showRanking(initialStandings)
      status.textContent = '当前显示内置存档'
    }
    return
  }
  try {
    const snapshot = await api(current ? 'leaderboard' : 'leaderboard?season=S1')
    if (token!==request) return
    if (current && snapshot.season!=='经典 1v1 · S2') {
      $('#openEntry').disabled = true
      $('#rankRemaining').hidden = progress.hidden = true
      rows.closest('.tableWrap').hidden = $('#matchups').hidden = true
      if (entry.open) entry.close()
      if (matrixDialog.open) matrixDialog.close()
      $('#publishedStatus').textContent = snapshot.season
      status.textContent = '等待切换至 S2'
      return
    }
    showRanking(snapshot)
    const {running,done,total,complexity} = snapshot
    seasons.options[1].hidden = !snapshot.hasS1
    progress.hidden = !current || !running
    if (!current) {
      status.textContent = snapshot.warning || 'S1 存档'
      return
    }
    if (!staticSite) {
      $('#openEntry').disabled = false
      $('#rankRemaining').hidden = running || done>=total
      const nextRules = difficulty[complexity]+' · 锚点 100 · 相邻 200'
      if ($('#entryRules').textContent!==nextRules) $('#entryRules').textContent = nextRules
    }
    const rank = snapshot.rows.findIndex(row=>row.id===mine)
    const place = rank<0 ? '' : snapshot.rows[rank].name+' · 第 '+(rank+1)+' 名'
    const phase = !snapshot.rows.length ? 'S2 尚无选手报名' :
      running ? '排位进行中' : snapshot.error || done<total ? '赛程已中断' :
      snapshot.dripping ? '后台低功耗校准中' :
      total ? '赛程已完成' : '等待其他选手报名'
    const nextPhase = [phase,snapshot.error,place].filter(Boolean).join(' · ')
    if (snapshot.diagnostics?.hardTimeouts) {
      status.textContent = nextPhase
      const {hardTimeouts,lastHardTimeout:last} = snapshot.diagnostics
      const warning = document.createElement('strong')
      warning.textContent = '硬超时 '+hardTimeouts+' 局'
      if (last) warning.title = 'A '+last.a+' · B '+last.b+' · '+last.error+
        ' · #'+last.seed+' · 第 '+last.round+' 回合 · tick '+last.ticks
      status.append(' · ',warning)
    } else if (status.childElementCount || status.textContent!==nextPhase) {
      status.textContent = nextPhase
    }
    if (running) {
      progress.max = total
      progress.value = done
    }
  } catch {
    if (token!==request) return
    progress.hidden = true
    $('#openEntry').disabled = true
    $('#rankRemaining').hidden = true
    $('#localRanking').hidden = staticSite
    published.textContent = current ? 'S2 暂不可用' : 'S1 暂不可用'
    rows.replaceChildren()
    rows.closest('.tableWrap').hidden = true
    $('#matchups').hidden = true
    lastTableKey = ''
    lastMatrixKey = ''
    lastMatrix = null
    if (matrixDialog.open) matrixDialog.close()
    status.textContent = staticSite ? '排行榜数据加载失败' : '未连接本机裁判'
  }
}

seasons.onchange = () => {
  lastTableKey = ''
  lastMatrixKey = ''
  refresh()
}
$('#rankRemaining').onclick = async () => {
  $('#rankRemaining').disabled = true
  try {
    await api('rank',{})
    await refresh()
  } catch (error) {
    status.textContent = error.message
  } finally {
    $('#rankRemaining').disabled = false
  }
}

$('#openEntry').onclick = () => { if (!staticSite) entry.showModal() }
$('#closeEntry').onclick = () => entry.close()
$('#expandMatrix').onclick = () => {
  if (!lastMatrix) return
  renderMatrix(matrixFull, lastMatrix, false)
  matrixDialog.showModal()
}
$('#closeMatrix').onclick = () => matrixDialog.close()
matrixDialog.onclick = event => {
  if (event.target===matrixDialog) matrixDialog.close()
}
$('#importScript').onclick = () => $('#entryFile').click()
$('#entryFile').onchange = async event => {
  const file = event.target.files[0]
  if (!file) return
  event.target.value = ''
  $('#entryMessage').textContent = ''
  if (file.size>131072) {
    $('#entryMessage').textContent = '脚本大小不能超过 128 KiB'
    return
  }
  const source = await file.text()
  $('#entrySource').value = source
  $('#entryModel').value = ''
  $('#entryTokens').value = ''
  const header = source.match(/^\uFEFF?export[ \t]+const[ \t]+meta[ \t]*=[ \t]*(\{.*\})[ \t]*\r?\n/)
  if (!header) return
  try {
    const {name,version,route,model,tokens} = JSON.parse(header[1])
    $('#entryName').value = name
    $('#entryVersion').value = version
    $('#entryRoute').value = route
    if (typeof model==='string' && !/\p{C}/u.test(model)) $('#entryModel').value = model.trim()
    if (Number.isSafeInteger(tokens)) $('#entryTokens').value = tokens
    $('#entrySource').value = source.slice(header[0].length).trim()
  } catch {
    $('#entryMessage').textContent = '文件元数据格式不符'
  }
}

form.onsubmit = async event => {
  event.preventDefault()
  if (staticSite || fields.disabled || $('#openEntry').disabled) return
  fields.disabled = true
  $('#entryMessage').textContent = ''
  $('#runLeague').textContent = '正在校验'
  try {
    const source = $('#entrySource').value.trim()
      .replace(/^(?:(?:\/\/[^\n]*|\/\*[\s\S]*?\*\/)\s*)+/, '')
      .replace(/^function\s+decide\s*\(/,'export default function decide(')
    const result = await api('enter',{
      season:'S2',
      name:$('#entryName').value.trim(), version:$('#entryVersion').value.trim(),
      route:$('#entryRoute').value.trim(), model:$('#entryModel').value.trim(),
      tokens:$('#entryTokens').valueAsNumber, source
    })
    mine = result.id
    history.replaceState(null,'','#entry='+encodeURIComponent(mine))
    form.reset()
    entry.close()
    seasons.value = 'current'
    rosterChanged()
  } catch (error) {
    $('#entryMessage').textContent = error.message
  } finally {
    fields.disabled = false
    $('#runLeague').textContent = '参加排位'
  }
}

function flushBoard() {
  if (!pendingBoard || seasons.value!=='current') return
  if (document.hidden || document.body.classList.contains('battle-fullscreen')) return
  pendingBoard = false
  clearThrottle()
  refresh()
}

function onBoardChange() {
  if (seasons.value!=='current') return
  if (document.hidden || document.body.classList.contains('battle-fullscreen')) {
    pendingBoard = true
    clearThrottle()
    return
  }
  if (document.body.classList.contains('battle-running')) {
    const wait = BOARD_PLAY_INTERVAL - (Date.now() - lastRefreshAt)
    if (wait > 0) {
      pendingBoard = true
      if (!throttleTimer) {
        throttleTimer = setTimeout(() => {
          throttleTimer = 0
          flushBoard()
        }, wait)
      }
      return
    }
  }
  pendingBoard = false
  clearThrottle()
  refresh()
}

refresh()
window.addEventListener('boardchange', onBoardChange)
window.addEventListener('boardflush', flushBoard)
document.addEventListener('visibilitychange', flushBoard)
