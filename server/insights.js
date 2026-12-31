import { language, playbackMode } from './media.js'
const day = 86400000
const lower = (x) =>
  String(x || '')
    .trim()
    .normalize('NFKC')
    .toLowerCase()
const numberOf = (x) =>
  /^S(\d+)E(\d+)$/i
    .exec(x || '')
    ?.slice(1)
    .map(Number) || []
const ratio = (n, d) => (d ? Math.round((1000 * n) / d) / 10 : null)
const uniq = (xs) => [...new Set(xs)]
const numbers = (xs) => uniq(xs).sort((a, b) => a - b)
const playable = (x) => x.available && x.current && !x.archived
const matches = (a, b) => lower(a) === lower(b)

export function coverage(checks, now, since = 0, until = now) {
  const result = {}
  for (const channel of ['sync', 'live']) {
    const rows = checks.filter((x) => x.channel === channel)
    if (!rows.length) continue
    let previous = null,
      failed = 0
    const gaps = []
    function gap(a, b, cause) {
      if (b < since || a > until) return
      gaps.push({ from: Math.max(a, since), through: Math.min(b, until), cause })
    }
    for (const r of rows) {
      if (!r.ok) failed += r.checks
      if (previous) {
        if (!previous.ok) gap(previous.start, r.start, 'failed')
        else if (r.start - previous.last > previous.period * 1.75 || !r.ok)
          gap(previous.last, r.start, !r.ok ? 'failed' : 'missed')
      }
      previous = r
    }
    if (!previous.ok) gap(previous.start, now, 'failed')
    else if (now - previous.last > 1.75 * previous.period) gap(previous.last, now, 'overdue')
    const combined = []
    for (const g of gaps) {
      const last = combined.at(-1)
      if (last && last.through >= g.from) last.through = Math.max(last.through, g.through)
      else combined.push(g)
    }
    result[channel] = {
      trackingSince: rows[0].start,
      lastCheck: previous.last,
      failuresLifetime: failed,
      gapCount: combined.length,
      gaps: combined.slice(-12),
      unknownBefore: since < rows[0].start,
      gapSeconds: Math.round(combined.reduce((n, g) => n + g.through - g.from, 0) / 1000),
    }
  }
  return result
}

function union(spans) {
  const intervals = []
  for (const { from, through } of spans.sort((a, b) => a.from - b.from)) {
    const last = intervals.at(-1)
    if (last && last.through >= from) last.through = Math.max(last.through, through)
    else intervals.push({ from, through })
  }
  return { intervals, seconds: Math.round(intervals.reduce((n, x) => n + x.through - x.from, 0) / 1000) }
}

export function availability(
  m,
  { user, since = 0, until = Date.now(), seasons, episode, edition } = {},
  verbose = false,
) {
  const library = [],
    viewer = [],
    sources = new Set(),
    events = []
  let added = null,
    unknownEdition = false
  for (const x of m.inventory) {
    if (m.type === 'show' && x.kind !== 'episode') continue
    if (episode && x.episode !== episode) continue
    if (seasons?.length && !seasons.includes(numberOf(x.episode)[0])) continue
    for (const span of x.visibility || []) {
      if (span.through < since || span.from > until) continue
      const scope = span.scope
      if (edition && !scope.editions?.includes(edition)) {
        if (!scope.editions?.length || scope.editions.includes('unknown')) unknownEdition = true
        continue
      }
      const period = { from: Math.max(since, span.from), through: Math.min(until, span.through) }
      const visible = user && scope.users?.some((name) => matches(name, user))
      library.push(period)
      if (visible) viewer.push(period)
      sources.add(x.source)
      if (verbose)
        events.push({
          ...period,
          source: x.source,
          library: scope.library,
          episode: x.episode,
          editions: scope.editions,
          viewerObserved: !!visible,
        })
    }
    if (x.added && x.added <= until && (!edition || x.editions?.includes(edition)))
      added = Math.min(added || Infinity, x.added)
  }
  const a = union(library),
    b = union(viewer)
  const summary = {
    firstObserved: a.intervals[0]?.from ?? null,
    lastObserved: a.intervals.at(-1)?.through ?? null,
    librarySeconds: a.intervals.length ? a.seconds : null,
    viewerSeconds: b.intervals.length ? b.seconds : null,
    viewerFirstObserved: b.intervals[0]?.from ?? null,
    addedEstimate: added,
    edition: edition || 'any',
    unknownEdition,
    scope: m.type === 'movie' ? 'movie' : episode ? 'episode' : 'any_matching_episode',
    intervals: a.intervals.length,
    sources: [...sources],
  }
  if (!verbose) return summary
  return {
    ...summary,
    libraryIntervals: a.intervals.slice(-50),
    viewerIntervals: b.intervals.slice(-50),
    observations: events.sort((a, b) => b.through - a.through).slice(0, 50),
    observationCount: events.length,
    caveat:
      'Spans join consecutive successful snapshots. A single observation has zero measured duration. Added dates are estimates. Viewer visibility requires a matching user inventory. Series spans cover any matching episode.',
  }
}

export function progress(m) {
  const later = new Map()
  for (const p of m.plays) {
    const key = lower(p.user) + '|' + (p.episode || '')
    const next = later.get(key)
    p.playback = playbackMode(p.playback)
    p.progress = p.completed
      ? 'completed'
      : p.seconds > 0 && p.seconds <= 120
        ? 'brief_start'
        : p.seconds > 120 || p.percent > 0 || p.resumeSeconds > 0
          ? 'partial'
          : 'unknown'
    if (!p.completed && next && (m.type === 'movie' || p.episode)) {
      p.returnedAt = next.at
      p.laterCompleted = !!next.completed || !!next.laterCompleted
    }
    p.unfinished =
      p.progress === 'partial' &&
      !p.returnedAt &&
      (m.type === 'movie' || !!p.episode) &&
      Date.now() - (p.end || p.at) >= 14 * day
    later.set(key, p)
  }
}

export function enrich(titles, records, mediaById, services, identity) {
  for (const m of titles) m.inventory = []
  for (const row of records) {
    if (!['copy', 'episode'].includes(row.kind) || !row.media) continue
    if (!['plex', 'jellyfin', 'emby'].includes(services.get(row.source)?.type)) continue
    for (const span of row.visibility || []) {
      if (span.scope.users) span.scope.users = span.scope.users.map((u) => identity(row.source, u))
    }
    mediaById.get(row.media)?.inventory.push(row)
  }
  for (const m of titles) {
    progress(m)
    const sizes = m.copies.filter(
      (x) => playable(x) && ['radarr', 'sonarr'].includes(services.get(x.source)?.type) && x.bytes > 0,
    )
    m.bytes = sizes.length ? sizes.reduce((n, x) => n + x.bytes, 0) : null
    for (const r of m.requests) {
      r.opportunity = availability(m, {
        user: r.user,
        since: r.at || 0,
        seasons: r.seasons,
        edition: r.is4k ? '4k' : 'standard',
      })
      r.opportunity.seerrFirstObserved = r.visibility?.[0]?.from ?? null
    }
  }
}

export function playbackSummary(plays) {
  const modes = { direct_play: 0, direct_stream: 0, transcode: 0, unknown: 0 }
  const outcomes = { completed: 0, partial: 0, brief_start: 0, unknown: 0 }
  let returned = 0,
    withTracks = 0,
    unfinished = 0
  for (const p of plays) {
    modes[playbackMode(p.playback)]++
    outcomes[p.progress || 'unknown']++
    if (p.returnedAt) returned++
    if (p.unfinished) unfinished++
    if (p.selected) withTracks++
  }
  return {
    sessions: plays.length,
    modes,
    outcomes,
    returned,
    withTracks,
    unfinished,
    transcodePercentOfKnown: ratio(modes.transcode, plays.length - modes.unknown),
  }
}

export function storageInfo(m) {
  return {
    bytes: m.bytes,
    copies: m.copies
      .filter((x) => x.available && x.bytes > 0)
      .map((x) => ({
        source: x.source,
        bytes: x.bytes,
        quality: x.quality,
        added: x.added,
      })),
    basis:
      'Reported manager sizes. Series totals can include multiple episodes. Copies may share storage. Plays are title-wide.',
  }
}

export function trackReport(m, lang = 'en', episode) {
  const expected = language(lang)
  const list = []
  for (const x of m.inventory) {
    if (!playable(x) || (m.type === 'show' && x.kind !== 'episode') || (episode && x.episode !== episode))
      continue
    for (const v of x.versions?.length ? x.versions : [{ scanned: false, audio: [], subtitles: [] }]) {
      const sub = v.subtitles.filter((t) => t.language === expected)
      const trackStatus = !v.scanned
        ? 'unscanned'
        : sub.some((t) => !t.forced)
          ? 'present'
          : v.subtitles.some((t) => t.language === 'und')
            ? 'unknown_language'
            : sub.length
              ? 'forced_only'
              : 'not_listed'
      const audio = v.audio.filter((t) => t.default)
      list.push({
        source: x.source,
        library: x.library,
        episode: x.episode,
        ...v,
        trackStatus,
        defaultAudio: audio.map((t) => t.language),
        defaultDiffers:
          audio.length && audio.every((t) => t.language !== 'und')
            ? !audio.some((t) => t.language === expected)
            : null,
      })
    }
  }
  return list
}
export function seasonProgress(m, user, season, now = Date.now()) {
  const schedules = m.copies.filter((x) => x.schedule?.some((e) => e.season === season))
  const calendar = new Map(),
    disputes = new Set(),
    all = new Set(),
    visible = new Set()
  const completed = new Set(),
    partial = new Set(),
    flags = new Set(),
    uncertain = new Set()
  let unnumbered = 0
  for (const x of schedules) {
    for (const ep of x.schedule) {
      if (ep.season !== season || !Number.isInteger(ep.number) || ep.number < 1) continue
      const old = calendar.get(ep.number)
      if (old && ((old.tvdb && ep.tvdb && old.tvdb !== ep.tvdb) || old.air !== ep.air))
        disputes.add(ep.number)
      calendar.set(ep.number, ep)
    }
  }
  const aired = numbers([...calendar].filter(([, e]) => e.air && e.air <= now).map(([n]) => n))
  const upcoming = numbers([...calendar].filter(([, e]) => e.air > now).map(([n]) => n))
  const undated = numbers([...calendar].filter(([, e]) => !e.air).map(([n]) => n))
  const unresolved = new Set()
  for (const x of m.inventory) {
    const [s, n] = numberOf(x.episode)
    if (!playable(x) || s !== season || !n) continue
    all.add(n)
    if (x.visibility?.at(-1)?.scope.users?.some((u) => matches(u, user))) visible.add(n)
    if (x.multiEpisode) unresolved.add(n)
  }
  for (const x of m.plays) {
    if (!matches(x.user, user)) continue
    const [s, n] = numberOf(x.episode)
    if (!n) {
      unnumbered++
      continue
    }
    if (s !== season) continue
    if (x.titleMatch || disputes.has(n) || unresolved.has(n)) uncertain.add(n)
    else if (x.completed) completed.add(n)
    else partial.add(n)
  }
  for (const x of m.states) {
    const [s, n] = numberOf(x.episode)
    if (s === season && n && x.current && x.completed && matches(x.user, user)) flags.add(n)
  }
  const outside = calendar.size ? numbers([...all, ...completed].filter((n) => !calendar.has(n))) : []
  const chart = (ns, known) => {
    const count = ns.filter((n) => completed.has(n)).length
    return {
      completed: count,
      total: known ? ns.length : null,
      percent: known ? ratio(count, ns.length) : null,
    }
  }
  const scheduled = calendar.size > 0 && !undated.length && !disputes.size && !outside.length
  const available = numbers([...all].filter((n) => !upcoming.includes(n)))
  const accessible = available.filter((n) => visible.has(n))
  const scoped = m.inventory.some(
    (x) => playable(x) && numberOf(x.episode)[0] === season && x.visibility?.at(-1)?.scope.users,
  )
  return {
    id: m.id,
    title: m.title,
    user,
    season,
    asOf: now,
    aired: chart(aired, scheduled),
    available: chart(available, all.size > 0 || scheduled),
    viewerVisible: chart(accessible, scoped && accessible.length > 0),
    airedEpisodes: aired,
    availableEpisodes: available,
    viewerEpisodes: accessible,
    completedEpisodes: numbers(completed),
    partialEpisodes: numbers([...partial].filter((n) => !completed.has(n))),
    playedFlagOnly: numbers([...flags].filter((n) => !completed.has(n))),
    missingFromLibrary: aired.filter((n) => !all.has(n)),
    unplayedAvailable: available.filter((n) => !completed.has(n)),
    excluded: {
      upcoming,
      undated,
      ambiguous: numbers([...uncertain, ...disputes, ...unresolved]),
      outsideSchedule: outside,
      unnumberedPlaysAcrossSeries: unnumbered,
    },
    scheduleSources: schedules.map((x) => x.source),
    hasUpcoming: upcoming.length > 0,
    needsReview:
      !scheduled ||
      !!(uncertain.size || unresolved.size || unnumbered || upcoming.length || !accessible.length),
    caveat:
      'Distinct episodes per viewer. Aired uses the Sonarr calendar. Available covers server copies. Viewer visibility covers observed user inventories only. A played flag alone is excluded.',
  }
}
