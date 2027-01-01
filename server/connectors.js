import { versions, playbackMode } from './media.js'
const date = (value) => (value ? Date.parse(value) || null : null)
const unix = (value) => Number(value) * 1000 || null
const episode = (season, num) =>
  season != null && num != null
    ? 'S' + String(season).padStart(2, '0') + 'E' + String(num).padStart(2, '0')
    : ''
const ids = (o = {}) =>
  Object.fromEntries(
    Object.entries(o || {})
      .map(([k, v]) => [k.toLowerCase().replace(/id$/, ''), String(v || '')])
      .filter(([k, v]) => ['imdb', 'tmdb', 'tvdb'].includes(k) && v && v !== '0' && v !== '-1'),
  )
const media = (type, title, year, external, local) => ({
  type,
  title,
  year: Number(year) || null,
  external: ids(external),
  local,
})
const getNum = (k) => String(k || '').match(/\/metadata\/(\d+)/)?.[1]

export class ServiceError extends Error {}
export function headers(s) {
  switch (s.type) {
    case 'plex':
      return { 'X-Plex-Token': s.apiKey, 'X-Plex-Client-Identifier': 'reel' }
    case 'jellyfin':
      return {
        Authorization:
          'MediaBrowser Client="Reel", Device="Unraid", DeviceId="reel", Version="0.1", Token="' +
          s.apiKey +
          '"',
      }
    case 'emby':
      return { 'X-Emby-Token': s.apiKey }
    default:
      return { 'X-Api-Key': s.apiKey }
  }
}

export function client(s, timeout = 60000) {
  return async (path, params = {}) => {
    const url = new URL(s.url + path)
    url.search = new URLSearchParams(params)
    const r = await fetch(url, {
      headers: { Accept: 'application/json', ...headers(s) },
      redirect: 'error',
      signal: AbortSignal.timeout(timeout),
    })
    if (!r.ok) {
      await r.body?.cancel()
      throw new ServiceError('HTTP ' + r.status + ' on ' + path.split('?')[0])
    }
    try {
      return await r.json()
    } catch {
      throw new ServiceError('Invalid JSON on ' + path)
    }
  }
}

// End on the advertised total, not a guessed server page size.
async function pages(load, accept) {
  let offset = 0
  for (let page = 1; page <= 10000; page++) {
    const [batch, total] = await load(offset, page)
    if (!Array.isArray(batch) || !Number.isFinite(total) || total < 0)
      throw new ServiceError('Invalid page response')
    if (!batch.length && offset < total) throw new ServiceError('Incomplete page response')
    if (!batch.length || accept(batch) === false) return
    offset += batch.length
    if (offset >= total) return
  }
  throw new ServiceError('Too many pages')
}

async function plex({ s, get, rows, since, db }) {
  const p = async (path, q) => (await get(path, q)).MediaContainer
  const load = (path, params, accept) =>
    pages(async (offset) => {
      const data = await p(path, {
        ...params,
        'X-Plex-Container-Start': offset,
        'X-Plex-Container-Size': 500,
      })
      return [data.Metadata || [], data.totalSize ?? data.size]
    }, accept)
  const users = new Map(((await p('/accounts')).Account || []).map((u) => [String(u.id), u.name]))
  const sections = await p('/library/sections')
  const details = []
  function inventory(x) {
    if (!/^\d+$/.test(x.ratingKey)) return
    const ref = 'streams:' + x.ratingKey
    const cached = since && db?.cache(s.id, ref)
    if (cached && cached.updated === x.updatedAt) x.versions = cached.versions
    else details.push({ x, ref })
  }
  for (const dir of sections.Directory || []) {
    if (!['movie', 'show'].includes(dir.type)) continue
    await load('/library/sections/' + dir.key + '/all', { includeGuids: 1 }, (batch) => {
      for (const x of batch) {
        if (x.type === 'movie') inventory(x)
        const refs = Object.fromEntries((x.Guid || []).map((g) => g.id.split('://')))
        rows.push({
          kind: 'copy',
          uid: x.ratingKey,
          ...media(x.type, x.title, x.year, refs, s.id + ':' + x.ratingKey),
          archived: !!x.deletedAt,
          library: dir.title,
          added: unix(x.addedAt),
          quality: x.Media?.[0]?.videoResolution,
          art: x.thumb,
          available: !x.deletedAt,
          versions: x.type === 'movie' ? x.versions || versions(x, true) : undefined,
        })
      }
    })
    if (dir.type === 'show') {
      await load('/library/sections/' + dir.key + '/all', { type: 4, includeGuids: 1 }, (batch) => {
        for (const x of batch) {
          if (x.type !== 'episode' || !x.grandparentRatingKey) continue
          inventory(x)
          rows.push({
            kind: 'episode',
            uid: x.ratingKey,
            type: 'show',
            title: x.grandparentTitle,
            local: s.id + ':' + x.grandparentRatingKey,
            episode: episode(x.parentIndex, x.index),
            multiEpisode: x.indexEnd > x.index,
            library: dir.title,
            added: unix(x.addedAt),
            available: !x.deletedAt,
            versions: x.versions || versions(x, true),
          })
        }
      })
    }
  }
  const byKey = new Map(rows.map((r) => [String(r.uid), r]))
  for (let i = 0; i < details.length; i += 30) {
    const chunk = details.slice(i, i + 30)
    try {
      const batch = await p('/library/metadata/' + chunk.map((d) => d.x.ratingKey).join(','))
      for (const x of batch.Metadata || []) {
        const row = byKey.get(String(x.ratingKey))
        if (!row) continue
        const info = versions(x, true)
        if (info.some((v) => v.scanned)) {
          row.versions = info
          db?.save(s.id, 'streams:' + x.ratingKey, { updated: x.updatedAt, versions: info })
        }
      }
    } catch (e) {
      // Stream metadata is optional. Never discard a complete library because one item vanished.
      if (!(e instanceof ServiceError)) throw e
      if (!e.message.startsWith('HTTP 404')) break
    }
  }
  if (s.history === false) return
  await load('/status/sessions/history/all', { sort: 'viewedAt:desc' }, (batch) => {
    for (const x of batch) {
      if (!['movie', 'episode'].includes(x.type) || !x.viewedAt) continue
      const show = x.type === 'episode',
        key = show ? getNum(x.grandparentKey) : x.ratingKey
      rows.push({
        kind: 'play',
        uid: x.historyKey,
        ...media(
          show ? 'show' : 'movie',
          show ? x.grandparentTitle : x.title,
          show ? null : x.year || x.originallyAvailableAt?.slice(0, 4),
          {},
          key ? s.id + ':' + key : null,
        ),
        episode: show ? episode(x.parentIndex, x.index) : '',
        item: x.ratingKey ? String(x.ratingKey) : null,
        at: unix(x.viewedAt),
        user: users.get(String(x.accountID)) || 'Plex #' + x.accountID,
        account: String(x.accountID),
        engine: s.id,
        completed: true,
        method: 'plex',
      })
    }
    return unix(batch.at(-1).viewedAt) >= since
  })
}

async function tautulli({ s, get, rows, since }) {
  const engine = s.plex || s.id
  async function api(cmd, params) {
    const { response } = await get('/api/v2', { cmd, ...params })
    if (response?.result !== 'success') throw new ServiceError('Tautulli refused ' + cmd)
    return response.data
  }
  const users = new Map((await api('get_users')).map((u) => [String(u.user_id), u]))
  for (const grouping of [1, 0])
    await pages(
      async (start) => {
        const r = await api('get_history', {
          start,
          length: 500,
          grouping,
          order_column: 'date',
          order_dir: 'desc',
        })
        return [r.data, Number(r.recordsFiltered)]
      },
      (batch) => {
        for (const x of batch) {
          if (!['movie', 'episode'].includes(x.media_type) || !x.stopped || !x.started || x.live === 1)
            continue
          const show = x.media_type === 'episode',
            key = show ? x.grandparent_rating_key : x.rating_key
          const u = users.get(String(x.user_id)),
            guid = String(x.guid || '').split('://')
          rows.push({
            kind: grouping ? 'play' : 'segment',
            uid: grouping ? x.reference_id || x.row_id || x.id : x.row_id || x.id,
            group: x.reference_id,
            ...media(
              show ? 'show' : 'movie',
              show ? x.grandparent_title : x.title,
              show ? null : x.year,
              show ? {} : { [guid[0]]: guid[1]?.split('?')[0] },
              key ? engine + ':' + key : null,
            ),
            episode: show ? episode(x.parent_media_index, x.media_index) : '',
            item: String(x.rating_key || ''),
            at: unix(x.started),
            end: unix(x.stopped),
            seconds:
              x.play_duration == null && x.duration == null ? null : Number(x.play_duration ?? x.duration),
            user: u?.username || x.user || x.friendly_name || 'Plex #' + x.user_id,
            account: u?.is_admin ? '1' : String(x.user_id),
            engine,
            completed: Number(x.watched_status) === 1,
            percent: x.percent_complete == null ? null : Number(x.percent_complete),
            playback: playbackMode(x.transcode_decision),
            method: grouping ? 'tautulli' : 'segment',
          })
        }
        return unix(batch.at(-1).started) >= since
      },
    )
}

async function jelly({ s, get, rows, since }) {
  const emby = s.type === 'emby',
    users = await get('/Users')
  const names = new Map(users.map((u) => [u.Id.replaceAll('-', ''), u.Name]))
  const items = (params, accept) =>
    pages(async (start) => {
      const path = emby && params.UserId ? '/Users/' + params.UserId + '/Items' : '/Items'
      const data = await get(path, {
        Recursive: true,
        Limit: 500,
        StartIndex: start,
        EnableTotalRecordCount: true,
        // A collection row can replace all its films unless this is explicit.
        ...(!emby ? { CollapseBoxSetItems: false } : {}),
        ...params,
      })
      return [data.Items, data.TotalRecordCount]
    }, accept)
  function fields(x) {
    const show = x.Type !== 'Movie',
      ep = x.Type === 'Episode'
    return {
      ...media(
        show ? 'show' : 'movie',
        ep ? x.SeriesName : x.Name,
        ep ? null : x.ProductionYear,
        ep ? {} : x.ProviderIds,
        s.id + ':' + (ep ? x.SeriesId || x.Id : x.Id),
      ),
      episode: ep ? episode(x.ParentIndexNumber, x.IndexNumber) : '',
    }
  }
  await items(
    {
      IncludeItemTypes: emby ? 'Movie,Series,Episode' : 'Movie,Series,Episode,BoxSet',
      Fields: 'ProviderIds,DateCreated,MediaSources,MediaStreams',
    },
    (batch) => {
      for (const x of batch) {
        if (x.Type === 'BoxSet') {
          // Retain collection IDs separately to recognise incorrectly classified
          // inventory from older releases. They are never movies or TV series.
          rows.push({ kind: 'collection', uid: x.Id, title: x.Name })
          continue
        }
        if (!['Movie', 'Series', 'Episode'].includes(x.Type)) continue
        rows.push({
          kind: x.Type === 'Episode' ? 'episode' : 'copy',
          uid: x.Id,
          ...fields(x),
          available: !x.IsMissing && x.LocationType !== 'Virtual',
          audience: [],
          multiEpisode: x.IndexNumberEnd > x.IndexNumber,
          versions: x.Type === 'Series' ? undefined : versions(x),
          added: date(x.DateCreated),
          art: x.ImageTags?.Primary ? x.Id : null,
        })
      }
    },
  )
  const indexed = new Map(rows.map((x) => [x.uid, x]))
  for (const u of users) {
    await items(
      {
        IncludeItemTypes: 'Movie,Episode',
        Fields: 'ProviderIds',
        UserId: u.Id,
        EnableUserData: true,
        EnableImages: false,
      },
      (batch) => {
        for (const x of batch) {
          if (x.Type !== 'Movie' && x.Type !== 'Episode') continue
          indexed.get(x.Id)?.audience?.push(u.Name)
          const d = x.UserData
          if (!d || !(d.Played || d.PlayCount || d.LastPlayedDate || d.PlaybackPositionTicks)) continue
          rows.push({
            kind: 'state',
            uid: u.Id + ':' + x.Id,
            ...fields(x),
            user: u.Name,
            account: u.Id,
            at: date(d.LastPlayedDate),
            count: d.PlayCount || 0,
            completed: !!d.Played,
            resumeSeconds: Math.round((d.PlaybackPositionTicks || 0) / 1e7),
          })
        }
      },
    )
  }
  if (emby || s.activity === false) return
  await pages(
    async (start) => {
      const r = await get('/System/ActivityLog/Entries', { StartIndex: start, Limit: 500 })
      return [r.Items, r.TotalRecordCount]
    },
    (batch) => {
      for (const x of batch)
        if (
          ['VideoPlayback', 'VideoPlaybackStopped'].includes(x.Type) &&
          x.ItemId &&
          x.UserId &&
          date(x.Date)
        )
          rows.push({
            kind: x.Type === 'VideoPlayback' ? 'start' : 'stop',
            uid: x.Id,
            at: date(x.Date),
            user: names.get(x.UserId.replaceAll('-', '')) || 'Jellyfin #' + x.UserId,
            account: x.UserId,
            item: x.ItemId.replaceAll('-', ''),
            label: x.Name?.match(/ (?:is|has finished) playing (.+) on .+$/)?.[1],
          })
      return date(batch.at(-1).Date) >= since
    },
  )
}

async function arr({ s, get, rows, since, db }) {
  const movie = s.type === 'radarr',
    type = movie ? 'movie' : 'show',
    resource = movie ? 'movie' : 'series'
  for (const x of await get('/api/v3/' + resource)) {
    let schedule
    if (!movie && Number.isSafeInteger(x.id)) {
      const ref = 'airing:' + x.id
      const stamp = JSON.stringify([x.tvdbId, x.statistics?.totalEpisodeCount, x.status])
      const cached = since && db?.cache(s.id, ref)
      if (cached && cached.stamp === stamp) schedule = cached.episodes
      else
        try {
          const ep = await get('/api/v3/episode', { seriesId: x.id })
          if (Array.isArray(ep) && ep.length) {
            schedule = ep.map((e) => ({
              season: e.seasonNumber,
              number: e.episodeNumber,
              air: date(e.airDateUtc || e.airDate),
              tvdb: e.tvdbId || null,
            }))
            db?.save(s.id, ref, { stamp, episodes: schedule })
          }
        } catch (e) {
          if (!(e instanceof ServiceError && e.message.startsWith('HTTP 404'))) throw e
        }
    }
    rows.push({
      kind: 'copy',
      uid: x.id,
      ...media(type, x.title, x.year, { tmdb: x.tmdbId, imdb: x.imdbId, tvdb: x.tvdbId }, s.id + ':' + x.id),
      added: date(x.added),
      available: movie ? !!x.hasFile : !!x.statistics?.episodeFileCount,
      monitored: x.monitored,
      bytes: x.sizeOnDisk ?? x.statistics?.sizeOnDisk,
      quality: x.movieFile?.quality?.quality?.name,
      schedule,
      seriesStatus: x.status,
    })
  }
  await pages(
    async (_, page) => {
      const r = await get('/api/v3/history', {
        page,
        pageSize: 500,
        sortKey: 'date',
        sortDirection: 'descending',
      })
      return [r.records, r.totalRecords]
    },
    (batch) => {
      for (const x of batch)
        rows.push({
          kind: 'change',
          uid: x.id,
          at: date(x.date),
          action: x.eventType,
          quality: x.quality?.quality?.name,
          type,
          local: s.id + ':' + (movie ? x.movieId : x.seriesId),
          episodeId: x.episodeId,
        })
      return date(batch.at(-1).date) >= since
    },
  )
}

async function seerr({ s, get, rows, db }) {
  const items = []
  await pages(
    async (skip) => {
      const r = await get('/api/v1/request', { take: 100, skip, filter: 'all', sort: 'added' })
      return [r.results, r.pageInfo.results]
    },
    (batch) => items.push(...batch),
  )
  for (const x of items) {
    const m = x.media,
      user = x.requestedBy || {},
      movie = x.type === 'movie'
    if (!m?.tmdbId) throw new ServiceError('Request without media ID')
    const ref = (movie ? 'movie/' : 'tv/') + m.tmdbId
    let d = db.cache(s.id, ref)
    if (!d && s.details !== false) {
      try {
        const info = await get('/api/v1/' + ref)
        d = {
          title: info.title || info.name,
          year: (info.releaseDate || info.firstAirDate)?.slice(0, 4),
          countries: info.productionCountries?.map((c) => c.iso_3166_1).filter(Boolean) || [],
          origin: info.originCountry || [],
          language: info.originalLanguage,
        }
        if (d.title) db.save(s.id, ref, d)
      } catch (e) {
        if (!(e instanceof ServiceError && /^HTTP (404|429|5\d\d)/.test(e.message))) throw e
      }
    }
    rows.push({
      kind: 'request',
      uid: x.id,
      ...media(movie ? 'movie' : 'show', d?.title || m.title || m.name, d?.year, {
        tmdb: m.tmdbId,
        imdb: m.imdbId,
        tvdb: m.tvdbId,
      }),
      countries: d?.countries,
      origin: d?.origin,
      language: d?.language,
      user:
        user.jellyfinUsername ||
        user.plexUsername ||
        user.username ||
        user.displayName ||
        'Seerr #' + user.id,
      account: user.id,
      at: date(x.createdAt),
      updated: date(x.updatedAt),
      is4k: !!x.is4k,
      seasons: x.seasons?.map((a) => a.seasonNumber) || [],
      status:
        { 1: 'Pending', 2: 'Approved', 3: 'Declined', 4: 'Failed', 5: 'Completed' }[x.status] ||
        String(x.status),
      available: (x.is4k ? m.status4k : m.status) === 5,
    })
  }
}

export async function collect(s, db, since = 0, get = client(s)) {
  const rows = []
  await { plex, tautulli, jellyfin: jelly, emby: jelly, sonarr: arr, radarr: arr, seerr }[s.type]({
    s,
    get,
    rows,
    since,
    db,
  })
  for (const row of rows)
    if (row.versions) row.editions = [...new Set(row.versions.map((v) => v.edition))].sort()
  return rows
}
