import { DAY } from './sync.js'
import { availability, playbackSummary, seasonProgress, storageInfo, trackReport } from './insights.js'
import { tablePage } from './table.js'
const lower = (v) =>
  String(v || '')
    .trim()
    .normalize('NFKC')
    .toLowerCase()
const sum = (rows, get) => rows.reduce((a, r) => a + (get(r) || 0), 0)
const publicTitle = (m) => ({
  id: m.id,
  title: m.title,
  year: m.year,
  type: m.type,
  available: !!m.available,
  poster: m.poster ? m.id : null,
  demo: m.poster?.demo,
  external: m.external,
})
const listed = (m) => ({
  ...publicTitle(m),
  bytes: m.bytes,
  last: m.last,
  plays: m.plays.length,
  requests: m.requests.length,
  watched: m.plays.filter((p) => p.completed).length,
  sources: [...new Set(m.copies.map((x) => x.source))],
})
const rowsWithTitle = (data, rows) =>
  rows.map((x) => ({ ...x, mediaInfo: publicTitle(data.mediaById.get(x.media)) }))
const safeInt = (v, def, max) => (!v || !/^\d+$/.test(v) ? def : Math.min(Number(v), max))
export function sinceYears(now, years) {
  const d = new Date(now),
    month = d.getUTCMonth()
  d.setUTCFullYear(d.getUTCFullYear() - years)
  if (d.getUTCMonth() !== month) d.setUTCDate(0)
  return d.getTime()
}

export function summary(data, days, now = Date.now()) {
  const today = Math.floor(now / DAY) * DAY,
    start = today - (days - 1) * DAY
  const size = Math.ceil(days / 45)
  const bins = Array.from({ length: Math.ceil(days / size) }, (_, i) => ({
    at: start + i * DAY * size,
    movie: 0,
    show: 0,
    seconds: 0,
    viewers: new Set(),
    requests: 0,
  }))
  const bucket = (x) => bins[Math.floor((x.at - start) / DAY / size)]
  const plays = data.plays.filter((x) => x.at >= start && x.at <= now)
  const requests = data.requests.filter((x) => x.at >= start && x.at <= now)
  const ranked = new Map()
  for (const x of plays) {
    const b = bucket(x),
      m = data.mediaById.get(x.media)
    b[m.type]++
    b.viewers.add(lower(x.user))
    b.seconds += x.seconds || 0
    ranked.set(m, (ranked.get(m) || 0) + 1)
  }
  for (const x of requests) bucket(x).requests++
  const metrics = (ps, rs) => [
    ps.length,
    Math.round(sum(ps, (x) => x.seconds) / 3600),
    new Set(ps.map((x) => lower(x.user))).size,
    rs.length,
  ]
  const prior = (x) => x.at >= start - days * DAY && x.at < start
  return {
    start,
    days,
    binDays: size,
    series: bins.map((b) => ({ ...b, viewers: b.viewers.size })),
    metrics: metrics(plays, requests),
    prior: metrics(data.plays.filter(prior), data.requests.filter(prior)),
    timed: plays.filter((x) => x.seconds != null).length,
    estimated: plays.filter((x) => x.estimated).length,
    top: [...ranked]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([m, n]) => ({ ...publicTitle(m), plays: n })),
    recent: rowsWithTitle(data, plays.slice(0, 8)),
  }
}

// Availability is the last Seerr report for the requested edition. It cannot
// establish when the viewer first had access or which edition they played.
const availableNoEvidence = (x) =>
  x.current && x.available && ['Approved', 'Completed'].includes(x.status) && x.watched === 'no_evidence'

// Group after reconciliation so a Tautulli group with matching Plex evidence
// contributes one play. Include requesters with no recorded viewing sessions.
function viewers(data, since, until, user, search) {
  const rows = new Map()
  function row(x) {
    const key = lower(x.user)
    if (!key || !x.at || x.at < since || x.at > until || (user && key !== user) || !key.includes(search))
      return
    if (!rows.has(key))
      rows.set(key, {
        user: x.user,
        sessions: 0,
        completed: 0,
        titles: new Set(),
        movies: 0,
        tv: 0,
        secondsRecorded: 0,
        timed: 0,
        estimated: 0,
        requests: 0,
        repeats: 0,
        noEvidence: 0,
        availableNoEvidence: 0,
        completedRequests: 0,
        lastPlay: null,
        lastRequest: null,
      })
    return rows.get(key)
  }
  for (const x of data.plays) {
    const r = row(x)
    if (!r) continue
    r.sessions++
    r.titles.add(x.media)
    if (data.mediaById.get(x.media).type === 'movie') r.movies++
    else r.tv++
    if (x.completed) r.completed++
    if (x.seconds != null) {
      r.timed++
      r.secondsRecorded += x.seconds
      if (x.estimated) r.estimated++
    }
    r.lastPlay = Math.max(r.lastPlay || 0, x.at)
  }
  for (const x of data.requests) {
    const r = row(x)
    if (!r) continue
    r.requests++
    if (x.previous) r.repeats++
    if (x.watched === 'no_evidence') r.noEvidence++
    if (availableNoEvidence(x)) r.availableNoEvidence++
    if (x.watched === 'completed') r.completedRequests++
    r.lastRequest = Math.max(r.lastRequest || 0, x.at)
  }
  return [...rows.values()]
    .map((r) => ({
      ...r,
      titles: r.titles.size,
      lastActivity: Math.max(r.lastPlay || 0, r.lastRequest || 0),
    }))
    .sort((a, b) => b.lastActivity - a.lastActivity || a.user.localeCompare(b.user))
}

export function detail(m, c, sources, now, years) {
  const since = sinceYears(now, years)
  const during = (x) => x.at >= since && x.at <= now
  const sessions = m.plays.filter(during),
    states = m.states.filter(during)
  const completed = sessions.filter((x) => x.completed)
  const pending = m.requests.some((r) => r.current && r.status === 'Pending')
  let review = 'insufficient_history'
  const flags = []
  // A long Plex history cannot establish coverage of a Jellyfin-only copy.
  // Tautulli can extend coverage only for the Plex server it was paired with.
  const servers = sources.filter(
    (s) =>
      ['plex', 'jellyfin', 'emby'].includes(s.type) && m.copies.some((x) => x.source === s.id && x.available),
  )
  const incomplete = servers.filter(
    (s) =>
      !sources.some(
        (p) =>
          (p.id === s.id ||
            (s.type === 'plex' &&
              p.type === 'tautulli' &&
              c.services.find((v) => v.id === p.id)?.plex === s.id)) &&
          p.firstPlayback &&
          p.firstPlayback <= since,
      ),
  )
  if (!servers.length || incomplete.length) flags.push('short_history')
  const coverageSources = sources.filter(
    (s) =>
      servers.includes(s) ||
      (s.type === 'tautulli' && servers.some((p) => p.id === c.services.find((x) => x.id === s.id)?.plex)),
  )
  if (
    coverageSources.some((s) =>
      Object.values(s.coverage || {}).some((ch) => ch.gaps.some((g) => g.through >= since)),
    )
  )
    flags.push('coverage_gaps')
  if (
    sources.some((s) => !s.archived && (s.error || !s.success || s.success < now - 2 * c.syncMinutes * 60000))
  )
    flags.push('source_stale')
  if (m.states.some((x) => x.possibleBulkSync)) flags.push('possible_bulk_sync')
  if (m.states.some((x) => !x.at && x.completed)) flags.push('undated_played_flag')
  if (!m.copies.some((x) => x.added && x.added <= since)) flags.push('recent_or_unknown_add_date')
  if (m.plays.some((x) => x.titleMatch)) flags.push('title_match_used')
  if (m.available && flags.length === 0) review = 'manual_review'
  if (!m.available) review = 'not_available'
  else if (sessions.length || states.length || m.requests.some(during) || pending) review = 'keep'
  return {
    ...listed(m),
    window: {
      since,
      until: now,
      years,
      sessions: sessions.length,
      completed: completed.length,
      viewers: new Set(sessions.map((x) => lower(x.user))).size,
      secondsRecorded: sum(sessions, (x) => x.seconds),
      playedFlags: states.filter((x) => x.completed).length,
      possibleBulkFlags: states.filter((x) => x.possibleBulkSync).length,
      unmatchedFlags: states.filter((x) => x.completed && !x.linked).length,
    },
    review,
    flags,
    shortHistorySources: incomplete.map((s) => s.id),
    originCountries: m.origin || [],
    productionCountries: m.countries || [],
    language: m.language || null,
    copies: m.copies.map(({ art, versions, ...x }) => x),
    storage: storageInfo(m),
    playbackSummary: playbackSummary(sessions),
    availability: availability(m),
    seasons: [
      ...new Set(
        [...m.inventory, ...m.plays]
          .map((x) => Number(/^S(\d+)E/.exec(x.episode)?.[1]))
          .concat(m.copies.flatMap((x) => x.schedule?.map((e) => e.season) || []))
          .filter((x) => x > 0),
      ),
    ].sort((a, b) => a - b),
    viewers: [...new Set([...m.requests, ...m.plays, ...m.states].map((x) => x.user).filter(Boolean))].sort(),
    requests: m.requests,
    states: m.states.slice(0, 100),
    stateCount: m.states.length,
    playsRecent: m.plays.slice(0, 25),
    changesRecent: m.changes.slice(0, 25),
    caveat:
      'Completed sessions are reported or corroborated plays. Synced flags, missing dates, aliases, retention and manual marks can affect results. No evidence does not establish that a title was never watched.',
  }
}
// The dashboard can request all matching rows at once. Omit account IDs,
// raw evidence and other details fetched separately when opening a title.
function tableRows(page, rows, data) {
  const title = ({ id, title, year, type, poster, demo }) => ({
    id,
    title,
    year,
    type,
    poster: !!poster,
    demo: poster?.demo ?? demo,
  })
  if (page === 'library')
    return rows.map((m) => ({
      ...title(m),
      available: m.available,
      last: m.last,
      plays: m.plays.length,
      requests: m.requests.length,
      bytes: m.bytes,
    }))
  return rows.map((x) => ({
    source: x.source,
    kind: x.kind,
    uid: x.uid,
    user: x.user,
    at: x.at,
    mediaInfo: title(data.mediaById.get(x.media)),
    ...(page === 'history'
      ? {
          episode: x.episode,
          method: x.method,
          engine: x.engine,
          seconds: x.seconds,
          estimated: x.estimated,
          completed: x.completed,
          percent: x.percent,
          progress: x.progress,
          playback: x.playback,
          returnedAt: x.returnedAt,
        }
      : { status: x.status, previous: x.previous, watched: x.watched, opportunity: x.opportunity }),
  }))
}

export function query(path, params, data, c, status, now = Date.now(), table = false) {
  const get = (k) => params.get(k)
  if (path === 'status') return status
  if (path === 'comparison') return comparison(data, status, now)
  if (path === 'unresolved') {
    const groups = new Map()
    for (const x of data.records)
      if (x.kind === 'start' && !x.media) {
        const key = x.source + ':' + x.item
        const group = groups.get(key) || { key, label: x.label || 'Unknown', last: 0, count: 0 }
        if (!group.candidates || x.at > group.last) {
          group.candidates = (x.candidates || []).map((id) => publicTitle(data.mediaById.get(id)))
          group.label = x.label || 'Unknown'
        }
        group.count++
        group.last = Math.max(group.last, x.at)
        groups.set(key, group)
      }
    return { items: [...groups.values()].sort((a, b) => b.count - a.count) }
  }
  if (path === 'overview') return summary(data, Math.max(1, safeInt(get('days'), 30, 3650)), now)
  if (path === 'title') {
    const m = data.mediaById.get(get('id'))
    if (!m) return null
    return detail(m, c, status.sources, now, Math.max(1, safeInt(get('years'), 3, 50)))
  }
  const q = lower(get('q')).trim(),
    user = lower(get('user')).trim(),
    kind = get('type')
  const source = get('source'),
    filter = get('filter'),
    id = get('id')
  const matches = (m) =>
    m &&
    (!kind || m.type === kind) &&
    (!id || m.id === id) &&
    (!q || lower(m.title).includes(q) || Object.values(m.external).includes(q))
  const person = (x) => !user || lower(x.user) === user
  const limit = Math.max(1, safeInt(get('limit'), 30, 250)),
    offset = safeInt(get('offset'), 0, 1e8)
  const since = get('years')
    ? sinceYears(now, Math.max(1, safeInt(get('years'), 3, 50)))
    : safeInt(get('since'), 0, now)
  const until = safeInt(get('until'), now, now)
  const selected = data.mediaById.get(id)
  const paginate = (items) => ({
    total: items.length,
    limit,
    offset,
    items: items.slice(offset, offset + limit),
  })
  if (path === 'availability') {
    if (!selected) return null
    return {
      id,
      ...availability(
        selected,
        {
          user,
          since,
          until,
          edition: get('edition'),
          episode: get('episode'),
          seasons: get('season') ? [Number(get('season'))] : undefined,
        },
        true,
      ),
    }
  }
  if (path === 'season') {
    const season = Number(get('season'))
    if (selected?.type !== 'show' || !user || !Number.isInteger(season) || season < 1) return null
    const r = seasonProgress(selected, get('user'), season, now)
    r.viewerKnown =
      [...selected.plays, ...selected.requests, ...selected.states].some(person) ||
      r.viewerEpisodes.length > 0
    r.coverageWarnings = detail(selected, c, status.sources, now, 3).flags
    if (!r.viewerKnown || r.coverageWarnings.length) r.needsReview = true
    if (!r.viewerKnown)
      for (const field of ['aired', 'available', 'viewerVisible']) {
        r[field].completed = null
        r[field].percent = null
      }
    return r
  }
  if (path === 'tracks') {
    if (id && !selected) return null
    const items = []
    for (const m of selected ? [selected] : data.titles) {
      if (!matches(m)) continue
      for (const row of trackReport(m, get('language') || 'en', get('episode'))) {
        if (source && source !== row.source) continue
        if (filter === 'default_differs' ? !row.defaultDiffers : filter && filter !== row.trackStatus)
          continue
        items.push({ id: m.id, title: m.title, ...row })
      }
    }
    return {
      ...paginate(items),
      language: get('language') || 'en',
      caveat:
        'Tracks reported by each server. External subtitles or language tags can be incomplete. Defaults do not establish viewer preferences.',
    }
  }
  if (path === 'storage') {
    const items = data.titles
      .filter(
        (m) =>
          matches(m) &&
          m.bytes > 0 &&
          (!source || m.copies.some((x) => x.source === source && x.bytes > 0 && x.available)),
      )
      .map((m) => {
        const plays = m.plays.filter((p) => p.at >= since && p.at <= until)
        const files = storageInfo(m).copies.filter((x) => !source || source === x.source)
        return {
          id: m.id,
          title: m.title,
          type: m.type,
          year: m.year,
          bytes: files.reduce((n, x) => n + x.bytes, 0),
          copies: files,
          last: m.last,
          plays: plays.length,
          completed: plays.filter((x) => x.completed).length,
          requests: m.requests.filter((x) => x.at >= since && x.at <= until).length,
          pending: m.requests.some((x) => x.current && x.status === 'Pending'),
          playedFlags: m.states.filter((x) => x.completed && (!x.at || (x.at >= since && x.at <= until)))
            .length,
        }
      })
      .filter((x) => filter !== 'quiet' || (!x.plays && !x.playedFlags && !x.requests && !x.pending))
      .sort((a, b) => b.bytes - a.bytes)
    return {
      ...paginate(items),
      since,
      until,
      caveat:
        'Inventory size per manager, not guaranteed savings. Viewing is title-wide. Check coverage and retention before human review.',
    }
  }
  if (path === 'playback') {
    const events = data.plays.filter(
      (x) =>
        matches(data.mediaById.get(x.media)) &&
        person(x) &&
        x.at >= since &&
        x.at <= until &&
        (!source ||
          source === x.source ||
          source === x.engine ||
          x.evidence.some((e) => e.source === source)),
    )
    const groups = new Map()
    for (const p of events) {
      if (!groups.has(p.media)) groups.set(p.media, [])
      groups.get(p.media).push(p)
    }
    const items = [...groups]
      .map(([id, plays]) => ({ id, title: data.mediaById.get(id).title, ...playbackSummary(plays) }))
      .sort((a, b) => b.modes.transcode - a.modes.transcode || b.sessions - a.sessions)
    return { since, until, ...playbackSummary(events), ...paginate(items) }
  }
  if (path === 'viewers') {
    const list = viewers(data, since, until, user, q)
    if (table) return { ...tablePage(path, list, params, status), since, until }
    return { total: list.length, limit, offset, since, until, items: list.slice(offset, offset + limit) }
  }
  let result, format
  if (path === 'library') {
    result = data.titles.filter(
      (m) =>
        matches(m) &&
        (!source || m.copies.some((x) => x.source === source)) &&
        (!user || m.plays.some(person) || m.requests.some(person) || m.states.some(person)) &&
        (filter !== 'available' || m.available) &&
        (filter !== 'unplayed' || (m.available && !m.last && !m.states.some((x) => x.completed))) &&
        (filter !== 'quiet' ||
          (m.available && m.last < since && !m.states.some((x) => !x.at && x.completed))),
    )
    if (!table) {
      if (get('sort') === 'plays') result.sort((a, b) => b.plays.length - a.plays.length)
      else result.sort((a, b) => a.title.localeCompare(b.title))
    }
    format = (rows) => rows.map(listed)
  } else if (['history', 'requests'].includes(path)) {
    const list = path === 'history' ? data.plays : data.requests
    result = list.filter(
      (x) =>
        matches(data.mediaById.get(x.media)) &&
        person(x) &&
        x.at >= since &&
        x.at <= until &&
        (!source || x.source === source || x.evidence?.some((e) => e.source === source)) &&
        (filter !== 'repeat' || x.previous > 0) &&
        (filter !== 'no_evidence' || x.watched === 'no_evidence') &&
        (filter !== 'available_no_evidence' || availableNoEvidence(x)) &&
        (filter !== 'completed' || x.completed),
    )
    if (path === 'history' && ['transcode', 'direct_play', 'direct_stream'].includes(filter))
      result = result.filter((x) => x.playback === filter)
    if (path === 'history' && ['brief_start', 'partial', 'unknown'].includes(filter))
      result = result.filter((x) => x.progress === filter)
    if (path === 'history' && filter === 'returned') result = result.filter((x) => x.returnedAt)
    if (path === 'history' && filter === 'unfinished') result = result.filter((x) => x.unfinished)
    format = (rows) => rowsWithTitle(data, rows)
  } else if (path === 'records') {
    result = data.records.filter(
      (x) =>
        (filter !== 'unresolved' || (x.kind === 'start' && !x.media)) &&
        (!source || x.source === source) &&
        (!get('kind') || get('kind') === x.kind) &&
        (!get('uid') || get('uid') === x.uid) &&
        (!id || id === x.media) &&
        person(x) &&
        (!since || x.at >= since) &&
        (!get('until') || x.at <= until),
    )
    format = (rows) => rows.map(({ art, ...x }) => x)
  } else return null
  if (table && path !== 'records') return tablePage(path, tableRows(path, result, data), params, status)
  return { total: result.length, limit, offset, items: format(result.slice(offset, offset + limit)) }
}

// Count groups and observations separately. One Tautulli group may include
// multiple stop/resume observations. Exclude sessions newer than its last import.
export function comparison(data, status, now) {
  const result = []
  for (const service of data.services.values()) {
    if (service.type !== 'tautulli' || !service.plex || service.archived) continue
    const plex = service.plex
    if (!status.monitors.some((m) => m.source === plex)) continue
    const until = (status.sources.find((s) => s.id === service.id)?.success || 0) - 300000
    const all = data.records.filter((x) => x.kind === 'observation' && x.source === plex)
    const since = Math.max(
      now - 14 * DAY,
      status.monitors.find((m) => m.source === plex)?.since ||
        all.reduce((n, x) => Math.min(n, x.at), Infinity),
    )
    const rows = all.filter((r) => r.end <= until && r.at >= since)
    const observations = new Set(rows.map((x) => x.uid))
    const groups = data.plays.filter(
      (p) => p.source === service.id && p.method === 'tautulli' && p.at >= since && p.end <= until,
    )
    const linked = new Set()
    const matched = groups.filter((p) => {
      const hits = p.evidence.filter(
        (x) => x.source === plex && x.kind === 'observation' && observations.has(x.uid),
      )
      for (const e of hits) linked.add(e.uid)
      return hits.length
    })
    result.push({
      source: service.id,
      plex,
      since: Number.isFinite(since) ? since : null,
      until: until > 0 ? until : null,
      groups: groups.length,
      matched: matched.length,
      observations: rows.length,
      linked: linked.size,
      measuredSeconds: sum(matched, (x) => x.seconds),
      estimatedSeconds: sum(
        rows.filter((x) => linked.has(x.uid)),
        (x) => x.seconds,
      ),
    })
  }
  return { items: result }
}
