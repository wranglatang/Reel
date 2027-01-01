import { test } from 'node:test'
import assert from 'node:assert/strict'
import { storage } from '../server/storage.js'
import { reconcile } from '../server/reconcile.js'
import { availability, coverage, seasonProgress, playbackSummary, trackReport } from '../server/insights.js'
import { streams } from '../server/monitor.js'
import { versions } from '../server/media.js'
import { query } from '../server/views.js'
import { collect } from '../server/connectors.js'

const t = 1700000000000,
  hour = 3600000
const config = {
  syncMinutes: 60,
  services: ['plex', 'jellyfin', 'seerr', 'radarr', 'sonarr'].map((type) => ({ type, id: type })),
  aliases: { 'jellyfin:alias': 'A' },
}
const title = { title: 'Alpha', year: 2024, type: 'movie', external: { tmdb: '1' } }
const film = {
  ...title,
  kind: 'copy',
  uid: 'f',
  editions: ['standard'],
  available: true,
  added: t - 20 * hour,
}
const request = { ...title, kind: 'request', uid: 'r', at: t + hour / 2, available: true, user: 'A' }
function read(db) {
  return reconcile(db.read(config.services.map((s) => s.id)), config)
}
function database(t) {
  const db = storage(':memory:')
  t.after(() => db.close())
  return db
}
test('visibility ignores failures, removals, pre-request time and overlapping copies', (ctx) => {
  const db = database(ctx)
  const copy = { ...film, audience: ['alias', 'Other'] }
  db.commit('seerr', [request, { ...request, uid: '4k', is4k: true }], t, true)
  for (const i of [0, 1, 2]) {
    db.commit('plex', [film], t + i * hour, true)
    db.commit('jellyfin', [copy], t + i * hour, true)
  }
  db.fail('jellyfin', 'error', t + 3 * hour)
  db.commit('jellyfin', [copy], t + 4 * hour, false)
  db.commit('jellyfin', [copy], t + 5 * hour, false)
  db.commit('jellyfin', [], t + 6 * hour, false)
  db.commit('jellyfin', [copy], t + 7 * hour, false)
  const d = read(db)
  const x = d.requests.find((x) => !x.is4k).opportunity
  assert.equal(x.librarySeconds, 9000)
  assert.equal(x.viewerSeconds, 9000)
  assert.equal(x.intervals, 3)
  assert.equal(x.addedEstimate, t - 20 * hour)
  assert.equal(d.requests.find((x) => x.is4k).opportunity.librarySeconds, null)
  const y = availability(d.titles[0], { user: 'missing' }, true)
  assert.equal(y.viewerSeconds, null)
  assert.ok(!JSON.stringify([y, d.records]).includes('Other'))
  const checks = coverage(db.checks('jellyfin'), t + 7 * hour)
  assert.equal(checks.sync.gapCount, 1)
  assert.equal(checks.sync.failuresLifetime, 1)
  assert.equal(coverage(db.checks('jellyfin'), t + 7 * hour, t + 5 * hour).sync.gapCount, 0)
})
test('live coverage compresses healthy checks and reports missing intervals even across restarts', (ctx) => {
  const db = database(ctx)
  for (const i of [0, 1, 2, 3, 8, 9]) db.check('plex', 'live', t + i * 20000, true, 20000)
  assert.equal(db.checks('plex').length, 2)
  const x = coverage(db.checks('plex'), t + 11 * 20000).live
  assert.equal(x.gapCount, 2)
  assert.equal(x.gapSeconds, 140)
})
test('season progress distinguishes repeated plays, states, future episodes and library coverage', (ctx) => {
  const db = database(ctx)
  const show = { ...film, type: 'show' }
  const schedule = Array.from({ length: 9 }, (_, i) => ({
    season: 1,
    number: i + 1,
    air: i === 8 ? t + hour : t - hour,
  }))
  db.commit('sonarr', [{ ...show, schedule }], t, true)
  db.commit(
    'jellyfin',
    [
      show,
      ...schedule
        .slice(0, 6)
        .map((e) => ({
          ...show,
          kind: 'episode',
          uid: e.number,
          episode: 'S01E0' + e.number,
          audience: ['alias'],
        })),
      { ...show, kind: 'state', uid: 'state', episode: 'S01E06', user: 'alias', completed: true },
    ],
    t,
    true,
  )
  db.commit(
    'plex',
    [
      show,
      ...[1, 2, 3, 4, 5, 5].map((n, i) => ({
        ...show,
        kind: 'play',
        uid: i,
        episode: 'S01E0' + n,
        user: 'A',
        method: 'plex',
        at: t - i * hour,
        completed: true,
        engine: 'plex',
        account: 'a',
      })),
    ],
    t,
    true,
  )
  const m = read(db).titles[0]
  const s = seasonProgress(m, 'A', 1, t)
  assert.equal(s.aired.percent, 62.5)
  assert.equal(s.available.percent, 83.3)
  assert.equal(s.viewerVisible.percent, 83.3)
  assert.deepEqual(s.completedEpisodes, [1, 2, 3, 4, 5])
  assert.deepEqual(s.playedFlagOnly, [6])
  assert.deepEqual(s.missingFromLibrary, [7, 8])
  assert.deepEqual(s.excluded.upcoming, [9])
  assert.equal(seasonProgress(m, 'A', 2, t).aired.percent, null)
})
test('track inventory distinguishes forced, unlabelled, external and unscanned subtitles', () => {
  const entries = versions({
    MediaSources: [
      {
        Path: 'private-path',
        MediaStreams: [
          { Type: 'Video', Width: 3840 },
          { Type: 'Audio', Language: 'jpn', IsDefault: true },
          { Type: 'Subtitle', Language: 'eng', IsForced: true, IsExternal: true, Path: 'private-path' },
        ],
      },
    ],
  })
  const item = { ...film, current: true, versions: entries }
  const rows = trackReport({
    type: 'movie',
    inventory: [
      item,
      { ...item, versions: versions({ MediaStreams: [{ Type: 'Subtitle' }] }) },
      { ...item, versions: [] },
    ],
  })
  assert.deepEqual(
    rows.map((r) => r.trackStatus),
    ['forced_only', 'unknown_language', 'unscanned'],
  )
  assert.equal(rows[0].defaultDiffers, true)
  assert.equal(rows[0].subtitles[0].external, true)
  assert.equal(rows[0].edition, '4k')
  assert.ok(!JSON.stringify(rows).includes('private-path'))
})
test('stream sampling keeps selected languages and identifies audio-only transcoding', () => {
  const x = streams(config.services[0], {
    MediaContainer: {
      Metadata: [
        {
          type: 'movie',
          ratingKey: '1',
          sessionKey: '1',
          User: { id: 1 },
          TranscodeSession: { videoDecision: 'copy', audioDecision: 'transcode' },
          Media: [
            {
              Part: [
                {
                  Stream: [
                    { streamType: 2, languageCode: 'eng', selected: true },
                    { streamType: 3, languageCode: 'fra', selected: true },
                  ],
                },
              ],
            },
          ],
        },
      ],
    },
  })[0]
  assert.deepEqual(x.selected, { audio: 'en', subtitle: 'fr' })
  assert.equal(x.playback, 'transcode')
})
test('brief plays, later returns and unknowns stay distinct from completion and storage estimates', (ctx) => {
  const db = database(ctx)
  db.commit('radarr', [{ ...film, bytes: 1234 }], t, true)
  const row = { ...film, user: 'A', account: 'a', engine: 'plex', method: 'plex', kind: 'play' }
  db.commit(
    'plex',
    [
      film,
      { ...row, at: t, seconds: 120, playback: 'DirectPlay' },
      { ...row, uid: 'r2', at: t + hour, completed: true },
      { ...row, uid: 'r3', at: t + 2 * hour },
    ],
    t,
    true,
  )
  const d = read(db)
  const r = playbackSummary(d.plays)
  assert.equal(r.outcomes.brief_start, 1)
  assert.equal(r.outcomes.unknown, 1)
  assert.equal(r.returned, 1)
  assert.equal(r.modes.direct_play, 1)
  assert.equal(r.transcodePercentOfKnown, 0)
  const get = (args) => query('storage', new URLSearchParams(args), d, config, {}, t + 3 * hour)
  assert.equal(get({}).items[0].bytes, 1234)
  assert.equal(get({ filter: 'quiet' }).total, 0)
})
test('Plex episode inventory batches streams without leaking paths', async (ctx) => {
  const db = database(ctx)
  const item = {
    ratingKey: '99',
    grandparentRatingKey: '8',
    index: 2,
    parentIndex: 1,
    type: 'episode',
    grandparentTitle: 'Show',
  }
  const fake = async (path, q) => ({
    MediaContainer:
      path === '/accounts'
        ? {}
        : path === '/library/sections'
          ? { Directory: [{ type: 'show', key: 2 }] }
          : path === '/library/metadata/99'
            ? {
                Metadata: [
                  {
                    ...item,
                    Media: [{ Part: [{ file: 'secret', Stream: [{ streamType: 3, languageCode: 'eng' }] }] }],
                  },
                ],
              }
            : q.type === 4
              ? { size: 1, Metadata: [item] }
              : { size: 1, Metadata: [{ type: 'show', ratingKey: '8', title: 'Show' }] },
  })
  const rows = await collect({ ...config.services[0], history: false }, db, 0, fake)
  const ep = rows.find((x) => x.kind === 'episode')
  assert.equal(ep.episode, 'S01E02')
  assert.equal(ep.versions[0].subtitles[0].language, 'en')
  assert.ok(!JSON.stringify(rows).includes('secret'))
})
