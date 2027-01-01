// Run inside the Reel container after an import. Only print aggregate counts.
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'

const config = JSON.parse(readFileSync('/config/config.json', 'utf8'))
const base = 'http://127.0.0.1:' + config.port
assert.ok(config.agentToken, 'Enable agent access first')
const headers = { Authorization: 'Bearer ' + config.agentToken }
const secrets = [config.agentToken, ...config.services.map((x) => x.apiKey)].filter(Boolean)
async function get(path, body) {
  const r = await fetch(
    base + path,
    body
      ? {
          headers: {
            ...headers,
            'Content-Type': 'application/json',
            Accept: 'application/json, text/event-stream',
          },
          body: JSON.stringify(body),
          method: 'POST',
        }
      : { headers },
  )
  assert.equal(r.status, 200)
  let raw = await r.text()
  assert.ok(!secrets.some((s) => raw.includes(s)), 'A credential appeared in a response')
  if (raw.startsWith('event:')) raw = raw.split('data: ')[1].split('\n')[0]
  return JSON.parse(raw)
}
const rest = (path, args = {}) => get('/api/v1/' + path + '?' + new URLSearchParams(args))
let n = 0
async function rpc(method, params) {
  const r = await get('/mcp', { jsonrpc: '2.0', id: ++n, method, params })
  assert.ok(r.result && !r.error, 'MCP request failed for ' + method)
  return r.result
}
async function call(name, args = {}) {
  const r = await rpc('tools/call', { name, arguments: args })
  assert.ok(r.structuredContent && !r.isError, 'MCP tool failed for ' + name)
  return r.structuredContent
}
assert.equal((await fetch(base + '/mcp', { method: 'POST' })).status, 401)
const init = await rpc('initialize', {
  protocolVersion: '2025-11-25',
  capabilities: {},
  clientInfo: { name: 'reel-check', version: '1' },
})
const tools = (await rpc('tools/list', {})).tools
assert.equal(tools.length, 13)
assert.ok(tools.find((t) => t.name === 'get_season_progress').inputSchema.required.includes('user'))
assert.ok(tools.every((t) => t.annotations.readOnlyHint && !t.annotations.destructiveHint))
const status = await rest('status')
assert.equal(status.version, init.serverInfo.version)
assert.ok(!status.running, 'Wait for the current sync to finish')
const health = await call('get_source_health')
assert.equal(health.records, status.records)
assert.equal(health.plays, status.plays)
assert.equal(health.sources.length, status.sources.length)
assert.equal((await call('get_unresolved_plays')).total, (await rest('unresolved')).items.length)
const viewers = []
do {
  const p = await call('get_viewer_summary', { limit: 25, offset: viewers.length })
  viewers.push(...p.items)
  if (viewers.length >= p.total) break
  assert.ok(p.items.length > 0)
} while (true)
const count = (k) => viewers.reduce((n, v) => n + v[k], 0)
const history = await call('get_viewer_history')
const requests = await call('get_request_history')
const playback = await call('get_playback_summary')
assert.equal(playback.sessions, status.plays)
assert.equal(
  Object.values(playback.modes).reduce((n, x) => n + x, 0),
  status.plays,
)
const storage = await call('get_storage_review')
assert.ok(storage.items.every((x, i) => x.bytes > 0 && (!i || storage.items[i - 1].bytes >= x.bytes)))
const tracks = await call('get_media_tracks', { limit: 2 })
assert.equal(tracks.total, (await rest('tracks', { limit: 1 })).total)
if (requests.total) {
  const r = requests.items[0]
  const evidence = await call('get_availability_history', { id: r.mediaInfo.id, user: r.user, since: r.at })
  assert.ok(!JSON.stringify(evidence).includes('"users":'))
  assert.ok(r.opportunity)
}
const tv = (await call('get_request_history', { type: 'show', limit: 25 })).items.find((r) =>
  r.seasons?.some((s) => s > 0),
)
if (tv) {
  const q = { id: tv.mediaInfo.id, user: tv.user, season: tv.seasons.find((s) => s > 0) }
  const progress = await call('get_season_progress', q)
  assert.deepEqual(progress.available, (await rest('season', q)).available)
  assert.equal(progress.completedEpisodes.length, new Set(progress.completedEpisodes).size)
}
assert.equal(history.total, status.plays)
assert.equal(count('sessions'), history.total)
assert.equal(count('requests'), requests.total)
assert.equal(count('completed'), (await rest('history', { filter: 'completed' })).total)
assert.equal(count('noEvidence'), (await call('get_unwatched_requests')).total)
assert.equal(
  count('availableNoEvidence'),
  (await call('get_unwatched_requests', { availableOnly: true })).total,
)
assert.equal(
  count('availableNoEvidence'),
  (await rest('requests', { filter: 'available_no_evidence' })).total,
)
assert.equal(count('repeats'), (await call('get_request_history', { filter: 'repeat' })).total)
let verified = 0
for (const row of viewers.slice(0, 100)) {
  const q = { user: row.user, limit: 1 }
  assert.equal(row.sessions, (await rest('history', q)).total)
  assert.equal(row.requests, (await rest('requests', q)).total)
  verified++
}
let checked = 0
for (const r of [...requests.items, ...history.items].slice(0, 12)) {
  const { id, title, external, type } = r.mediaInfo
  const matches = await call('search_media', { q: external.tmdb || title, type, limit: 25 })
  assert.ok(matches.total > 0)
  const [m, a] = await Promise.all([
    call('evaluate_media_retention', { id, years: 3 }),
    rest('title', { id, years: 3 }),
  ])
  for (const k of ['sessions', 'completed', 'viewers', 'secondsRecorded'])
    assert.equal(m.window[k], a.window[k])
  assert.equal(m.review, a.review)
  for (const key of ['homeCountry', 'foreignProduction', 'requesterLocation']) {
    assert.ok(!Object.hasOwn(m, key) && !Object.hasOwn(a, key))
  }
  assert.deepEqual(m.productionCountries, a.productionCountries)
  assert.deepEqual(m.originCountries, a.originCountries)
  checked++
}
assert.equal(
  (await rest('status')).viewVersion,
  status.viewVersion,
  'The snapshot changed during verification. Run again.',
)
console.log('Agent checks passed', {
  version: status.version,
  tools: tools.length,
  delivery: playback.modes,
  storageTitles: storage.total,
  trackCopies: tracks.total,
  verifiedSeason: !!tv,
  records: status.records,
  plays: count('sessions'),
  completed: count('completed'),
  requests: count('requests'),
  repeats: count('repeats'),
  noEvidence: count('noEvidence'),
  availableNoEvidence: count('availableNoEvidence'),
  viewers: viewers.length,
  verified,
  retentionChecks: checked,
})
