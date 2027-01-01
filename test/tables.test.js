import { test } from 'node:test'
import assert from 'node:assert/strict'
import { columns, tablePage } from '../server/table.js'
import { query } from '../server/views.js'

const status = {
  sources: [
    { id: 'plex', name: 'Plex' },
    { id: 'tt', name: 'Archive' },
    { id: 'jf', name: 'Jellyfin' },
  ],
  active: ['jf'],
}
const opts = (fields) => new URLSearchParams(fields)
const sample = (type, rows, sort, order = 'asc') =>
  tablePage(type, rows, opts({ limit: 'all', sort, order }), status).items.map((x) => x.id)

test('every column sorts by the displayed field in both directions, leaving missing values last', () => {
  const a = {
    id: 'plex',
    title: 'Film 10',
    mediaInfo: { title: 'Film 10' },
    name: 'Plex',
    source: 'tt',
    engine: 'plex',
    method: 'tautulli',
    user: 'Sam',
    available: true,
    plays: 11,
    bytes: 50000,
    requests: 12,
    last: 500,
    seconds: 220,
    completed: true,
    at: 100,
    status: 'Declined',
    previous: 2,
    watched: 'completed',
    sessions: 9,
    timed: 3,
    secondsRecorded: 20,
    lastActivity: 450,
    records: 10,
    earliest: 10,
    success: 50,
  }
  const b = {
    id: 'jf',
    title: 'film 2',
    mediaInfo: { title: 'film 2' },
    name: 'Jellyfin',
    source: 'jf',
    user: 'Ada',
    available: false,
    plays: 2,
    bytes: 400,
    requests: 2,
    last: 100,
    seconds: 90,
    completed: false,
    at: 40,
    status: 'Approved',
    previous: 1,
    watched: 'no_evidence',
    sessions: 2,
    timed: 1,
    secondsRecorded: 10,
    lastActivity: 130,
    records: 2,
    earliest: 5,
    success: 10,
  }
  for (const [page, fields] of Object.entries(columns)) {
    const rows =
      page === 'viewers'
        ? [
            { ...a, completed: 10 },
            { ...b, completed: 3 },
          ]
        : [a, b]
    for (const [key] of fields) {
      const asc = page === 'sources' && key === 'status' ? ['plex', 'jf'] : ['jf', 'plex']
      assert.deepEqual(sample(page, rows, key), asc, page + ' ' + key)
      assert.deepEqual(sample(page, rows, key, 'desc'), asc.toReversed(), page + ' ' + key + ' desc')
    }
  }
  for (const order of ['asc', 'desc']) {
    assert.equal(sample('history', [{ id: 'missing' }, a, b], 'seconds', order).at(-1), 'missing')
    assert.equal(sample('library', [{ id: 'missing' }, a, b], 'last', order).at(-1), 'missing')
    assert.equal(
      sample('viewers', [{ id: 'missing', timed: 0, secondsRecorded: 0 }, a, b], 'secondsRecorded', order).at(
        -1,
      ),
      'missing',
    )
  }
})

const titles = Array.from({ length: 615 }, (_, n) => ({
  id: String(n),
  title: 'Movie ' + n,
  year: 2023,
  type: 'movie',
  external: {},
  available: true,
  plays: [],
  requests: [],
  copies: [],
  states: [],
}))
const events = titles.map((m, i) => ({
  media: m.id,
  uid: m.id,
  kind: 'play',
  user: 'Viewer ' + i,
  at: 5000 - i,
  seconds: i + 1,
  account: 'not displayed',
  evidence: [{ source: 'plex' }],
}))
const data = {
  titles,
  mediaById: new Map(titles.map((x) => [x.id, x])),
  plays: events,
  requests: events.map((x) => ({ ...x, kind: 'request', status: 'Approved', watched: 'no_evidence' })),
}
const list = (page, args, ui = true) =>
  query(page, opts({ layout: 'table', ...args }), data, {}, status, 6000, ui)

test('dashboard sort applies to the complete filtered result before slicing, with stable ties', () => {
  const opts = { sort: 'seconds', order: 'desc', limit: 25 }
  assert.equal(list('history', opts).items[0].seconds, 615)
  assert.equal(list('history', { ...opts, offset: 25 }).items[0].seconds, 590)
  const filtered = list('history', { ...opts, q: 'movie 4', limit: 50 })
  assert.equal(filtered.total, 111)
  assert.equal(filtered.items[0].seconds, 500)
  const tail = list('history', { ...opts, q: 'movie 4', limit: 50, offset: 500 })
  assert.equal(tail.offset, 100)
  assert.equal(tail.items.length, 11)
  assert.equal(list('library', { sort: 'title', order: 'desc', limit: 25 }).items[0].id, '614')
  assert.equal(list('requests', { sort: 'status', limit: 50, offset: 50 }).items[0].uid, '50')
  assert.equal(list('viewers', { sort: 'user', limit: 50, offset: 50 }).items[0].user, 'Viewer 50')
  assert.equal(list('requests', { user: 'Viewer 12', sort: 'at', limit: 'all' }).total, 1)
  assert.deepEqual(list('history', { q: 'absent', limit: 'all' }).items, [])
})
test('All returns every match for the dashboard without lifting agent page limits', () => {
  for (const page of ['library', 'history', 'requests', 'viewers']) {
    for (const limit of [25, 50, 100, 250, 'all']) {
      const results = list(page, { limit })
      assert.equal(results.items.length, limit === 'all' ? 615 : limit)
      assert.equal(results.total, 615)
      assert.ok(!Object.hasOwn(results.items[0], 'account'))
      assert.ok(!Object.hasOwn(results.items[0], 'evidence'))
    }
    assert.equal(list(page, { limit: 'all' }, false).items.length, 30)
    assert.equal(list(page, { limit: 9999 }, false).items.length, 250)
  }
  assert.equal(list('history', { limit: 10 }, false).items[0].evidence[0].source, 'plex')
})
