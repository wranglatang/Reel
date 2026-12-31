import { configuration, storage } from '../server/storage.js'
import { reconcile } from '../server/reconcile.js'
const dir = process.argv[2] || 'data'
const c = configuration(dir),
  db = storage(dir + '/reel.sqlite')
const rows = db.read(c.services.map((s) => s.id))
const { titles, plays, requests, audit, stats } = reconcile(rows, c)
console.log('Integrity and totals (stored rows include previous inventory)')
for (const s of c.services) {
  const st = db.status(s.id),
    r = stats[s.id]
  console.log(
    s.id,
    st.error || st.stats,
    r.records,
    Number.isFinite(r.earliest) ? new Date(r.earliest).toISOString().slice(0, 10) : '',
  )
}
const states = rows.filter((r) => r.kind === 'state' && r.current)
console.log({
  audit,
  distinctTitles: titles.length,
  available: titles.filter((m) => m.available).length,
  plays: plays.length,
  completions: plays.filter((p) => p.completed).length,
  users: new Set(plays.map((p) => p.user.toLowerCase())).size,
  rawPlex: rows.filter((r) => r.method === 'plex').length,
  rawTautulli: rows.filter((r) => r.method === 'tautulli').length,
  nativeOnly: plays.filter((p) => p.method === 'plex').length,
  jellyfin: plays.filter((p) => p.method === 'jellyfin').length,
  playedStates: states.filter((r) => r.completed).length,
  datedStates: states.filter((r) => r.at).length,
  requests: requests.length,
  unidentified: titles.filter((t) => t.title.startsWith('Unknown ')).length,
  requestsWithEvidence: requests.filter((r) => r.watched !== 'no_evidence').length,
  requestsWithPlexEvidence: requests.filter((r) =>
    titles
      .find((m) => m.id === r.media)
      .plays.some((p) => p.method !== 'jellyfin' && p.user.toLowerCase() === r.user.toLowerCase()),
  ).length,
  last3Years: plays.filter((x) => x.at >= Date.now() - 1096 * 86400000).length,
})
db.close()
