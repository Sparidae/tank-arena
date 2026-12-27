// The referee accepts same-origin requests and the local Alma preview.
export const staticSite = !!document.querySelector('meta[name="arena-mode"][content="static"]')
export const privatePreview = !staticSite && (!!window.claude?.use || location.pathname.startsWith('/a/') ||
  location.protocol==='file:')
const base = location.origin==='http://localhost:3000' ? 'http://127.0.0.1:34187' : location.origin

export function rosterChanged() {
  window.dispatchEvent(new Event('rosterchange'))
  window.dispatchEvent(new Event('boardchange'))
}

if (!privatePreview && !staticSite) {
  let events, retry, engineVersion
  function connect() {
    events = new EventSource(base+'/api/events')
    events.onopen = rosterChanged
    events.onerror = () => {
      if (events.readyState===EventSource.CLOSED) retry = setTimeout(connect,3000)
    }
    events.onmessage = ({data}) => {
      if (data.startsWith('engine:')) {
        if (engineVersion && engineVersion!==data) return location.reload()
        engineVersion = data
      }
      if (data==='roster') rosterChanged()
      if (data==='board') window.dispatchEvent(new Event('boardchange'))
    }
  }
  connect()
  window.addEventListener('pagehide',() => {
    clearTimeout(retry)
    events.close()
  })
  window.addEventListener('pageshow',event => {
    if (event.persisted) connect()
  })
  document.addEventListener('visibilitychange',() => {
    if (!document.hidden) rosterChanged()
  })
}

const staticJsonCache = new Map()
function loadStaticJson(file) {
  let pending = staticJsonCache.get(file)
  if (!pending) {
    pending = fetch(new URL('./data/' + file, import.meta.url))
      .then(async res => {
        if (!res.ok) throw new Error('静态数据加载失败 (' + res.status + ')')
        return res.json()
      })
      .catch(err => {
        staticJsonCache.delete(file)
        throw err
      })
    staticJsonCache.set(file, pending)
  }
  return pending
}

let staticWorker = null
let staticJobId = 1
let activeJob = null
const staticQueue = []

function killStaticWorker() {
  if (staticWorker) {
    try { staticWorker.terminate() } catch {}
    staticWorker = null
  }
}

function ensureStaticWorker() {
  if (staticWorker) return staticWorker
  const w = new Worker(new URL('./sandbox/browser-worker.js', import.meta.url), { type: 'module' })
  w.onmessage = ({ data }) => {
    if (w !== staticWorker) return
    const job = activeJob
    if (!job || data?.jobId !== job.jobId) return
    clearTimeout(job.timer)
    activeJob = null
    if (data.fatal) job.reject(new Error(data.fatal))
    else {
      const { jobId: _id, ...result } = data
      job.resolve(result)
    }
    pumpStaticQueue()
  }
  const onFail = (ev) => {
    ev?.preventDefault?.()
    if (w !== staticWorker) return
    const job = activeJob
    activeJob = null
    if (job) clearTimeout(job.timer)
    killStaticWorker()
    if (job) job.reject(new Error(ev?.message || '本地对战沙盒异常中断'))
    pumpStaticQueue()
  }
  w.onerror = onFail
  w.onmessageerror = onFail
  staticWorker = w
  return w
}

function pumpStaticQueue() {
  if (activeJob || !staticQueue.length) return
  const job = staticQueue.shift()
  let w
  try {
    w = ensureStaticWorker()
  } catch (err) {
    job.reject(new Error('当前浏览器无法启动本地对战 Worker：' + (err?.message || err)))
    pumpStaticQueue()
    return
  }
  activeJob = job
  job.timer = setTimeout(() => {
    if (activeJob !== job) return
    activeJob = null
    killStaticWorker()
    try { ensureStaticWorker() } catch {}
    job.reject(new Error('对局计算超过硬时限，已重置本地沙盒'))
    pumpStaticQueue()
  }, job.timeoutMs)
  w.postMessage({ ...job.payload, jobId: job.jobId })
}

function runStaticWorker(payload, timeoutMs) {
  return new Promise((resolve, reject) => {
    staticQueue.push({ jobId: staticJobId++, payload, timeoutMs, resolve, reject, timer: null })
    pumpStaticQueue()
  })
}

if (staticSite) {
  window.addEventListener('pagehide', killStaticWorker)
}

async function staticApi(path, data) {
  if (path === 'players' || path === 'players?season=S2') return loadStaticJson('players.json')
  if (path === 'leaderboard' || path === 'leaderboard?season=S2') return loadStaticJson('leaderboard-s2.json')
  if (path === 'leaderboard?season=S1') return loadStaticJson('leaderboard-s1.json')
  if (path === 'watch') {
    if (!data || typeof data !== 'object') throw new Error('无效的观战参数')
    const sources = await loadStaticJson('sources.json')
    const srcA = typeof data.a === 'string' ? sources[data.a] : data.a?.source
    const srcB = typeof data.b === 'string' ? sources[data.b] : data.b?.source
    if (!srcA || !srcB) throw new Error('请从脚本列表中选择对战双方')
    const seed = Number.isInteger(data.seed) && data.seed >= 0 && data.seed < 2**32
      ? data.seed : Math.floor(Math.random() * 2**32)
    const opening = {
      map: data.map ?? 'random',
      seed,
      round: Number.isInteger(data.round) && data.round > 0 ? data.round : 1,
      complexity: data.complexity ?? 'standard',
      swap: false
    }
    return runStaticWorker({ type: 'watch', sources: [srcA, srcB], opening }, 4000)
  }
  if (path === 'brawl') {
    if (!data || !Array.isArray(data.players) || data.players.length < 2 || data.players.length > 4) {
      throw new Error('大乱斗需要 2 到 4 名选手')
    }
    const teamSize = data.teamSize ?? 1
    if (teamSize !== 1 && teamSize !== 2) throw new Error('无效的组队规模')
    if (teamSize === 2 && data.players.length !== 4) throw new Error('2v2v2v2 模式需要恰好 4 名选手')
    const sources = await loadStaticJson('sources.json')
    const list = data.players.map(ref => typeof ref === 'string' ? sources[ref] : ref?.source)
    if (list.some(s => !s)) throw new Error('请从脚本列表中选择对战双方')
    const seed = Number.isInteger(data.seed) && data.seed >= 0 && data.seed < 2**32
      ? data.seed : Math.floor(Math.random() * 2**32)
    const opening = {
      map: data.map ?? 'random',
      seed,
      round: Number.isInteger(data.round) && data.round > 0 ? data.round : 1,
      complexity: data.complexity ?? 'standard',
      brawl: true,
      players: list.length,
      ...(teamSize === 2 ? { teamSize: 2 } : {})
    }
    return runStaticWorker({ type: 'brawl', sources: list, opening }, teamSize === 2 ? 15000 : 8000)
  }
  throw new Error('静态公开版不支持此操作')
}

export async function api(path, data) {
  if (staticSite) return staticApi(path, data)
  if (privatePreview) throw new Error('请在本机竞技场连接裁判')
  const response = await fetch(base+'/api/'+path, data===undefined ? {cache:'no-store'} : {
    method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(data)
  })
  const result = await response.json()
  if (!response.ok) throw new Error(result.error)
  return result
}
