const key = 'tank-arena.league.current'

async function leagueDoc() {
  if (!window.claude?.use) return null
  const db = await window.claude.use('db')
  if (!db) throw new Error('当前页面无法访问排行榜数据库')
  return db.doc('league/current')
}

// Imported from the completed Alma leaderboard. Only displayed integer Elo was available.
export const initialStandings = {
  imported: true,
  games: 1000,
  complexity: 'standard',
  rows: [
    {name:'Ricochet', version:'v1', route:'反弹射击', completedAt:'2026-12-26 20:29',
      elo:1731, wins:867, draws:24, losses:109},
    {name:'Ranger', version:'v1', route:'寻路追击', completedAt:'2026-12-26 20:29',
      elo:1269, wins:109, draws:24, losses:867}
  ]
}

export async function readStandings() {
  const doc = await leagueDoc()
  const saved = doc ? (await doc.get()).data() : JSON.parse(localStorage.getItem(key))
  return saved ?? initialStandings
}

export async function saveStandings({games,complexity,rows}) {
  const snapshot = {games,complexity,rows}
  const doc = await leagueDoc()
  if (doc) await doc.set(snapshot)
  else localStorage.setItem(key, JSON.stringify(snapshot))
}
