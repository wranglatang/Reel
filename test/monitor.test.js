import { test } from 'node:test'
import assert from 'node:assert/strict'
import { streams, advance } from '../server/monitor.js'
import { reconcile } from '../server/reconcile.js'
import { storage } from '../server/storage.js'

const jelly = { id: 'jf', type: 'jellyfin', name: 'Jellyfin' },
  plex = { id: 'plex', type: 'plex', name: 'Plex' }
const config = { services: [plex, jelly, { id: 'tt', type: 'tautulli' }] }
const jf = {
  Id: 'privateSessionId',
  UserId: 'a-b',
  UserName: 'Alex',
  Client: 'Browser',
  RemoteEndPoint: 'privateAddress',
  PlayState: { PositionTicks: 500000000, PlayMethod: 'DirectPlay' },
  NowPlayingItem: {
    Id: 'item',
    Type: 'Episode',
    SeriesId: 'show',
    SeriesName: 'Deep Blue',
    IndexNumber: 4,
    ParentIndexNumber: 2,
    RunTimeTicks: 10000000000,
  },
}
const ps = {
  sessionKey: '123',
  type: 'movie',
  ratingKey: '7',
  title: 'Orbit',
  year: 2021,
  User: { id: '1', title: 'Alex' },
  Player: { state: 'playing', product: 'Plex', address: 'privateAddress' },
  viewOffset: 50000,
  duration: 1000000,
}
const sample = streams(jelly, [jf])[0],
  movie = streams(plex, { MediaContainer: { Metadata: [ps] } })[0]

test('only active video sessions are kept. Sensitive transport fields are excluded', () => {
  assert.equal(streams(jelly, [{}, jf]).length, 1)
  assert.equal(streams(plex, { MediaContainer: { size: 0 } }).length, 0)
  assert.throws(() => streams(plex, { error: true }))
  assert.equal(sample.position, 50)
  assert.equal(sample.percent, 5)
  assert.equal(movie.percent, 5)
  assert.equal(sample.episode, 'S02E04')
  assert.equal(JSON.stringify([sample, movie]).includes('private'), false)
})
test('recorded time excludes pauses, jumps in position and missing samples', () => {
  let state = advance([], [sample], 0, 20000)
  const step = (at, x) => (state = advance(state.active, x ? [{ ...sample, ...x }] : [], at, 20000))
  step(20000, { position: 70 })
  step(40000, { position: 600 })
  assert.equal(state.active[0].seconds, 40)
  step(60000, { position: 600, paused: true })
  step(80000, { position: 600, paused: true })
  step(100000, { position: 620 })
  step(120000, null)
  assert.equal(state.finished.length, 0)
  step(140000, { position: 650 })
  step(160000, null)
  step(180000, null)
  assert.equal(state.finished[0].seconds, 40)
  assert.equal(state.finished[0].end, 140000)
  assert.equal(state.finished[0].completed, false)
})
test('an isolated observation survives until a Jellyfin activity record catches up', () => {
  const db = storage(':memory:')
  const started = advance([], [sample], 10000, 20000)
  db.record('jf', started.active, [])
  const { active, finished } = advance(db.tracking('jf'), [], 300000, 20000)
  db.record('jf', active, finished)
  assert.equal(db.trackingSources().length, 0)
  assert.equal(reconcile(db.read(['jf']), config).plays.length, 1)
  db.commit(
    'jf',
    [
      { kind: 'episode', uid: 'item', local: 'jf:show', type: 'show', title: 'Deep Blue', episode: 'S02E04' },
      { kind: 'start', uid: '1', user: 'Alex', item: 'item', account: 'ab', at: 9000 },
    ],
    400000,
    true,
  )
  const d = reconcile(db.read(['jf']), config)
  assert.equal(d.plays.length, 1)
  assert.equal(d.plays[0].evidence.length, 2)
  assert.equal(d.audit.observationsLinked, 1)
  db.close()
})
test('direct Plex tracking adds estimated time once and defers to Tautulli duration during transition', () => {
  const obs = {
    ...movie,
    kind: 'observation',
    uid: 'u',
    method: 'monitor',
    at: 10000,
    end: 301000,
    seconds: 280,
    estimated: true,
  }
  const native = { ...movie, uid: 'h', kind: 'play', method: 'plex', at: 250000, completed: true }
  const tt = { ...native, source: 'tt', uid: 't', method: 'tautulli', at: 7000, end: 302000, seconds: 292 }
  const direct = reconcile(structuredClone([obs, native]), config)
  assert.equal(direct.plays.length, 1)
  assert.equal(direct.plays[0].seconds, 280)
  const both = reconcile([obs, native, tt], config)
  assert.equal(both.plays.length, 1)
  assert.equal(both.plays[0].seconds, 292)
  assert.equal(both.plays[0].evidence.length, 3)
})
test('a matching account on a different server cannot absorb a live observation', () => {
  const d = reconcile(
    [
      { ...movie, kind: 'observation', uid: 'o', method: 'monitor', at: 1000, end: 101000 },
      { ...movie, source: 'other', engine: 'other', kind: 'play', uid: '2', method: 'plex', at: 99000 },
    ],
    config,
  )
  assert.equal(d.plays.length, 2)
})
test('the comparison separates session groups, observations and unsynced samples', async () => {
  const { comparison } = await import('../server/views.js')
  const now = Date.now(),
    at = now - 4000000
  const obs = {
    ...movie,
    kind: 'observation',
    uid: 'o',
    method: 'monitor',
    at,
    end: at + 300000,
    seconds: 280,
  }
  const records = [
    obs,
    { ...obs, uid: 'recent', at: now - 2000, end: now },
    {
      ...movie,
      source: 'tt',
      kind: 'play',
      method: 'tautulli',
      uid: 'tt',
      at: at + 100,
      end: at + 300000,
      seconds: 300,
    },
  ]
  const d = reconcile(records, { services: [plex, { type: 'tautulli', id: 'tt', plex: 'plex' }] })
  const result = comparison(d, { monitors: [{ source: 'plex' }], sources: [{ id: 'tt', success: now }] }, now)
    .items[0]
  assert.equal(result.matched, 1)
  assert.equal(result.observations, 1)
  assert.equal(result.estimatedSeconds, 280)
})

test('Emby polls only opted-in servers and reads the authenticated Sessions response', async (t) => {
  const { createServer } = await import('node:http')
  const { once } = await import('node:events')
  const { monitor } = await import('../server/monitor.js')
  const db = storage(':memory:')
  const calls = []
  const server = createServer((req, res) => {
    calls.push([req.url, req.headers['x-emby-token']])
    res.writeHead(200, { 'Content-Type': 'application/json' }).end(
      JSON.stringify([
        { Id: 'idle', UserName: 'Ignored' },
        { ...jf, UserId: '34', NowPlayingItem: { ...jf.NowPlayingItem, Id: '105', SeriesId: '55' } },
      ]),
    )
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const s = {
    id: 'emby',
    type: 'emby',
    name: 'Emby',
    url: 'http://127.0.0.1:' + server.address().port + '/emby',
    apiKey: 'sample-key',
  }
  const tracker = monitor(db, () => {})
  t.after(() => {
    tracker.restart({ pollSeconds: 20, services: [] })
    server.close()
    db.close()
  })
  tracker.restart({ pollSeconds: 20, services: [s] })
  assert.deepEqual(tracker.snapshot(), [])
  tracker.restart({ pollSeconds: 20, services: [{ ...s, monitor: true }], aliases: { 'emby:alex': 'Sam' } })
  await t.waitFor(() => assert.ok(tracker.snapshot()[0].success), { timeout: 3000, interval: 10 })
  assert.deepEqual(calls, [['/emby/Sessions', 'sample-key']])
  const { current } = tracker.snapshot()[0]
  assert.equal(current.length, 1)
  assert.equal(current[0].episode, 'S02E04')
  assert.equal(current[0].user, 'Sam')
  assert.equal(current[0].percent, 5)
  assert.equal(db.tracking('emby')[0].local, 'emby:55')
  assert.ok(!JSON.stringify(db.tracking('emby')).includes('private'))
  tracker.restart({ pollSeconds: 20, services: [{ ...s, monitor: false }] })
  assert.equal(db.read(['emby'])[0].kind, 'observation')
  assert.deepEqual(tracker.snapshot(), [])
})
