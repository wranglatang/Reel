import { createServer } from 'node:http'
import { timingSafeEqual } from 'node:crypto'
import { readFile, stat } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { join, resolve, extname } from 'node:path'
import { fileConfig, runtimeConfig, storage } from './storage.js'
import { sync } from './sync.js'
import { headers } from './connectors.js'
import { reconcile } from './reconcile.js'
import { query } from './views.js'
import { sample } from './demo.js'
import { settings } from './settings.js'
import { monitor } from './monitor.js'
import { agentHandler, toolCatalog } from './mcp.js'
import { coverage } from './insights.js'
import { version as release } from './version.js'

process.umask(0o077)
const demo = process.argv.includes('--demo')
const dir = process.argv.find((x) => x.startsWith('--data='))?.slice(7) || 'data'
const initial = demo ? JSON.parse(readFileSync('config.example.json')) : fileConfig(dir)
let c = demo ? initial : runtimeConfig(initial)
if (demo) {
  c.services = c.services.filter((x) =>
    ['plex', 'tautulli', 'seerr', 'radarr', 'sonarr', 'jellyfin'].includes(x.id),
  )
  c.port = 8797
  c.agentToken = 'demo'
}
const db = storage(demo ? ':memory:' : join(dir, 'reel.sqlite'))
if (demo) sample(c, db)
const build = (cfg = c) => reconcile(db.read(cfg.services.map((s) => s.id)), cfg)
let data = build(),
  active = [],
  running = false
let timer,
  version = 0
const live = monitor(db, () => {
  data = build()
  version++
})
function schedule() {
  clearInterval(timer)
  timer = setInterval(() => void refresh(), c.syncMinutes * 60000).unref()
  live.restart(c)
}
const admin = demo
  ? null
  : settings(dir, initial, (next) => {
      if (running)
        throw Object.assign(
          Error('An import is running. Your edits are here. Save again when it finishes.'),
          { status: 409 },
        )
      const result = build(next)
      const changed = next.services.filter((s) => {
        const old = c.services.find((x) => x.id === s.id)
        return (
          !s.archived &&
          (!old ||
            ['url', 'apiKey', 'history', 'activity', 'details', 'plex', 'archived'].some((k) =>
              k === 'archived' ? !!old[k] !== !!s[k] : old[k] !== s[k],
            ))
        )
      })
      return () => {
        c = next
        data = result
        version++
        schedule()
        if (changed.length) void refresh(true, changed)
      }
    })
async function refresh(full = false, services = c.services) {
  if (running) return
  running = true
  try {
    if (demo) sample(c, db)
    else await sync({ ...c, services }, db, full, (ids) => (active = ids))
    data = build()
    version++
  } catch {
    console.error('Unable to rebuild the history view')
  } finally {
    running = false
    active = []
  }
}
function status(period) {
  return {
    demo,
    running,
    active,
    syncMinutes: c.syncMinutes,
    agentEnabled: !!c.agentToken,
    version: release,
    viewVersion: version,
    pollSeconds: c.pollSeconds,
    monitors: live.snapshot().map(({ current, ...health }) => ({ ...health, streams: current.length })),
    audit: data.audit,
    plays: data.plays.length,
    records: data.records.length,
    sources: c.services.map(({ id, type, name, archived, history, activity }) => {
      const { success, full, error, stats } = db.status(id)
      return {
        id,
        type,
        name,
        archived: !!archived,
        historyEnabled:
          type === 'plex'
            ? history !== false
            : type === 'jellyfin'
              ? activity !== false
              : type === 'tautulli',
        coverage: coverage(db.checks(id), Date.now(), period?.since, period?.until),
        success,
        full,
        error: archived ? null : error,
        counts: JSON.parse(stats || '{}'),
        ...data.stats[id],
      }
    }),
  }
}
function same(a, b) {
  const x = Buffer.from(a || ''),
    y = Buffer.from(b)
  return x.length === y.length && timingSafeEqual(x, y)
}
const dist = resolve('dist')
const contentTypes = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css',
  '.js': 'text/javascript',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
}
async function poster(id, res) {
  const x = data.mediaById.get(id)?.poster,
    s = data.services.get(x?.source)
  let path
  if (s?.type === 'plex' && /^\/library\/metadata\/\d+\/thumb(?:\/\d+)?$/.test(x.art))
    path = '/photo/:/transcode?width=160&height=240&minSize=1&url=' + encodeURIComponent(x.art)
  if (['jellyfin', 'emby'].includes(s?.type) && /^[\da-f-]+$/i.test(x.art))
    path = '/Items/' + x.art + '/Images/Primary?maxWidth=160&quality=85'
  if (!path || demo) {
    res.writeHead(404).end()
    return
  }
  const response = await fetch(s.url + path, {
    headers: headers(s),
    signal: AbortSignal.timeout(10000),
    redirect: 'error',
  })
  const type = response.headers.get('content-type')?.split(';')[0]
  if (!response.ok || !['image/png', 'image/jpeg', 'image/webp'].includes(type)) {
    await response.body?.cancel()
    res.writeHead(404).end()
    return
  }
  const bytes = Buffer.from(await response.arrayBuffer())
  res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'private, max-age=21600' }).end(bytes)
}
const mcp = agentHandler(() => ({ data, config: c, status: status(), health: status }))
async function handle(req, res, mcpOnly = false) {
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('Referrer-Policy', 'no-referrer')
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'; style-src 'self' 'unsafe-inline'; form-action 'none'",
  )
  const json = (code, obj) =>
    res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify(obj))
  try {
    const { pathname, searchParams } = new URL(req.url, 'http://localhost')
    // Restrict the listener before routing, regardless of the Host header.
    if (mcpOnly && pathname !== '/mcp') return json(404, { error: 'Not found' })
    if (pathname === '/health') return json(200, { ok: true })
    if (c.allowedHosts?.length && !c.allowedHosts.includes(req.headers.host?.split(':')[0]))
      return json(403, { error: 'Invalid host' })
    const isMcp = pathname === '/mcp'
    const agent = isMcp || pathname.startsWith('/api/v1/')
    if (agent) {
      if (
        isMcp &&
        req.headers.origin !== undefined &&
        !['http://' + req.headers.host, 'https://' + req.headers.host].includes(req.headers.origin)
      )
        return json(403, { error: 'Invalid origin' })
      if (!c.agentToken || !same(req.headers.authorization, 'Bearer ' + c.agentToken)) {
        res.setHeader('WWW-Authenticate', 'Bearer realm="Reel"')
        return json(401, { error: 'Bearer token required' })
      }
      if (isMcp) {
        if (req.method !== 'POST') {
          res.setHeader('Allow', 'POST')
          return json(405, { error: 'Use Streamable HTTP POST' })
        }
        return await mcp(req, res)
      }
    } else if (
      c.dashboardPassword &&
      !same(
        req.headers.authorization,
        'Basic ' + Buffer.from('reel:' + c.dashboardPassword).toString('base64'),
      )
    ) {
      res.setHeader('WWW-Authenticate', 'Basic realm="Reel", charset="UTF-8"')
      return json(401, { error: 'Dashboard login required' })
    }
    if (pathname === '/ui/settings' || pathname.startsWith('/ui/settings/')) {
      if (!admin) return json(403, { error: 'Settings are unavailable in the sample library.' })
      return await admin(pathname, req, res, json)
    }
    if (
      pathname === '/ui/sync' &&
      req.method === 'POST' &&
      req.headers['x-reel'] === 'sync' &&
      (!req.headers.origin || new URL(req.headers.origin).host === req.headers.host)
    ) {
      if (!running) void refresh(searchParams.get('full') === '1')
      return json(202, status())
    }
    if (req.method !== 'GET') return json(405, { error: 'Read only' })
    if (pathname === '/ui/agent-tools') return json(200, toolCatalog)
    if (pathname === '/api/v1/now' || pathname === '/ui/now') {
      const monitors = live.snapshot()
      return json(200, {
        pollSeconds: c.pollSeconds,
        monitors: status().monitors,
        items: monitors.flatMap((s) => s.current),
      })
    }
    if (pathname === '/ui/poster') return await poster(searchParams.get('id'), res)
    if (pathname === '/ui/records') return json(403, { error: 'Use the agent API' })
    if (agent || pathname.startsWith('/ui/')) {
      const table = !agent && searchParams.get('layout') === 'table'
      const out = query(pathname.slice(agent ? 8 : 4), searchParams, data, c, status(), Date.now(), table)
      if (out === null) return json(404, { error: 'Not found' })
      return json(200, out)
    }
    const file = pathname === '/' ? '/index.html' : pathname
    const type = contentTypes[extname(file)]
    if (!/^\/(?:assets\/)?[a-zA-Z0-9._-]+$/.test(file) || !type) return json(404, { error: 'Not found' })
    const body = await readFile(join(dist, file))
    res.writeHead(200, { 'Content-Type': type }).end(body)
  } catch (e) {
    if (!res.headersSent) return json(e.code === 'ENOENT' ? 404 : 500, { error: 'Request failed' })
    res.end()
  }
}
function due() {
  return c.services.some(
    (s) => !s.archived && Date.now() - (db.status(s.id).success || 0) >= c.syncMinutes * 60000,
  )
}
await stat(join(dist, 'index.html'))
const bind = demo || !process.argv.includes('--container') ? '127.0.0.1' : '0.0.0.0'
const server = createServer(handle)
const listeners = [server]
if (!demo && c.mcpPort != null) {
  const mcpServer = createServer((req, res) => handle(req, res, true))
  mcpServer.listen(c.mcpPort, bind)
  listeners.push(mcpServer)
}
server.listen(c.port, bind, () => {
  console.log('Reel listening on port ' + c.port + (demo ? ' (demo)' : ''))
  if (!demo && due()) void refresh()
})
if (!demo) schedule()
async function shutdown() {
  await Promise.all(listeners.map((listener) => new Promise((done) => listener.close(done))))
  db.close()
  process.exit()
}
for (const sig of ['SIGTERM', 'SIGINT']) process.once(sig, shutdown)
