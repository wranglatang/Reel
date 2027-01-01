// Shared by the dashboard and its read-only list routes. Keep displayed labels
// and sort values together, especially for histories with several data sources.
export const watch = {
  completed: 'Watched',
  played_flag: 'Played flag',
  started: 'Started',
  uncertain: 'Uncertain',
  no_evidence: 'No watch found',
}
export const playStatus = (x) =>
  x.completed
    ? 'Watched'
    : x.progress === 'brief_start'
      ? 'Brief start'
      : x.percent != null
        ? Math.round(x.percent) + '% played'
        : x.progress === 'partial'
          ? 'Partial'
          : 'Started'
export const platform = (row, sources) =>
  (row.method === 'tautulli' && sources.find((s) => s.id === row.engine)) ||
  sources.find((s) => s.id === row.source)
export const sourceState = (s, active) =>
  s.error ||
  (s.archived ? 'History only' : active.includes(s.id) ? 'Syncing' : s.success ? 'Connected' : 'Pending')

export const columns = {
  library: [
    ['title', 'Title'],
    ['available', 'Availability', (x) => (x.available ? 'In library' : 'Historical')],
    ['plays', 'Plays'],
    ['requests', 'Requests'],
    ['bytes', 'Size'],
    ['last', 'Last activity'],
  ],
  history: [
    ['title', 'Title', (x) => x.mediaInfo.title],
    ['user', 'Viewer'],
    ['platform', 'Platform', (x, status) => platform(x, status.sources)?.name],
    ['seconds', 'Duration', (x) => x.seconds || null],
    ['status', 'Status', playStatus],
    ['at', 'When'],
  ],
  requests: [
    ['title', 'Title', (x) => x.mediaInfo.title],
    ['user', 'Requested by'],
    ['status', 'Status'],
    ['previous', 'Prior requests'],
    ['watched', 'Playback', (x) => watch[x.watched]],
    ['at', 'Requested'],
  ],
  viewers: [
    ['user', 'Viewer'],
    ['completed', 'Watched'],
    ['sessions', 'Plays'],
    ['secondsRecorded', 'Recorded time', (x) => (x.timed ? x.secondsRecorded : null)],
    ['requests', 'Requests'],
    ['lastActivity', 'Last activity'],
  ],
  sources: [
    ['name', 'Connection'],
    ['records', 'Records'],
    ['earliest', 'Earliest evidence'],
    ['success', 'Last sync'],
    ['status', 'Status', (x, status) => sourceState(x, status.active)],
  ],
}
export const defaultSort = {
  library: ['title', 'asc'],
  viewers: ['lastActivity', 'desc'],
  history: ['at', 'desc'],
  requests: ['at', 'desc'],
  sources: ['', 'asc'],
}
const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' })
export function tablePage(page, rows, params, status) {
  const [defaultKey, defaultOrder] = defaultSort[page]
  const column = columns[page].find(([key]) => key === params.get('sort'))
  const key = column?.[0] ?? defaultKey
  const order =
    column && ['asc', 'desc'].includes(params.get('order'))
      ? params.get('order')
      : key === defaultKey
        ? defaultOrder
        : 'asc'
  const get = (column || columns[page].find(([id]) => id === key))?.[2] || ((row) => row[key])
  const total = rows.length
  const limit =
    params.get('limit') === 'all'
      ? total
      : [8, 25, 50, 100, 250].includes(Number(params.get('limit')))
        ? Number(params.get('limit'))
        : 25
  const offset = limit
    ? Math.min(
        Math.max(0, Math.floor(Number(params.get('offset')) / limit) || 0),
        Math.max(0, Math.ceil(total / limit) - 1),
      ) * limit
    : 0
  const end = offset + limit
  if (!key) return { total, offset, limit, items: rows.slice(offset, end) }
  // Stable ties preserve the original chronology. Unknown values always go last.
  const sorted = rows
    .map((row) => ({ row, value: get(row, status) }))
    .sort(({ value: a }, { value: b }) => {
      if (a == null || b == null) return Number(a == null) - Number(b == null)
      const delta = typeof a === 'number' && typeof b === 'number' ? a - b : collator.compare(a, b)
      return order === 'desc' ? -delta : delta
    })
  return { total, offset, limit, items: sorted.slice(offset, end).map((x) => x.row) }
}
