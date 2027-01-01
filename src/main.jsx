import React, { useState, useEffect, useRef } from 'react'
import { createRoot } from 'react-dom/client'
import {
  LayoutDashboard,
  LibraryBig,
  History,
  Ticket,
  Blocks,
  SquareTerminal,
  Check,
  RefreshCw,
  CalendarDays,
  ChevronDown,
  Search,
  Menu,
  X,
  CirclePlay,
  Clock3,
  UsersRound,
  ArrowUpRight,
  ArrowDownRight,
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  Copy,
  TriangleAlert,
  Clapperboard,
  Info,
  Settings2,
  Radio,
} from 'lucide-react'
import '@fontsource-variable/inter/index.css'
import './style.css'
import Settings from './Settings.jsx'
import {
  Headings,
  PageSize,
  Pagination,
  SortButton,
  sortDirection,
  TableBody,
  useTable,
} from './TableControls.jsx'
import { platform, playStatus, sourceState, tablePage, watch } from '../server/table.js'

const pages = {
  overview: ['Overview', LayoutDashboard],
  library: ['Library', LibraryBig],
  history: ['Watch history', History],
  requests: ['Requests', Ticket],
  viewers: ['Viewers', UsersRound],
  sources: ['Connections', Blocks],
  agent: ['Agent API', SquareTerminal],
  settings: ['Settings', Settings2],
}
const date = (at, full = false) =>
  at
    ? new Date(at).toLocaleDateString('en-GB', {
        day: 'numeric',
        month: 'short',
        year: full ? 'numeric' : undefined,
        timeZone: 'UTC',
      })
    : '—'
const ago = (t) => {
  if (!t) return 'Never'
  const diff = (Date.now() - t) / 1000
  if (diff < 60) return 'Just now'
  if (diff < 3600) return Math.floor(diff / 60) + 'm ago'
  if (diff < 86400) return Math.floor(diff / 3600) + 'h ago'
  if (diff < 604800) return Math.floor(diff / 86400) + 'd ago'
  return date(t, true)
}
const fmt = (n) => Number(n || 0).toLocaleString('en-GB')
const kind = (m) => (m.type === 'movie' ? 'Movie' : 'TV show')
const size = (bytes) =>
  !bytes ? '—' : bytes >= 1e12 ? (bytes / 1e12).toFixed(2) + ' TB' : (bytes / 1e9).toFixed(1) + ' GB'
const method = (value) =>
  ({ direct_play: 'Direct play', direct_stream: 'Direct stream', transcode: 'Transcoded' })[value] ||
  'Method unknown'
const span = (n) =>
  n == null
    ? 'Unknown'
    : n === 0
      ? 'One observation'
      : n >= 86400
        ? (n / 86400).toFixed(1) + ' days'
        : n >= 3600
          ? (n / 3600).toFixed(1) + ' hours'
          : Math.floor(n / 60) + ' min'
const seconds = (n) =>
  !n ? '—' : (n >= 3600 ? Math.floor(n / 3600) + 'h ' : '') + Math.floor((n % 3600) / 60) + 'm'
const plural = (n, label) => fmt(n) + ' ' + label + (n === 1 ? '' : 's')
const get = async (path, opts) => {
  const r = await fetch('/ui/' + path, opts)
  if (!r.ok) throw Error('Unable to load Reel data')
  return r.json()
}
function useData(path, version = 0, keepTable = false) {
  const [result, set] = useState({})
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    if (path)
      get(path, { signal })
        .then((data) => {
          if (!signal.aborted) set({ path, data })
        })
        .catch(() => {
          if (!signal.aborted) set({ path, error: true })
        })
    return () => controller.abort()
  }, [path, version])
  // Keep the header mounted while sorting, preserving focus and horizontal scroll.
  if (result.path !== path) {
    if (keepTable && result.path?.includes('layout=table')) return { data: result.data, loading: true }
    return {}
  }
  return result
}
function Service({ type }) {
  const logos = {
    plex: <path fill="#f8b829" d="M6 2h7l6 10-6 10H6l6-10z" />,
    jellyfin: (
      <>
        <defs>
          <linearGradient id="jf" x2="1" y2="1">
            <stop stopColor="#ec79ce" />
            <stop offset="1" stopColor="#09c1fe" />
          </linearGradient>
        </defs>
        <path
          fill="url(#jf)"
          fillRule="evenodd"
          d="M12 1C9 1 0 18 1 20s21 2 22 0S15 1 12 1m0 6.5c1.2 0 6.5 9 5.6 9.7s-10.3.7-11.2 0S10.8 7.5 12 7.5"
        />
      </>
    ),
    radarr: (
      <>
        <circle cx="12" cy="12" r="10" stroke="#f4ce51" strokeWidth="2.4" />
        <path fill="#f4ce51" d="m10 5 8 7-8 7z" />
      </>
    ),
    sonarr: (
      <>
        <circle cx="12" cy="12" r="9.8" stroke="#7dcfe9" strokeWidth="2" />
        <path stroke="#7dcfe9" strokeWidth="2.6" d="m5 5 14 14m0-14L5 19" />
        <circle cx="12" cy="12" r="3.7" fill="#d7eef8" />
      </>
    ),
    tautulli: (
      <>
        <path stroke="#f1b63b" strokeWidth="2" d="M6 17v-6m4 6V7m4 10V9m4 8v-4" />
        <circle cx="12" cy="12" r="10.5" stroke="#bec3cd" strokeWidth="1.6" />
      </>
    ),
    seerr: (
      <>
        <path stroke="#a692ff" strokeWidth="3.3" d="M18 12a6 6 0 1 0-6 6h6a4 4 0 0 0 4-4 10 10 0 1 0-18 4" />
        <circle cx="12" cy="12" r="2.7" fill="#a692ff" />
      </>
    ),
    emby: <path fill="#65c26d" fillRule="evenodd" d="m12 0 12 12-12 12L0 12zM9 7v10l8-5z" />,
  }
  return (
    <svg className="service" width="19" height="19" viewBox="0 0 24 24" fill="none" aria-hidden>
      {logos[type]}
    </svg>
  )
}
function Poster({ m }) {
  const [bad, fail] = useState(false)
  return (
    <span
      className="poster"
      style={
        m.demo != null
          ? {
              backgroundImage: 'url(/demo.png)',
              backgroundPosition: ((m.demo % 4) * 100) / 3 + '% ' + Math.floor(m.demo / 4) * 100 + '%',
            }
          : {}
      }
    >
      {m.demo == null &&
        (m.poster && !bad ? (
          <img
            loading="lazy"
            src={'/ui/poster?id=' + encodeURIComponent(m.id)}
            onError={() => fail(true)}
            alt=""
          />
        ) : (
          <Clapperboard size={17} />
        ))}
    </span>
  )
}
function Media({ m, sub }) {
  return (
    <div className="media">
      <Poster m={m} />
      <div>
        <strong>{m.title}</strong>
        <small>{sub || [kind(m), m.year].filter(Boolean).join(' · ')}</small>
      </div>
    </div>
  )
}
function curve(values, w, h, high = 0) {
  const max = high || Math.max(...values, 1)
  const pts = values.map((v, i) => [(i * w) / Math.max(1, values.length - 1), h - (v / max) * h])
  let d = 'M' + pts[0].join(' ')
  for (let i = 1; i < pts.length; i++) {
    const [x, y] = pts[i],
      [px, py] = pts[i - 1],
      c = (x - px) * 0.41
    d += ' C' + (px + c) + ' ' + py + ',' + (x - c) + ' ' + y + ',' + x + ' ' + y
  }
  return d
}
const colors = ['#ff784c', '#a78afb', '#4cd6ae', '#67aaff']
function Spark({ values, i }) {
  const d = curve(values, 120, 41)
  return (
    <svg className="spark" viewBox="-1 -2 122 46" preserveAspectRatio="none" aria-hidden>
      <defs>
        <linearGradient id={'s' + i} x1="0" x2="0" y1="0" y2="1">
          <stop stopColor={colors[i]} stopOpacity=".25" />
          <stop offset="1" stopColor={colors[i]} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={d + ' L120 44 H0Z'} fill={'url(#s' + i + ')'} />
      <path
        d={d}
        stroke={colors[i]}
        strokeWidth="2"
        fill="none"
        strokeLinecap="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  )
}
function Metrics({ o }) {
  const cards = [
    ['Total plays', CirclePlay, (b) => b.movie + b.show],
    [o.timed < o.metrics[0] ? 'Recorded time' : 'Watch time', Clock3, (b) => b.seconds],
    ['Active viewers', UsersRound, (b) => b.viewers],
    ['Requests', Ticket, (b) => b.requests],
  ]
  return (
    <section className="metrics">
      {cards.map(([label, Icon, field], i) => {
        const delta = o.prior[i] ? Math.round((o.metrics[i] / o.prior[i] - 1) * 100) : null
        const raw = o.series.map(field)
        const values =
          raw.length > 20 ? raw.filter((_, j) => j % 2 === 0).map((v, j) => v + (raw[j * 2 + 1] || 0)) : raw
        return (
          <article
            key={label}
            className="card metric"
            title={
              i === 1
                ? 'Duration available for ' +
                  o.timed +
                  ' of ' +
                  o.metrics[0] +
                  ' plays, including ' +
                  o.estimated +
                  ' estimates from live checks.'
                : label + ' compared with the previous ' + o.days + ' days'
            }
          >
            <div className="metric-label">
              <Icon color={colors[i]} size={19} />
              {label}
              {i === 1 && o.timed < o.metrics[0] && <Info size={13} />}
            </div>
            <div className="metric-value">
              {fmt(o.metrics[i])}
              {i === 1 && <span>h</span>}
            </div>
            <div className={'delta ' + (delta < 0 ? 'negative' : delta > 0 ? 'positive' : '')}>
              {delta != null &&
                delta !== 0 &&
                (delta < 0 ? <ArrowDownRight size={15} /> : <ArrowUpRight size={15} />)}
              {delta == null ? '—' : Math.abs(delta) + '%'}
            </div>
            <Spark i={i} values={values} />
          </article>
        )
      })}
    </section>
  )
}
function Activity({ o }) {
  const [hover, setHover] = useState(null)
  const [visible, toggle] = useState([true, true])
  const values = [o.series.map((x) => x.movie), o.series.map((x) => x.show)]
  const max = Math.max(4, ...values.flatMap((v, i) => (visible[i] ? v : []))),
    step = Math.ceil(max / 4)
  const width = 720,
    height = 200,
    keys = ['Movies', 'TV shows']
  const labels = o.days > 60 ? 5 : 6
  return (
    <article className="card activity">
      <div className="card-head">
        <h2>Playback activity</h2>
        <div className="legend">
          {keys.map((name, i) => (
            <button
              key={name}
              aria-pressed={visible[i]}
              onClick={() => toggle((old) => old.map((v, j) => (j === i ? !v : v || old[i])))}
            >
              <i style={{ background: colors[i] }} />
              {name}
            </button>
          ))}
        </div>
      </div>
      <div className="chart">
        {[4, 3, 2, 1, 0].map((n) => (
          <div key={n} className="gridline" style={{ top: (4 - n) * 25 + '%' }}>
            <span>{n * step}</span>
          </div>
        ))}
        <svg
          viewBox={'0 0 ' + width + ' ' + height}
          preserveAspectRatio="none"
          onPointerMove={(e) => {
            const box = e.currentTarget.getBoundingClientRect()
            setHover(Math.round(((e.clientX - box.left) / box.width) * (o.series.length - 1)))
          }}
          onPointerLeave={() => setHover(null)}
          role="img"
          aria-label={'Movies and TV plays in the last ' + o.days + ' days'}
        >
          {values.map((series, i) => {
            const path = curve(series, width, height, step * 4)
            return (
              visible[i] && (
                <g key={i}>
                  <defs>
                    <linearGradient id={'fill' + i} x1="0" x2="0" y1="0" y2="1">
                      <stop stopColor={colors[i]} stopOpacity=".29" />
                      <stop offset="1" stopColor={colors[i]} stopOpacity=".015" />
                    </linearGradient>
                  </defs>
                  <path d={path + ' L720 200 H0Z'} fill={'url(#fill' + i + ')'} />
                  <path
                    d={path}
                    stroke={colors[i]}
                    strokeWidth="2.5"
                    vectorEffect="non-scaling-stroke"
                    fill="none"
                    strokeLinejoin="round"
                  />
                </g>
              )
            )
          })}
        </svg>
        {o.series[hover] && (
          <div className="cursor" style={{ left: (hover * 100) / (o.series.length - 1) + '%' }}>
            <div className="tooltip" style={hover > o.series.length / 2 ? { right: 8 } : { left: 8 }}>
              <b>
                {date(o.series[hover].at)}
                {o.binDays > 1 ? ' · ' + o.binDays + ' days' : ''}
              </b>
              {keys.map((k, i) => (
                <span key={k} style={{ color: colors[i] }}>
                  {k} {values[i][hover]}
                </span>
              ))}
            </div>
          </div>
        )}
        <div className="xlabels">
          {Array.from({ length: labels }, (_, i) => (
            <span key={i}>{date(o.series[Math.round((i * (o.series.length - 1)) / (labels - 1))].at)}</span>
          ))}
        </div>
      </div>
    </article>
  )
}
function Empty({ text = 'No records in this range' }) {
  return <div className="empty">{text}</div>
}
function NowPlaying({ status }) {
  const [streams, setStreams] = useState([])
  useEffect(() => {
    let live = true
    function poll() {
      get('now')
        .then((d) => {
          if (live) setStreams(d.items)
        })
        .catch(() => {
          if (live) setStreams([])
        })
    }
    if (!status.monitors?.length) return
    poll()
    const timer = setInterval(poll, status.pollSeconds * 1000)
    return () => {
      live = false
      clearInterval(timer)
    }
  }, [status.pollSeconds, status.monitors?.length])
  if (!streams.length || !status.monitors?.length) return null
  return (
    <article className="card block">
      <div className="now-head">
        <h2>
          <Radio size={18} color="var(--mint)" />
          Now playing
        </h2>
        <small>Checks every {status.pollSeconds}s</small>
      </div>
      {streams.map((x, i) => (
        <div key={i} className="now-row">
          <div>
            <strong>
              {x.title} {x.episode}
            </strong>
            <small>{[x.user, x.client, method(x.playback)].filter(Boolean).join(' · ')}</small>
          </div>
          <Platform status={status} row={x} />
          {x.percent != null && <progress value={x.percent} max="100" aria-label="Playback progress" />}
          <span className="live-time">
            {x.paused ? 'Paused' : 'Playing'} {x.percent != null ? x.percent + '%' : ''}
          </span>
        </div>
      ))}
    </article>
  )
}
function Overview({ o, open, go, status, version }) {
  return (
    <>
      <NowPlaying status={status} />
      <Metrics o={o} />
      <section className="middle">
        <Activity o={o} />
        <article className="card top">
          <div className="card-head">
            <h2>Most watched</h2>
            <span className="caption">Plays</span>
          </div>
          {o.top.length ? (
            o.top.map((m, i) => (
              <button className="rank" key={m.id} onClick={() => open(m.id)}>
                <span className="number">{i + 1}</span>
                <Media m={m} />
                <b>{fmt(m.plays)}</b>
              </button>
            ))
          ) : (
            <Empty />
          )}
        </article>
      </section>
      <Browse
        page="history"
        search=""
        scope={{ since: o.start }}
        recent={go}
        {...{ open, status, version }}
      />
    </>
  )
}
function Account({ name }) {
  const color = colors[[...name].reduce((a, v) => a + v.charCodeAt(0), 0) % 4]
  return (
    <div className="account">
      <i style={{ background: color + '20', color }}>{name[0]?.toUpperCase()}</i>
      <span>{name}</span>
    </div>
  )
}
function Platform({ row, status }) {
  const s = platform(row, status.sources)
  return (
    <div className="platform">
      <Service type={s?.type} />
      {s?.name}
    </div>
  )
}
function Table({ rows, page, status, open, scoped, table }) {
  const library = page === 'library',
    history = page === 'history'
  return (
    <div className={scoped ? 'tablewrap personal ' + page : 'tablewrap'}>
      <table aria-rowcount={rows.length + 1} className={rows.length > 500 ? 'long-table ' + page : undefined}>
        <Headings table={table} />
        <TableBody rows={rows} span={table.fields.length}>
          {(r, index) => {
            const m = library ? r : r.mediaInfo
            return (
              <tr
                aria-rowindex={index + 2}
                key={library ? m.id : [r.source, r.kind, r.uid].join(':')}
                onClick={() => open(m.id)}
              >
                <td>
                  <button className="open-title">
                    <Media m={m} sub={history && r.episode ? r.episode : undefined} />
                  </button>
                </td>
                {library ? (
                  <>
                    <td>{r.available ? 'In library' : 'Historical'}</td>
                    <td>{r.plays}</td>
                    <td>{r.requests}</td>
                    <td title="Reported Radarr and Sonarr sizes. Copies can share storage.">
                      {size(r.bytes)}
                    </td>
                    <td>{ago(r.last)}</td>
                  </>
                ) : (
                  <>
                    {!scoped && (
                      <td>
                        <Account name={r.user} />
                      </td>
                    )}
                    {history ? (
                      <>
                        <td>
                          <Platform row={r} status={status} />
                          {r.playback && r.playback !== 'unknown' && (
                            <small className="method">{method(r.playback)}</small>
                          )}
                        </td>
                        <td title={r.estimated ? 'Estimated from live session checks' : undefined}>
                          {r.estimated && r.seconds ? '≈ ' : ''}
                          {seconds(r.seconds)}
                        </td>
                      </>
                    ) : (
                      <>
                        <td>
                          {r.status}
                          {r.opportunity?.firstObserved && (
                            <small className="method">Seen {ago(r.opportunity.firstObserved)}</small>
                          )}
                        </td>
                        <td>
                          {scoped ? (
                            <>
                              <span className="prior-count">{r.previous}</span>
                              <span className="prior-label">{r.previous} prior</span>
                            </>
                          ) : (
                            r.previous
                          )}
                        </td>
                      </>
                    )}
                    <td>
                      <span
                        className={
                          'badge ' + ((history ? r.completed : r.watched === 'completed') ? 'good' : '')
                        }
                      >
                        {history ? playStatus(r) : watch[r.watched]}
                      </span>
                    </td>
                    <td title={new Date(r.at).toLocaleString()}>{ago(r.at)}</td>
                  </>
                )}
              </tr>
            )
          }}
        </TableBody>
      </table>
      {!rows.length && <Empty text="No matching records" />}
    </div>
  )
}
function Viewers({ search, version, status, open, viewer, selectViewer, days }) {
  const table = useTable('viewers', JSON.stringify([search, days]))
  const [tab, setTab] = useState('history')
  const bounds =
    days === 1095
      ? { years: 3 }
      : days
        ? { since: (Math.floor(Date.now() / 86400000) - days + 1) * 86400000 }
        : {}
  const params = new URLSearchParams({
    ...bounds,
    ...(viewer ? { user: viewer, limit: 1 } : { q: search, ...table.params }),
  })
  const { data, error, loading: refreshing } = useData('viewers?' + params, version, !viewer)
  const v = data?.items[0]
  const back = () => {
    selectViewer('')
    setTab('history')
  }
  const loading = <Empty text={error ? 'Unable to load viewers.' : 'Loading viewers…'} />
  if (viewer)
    return (
      <>
        <div className="viewer-nav">
          <button className="link" onClick={back}>
            <ChevronLeft size={16} />
            All viewers
          </button>
          <h2>{viewer}</h2>
        </div>
        {!data ? (
          loading
        ) : !v ? (
          <Empty text="No plays or requests in this period." />
        ) : (
          <>
            <section className="metrics">
              {[
                ['Plays', fmt(v.sessions), plural(v.movies, 'movie play') + ' · ' + plural(v.tv, 'TV play')],
                ['Watched', fmt(v.completed), plural(v.titles, 'distinct title') + ' played'],
                [
                  'Recorded time',
                  v.timed
                    ? v.secondsRecorded < 60
                      ? v.secondsRecorded + 's'
                      : seconds(v.secondsRecorded)
                    : '—',
                  fmt(v.timed) + ' of ' + fmt(v.sessions) + ' timed · ' + v.estimated + ' estimated',
                ],
                [
                  'Requests',
                  fmt(v.requests),
                  plural(v.repeats, 'repeat') + ' · ' + fmt(v.noEvidence) + ' with no watch found',
                ],
              ].map(([label, count, note]) => (
                <article className="card metric viewer-stat" key={label}>
                  <div className="metric-label">{label}</div>
                  <div className="metric-value">{count}</div>
                  <small>{note}</small>
                </article>
              ))}
            </section>
            <div className="viewer-tabs">
              {['history', 'requests'].map((k) => (
                <button key={k} aria-pressed={tab === k} onClick={() => setTab(k)}>
                  {pages[k][0]}
                </button>
              ))}
            </div>
            {tab === 'requests' && (
              <p>
                Shows requests made in this period. Playback includes later evidence through the latest sync.
                Missing evidence doesn’t prove a title went unwatched.
              </p>
            )}
            <Browse
              key={tab + days}
              page={tab}
              search=""
              scope={{ user: viewer, since: data.since, until: data.until }}
              {...{ status, version, open }}
            />
          </>
        )}
      </>
    )
  return (
    <article className="card tablecard viewers" aria-busy={!!refreshing}>
      <div className="card-head filters">
        <h2>{data ? plural(data.total, 'viewer') : 'Viewers'}</h2>
        <div>
          <span className="viewer-key">
            <i /> Watched <i /> Other plays
          </span>
          <PageSize table={table} />
        </div>
      </div>
      {data ? (
        <>
          {data.items.length ? (
            <div>
              <div className="viewer-row viewer-head" role="row">
                {[[0], [1, 2], [3], [4], [5]].map((group) => (
                  <span key={group[0]} className="viewer-heading">
                    {group.map((i, n) => {
                      const field = table.fields[i]
                      return (
                        <React.Fragment key={i}>
                          {n ? ' / ' : null}
                          <span role="columnheader" aria-sort={sortDirection(table, field[0])}>
                            <SortButton table={table} field={field} />
                          </span>
                        </React.Fragment>
                      )
                    })}
                  </span>
                ))}
              </div>
              {data.items.map((x) => (
                <button
                  className="viewer-row"
                  key={x.user}
                  onClick={() => {
                    setTab(x.sessions ? 'history' : 'requests')
                    selectViewer(x.user)
                    window.scrollTo(0, 0)
                  }}
                >
                  <Account name={x.user} />
                  <span className="viewer-count">
                    <span>
                      {fmt(x.completed)} / {fmt(x.sessions)}
                    </span>
                    {x.sessions > 0 && (
                      <i>
                        <b style={{ width: (100 * x.completed) / x.sessions + '%' }} />
                      </i>
                    )}
                  </span>
                  <span>
                    {x.estimated ? '≈ ' : ''}
                    {x.timed && x.secondsRecorded < 60 ? x.secondsRecorded + 's' : seconds(x.secondsRecorded)}
                    <small>
                      {x.timed} of {fmt(x.sessions)} timed
                    </small>
                  </span>
                  <span>
                    {fmt(x.requests)}
                    <small>
                      {x.noEvidence
                        ? fmt(x.noEvidence) + ' with no watch found'
                        : plural(x.repeats, 'repeat')}
                    </small>
                  </span>
                  <span>{ago(x.lastActivity)}</span>
                  <ChevronRight size={16} />
                </button>
              ))}
            </div>
          ) : (
            <Empty text="No viewers with plays or requests in this period." />
          )}
          <Pagination {...{ table, data }} />
        </>
      ) : (
        loading
      )}
    </article>
  )
}

function Browse({ page, search, version, status, open, scope, recent }) {
  const [filter, setFilter] = useState(''),
    [type, setType] = useState('')
  const options = {
    library: [
      ['available', 'In library'],
      ['quiet', 'No activity in 3 years'],
      ['unplayed', 'No watch evidence'],
    ],
    history: [
      ['completed', 'Watched'],
      ['brief_start', 'Brief starts'],
      ['partial', 'Partial'],
      ['unfinished', 'Unfinished · 14 days'],
      ['unknown', 'Unknown progress'],
      ['returned', 'Played again'],
      ['direct_play', 'Direct play'],
      ['direct_stream', 'Direct stream'],
      ['transcode', 'Transcoded'],
    ],
    requests: [
      ['repeat', 'Repeat requests'],
      ['no_evidence', 'No watch found'],
      ['available_no_evidence', 'Available · no watch'],
    ],
  }
  const table = useTable(
    page,
    JSON.stringify([search, filter, type, scope?.since]),
    recent ? 'recent' : scope ? 'personal' : '',
  )
  const query = new URLSearchParams({ q: search, filter, type, ...table.params, ...scope })
  if (filter === 'quiet') query.set('years', 3)
  const { data, error, loading } = useData(page + '?' + query, version, true)
  return (
    <article className="card tablecard" aria-busy={!!loading}>
      <div className="card-head filters">
        {recent ? (
          <h2>Recent activity</h2>
        ) : (
          <h2>
            {data ? fmt(data.total) : '…'}{' '}
            {page === 'library' ? 'titles' : page === 'history' ? 'plays' : 'requests'}
          </h2>
        )}
        <div>
          {recent ? (
            <button className="link" onClick={() => recent('history')}>
              View all <ArrowRight size={15} />
            </button>
          ) : (
            <>
              <select aria-label="Media type" value={type} onChange={(e) => setType(e.target.value)}>
                <option value="">All media</option>
                <option value="movie">Movies</option>
                <option value="show">TV shows</option>
              </select>
              <select aria-label="Filter" value={filter} onChange={(e) => setFilter(e.target.value)}>
                <option value="">All records</option>
                {options[page].map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </>
          )}
          <PageSize table={table} />
        </div>
      </div>
      {data ? (
        <>
          {filter === 'unfinished' && (
            <p className="availability-note">
              Partial plays at least 14 days old with no later play found for that viewer and item. Missing
              history can affect this list.
            </p>
          )}
          {filter === 'available_no_evidence' && (
            <p className="availability-note">
              Approved or completed requests that Seerr marked available at the last sync, with no later watch
              found for the requester. Playback history can be incomplete.
            </p>
          )}
          <Table
            table={table}
            scoped={!!scope?.user}
            page={page}
            rows={data.items}
            status={status}
            open={open}
          />
          <Pagination {...{ table, data }} />
        </>
      ) : (
        <Empty text={error ? 'Unable to load data' : 'Loading…'} />
      )}
    </article>
  )
}
function Unresolved({ version }) {
  const { data } = useData('unresolved', version)
  if (!data?.items.length) return null
  return (
    <details className="card block">
      <summary>Review unresolved Jellyfin items ({data.items.length})</summary>
      <p>
        These historical plays have no matching Jellyfin item ID. You can leave them unresolved or link them
        under Settings → Matching.
      </p>
      {data.items.map((r) => (
        <div className="line" key={r.key}>
          <div>
            {r.label}
            <small>
              {r.candidates?.length ? 'Multiple possible titles' : 'No matching title'} · {r.key}
            </small>
          </div>
          <span>{plural(r.count, 'start')}</span>
        </div>
      ))}
    </details>
  )
}
function Connections({ status, sync, version, go }) {
  const table = useTable('sources', '')
  const sources = tablePage('sources', status.sources, new URLSearchParams(table.params), status)
  const a = status.audit
  const { data: comparison } = useData('comparison', version)
  return (
    <>
      <section className="card block">
        <div className="card-head">
          <h2>Reconciliation</h2>
          <button className="link" onClick={() => sync(true)} disabled={status.running}>
            <RefreshCw size={15} /> Full import
          </button>
        </div>
        <div className="facts">
          {[
            [status.records, 'Source records'],
            [status.plays, 'Distinct sessions'],
            [a.plexMatched, 'Plex matches in Tautulli'],
            [a.jellyMatched, 'Cross-platform matches'],
            [a.statesLinked, 'Played states linked'],
            [a.repeatedStarts, 'Repeated starts grouped'],
            [a.labelMatches, 'Jellyfin label matches'],
            [a.unresolvedStarts, 'Unresolved starts'],
          ].map(([n, t]) => (
            <div key={t}>
              <b>{fmt(n)}</b>
              <small>{t}</small>
            </div>
          ))}
        </div>
        <p>
          Sessions include partial plays. Jellyfin play counts and last-played dates are separate evidence.{' '}
          {fmt(a.unpairedStops)} unmatched stops and {fmt(a.unresolvedStarts)} unidentified starts are
          preserved in source records.
        </p>
        <p>
          Reel grouped {fmt(a.repeatedPlex)} rapid Plex repeats. It flagged {fmt(a.bulkStates)} playback
          states as possible bulk syncs because at least 30 were dated within one hour. Those dates don’t
          confirm individual watches.
        </p>
        <p>
          Imports run every {status.syncMinutes} minutes.{' '}
          <button className="link" onClick={() => go('settings')}>
            Manage settings <ArrowRight size={14} />
          </button>
        </p>
      </section>
      <details className="card block coverage">
        <summary>
          History coverage ·{' '}
          {status.sources.reduce(
            (n, s) => n + Object.values(s.coverage || {}).reduce((sum, x) => sum + x.gapCount, 0),
            0,
          )}{' '}
          gaps
        </summary>
        <p>
          Checks begin when tracking is enabled. A successful import can recover older events. It cannot
          establish continuous playback coverage.
        </p>
        {status.sources.map((s) => (
          <div key={s.id} className="coverage-source">
            <b>{s.name}</b>
            <small>
              First playback evidence · {date(s.firstPlayback, true)} · Last full import ·{' '}
              {date(s.full, true)}
            </small>
            {Object.entries(s.coverage || {}).map(([key, c]) => (
              <div key={key}>
                {key === 'sync' ? 'Imports' : 'Live checks'} since {date(c.trackingSince, true)} ·{' '}
                {plural(c.gapCount, 'gap')}
                {c.gaps.slice(-3).map((g) => (
                  <small key={g.from}>
                    {new Date(g.from).toLocaleString()} – {new Date(g.through).toLocaleString()} · {g.cause}
                  </small>
                ))}
              </div>
            ))}
          </div>
        ))}
      </details>
      {status.monitors?.length > 0 && (
        <article className="card block">
          <h2>Live playback checks</h2>
          <p>
            Reel has recorded {fmt(a.observations)} sessions directly. {fmt(a.observationsLinked)} also have
            history from a service.
          </p>
          {status.monitors.map((m) => (
            <div key={m.source} className="line">
              <Platform row={m} status={status} />
              <span>
                {m.error ||
                  (!m.success
                    ? 'Checking…'
                    : m.streams + ' active · Checked ' + ago(m.success).toLowerCase())}
              </span>
            </div>
          ))}
          <p>
            Live checks run every {status.pollSeconds} seconds. Short plays can be missed. Estimated time
            excludes pauses and gaps in checks.
          </p>
        </article>
      )}
      {comparison?.items.map((r) => (
        <article className="card block" key={r.source}>
          <h2>{status.sources.find((s) => s.id === r.plex)?.name || r.plex} · Reel and Tautulli</h2>
          {r.groups || r.observations ? (
            <>
              <p>
                From {date(r.since, true)} to {date(r.until, true)}, Reel captured {r.matched} of {r.groups}{' '}
                Tautulli session groups. {r.observations - r.linked} direct observations have no matching
                group.
              </p>
              <p>
                Matched watch time · Reel estimate {seconds(r.estimatedSeconds)} · Tautulli{' '}
                {seconds(r.measuredSeconds)}
              </p>
            </>
          ) : (
            <p>
              Waiting for a finished Plex stream and the next Tautulli import. Leave both running to compare
              coverage.
            </p>
          )}
          <p>
            Compares up to 14 days from the first successful Plex check. Resumed playback can create several
            observations for one session group.
          </p>
        </article>
      ))}
      <Unresolved version={version} />
      <section className="card tablecard">
        <div className="card-head filters">
          <h2>Services</h2>
          <div>
            <PageSize table={table} />
          </div>
        </div>
        <div className="tablewrap">
          <table className="sources">
            <Headings table={table} />
            <tbody>
              {sources.items.map((s) => (
                <tr key={s.id}>
                  <td>
                    <div className="platform">
                      <Service type={s.type} />
                      {s.name}
                    </div>
                  </td>
                  <td>{fmt(s.records)}</td>
                  <td>{date(s.earliest, true)}</td>
                  <td>{ago(s.success)}</td>
                  <td>
                    {s.error || (
                      <span className={'badge ' + (s.success ? 'good' : '')}>
                        {sourceState(s, status.active)}
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <Pagination table={table} data={sources} />
        {!status.sources.length && <Empty text="Enable a service in Settings to start importing." />}
      </section>
    </>
  )
}
function Address({ path }) {
  const [copied, copy] = useState(false)
  const value = location.origin + path
  return (
    <div className="copy">
      <code>{value}</code>
      <button
        className="link"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(value)
            copy(true)
          } catch {
            window.prompt('Copy address', value)
          }
        }}
      >
        {copied ? <Check size={16} /> : <Copy size={16} />}
        {copied ? 'Copied' : 'Copy'}
      </button>
    </div>
  )
}
function Agent({ status }) {
  const { data: tools, error } = useData('agent-tools')
  const [protocol, select] = useState('MCP')
  return (
    <>
      <article className="card block agent-intro">
        <div className="card-head">
          <div className="viewer-tabs">
            {['MCP', 'REST API'].map((k) => (
              <button key={k} aria-pressed={protocol === k} onClick={() => select(k)}>
                {k}
              </button>
            ))}
          </div>
          <span className={'badge ' + (status.agentEnabled ? 'good' : '')}>
            {status.agentEnabled ? 'Read only' : 'Disabled'}
          </span>
        </div>
        <h2>{protocol === 'MCP' ? 'Streamable HTTP endpoint' : 'REST base URL'}</h2>
        <Address key={protocol} path={protocol === 'MCP' ? '/mcp' : '/api/v1'} />
        <p>
          Use the same bearer token for MCP and REST. Manage it in{' '}
          <a className="link" href="#settings">
            Settings → Access
          </a>
          . Keep it in the agent’s secret store. Rotating it disconnects existing clients.
        </p>
        <p>
          Agents can read private viewing history. Give access only to trusted clients. Times are Unix
          milliseconds in UTC.
        </p>
      </article>
      {protocol === 'MCP' ? (
        <article className="card block">
          <h2>Available tools</h2>
          {error ? (
            <Empty text="Unable to load tool list." />
          ) : (
            tools?.map((t) => (
              <div className="api-row" key={t.name}>
                <code>{t.name}</code>
                <p>{t.description}</p>
              </div>
            ))
          )}
        </article>
      ) : (
        <article className="card block">
          <h2>Example queries</h2>

          {[
            ['/library?q=Solstice', 'Find a movie or series by title or external ID.'],
            [
              '/title?id=movie%3Atmdb%3A1&years=3',
              'Use the returned title ID to see plays, copies, requests and review flags.',
            ],
            ['/requests?filter=no_evidence', 'Check for requests with no subsequent watch evidence.'],
            [
              '/requests?filter=available_no_evidence',
              'Limit that search to available, approved or completed requests.',
            ],
            ['/comparison', 'Compare direct Plex recording with Tautulli session groups.'],
            ['/now', 'See active Plex, Jellyfin and Emby streams and check for monitoring errors.'],
            ['/viewers?user=Alex&years=3', 'Review a viewer’s recorded time, requests and completions.'],
            ['/history?user=Alex&years=3', 'Inspect sessions and their supporting records.'],
            ['/records?kind=state', 'Compare source play counts, played flags and last-played dates.'],
            ['/status', 'Review import errors, coverage and matches.'],
          ].map(([k, v]) => (
            <div className="api-row" key={k}>
              <code>GET {k}</code>
              <p>{v}</p>
            </div>
          ))}
          <p>
            Use the title’s returned ID in place of the example. Search results accept limit and offset. A
            missing watch record does not prove that someone never watched a title.
          </p>
        </article>
      )}
    </>
  )
}
function SeasonPanel({ m, version }) {
  const [viewer, setViewer] = useState(m.viewers[0])
  const [season, setSeason] = useState(m.seasons[0])
  const { data: r, error } = useData(
    'season?' + new URLSearchParams({ id: m.id, user: viewer, season }),
    version,
  )
  return (
    <section className="season-panel">
      <h3>Season progress</h3>
      <div className="insight-inputs">
        <select aria-label="Season viewer" value={viewer} onChange={(e) => setViewer(e.target.value)}>
          {m.viewers.map((x) => (
            <option key={x}>{x}</option>
          ))}
        </select>
        <select aria-label="Season" value={season} onChange={(e) => setSeason(e.target.value)}>
          {m.seasons.map((x) => (
            <option key={x} value={x}>
              Season {x}
            </option>
          ))}
        </select>
      </div>
      {r ? (
        <>
          {[
            ['aired', 'Aired'],
            ['available', 'In library'],
            ['viewerVisible', 'Visible to viewer'],
          ].map(([key, label]) => {
            const stat = r[key]
            return (
              <div className="meter" key={key}>
                <span>{label}</span>
                <progress value={stat.percent || 0} max="100" />
                <b>
                  {stat.total == null
                    ? 'Unknown'
                    : stat.completed +
                      ' / ' +
                      stat.total +
                      (stat.percent == null ? '' : ' · ' + stat.percent + '%')}
                </b>
              </div>
            )
          })}
          <small>Distinct completions · {r.completedEpisodes.join(', ') || 'None confirmed'}</small>
          {r.missingFromLibrary.length > 0 && (
            <small>Missing from library · {r.missingFromLibrary.join(', ')}</small>
          )}
          {r.playedFlagOnly.length > 0 && <small>Played flag only · {r.playedFlagOnly.join(', ')}</small>}
          {r.needsReview && (
            <small>Review coverage and episode matches before relying on these figures.</small>
          )}
        </>
      ) : (
        <small>{error ? 'Progress unavailable' : 'Checking episodes…'}</small>
      )}
    </section>
  )
}
function TrackPanel({ m, name, version }) {
  const [offset, setOffset] = useState(0)
  const [filter, setFilter] = useState('')
  const { data, error } = useData(
    'tracks?' + new URLSearchParams({ id: m.id, filter, limit: 6, offset }),
    version,
  )
  const label = {
    present: 'English subtitles',
    forced_only: 'Forced English only',
    not_listed: 'No English listed',
    unknown_language: 'Unlabelled subtitles',
    unscanned: 'Not scanned',
    default_differs: 'Other default audio',
  }
  const tracks = (rows) =>
    rows
      .map((x) =>
        [
          x.language,
          x.default ? 'default' : '',
          x.forced ? 'forced' : '',
          x.external ? 'external' : '',
          x.hearingImpaired ? 'SDH' : '',
        ]
          .filter(Boolean)
          .join(' '),
      )
      .join(', ') || 'None listed'
  return (
    <details className="tracks">
      <summary>Audio &amp; subtitles</summary>
      <select
        aria-label="Track filter"
        value={filter}
        onChange={(e) => {
          setFilter(e.target.value)
          setOffset(0)
        }}
      >
        <option value="">All copies</option>
        {Object.entries(label).map(([v, text]) => (
          <option key={v} value={v}>
            {text}
          </option>
        ))}
      </select>
      {data ? (
        <>
          <small>
            {fmt(data.total)} {data.total === 1 ? 'match' : 'matches'} · External files may be missing from
            reports.
          </small>
          {data.items.map((x, i) => (
            <div className="track-row" key={i}>
              <b>{[name(x.source), x.episode, x.quality].filter(Boolean).join(' · ')}</b>
              <small>{label[x.trackStatus]}</small>
              {x.scanned && (
                <>
                  <small>Audio · {tracks(x.audio)}</small>
                  <small>Subtitles · {tracks(x.subtitles)}</small>
                </>
              )}
            </div>
          ))}
          {data.total > 6 && (
            <div className="insight-inputs">
              <button className="link" disabled={!offset} onClick={() => setOffset(offset - 6)}>
                Previous
              </button>
              <button
                className="link"
                disabled={offset + 6 >= data.total}
                onClick={() => setOffset(offset + 6)}
              >
                Next
              </button>
            </div>
          )}
        </>
      ) : (
        <small>{error ? 'Tracks unavailable' : 'Loading…'}</small>
      )}
    </details>
  )
}
function Detail({ id, close, status, version }) {
  const { data: m, error } = useData('title?years=3&id=' + encodeURIComponent(id), version)
  const ref = useRef()
  useEffect(() => {
    const dialog = ref.current
    dialog.showModal()
    return () => dialog.close()
  }, [])
  const name = (id) => status.sources.find((x) => x.id === id)?.name || id
  return (
    <dialog
      ref={ref}
      onCancel={close}
      onClick={(e) => {
        if (e.target === ref.current) close()
      }}
    >
      <div className="detail">
        <button className="icon close" onClick={close} aria-label="Close">
          <X />
        </button>
        {m ? (
          <>
            <div className="detail-title">
              <Poster m={m} />
              <div>
                <h2>{m.title}</h2>
                <p>
                  {kind(m)} · {m.year || 'Year unknown'}
                </p>
                {m.productionCountries.length > 0 && (
                  <p>Production country · {m.productionCountries.join(', ')}</p>
                )}
              </div>
            </div>
            <h3>Last 3 years</h3>
            <div className="facts">
              {[
                [m.window.sessions, 'Plays'],
                [m.window.completed, 'Watched'],
                [m.window.viewers, 'Viewers'],
                [m.window.playedFlags, 'Played flags'],
              ].map(([n, k]) => (
                <div key={k}>
                  <b>{n}</b>
                  <small>{k}</small>
                </div>
              ))}
            </div>
            <p>
              {
                {
                  keep: 'Recent activity or requests support keeping this title.',
                  manual_review: 'No recent evidence. Review before removing.',
                  not_available: 'No current copy detected.',
                  insufficient_history: 'The available history is too limited for a removal decision.',
                }[m.review]
              }
            </p>
            {!!m.flags.length && <small>{m.flags.map((f) => f.replaceAll('_', ' ')).join(' · ')}</small>}
            {!!m.shortHistorySources?.length && (
              <small>
                Playback history starts later or is missing for {m.shortHistorySources.map(name).join(', ')}.
              </small>
            )}
            {m.type === 'show' && m.seasons.length > 0 && m.viewers.length > 0 && (
              <SeasonPanel key={m.id} m={m} version={version} />
            )}
            <h3>Library copies · {size(m.bytes)}</h3>
            {m.copies.map((x) => (
              <div className="line" key={x.source + x.uid}>
                <Platform row={x} status={status} />
                <span>
                  {[
                    x.quality || x.library || (x.available ? 'Available' : 'Tracked'),
                    x.bytes > 0 ? size(x.bytes) : '',
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              </div>
            ))}
            {!m.copies.length && <small>No current copies</small>}
            {m.bytes > 0 && <small>Manager totals can include shared files. Plays cover all copies.</small>}
            <TrackPanel key={'tracks' + m.id} m={m} name={name} version={version} />
            <h3>Playback method · last 3 years</h3>
            <div className="facts">
              {Object.entries(m.playbackSummary.modes).map(([key, value]) => (
                <div key={key}>
                  <b>{fmt(value)}</b>
                  <small>{key === 'unknown' ? 'Unknown' : method(key)}</small>
                </div>
              ))}
            </div>
            <h3>Requests · {m.requests.length}</h3>
            {m.requests.map((x) => (
              <div className="line" key={x.source + x.uid}>
                <div>
                  {x.user} {x.is4k ? '· 4K' : ''}
                  <small>
                    {date(x.at, true)} · {x.previous} prior
                  </small>
                  {x.nextRequestAt && (
                    <small>Before next request · {watch[x.watchedBeforeNextRequest]}</small>
                  )}
                  {x.opportunity && (
                    <small>
                      Library · {span(x.opportunity.librarySeconds)}
                      <br />
                      Viewer visibility · {span(x.opportunity.viewerSeconds)}
                      {x.opportunity.addedEstimate && (
                        <>
                          <br />
                          Added · {date(x.opportunity.addedEstimate, true)} (estimate)
                        </>
                      )}
                    </small>
                  )}
                </div>
                <span>{watch[x.watched]}</span>
              </div>
            ))}
            {!!m.requests.length && (
              <small>
                Observed intervals start at import and exclude gaps. For series, any episode in the requested
                seasons counts. A library entry alone does not prove access.
              </small>
            )}
            <h3>Recent plays</h3>
            {m.playsRecent.slice(0, 12).map((x) => (
              <div className="line" key={x.source + x.uid}>
                <div>
                  {x.user} {x.episode}
                  <small>
                    {date(x.at, true)} · {[...new Set(x.evidence.map((e) => name(e.source)))].join(' + ')}
                    <br />
                    {[
                      method(x.playback),
                      x.returnedAt ? 'Played again' : null,
                      x.selected?.audio && 'Audio ' + x.selected.audio,
                      x.selected?.subtitle && 'Subtitles ' + x.selected.subtitle,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </small>
                </div>
                <span>{playStatus(x)}</span>
              </div>
            ))}
            {m.stateCount > 0 && (
              <>
                <h3>Playback states · {m.stateCount}</h3>
                {m.states.slice(0, 10).map((x) => (
                  <div className="line" key={x.source + x.uid}>
                    <div>
                      {x.user} {x.episode}
                      <small>
                        {date(x.at, true)} · {name(x.source)}
                        {x.possibleBulkSync ? ' · Possible sync' : ''}
                      </small>
                    </div>
                    <span>
                      {x.completed ? 'Played' : 'Partial'} · {x.count}
                    </span>
                  </div>
                ))}
              </>
            )}
            <p>{m.caveat}</p>
            <p>
              Reel ID · <code>{m.id}</code>
            </p>
          </>
        ) : (
          <Empty text={error ? 'Unable to find title' : 'Loading…'} />
        )}
      </div>
    </dialog>
  )
}
function App() {
  const route = () => (Object.hasOwn(pages, location.hash.slice(1)) ? location.hash.slice(1) : 'overview')
  const [page, pageTo] = useState(route),
    [days, range] = useState(30),
    [viewerDays, rangeViewer] = useState(30),
    [viewer, selectViewer] = useState(''),
    [status, setStatus] = useState(null)
  const [version, bump] = useState(0),
    [menu, showMenu] = useState(false),
    [search, find] = useState(''),
    [detail, open] = useState(null),
    [error, setError] = useState(false)
  const input = useRef(),
    last = useRef('')
  const { data: o, error: overviewError } = useData(
    page === 'overview' ? 'overview?days=' + days : null,
    version,
  )
  const watchStatus = (s) => {
    const key = JSON.stringify([s.running, s.viewVersion, s.sources.map((i) => [i.success, i.error])])
    if (last.current !== key) bump((v) => v + 1)
    last.current = key
    setStatus(s)
    setError(false)
  }
  const sync = (full = false) =>
    get('sync' + (full ? '?full=1' : ''), { method: 'POST', headers: { 'X-Reel': 'sync' } })
      .then(watchStatus)
      .catch(() => setError(true))
  useEffect(() => {
    let live = true
    const poll = () =>
      get('status')
        .then((s) => {
          if (live) watchStatus(s)
        })
        .catch(() => {
          if (live) setError(true)
        })
    poll()
    const timer = setInterval(poll, status?.running ? 2500 : 30000)
    return () => {
      live = false
      clearInterval(timer)
    }
  }, [status?.running])
  useEffect(() => {
    const handle = () => {
      pageTo(route())
      selectViewer('')
      showMenu(false)
      window.scrollTo(0, 0)
    }
    const keys = (e) => {
      if (e.key === '/' && input.current && !e.target.closest('input,select,textarea')) {
        e.preventDefault()
        input.current?.focus()
      }
      if (e.key === 'Escape') {
        showMenu(false)
        find('')
      }
    }
    window.addEventListener('hashchange', handle)
    window.addEventListener('keydown', keys)
    return () => {
      window.removeEventListener('hashchange', handle)
      window.removeEventListener('keydown', keys)
    }
  }, [])
  function go(k) {
    find('')
    showMenu(false)
    location.hash = k
  }
  if (!status) return <Empty text={error ? 'Unable to reach Reel. Refresh to try again.' : 'Loading Reel…'} />
  const lastSync = Math.max(0, ...status.sources.map((s) => s.success || 0))
  const healthy =
    status.sources.every((s) => s.archived || (s.success && !s.error)) &&
    !status.monitors?.some((m) => m.error)
  const nav = Object.entries(pages).map(([k, [title, Icon]]) => (
    <button className={k === page ? 'selected' : ''} key={k} onClick={() => go(k)}>
      <Icon size={19} />
      {title}
    </button>
  ))
  const types = [...new Set(status.sources.filter((s) => !s.archived).map((s) => s.type))]
  const people = page === 'viewers'
  const browse = ['library', 'history', 'requests'].includes(page)
  return (
    <div className="shell">
      {menu && <button className="shade" onClick={() => showMenu(false)} aria-label="Hide menu" />}
      <aside className={menu ? 'show' : ''}>
        <button className="brand" onClick={() => go('overview')}>
          <img src="/reel.svg" alt="" />
          Reel{status.demo && <em>DEMO</em>}
        </button>
        <nav>
          {nav.slice(0, 5)}
          <hr />
          {nav.slice(5)}
        </nav>
        <div className="systems">
          <div className="eyebrow">Services</div>
          {types.map((type) => {
            const group = status.sources.filter((s) => s.type === type && !s.archived),
              good = group.every((x) => x.success && !x.error)
            return (
              <button key={type} onClick={() => go('sources')}>
                <Service type={type} />
                {group[0].name}
                {group.length > 1 && <small>×{group.length}</small>}
                <i className={'dot ' + (good ? 'ok' : '')} />
              </button>
            )
          })}
          {!types.length && <button onClick={() => go('settings')}>Set up a connection</button>}
        </div>
        <div className="syncstate">
          <div>
            <i className={'dot ' + (healthy && lastSync ? 'ok' : '')} />
            {status.running
              ? 'Syncing…'
              : !lastSync
                ? 'Setup needed'
                : healthy
                  ? 'All systems online'
                  : 'Check connections'}
          </div>
          <small>{lastSync ? 'Synced ' + ago(lastSync).toLowerCase() : 'Reel v' + status.version}</small>
        </div>
      </aside>
      <main>
        <div className="wrap">
          <header>
            <button className="icon mobile" onClick={() => showMenu(true)} aria-label="Menu">
              <Menu />
            </button>
            <h1>{pages[page][0]}</h1>
            {(page === 'overview' || browse || (people && !viewer)) && (
              <label className="search">
                <Search size={17} />
                <input
                  ref={input}
                  value={search}
                  placeholder={people ? 'Search viewers…' : 'Search titles…'}
                  onChange={(e) => {
                    find(e.target.value)
                    if (page === 'overview' && e.target.value) location.hash = 'library'
                  }}
                />
                {search ? (
                  <button aria-label="Clear search" onClick={() => find('')}>
                    <X size={15} />
                  </button>
                ) : (
                  <kbd>/</kbd>
                )}
              </label>
            )}
            {(page === 'overview' || people) && (
              <label className="range">
                <CalendarDays size={16} />
                <select
                  aria-label="Date range"
                  value={people ? viewerDays : days}
                  onChange={(e) => (people ? rangeViewer : range)(Number(e.target.value))}
                >
                  {people && <option value={0}>All time</option>}
                  {[7, 30, 90, 365, 1095].map((d) => (
                    <option value={d} key={d}>
                      Last {d === 1095 ? '3 years' : d + ' days'}
                    </option>
                  ))}
                </select>
                <ChevronDown size={15} />
              </label>
            )}
            <button
              className="icon sync"
              aria-label="Sync now"
              title="Sync now"
              onClick={() => sync()}
              disabled={status.running}
            >
              <RefreshCw className={status.running ? 'spin' : ''} size={17} />
            </button>
          </header>
          {(error || status.sources.some((s) => s.error) || status.monitors?.some((m) => m.error)) && (
            <button className="warning" onClick={() => go('sources')}>
              <TriangleAlert size={16} />
              {error
                ? 'Reel is unreachable. Check your connection.'
                : 'A service check or import failed. View connections.'}
            </button>
          )}
          {page === 'overview' &&
            (!status.sources.length ? (
              <article className="card block welcome">
                <h2>Connect your media services</h2>
                <p>
                  Add your server URLs and API keys in Settings. Test each connection and save to start
                  importing.
                </p>
                <button className="link" onClick={() => go('settings')}>
                  Open settings <ArrowRight size={16} />
                </button>
              </article>
            ) : o ? (
              <Overview {...{ o, open, go, status, version }} />
            ) : (
              <Empty text={overviewError ? 'Overview unavailable' : 'Loading overview…'} />
            ))}
          {people && (
            <Viewers {...{ search, version, status, open, viewer, selectViewer }} days={viewerDays} />
          )}
          {browse && <Browse key={page} {...{ page, search, version, status, open }} />}
          {page === 'sources' && <Connections {...{ status, sync, version, go }} />}
          {page === 'agent' && <Agent status={status} />}
          {page === 'settings' && (
            <Settings
              {...{ status, Service }}
              refresh={() =>
                get('status')
                  .then(watchStatus)
                  .catch(() => setError(true))
              }
            />
          )}
        </div>
      </main>
      {detail && <Detail id={detail} close={() => open(null)} {...{ status, version }} />}
    </div>
  )
}
createRoot(document.querySelector('#root')).render(<App />)
