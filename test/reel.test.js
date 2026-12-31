import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { collect, headers } from '../server/connectors.js'
import { reconcile } from '../server/reconcile.js'
import { query, summary, detail, sinceYears } from '../server/views.js'
import { configuration, storage } from '../server/storage.js'
import { DAY } from '../server/sync.js'

const services = ['plex', 'tautulli', 'jellyfin', 'seerr', 'radarr', 'sonarr'].map((type) => ({
  type,
  id: type,
  name: type,
}))
const c = { services, syncMinutes: 60 }
const date = Date.parse('2026-05-20T14:00:00Z')
const movie = { type: 'movie', title: 'Solar', year: 2024, external: { tmdb: '23' } }
const copy = {
  kind: 'copy',
  source: 'plex',
  uid: '3',
  local: 'plex:3',
  current: true,
  available: true,
  ...movie,
}
const p = {
  kind: 'play',
  uid: '1',
  source: 'plex',
  engine: 'plex',
  user: 'Max',
  method: 'plex',
  account: '1',
  item: '3',
  local: 'plex:3',
  at: date,
  completed: true,
  ...movie,
}
const t = {
  ...p,
  source: 'tautulli',
  method: 'tautulli',
  at: date - 3600000,
  end: date + 3000,
  seconds: 3603,
}
const start = {
  source: 'jellyfin',
  kind: 'start',
  uid: 's',
  at: date - 3600000,
  user: 'max',
  account: 'u',
  item: 'j',
}
const state = {
  ...movie,
  source: 'jellyfin',
  kind: 'state',
  uid: 'u:j',
  user: 'Max',
  account: 'u',
  completed: true,
  count: 9,
  at: date,
  current: true,
}
const request = {
  ...movie,
  kind: 'request',
  uid: '32',
  source: 'seerr',
  user: 'MAX',
  at: date - DAY,
  current: true,
  countries: ['GB'],
}
const jelly = { ...copy, source: 'jellyfin', uid: 'j', local: 'jellyfin:j' }
function run(rows, options = {}) {
  return reconcile(structuredClone(rows), { ...c, ...options })
}

test('a Plex play, grouped Tautulli session, Jellyfin activity and state are one session with provenance', () => {
  const d = run([copy, jelly, p, t, start, { ...start, uid: 'e', kind: 'stop', at: date }, state])
  assert.equal(d.plays.length, 1)
  assert.equal(d.plays[0].evidence.length, 5)
  assert.equal(d.plays[0].seconds, 3603)
  assert.equal(d.titles.length, 1)
  assert.equal(d.audit.jellyMatched, 1)
  assert.deepEqual(summary(d, 7, date + 10000).metrics, [1, 1, 1, 0])
})
test('repeat viewings and different accounts or servers remain distinct', () => {
  const d = run([
    p,
    { ...p, uid: '2', at: date + DAY },
    { ...p, user: 'Jo', account: '2', uid: '3' },
    { ...p, engine: 'other', source: 'other' },
    t,
  ])
  assert.equal(d.plays.length, 4)
})
test('cross-service aliases and repeat requests use evidence after the date only', () => {
  const d = run([copy, p, request, { ...request, uid: '33', user: 'Example', at: date + DAY }], {
    aliases: { 'seerr:Example': 'Max' },
  })
  assert.equal(d.requests[0].previous, 1)
  assert.equal(d.requests[0].watched, 'no_evidence')
  assert.equal(d.requests[1].watched, 'completed')
  assert.equal(
    query('requests', new URLSearchParams('filter=repeat&user=max'), d, c, {}, date + 2 * DAY).total,
    1,
  )
})
test('different remakes and movie/TV IDs never merge on name alone', () => {
  const d = run([
    copy,
    { ...jelly, year: 1980, external: { tmdb: '4' } },
    { ...copy, uid: '44', type: 'show', local: 'plex:44' },
  ])
  assert.equal(d.titles.length, 3)
})
test('separate editions share a title and different episodes stay distinct', () => {
  const show = { ...movie, type: 'show' }
  const d = run([
    { ...p, ...show, episode: 'S01E01' },
    { ...t, ...show, episode: 'S01E02' },
    { ...copy, ...show },
    { ...copy, ...show, uid: '4', local: 'plex:4' },
  ])
  assert.equal(d.plays.length, 2)
  assert.equal(d.titles[0].copies.length, 2)
})
test('Jellyfin flags do not invent watches, even with repeat counts', () => {
  const d = run([state, request])
  assert.equal(d.plays.length, 0)
  assert.equal(d.requests[0].watched, 'played_flag')
  const m = detail(d.titles[0], c, [], date + DAY, 3)
  assert.equal(m.window.completed, 0)
  assert.equal(m.window.playedFlags, 1)
  assert.deepEqual(m.productionCountries, ['GB'])
})
test('likely imported play dates do not confirm a requester watched a film', () => {
  const d = run([request, ...Array.from({ length: 30 }, (_, i) => ({ ...state, uid: String(i) }))])
  assert.equal(d.audit.bulkStates, 30)
  assert.equal(d.requests[0].watched, 'uncertain')
})
test('old Jellyfin labels are matched only if unambiguous, or by a manual link', () => {
  const two = [
    copy,
    { ...jelly, uid: 'a', year: 1980, external: { tmdb: '2' } },
    { ...start, label: 'Solar' },
  ]
  assert.equal(run(two).audit.unresolvedStarts, 1)
  assert.equal(run(two, { itemMatches: { 'jellyfin:j': 'movie:tmdb:23' } }).plays[0].media, 'movie:tmdb:23')
  assert.equal(run([copy, { ...start, label: 'Solar' }]).audit.labelMatches, 1)
})
test('rapid starts group, a new start after stop creates another session', () => {
  const d = run([
    jelly,
    start,
    { ...start, at: start.at + 2000, uid: 'a' },
    { ...start, kind: 'stop', at: start.at + 5000, uid: 'b' },
    { ...start, at: start.at + 9000, uid: 'c' },
  ])
  assert.equal(d.audit.repeatedStarts, 1)
  assert.equal(d.plays.length, 2)
  assert.equal(d.plays[1].evidence.length, 3)
})
test('the three-year window uses calendar years, inactivity requires coverage', () => {
  assert.equal(
    new Date(sinceYears(Date.parse('2024-02-29T01:00:00Z'), 3)).toISOString(),
    '2021-02-28T01:00:00.000Z',
  )
  const m = run([
    { ...copy, added: date - 2000 * DAY },
    { ...p, at: date - 1300 * DAY },
  ]).titles[0]
  assert.equal(detail(m, c, [], date, 3).review, 'insufficient_history')
  const info = detail(
    m,
    c,
    [{ id: 'plex', type: 'plex', success: date, firstPlayback: date - 2000 * DAY }],
    date,
    3,
  )
  assert.equal(info.window.completed, 0)
  assert.equal(info.review, 'manual_review')
})
test('re-imports are idempotent, a failed import rolls back, old records survive restart', () => {
  const dir = mkdtempSync(join(tmpdir(), 'reel-'))
  try {
    const file = join(dir, 'history.sqlite')
    let db = storage(file)
    db.commit('plex', [copy, p], date, true)
    db.commit('plex', [copy, p], date + DAY, false)
    assert.throws(() => db.commit('plex', [{ ...p, uid: null }], date + 2 * DAY, false))
    db.fail('plex', 'Failed')
    db.close()
    db = storage(file)
    assert.equal(db.read(['plex']).length, 2)
    assert.ok(db.read(['plex']).every((x) => x.current))
    assert.equal(db.status('plex').success, date + DAY)
    db.commit('plex', [], date + 3 * DAY, true)
    assert.equal(db.read(['plex']).find((x) => x.kind === 'copy').current, false)
    assert.equal(db.read(['plex']).find((x) => x.kind === 'play').current, true)
    db.close()
  } finally {
    rmSync(dir, { recursive: true })
  }
})
test('configuration is created private, token persists, invalid duplicate services fail', () => {
  const dir = mkdtempSync(join(tmpdir(), 'reel-'))
  try {
    const cfg = configuration(dir),
      file = join(dir, 'config.json')
    assert.equal(cfg.services.length, 0)
    assert.equal(statSync(file).mode & 0o777, 0o600)
    assert.equal(configuration(dir).agentToken, cfg.agentToken)
    const s = { ...services[0], apiKey: 'secret', url: 'http://localhost:32400' }
    writeFileSync(file, JSON.stringify({ ...cfg, services: [s, s] }))
    assert.throws(() => configuration(dir), /duplicate/)
  } finally {
    rmSync(dir, { recursive: true })
  }
})
test('Seerr follows the returned page length and caches detail calls', async () => {
  const db = storage(':memory:'),
    calls = []
  const get = async (path, q) => {
    calls.push(path)
    if (path.endsWith('request'))
      return {
        pageInfo: { results: 2 },
        results: [
          {
            type: 'movie',
            id: q.skip + 1,
            media: { tmdbId: 23 },
            requestedBy: { username: 'Alex', email: 'private' },
          },
        ],
      }
    return { title: 'Solar', productionCountries: [{ iso_3166_1: 'GB' }] }
  }
  const rows = await collect(services[3], db, 0, get)
  assert.equal(rows.length, 2)
  assert.equal(calls.length, 3)
  assert.equal(rows[0].title, 'Solar')
  assert.equal(JSON.stringify(rows).includes('private'), false)
  db.close()
})
test('a truncated upstream response cannot replace a good snapshot', async () => {
  const get = async (path) => (path.endsWith('movie') ? [] : { records: [], totalRecords: 5 })
  await assert.rejects(collect(services[4], null, 0, get), /Incomplete/)
})
test('Jellyfin and Emby auth and user history support separate server conventions', async () => {
  for (const type of ['jellyfin', 'emby']) {
    const s = { type, id: type, apiKey: 'fake' }
    const get = async (path, q) => {
      if (path === '/Users') return [{ Id: 'u', Name: 'max' }]
      if (path.includes('ActivityLog')) return { Items: [], TotalRecordCount: 0 }
      if (q.UserId) assert.equal(path, type === 'jellyfin' ? '/Items' : '/Users/u/Items')
      return {
        Items: [{ Id: 'i', Name: 'Solar', Type: 'Movie', UserData: { Played: true, PlayCount: 5 } }],
        TotalRecordCount: 1,
      }
    }
    const rows = await collect(s, null, 0, get)
    assert.equal(rows.find((r) => r.kind === 'state').count, 5)
    assert.ok(headers(s)[type === 'jellyfin' ? 'Authorization' : 'X-Emby-Token'].includes('fake'))
  }
})
test('a later watch does not retroactively satisfy a request before the next request', () => {
  const d = run([copy, request, { ...request, uid: '99', at: date - 60000 }, p])
  assert.equal(d.requests[1].watchedBeforeNextRequest, 'no_evidence')
  assert.equal(d.requests[1].watched, 'completed')
  assert.equal(d.requests[0].previous, 1)
})
test('Jellyfin requests flat movies, including for user states, and reclassifies previously imported box sets', async () => {
  const db = storage(':memory:')
  try {
    const s = services[2]
    const old = {
      kind: 'copy',
      uid: 'box',
      type: 'show',
      title: 'Solar collection',
      local: 'jellyfin:box',
      external: { tmdb: '999' },
    }
    db.commit(s.id, [old, start], date, true)
    const get = async (path, q) => {
      if (path === '/Users') return [{ Id: 'u', Name: 'Max' }]
      if (path.includes('ActivityLog')) return { Items: [], TotalRecordCount: 0 }
      assert.equal(q.CollapseBoxSetItems, false)
      const movie = {
        Type: 'Movie',
        Id: 'j',
        Name: 'Solar',
        ProviderIds: { Tmdb: '23' },
        UserData: { Played: true, PlayCount: 1 },
      }
      const box = {
        Type: 'BoxSet',
        Id: 'box',
        Name: 'Solar collection',
        ProviderIds: { Tmdb: '999' },
        UserData: { Played: true, PlayCount: 3 },
      }
      return { Items: [box, movie], TotalRecordCount: 2 }
    }
    const rows = await collect(s, db, 0, get)
    for (let pass = 0; pass < 2; pass++) {
      db.commit(s.id, rows, date, true)
      const stored = db.read([s.id])
      assert.equal(stored.filter((r) => r.kind === 'state').length, 1)
      assert.equal(stored.filter((r) => r.kind === 'collection').length, 1)
      const d = run(stored)
      assert.equal(d.titles.length, 1)
      assert.equal(d.plays[0].media, 'movie:tmdb:23')
      assert.equal(d.audit.unresolvedStarts, 0)
    }
  } finally {
    db.close()
  }
})
test('historical labels with two potential matches return choices without inventing a watch', () => {
  const d = run([
    copy,
    { ...copy, uid: '7', year: 1991, external: { tmdb: '7' }, local: 'plex:7' },
    { ...start, label: 'Solar' },
  ])
  const result = query('unresolved', new URLSearchParams(), d, c, {})
  assert.deepEqual(
    result.items[0].candidates.map((x) => x.year),
    [2024, 1991],
  )
  assert.equal(d.plays.length, 0)
})

test('a paired Tautulli archive can extend Plex evidence but cannot cover a second server', () => {
  const config = {
    ...c,
    services: [
      ...c.services.filter((s) => s.type !== 'tautulli'),
      { type: 'tautulli', id: 'tt', plex: 'plex', archived: true },
    ],
  }
  const data = run([
    { ...copy, added: date - 1650 * DAY },
    { ...copy, source: 'jellyfin', uid: '11', local: 'jellyfin:11' },
  ])
  const sources = [
    { id: 'tt', type: 'tautulli', firstPlayback: date - 1500 * DAY, archived: true },
    { id: 'plex', type: 'plex', firstPlayback: date - 100 * DAY, success: date },
    { id: 'jellyfin', type: 'jellyfin', earliest: date - 2000 * DAY, success: date },
  ]
  const out = detail(data.titles[0], config, sources, date, 3)
  assert.equal(out.review, 'insufficient_history')
  assert.deepEqual(out.shortHistorySources, ['jellyfin'])
  sources[2].firstPlayback = date - 1400 * DAY
  assert.equal(detail(data.titles[0], config, sources, date, 3).review, 'manual_review')
  sources[2].error = 'Import failed'
  assert.equal(detail(data.titles[0], config, sources, date, 3).review, 'insufficient_history')
})

test('available requests with no watch exclude failures, declines, stale rows and missing editions', () => {
  const r = {
    kind: 'request',
    ...movie,
    source: 'seerr',
    user: 'Sam',
    at: date - 10000,
    status: 'Approved',
    available: true,
    current: true,
  }
  const cases = [
    {},
    { status: 'Completed' },
    { current: false },
    { available: false, is4k: true },
    { status: 'Failed' },
    { status: 'Declined' },
    { status: 'Pending' },
  ]
  const data = run(cases.map((x, i) => ({ ...r, uid: String(i), ...x })))
  const page = query('requests', new URLSearchParams({ filter: 'available_no_evidence' }), data, c, {}, date)
  assert.deepEqual(
    page.items.map((x) => x.uid),
    ['0', '1'],
  )
  const viewer = query('viewers', new URLSearchParams(), data, c, {}, date).items[0]
  assert.equal(viewer.noEvidence, 7)
  assert.equal(viewer.availableNoEvidence, 2)
})
