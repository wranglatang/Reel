import { DatabaseSync } from 'node:sqlite'
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { join } from 'node:path'

export function fileConfig(dir) {
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const file = join(dir, 'config.json')
  if (!existsSync(file)) {
    const config = JSON.parse(readFileSync(new URL('../config.example.json', import.meta.url)))
    config.agentToken = randomBytes(32).toString('hex')
    writeFileSync(file, JSON.stringify(config, null, 2) + '\n', { mode: 0o600, flag: 'wx' })
  }
  let c
  try {
    c = JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    throw Error('Check config.json syntax')
  }
  return c
}

export function configuration(dir) {
  return runtimeConfig(fileConfig(dir))
}

export function runtimeConfig(raw) {
  const c = structuredClone(raw)
  delete c.homeCountry
  c.pollSeconds ??= 20
  if (!Number.isInteger(c.pollSeconds) || c.pollSeconds < 10 || c.pollSeconds > 120)
    throw Error('Choose a polling interval between 10 and 120 seconds')
  if (
    c.mcpPort != null &&
    (!Number.isInteger(c.mcpPort) || c.mcpPort < 1024 || c.mcpPort > 65535 || c.mcpPort === c.port)
  )
    throw Error('Choose an mcpPort between 1024 and 65535 that differs from the dashboard port')
  if (
    !Number.isInteger(c.port) ||
    c.port < 1024 ||
    c.port > 65535 ||
    !Number.isInteger(c.syncMinutes) ||
    c.syncMinutes < 5 ||
    !Array.isArray(c.services) ||
    (c.agentToken && (typeof c.agentToken !== 'string' || c.agentToken.length < 24)) ||
    (c.dashboardPassword && typeof c.dashboardPassword !== 'string')
  )
    throw Error('Check port, syncMinutes, agentToken (24+ characters) and services in config.json')
  const seen = new Set()
  for (const s of c.services) {
    if (
      !/^[a-z][a-z0-9-]{0,63}$/.test(s.id) ||
      seen.has(s.id) ||
      !s.name ||
      !['tautulli', 'plex', 'jellyfin', 'emby', 'seerr', 'sonarr', 'radarr'].includes(s.type)
    )
      throw Error('Invalid or duplicate service in config.json')
    seen.add(s.id)
    if (s.archived && s.type !== 'tautulli') throw Error('History only mode requires a Tautulli connection')
    if (s.enabled === false || s.archived) continue
    let url
    try {
      url = new URL(s.url)
    } catch {}
    if (
      !url ||
      !['http:', 'https:'].includes(url.protocol) ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      !s.apiKey ||
      typeof s.apiKey !== 'string'
    )
      throw Error('Check service URL or apiKey for ' + s.id)
    s.url = s.url.replace(/\/+$/, '')
  }
  c.services = c.services.filter((s) => s.enabled !== false)
  return c
}

// Preserve source identities. Reconciliation is a rebuildable view over this journal.
export function storage(path) {
  const db = new DatabaseSync(path)
  db.exec(`PRAGMA temp_store=MEMORY; PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS records (
      source TEXT, kind TEXT, uid TEXT, data TEXT NOT NULL, current INTEGER NOT NULL,
      PRIMARY KEY(source,kind,uid));
    CREATE TABLE IF NOT EXISTS tracking (source TEXT PRIMARY KEY, data TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS checks (
      source TEXT, channel TEXT, start INTEGER, last INTEGER, ok INTEGER, checks INTEGER,
      period INTEGER, PRIMARY KEY(source,channel,start));
    CREATE TABLE IF NOT EXISTS sync (
      source TEXT PRIMARY KEY, success INTEGER, full INTEGER, error TEXT, stats TEXT);
    CREATE TABLE IF NOT EXISTS metadata(source TEXT, ref TEXT, value TEXT, PRIMARY KEY(source,ref));`)
  const put = db.prepare('INSERT OR REPLACE INTO records VALUES(?,?,?,?,1)')
  // Correct only IDs Jellyfin explicitly identified as collections. Preserve
  // the original row for audit without treating its providers as series IDs.
  const classify = db.prepare(
    "UPDATE records SET kind='collection', current=1 WHERE source=? AND kind IN ('copy','collection') AND uid=?",
  )
  const prior = db.prepare('SELECT * FROM sync WHERE source=?')
  const lookup = db.prepare('SELECT value FROM metadata WHERE source=? AND ref=?')
  const remember = db.prepare('INSERT OR REPLACE INTO metadata VALUES(?,?,?)')
  const recent = db.prepare('SELECT * FROM checks WHERE source=? AND channel=? ORDER BY start DESC LIMIT 1')
  const append = db.prepare('INSERT OR REPLACE INTO checks VALUES(?,?,?,?,?,?,?)')
  // Store one row per uninterrupted run, not one row per live poll.
  function check(id, channel, at, ok, period) {
    const old = recent.get(id, channel)
    const continuous = old && old.ok === +ok && period === old.period && at - old.last <= period * 1.75
    append.run(id, channel, continuous ? old.start : at, at, +ok, continuous ? old.checks + 1 : 1, period)
  }
  const previous = db.prepare(
    "SELECT kind,uid,data,current FROM records WHERE source=? AND kind IN ('copy','episode','request')",
  )
  return {
    check,
    checks(id) {
      return db.prepare('SELECT * FROM checks WHERE source=? ORDER BY start').all(id)
    },
    close: () => db.close(),
    trackingSources: () =>
      db
        .prepare('SELECT source FROM tracking')
        .all()
        .map((r) => r.source),
    tracking: (id) =>
      JSON.parse(db.prepare('SELECT data FROM tracking WHERE source=?').get(id)?.data || '[]'),
    record(id, active, finished) {
      db.exec('BEGIN IMMEDIATE')
      try {
        if (active.length)
          db.prepare('INSERT OR REPLACE INTO tracking VALUES(?,?)').run(id, JSON.stringify(active))
        else db.prepare('DELETE FROM tracking WHERE source=?').run(id)
        for (const { kind, uid, source, ...row } of finished) put.run(id, kind, uid, JSON.stringify(row))
        db.exec('COMMIT')
      } catch (e) {
        if (db.isTransaction) db.exec('ROLLBACK')
        throw e
      }
    },
    status: (id) => prior.get(id) || {},
    cache: (id, ref) => JSON.parse(lookup.get(id, ref)?.value || 'null'),
    save: (id, ref, value) => remember.run(id, ref, JSON.stringify(value)),
    read(ids) {
      const list = []
      const stmt = db.prepare('SELECT * FROM records WHERE source=?')
      for (const source of ids)
        for (const row of stmt.iterate(source)) {
          const { visibility, schedule, ...data } = JSON.parse(row.data)
          const entry = { ...data, source, kind: row.kind, uid: row.uid, current: !!row.current }
          // Do not expose other viewers' permissions or an entire schedule on raw/list routes.
          if (visibility) Object.defineProperty(entry, 'visibility', { value: visibility })
          if (schedule) Object.defineProperty(entry, 'schedule', { value: schedule })
          list.push(entry)
        }
      return list
    },
    fail(id, message, at = Date.now(), period = 3600000) {
      check(id, 'sync', at, false, period)
      db.prepare(
        'INSERT INTO sync(source,error) VALUES(?,?) ON CONFLICT(source) DO UPDATE SET error=excluded.error',
      ).run(id, message)
    },
    commit(id, rows, started, full, period = 3600000) {
      const old = prior.get(id)
      db.exec('BEGIN IMMEDIATE')
      try {
        const priorRows = new Map()
        for (const row of previous.iterate(id)) priorRows.set(row.kind + ':' + row.uid, row)
        const contiguous = old?.success && !old.error && started - old.success <= period * 1.75
        check(id, 'sync', started, true, period)
        // Missing inventory stays available for linking historical plays.
        db.prepare(
          "UPDATE records SET current=0 WHERE source=? AND kind IN ('copy','state','request','episode','collection')",
        ).run(id)
        for (const { kind, uid, audience, ...data } of rows) {
          if (uid == null || uid === '') throw Error('Missing identifier')
          if (kind === 'collection' && classify.run(id, String(uid)).changes) continue
          if (['copy', 'episode', 'request'].includes(kind)) {
            const prev = priorRows.get(kind + ':' + uid)
            const history = prev ? JSON.parse(prev.data).visibility || [] : []
            if (data.available && !data.archived) {
              const last = history.at(-1)
              const scope = { library: data.library, editions: data.editions, users: audience?.sort() }
              if (
                contiguous &&
                prev?.current &&
                last?.through === old.success &&
                JSON.stringify(last.scope) === JSON.stringify(scope)
              )
                last.through = started
              else history.push({ from: started, through: started, scope })
            }
            data.visibility = history
          }
          put.run(id, kind, String(uid), JSON.stringify(data))
        }
        const stats = Object.fromEntries(
          db
            .prepare('SELECT kind,count(*) n FROM records WHERE source=? AND current=1 GROUP BY kind')
            .all(id)
            .map((r) => [r.kind, r.n]),
        )
        db.prepare('INSERT OR REPLACE INTO sync VALUES(?,?,?,NULL,?)').run(
          id,
          started,
          full ? started : (old?.full ?? 0),
          JSON.stringify(stats),
        )
        db.exec('COMMIT')
      } catch (error) {
        if (db.isTransaction) db.exec('ROLLBACK')
        throw error
      }
    },
  }
}
