import { randomUUID, createHash } from 'node:crypto'
import { client } from './connectors.js'
import { livePlayback, selectedTracks } from './media.js'
const ep = (s, n) =>
  s != null && n != null ? 'S' + String(s).padStart(2, '0') + 'E' + String(n).padStart(2, '0') : ''
const seconds = (v, scale) =>
  Number.isFinite(Number(v)) && v != null ? Math.max(0, Math.round(v / scale)) : null
const normalID = (id) => String(id || '').replaceAll('-', '')
const identity = (...parts) => createHash('sha256').update(JSON.stringify(parts)).digest('hex')

export function streams(s, response) {
  const plex = s.type === 'plex'
  const list = plex
    ? (response.MediaContainer?.Metadata ?? (response.MediaContainer?.size === 0 ? [] : null))
    : response
  if (!Array.isArray(list)) throw Error('Unexpected session response')
  const rows = []
  for (const entry of list) {
    const x = plex ? entry : entry.NowPlayingItem
    const type = (plex ? x.type : x?.Type)?.toLowerCase()
    if (!['movie', 'episode'].includes(type)) continue
    const show = type === 'episode'
    const account = plex ? String(x.User?.id ?? '') : normalID(entry.UserId)
    const user = plex ? x.User?.title : entry.UserName
    const item = plex ? String(x.ratingKey || '') : normalID(x.Id)
    const handle = plex ? x.Session?.id || x.sessionKey : entry.Id
    if (!item || (!user && !account) || handle == null) continue
    const parent = plex
      ? x.grandparentRatingKey || x.grandparentKey?.match(/\/metadata\/(\d+)/)?.[1]
      : x.SeriesId
    const local = show ? parent : item
    const paused = plex ? x.Player?.state === 'paused' : !!entry.PlayState?.IsPaused
    const position = plex ? seconds(x.viewOffset, 1000) : seconds(entry.PlayState?.PositionTicks, 1e7)
    const duration = plex ? seconds(x.duration, 1000) : seconds(x.RunTimeTicks, 1e7)
    const percent =
      duration && position != null ? Math.min(100, Math.round((100 * position) / duration)) : null
    rows.push({
      key: identity(s.id, handle, account || user, item),
      source: s.id,
      engine: s.id,
      account,
      user: user || s.name + ' #' + account,
      item,
      type: show ? 'show' : 'movie',
      local: local ? s.id + ':' + local : null,
      title: (plex ? (show ? x.grandparentTitle : x.title) : show ? x.SeriesName : x.Name) || 'Unknown title',
      year: show ? null : (plex ? x.year : x.ProductionYear) || null,
      episode: show ? (plex ? ep(x.parentIndex, x.index) : ep(x.ParentIndexNumber, x.IndexNumber)) : '',
      position,
      duration,
      percent,
      paused,
      client: plex ? x.Player?.product : entry.Client,
      playback: livePlayback(entry, plex),
      selected: selectedTracks(entry, plex),
    })
  }
  return rows
}

// Only credit time between consecutive advancing, unpaused samples. Never
// extrapolate to a whole movie from a final position or across a network gap.
export function advance(previous, samples, now, period) {
  const active = [],
    finished = []
  const seen = new Map(samples.map((r) => [r.key, r]))
  const prior = new Map(previous.map((r) => [r.key, r]))
  const expiry = Math.max(period * 4, 120000)
  function close(row) {
    const { key, missing, last, ...record } = row
    finished.push({
      ...record,
      kind: 'observation',
      method: 'monitor',
      end: last,
      completed: false,
      estimated: true,
    })
  }
  for (const row of previous) {
    if (seen.has(row.key)) continue
    if (row.missing || now - row.last > expiry) close(row)
    else active.push({ ...row, missing: true })
  }
  for (const x of seen.values()) {
    let p = prior.get(x.key)
    if (p && now - p.last > expiry) {
      close(p)
      p = null
    }
    const dt = p ? now - p.last : 0
    const moving =
      p &&
      !p.paused &&
      !x.paused &&
      !p.missing &&
      dt > 0 &&
      dt <= period * 2.5 &&
      p.position != null &&
      x.position != null &&
      x.position > p.position
    active.push({
      ...x,
      modes: [...new Set([...(p?.modes || []), x.playback])],
      selected: x.selected || p?.selected,
      firstPosition: p?.firstPosition ?? x.position,
      peakPercent: x.percent == null ? p?.peakPercent : Math.max(x.percent, p?.peakPercent || 0),
      uid: p?.uid || randomUUID(),
      at: p?.at ?? now,
      last: now,
      samples: (p?.samples || 0) + 1,
      seconds: (p?.seconds || 0) + (moving ? Math.round(dt / 1000) : 0),
    })
  }
  return { active, finished }
}

export function monitor(db, onFinish) {
  const health = new Map()
  let timer,
    epoch = 0
  function restart(c) {
    clearInterval(timer)
    const generation = ++epoch
    const period = c.pollSeconds * 1000
    const sources = c.services.filter((s) =>
      s.type === 'emby' ? s.monitor === true : ['plex', 'jellyfin'].includes(s.type) && s.monitor !== false,
    )
    health.clear()
    for (const source of db.trackingSources())
      if (!sources.some((s) => s.id === source)) {
        const finished = advance(db.tracking(source), [], Number.MAX_SAFE_INTEGER, period).finished
        db.record(source, [], finished)
        if (finished.length) onFinish()
      }
    const aliases = new Map(
      Object.entries(c.aliases || {}).map(([key, value]) => [
        key.trim().normalize('NFKC').toLowerCase(),
        value,
      ]),
    )
    const busy = new Set()
    async function poll(s) {
      if (busy.has(s.id)) return
      busy.add(s.id)
      try {
        const response = await client(
          s,
          Math.min(period - 1000, 15000),
        )(s.type === 'plex' ? '/status/sessions' : '/Sessions')
        if (generation !== epoch) return
        const now = Date.now()
        const rows = streams(s, response)
        const { active, finished } = advance(db.tracking(s.id), rows, now, period)
        if (active.length || finished.length) db.record(s.id, active, finished)
        db.check(s.id, 'live', now, true, period)
        const current = active
          .filter((x) => !x.missing)
          .map(
            ({
              source,
              user,
              title,
              episode,
              client,
              playback,
              selected,
              position,
              duration,
              percent,
              paused,
              at,
              seconds,
            }) => ({
              source,
              user:
                aliases.get((source + ':' + user).normalize('NFKC').toLowerCase()) ||
                aliases.get(user.normalize('NFKC').toLowerCase()) ||
                user,
              title,
              episode,
              client,
              playback,
              selected,
              position,
              duration,
              percent,
              paused,
              at,
              seconds,
            }),
          )
        const since = health.get(s.id)?.since
        if (!since) db.save(s.id, 'monitor-start', now)
        health.set(s.id, { source: s.id, success: now, since: since || now, current })
        if (finished.length) onFinish()
      } catch {
        if (generation === epoch) db.check(s.id, 'live', Date.now(), false, period)
        if (generation === epoch)
          health.set(s.id, {
            source: s.id,
            success: health.get(s.id)?.success || null,
            since: health.get(s.id)?.since,
            current: [],
            error: 'Live session check failed',
          })
      } finally {
        busy.delete(s.id)
      }
    }
    function tick() {
      for (const s of sources) void poll(s)
    }
    for (const s of sources)
      health.set(s.id, { source: s.id, since: db.cache(s.id, 'monitor-start'), success: null, current: [] })
    tick()
    if (sources.length) timer = setInterval(tick, period).unref()
  }
  return { restart, snapshot: () => [...health.values()] }
}
