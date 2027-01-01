import { enrich } from './insights.js'
// Derive all joins from the retained source records. A changed alias or a
// restored library can resolve an old event without rewriting its provenance.
const norm = (s) =>
  String(s || '')
    .trim()
    .normalize('NFKC')
    .toLowerCase()
const keyOf = (x) => x.type + '|' + norm(x.title)
const newest = (a, b) => b.at - a.at
const min = 60000
const add = (map, key, value) => {
  if (!map.has(key)) map.set(key, [])
  map.get(key).push(value)
}
const epKey = (id, episode) => id + '|' + (episode || '')
function makeLibrary(records, services) {
  const refs = new Map(),
    byName = new Map(),
    titles = [],
    mediaById = new Map()
  const rank = { plex: 1, jellyfin: 2, emby: 2, radarr: 3, sonarr: 3, seerr: 4 }
  const priority = (x) => rank[services.get(x.source)?.type] || 5
  const rows = records
    .filter((x) => ['copy', 'request'].includes(x.kind))
    .sort((a, b) => Number(b.current) - Number(a.current) || priority(a) - priority(b))
  const ref = (x, k, v) => [x.type, k, v].join(':')
  const keys = (x) => Object.entries(x.external || {}).map(([k, v]) => ref(x, k, v))
  let conflicts = 0
  function create(x) {
    const base = x.external?.tmdb
      ? ref(x, 'tmdb', x.external.tmdb)
      : keys(x)[0] || x.local || x.source + '-' + x.kind + '-' + x.uid
    let id = base
    for (let suffix = 2; mediaById.has(id); suffix++) id = base + '-' + suffix
    const m = {
      id,
      title: x.title || 'Unknown ' + x.type,
      year: x.year,
      type: x.type,
      external: {},
      copies: [],
      plays: [],
      requests: [],
      states: [],
      changes: [],
    }
    titles.push(m)
    mediaById.set(id, m)
    return m
  }
  function remember(x, m) {
    if (x.title) {
      const name = keyOf(x)
      if (!byName.has(name)) byName.set(name, new Set())
      byName.get(name).add(m)
      if (m.title.startsWith('Unknown ')) m.title = x.title
    }
    if (!m.year && x.year) m.year = x.year
    for (const [k, v] of Object.entries(x.external || {})) {
      const key = ref(x, k, v)
      if (refs.has(key) && refs.get(key) !== m) {
        conflicts++
        continue
      }
      refs.set(key, m)
      m.external[k] ??= v
    }
    if (x.local && !refs.has(x.local)) refs.set(x.local, m)
    x.media = m.id
  }
  function compatible(m, x) {
    return !Object.keys(x.external || {}).some((k) => m.external[k] && m.external[k] !== x.external[k])
  }
  function named(x) {
    const matches = [...(byName.get(keyOf(x)) || [])].filter(
      (m) => compatible(m, x) && (!x.year || !m.year || x.year === m.year),
    )
    return matches.length === 1 ? matches[0] : null
  }
  for (const x of rows) {
    const existing =
      keys(x)
        .map((k) => refs.get(k))
        .find((m) => m && compatible(m, x)) || refs.get(x.local)
    const m = existing || (x.year && named(x)) || create(x)
    remember(x, m)
    if (x.kind === 'copy' && x.current && !x.archived) m.copies.push(x)
    if (x.kind === 'request') {
      m.requests.push(x)
      if (x.countries?.length) m.countries = x.countries
      if (x.origin?.length) m.origin = x.origin
      if (x.language) m.language = x.language
    }
  }
  for (const x of records) {
    if (!['play', 'observation', 'state', 'change', 'episode'].includes(x.kind)) continue
    let m =
      refs.get(x.local) ||
      keys(x)
        .map((k) => refs.get(k))
        .find(Boolean)
    if (!m && x.kind === 'change') continue
    if (!m && x.title) {
      m = named(x)
      if (m) x.titleMatch = true
    }
    if (!m) m = create(x)
    remember(x, m)
    if (x.kind === 'change') m.changes.push(x)
    if (x.kind === 'state') m.states.push(x)
  }
  return { titles, mediaById, conflicts }
}

export function reconcile(records, config) {
  const services = new Map(config.services.map((s) => [s.id, s]))
  const aliases = new Map(Object.entries(config.aliases || {}).map(([k, v]) => [norm(k), v]))
  const identity = (source, user) => aliases.get(norm(source + ':' + user)) || aliases.get(norm(user)) || user
  for (const x of records) if (x.user) x.user = identity(x.source, x.user)
  const { titles, mediaById, conflicts } = makeLibrary(records, services)
  const fold = (s) =>
    norm(s)
      .normalize('NFD')
      .replace(/[^\p{L}\p{N}]/gu, '')
  const byLabel = new Map(),
    folded = new Map()
  for (const m of titles) {
    add(byLabel, norm(m.title), m)
    add(folded, fold(m.title), m)
  }
  function fromLabel(label, row) {
    const name = norm(label)
    if (!name) return
    const exact = byLabel.get(name) || (fold(name).length >= 4 ? folded.get(fold(name)) : null)
    if (exact?.length === 1) return { media: exact[0].id, titleMatch: true }
    // Jellyfin often keeps only "Series - Episode name" for a deleted item.
    const base = name.split(' - ')[0]
    const shows = (byLabel.get(base) || folded.get(fold(base)))?.filter((m) => m.type === 'show')
    if (name.includes(' - ') && shows?.length === 1) return { media: shows[0].id, titleMatch: true }
    // Keep ambiguous titles out of watch totals until a person confirms a link.
    row.candidates = (exact?.length ? exact : name.includes(' - ') ? shows : [])?.map((m) => m.id) || []
  }
  const plays = [],
    byAccount = new Map(),
    byUser = new Map(),
    grouped = new Map(),
    items = new Map()
  const audit = {
    observations: 0,
    observationsLinked: 0,
    bulkStates: 0,
    repeatedPlex: 0,
    plexMatched: 0,
    jellyMatched: 0,
    statesLinked: 0,
    labelMatches: 0,
    repeatedStarts: 0,
    unresolvedStarts: 0,
    unpairedStops: 0,
    titleMatches: 0,
    conflicts,
  }
  const evidence = (x) => ({ source: x.source, uid: x.uid, at: x.at, kind: x.kind })
  const userKey = (x) => norm(x.user) + '|' + epKey(x.media, x.episode)
  const accountKey = (x) =>
    x.engine + '|' + x.account + '|' + (x.item ? 'item:' + x.item : epKey(x.media, x.episode))
  function insert(x) {
    const p = { ...x, evidence: [evidence(x)] }
    plays.push(p)
    add(byUser, userKey(x), p)
    if (x.engine) {
      add(byAccount, accountKey(x), p)
      if (x.item) add(byAccount, accountKey({ ...x, item: null }), p)
    }
    return p
  }
  function merge(p, x) {
    p.evidence.push(evidence(x))
    if (x.completed) p.completed = true
  }
  function nearest(options, at, before, after, source, filter = () => true) {
    let best,
      distance = Infinity
    for (const p of options || []) {
      const delta = at - (p.end || p.at)
      if (
        at < p.at - before ||
        delta > after ||
        Math.abs(delta) >= distance ||
        !filter(p) ||
        p.evidence.some((r) => r.source === source)
      )
        continue
      best = p
      distance = Math.abs(delta)
    }
    return best
  }
  for (const x of records) {
    if (x.titleMatch) audit.titleMatches++
    if (x.kind === 'copy' || x.kind === 'episode')
      items.set(x.source + ':' + String(x.uid).replaceAll('-', ''), x)
    if (x.kind === 'start' || x.kind === 'stop') add(grouped, [x.source, x.account, x.item].join('|'), x)
    if (x.method === 'tautulli') insert(x)
  }
  // Match a Plex scrobble to exactly one reported session for the same server,
  // account and item. Older Plex history can lack a rating key.
  const recentPlex = new Map()
  for (const x of records.filter((x) => x.method === 'plex').sort((a, b) => a.at - b.at)) {
    const key = accountKey(x),
      last = recentPlex.get(key)
    if (last && x.at - last.at <= 2 * min && (x.item || x.episode || x.type === 'movie')) {
      merge(last.play, x)
      audit.repeatedPlex++
      continue
    }
    const match = (p) =>
      p.method === 'tautulli' &&
      p.engine === x.engine &&
      (!x.episode || !p.episode || p.episode === x.episode)
    const found =
      nearest(byAccount.get(accountKey(x)), x.at, 2 * min, 10 * min, x.source, match) ||
      nearest(byUser.get(userKey(x)), x.at, 2 * min, 10 * min, x.source, match)
    if (found) {
      merge(found, x)
      audit.plexMatched++
    }
    recentPlex.set(key, { at: x.at, play: found || insert(x) })
  }
  for (const group of grouped.values()) {
    const list = group.sort((a, b) => a.at - b.at)
    for (let i = 0; i < list.length; i++) {
      const x = list[i]
      if (x.kind === 'stop') {
        audit.unpairedStops++
        continue
      }
      const manual = config.itemMatches?.[x.source + ':' + x.item]
      const m =
        items.get(x.source + ':' + x.item) ||
        (mediaById.has(manual) ? { media: manual } : fromLabel(x.label, x))
      if (!m) {
        audit.unresolvedStarts++
        continue
      }
      const starts = [x]
      while (list[i + 1]?.kind === 'start' && list[i + 1].at - list[i].at <= 5 * min) {
        starts.push(list[++i])
        audit.repeatedStarts++
      }
      const next = list[i + 1]
      for (const row of starts) {
        row.media = m.media
        row.titleMatch = m.titleMatch
      }
      if (m.titleMatch) audit.labelMatches += starts.length
      const stop = next?.kind === 'stop' && next.at - x.at < 12 * 3600000 ? next : null
      if (stop) {
        i++
        stop.media = m.media
      }
      const event = { ...x, media: m.media, episode: m.episode, method: 'jellyfin', end: stop?.at }
      // An activity log lacks playback position. Elapsed time may include pauses.
      const found = nearest(
        byUser.get(userKey(event)),
        stop?.at || x.at,
        3 * min,
        3 * min,
        x.source,
        (p) =>
          p.method !== 'jellyfin' &&
          (!m.titleMatch || mediaById.get(m.media).type === 'movie') &&
          (Math.abs(p.at - x.at) <= 3 * min || Math.abs((p.end || p.at) - (stop?.at || x.at)) <= 3 * min),
      )
      const p = found || insert(event)
      if (found) {
        merge(p, event)
        audit.jellyMatched++
      }
      for (const extra of starts.slice(1)) p.evidence.push(evidence(extra))
      if (stop) p.evidence.push(evidence(stop))
    }
  }
  // Live polling fills gaps until a native history entry or Tautulli session
  // arrives. Rebuild the link every import, retaining the original samples.
  for (const x of records)
    if (x.kind === 'observation') {
      audit.observations++
      const candidates = new Set([...(byUser.get(userKey(x)) || []), ...(byAccount.get(accountKey(x)) || [])])
      let best,
        score = Infinity
      for (const p of candidates) {
        if (p.method === 'monitor' || p.media !== x.media || p.episode !== x.episode) continue
        if (p.source !== x.source && p.engine !== x.source && !p.evidence.some((e) => e.source === x.source))
          continue
        if (
          p.source === x.source &&
          p.account &&
          x.account &&
          p.account !== x.account &&
          norm(p.user) !== norm(x.user)
        )
          continue
        const end = p.end || p.at
        if (p.at > x.end + 2 * min || end < x.at - 2 * min) continue
        const distance = Math.min(Math.abs(p.at - x.at), Math.abs(end - x.end))
        if (distance < score) {
          best = p
          score = distance
        }
      }
      if (!best) {
        insert(x)
        continue
      }
      audit.observationsLinked++
      best.evidence.push(evidence(x))
      best.observedSeconds = (best.observedSeconds || 0) + x.seconds
      best.client ??= x.client
      if (!best.playback || best.playback === 'unknown') best.playback = x.playback
      best.selected ??= x.selected
      best.peakPercent ??= x.peakPercent
      best.position ??= x.position
      best.duration ??= x.duration
      best.modes ??= x.modes
      if (best.seconds == null || best.estimated) {
        best.seconds = best.observedSeconds
        best.estimated = true
      }
      best.percent ??= x.percent
    }
  // Snapshots are observations, never N copies of a dated watch. Only the
  // most recent observation of a played item can corroborate completion.
  const hourKey = (x) => x.source + ':' + Math.floor(x.at / 3600000)
  const hours = new Map()
  for (const x of records)
    if (x.kind === 'state' && x.at) hours.set(hourKey(x), (hours.get(hourKey(x)) || 0) + 1)
  for (const x of records)
    if (x.kind === 'state' && x.at) {
      if (hours.get(hourKey(x)) >= 30) {
        x.possibleBulkSync = true
        audit.bulkStates++
        continue
      }
      if (!x.current) continue
      const p = nearest(byUser.get(userKey(x)), x.at, 3 * min, 15 * min, '')
      if (p) {
        x.linked = true
        audit.statesLinked++
        if (x.resumeSeconds > 0) p.resumeSeconds = x.resumeSeconds
        p.evidence.push(evidence(x))
        if (x.completed) p.completed = true
      }
    }
  plays.sort(newest)
  for (const p of plays) mediaById.get(p.media).plays.push(p)
  const requests = records.filter((x) => x.kind === 'request').sort(newest)
  for (const m of titles) {
    m.states.sort(newest)
    m.requests.sort(newest)
    m.changes.sort(newest)
    m.poster =
      m.copies.find((x) => x.art && services.get(x.source)?.type === 'jellyfin') ||
      m.copies.find((x) => x.art)
    m.available = m.copies.some((x) => x.available)
    m.last = Math.max(m.plays[0]?.at || 0, m.states[0]?.at || 0) || null
    for (const r of m.requests) {
      const same = (x) => norm(x.user) === norm(r.user)
      const after = (x) =>
        same(x) &&
        x.at >= r.at &&
        (!r.seasons?.length || r.seasons.includes(Number(x.episode?.slice(1).split('E')[0])))
      const relevant = m.requests.filter(same)
      r.previous = relevant.filter((x) => x.at < r.at).length
      r.nextRequestAt = relevant.findLast((x) => x.at > r.at)?.at || null
      r.sessions = m.plays.filter(after).length
      const outcome = (until) => {
        const during = (x) => after(x) && x.at < until
        if (m.plays.some((x) => during(x) && x.completed)) return 'completed'
        if (m.states.some((x) => during(x) && x.completed && !x.possibleBulkSync)) return 'played_flag'
        if (m.plays.some(during)) return 'started'
        if (m.states.some((x) => same(x) && x.completed && (!x.at || (x.possibleBulkSync && during(x)))))
          return 'uncertain'
        return 'no_evidence'
      }
      r.watched = outcome(Infinity)
      r.watchedBeforeNextRequest = r.nextRequestAt ? outcome(r.nextRequestAt) : null
    }
  }
  enrich(titles, records, mediaById, services, identity)
  const stats = {}
  for (const s of services.values()) {
    const source = records.filter((x) => x.source === s.id)
    const dates = source
      .filter((x) => x.at && ['play', 'observation', 'start', 'request', 'change', 'state'].includes(x.kind))
      .map((x) => x.at)
    const playback = source
      .filter((x) => x.at && ['play', 'observation', 'start'].includes(x.kind))
      .map((x) => x.at)
    stats[s.id] = {
      earliest: dates.length ? dates.reduce((a, b) => Math.min(a, b), Infinity) : null,
      latest: dates.reduce((a, b) => Math.max(a, b), 0) || null,
      firstPlayback: playback.length ? playback.reduce((a, b) => Math.min(a, b)) : null,
      lastPlayback: playback.reduce((a, b) => Math.max(a, b), 0) || null,
      records: source.length,
      active: source.filter((x) => x.current).length,
    }
  }
  return { records, titles, mediaById, plays, requests, audit, stats, services }
}
