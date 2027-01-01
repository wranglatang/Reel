import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { storage } from '../server/storage.js'
import { DAY } from '../server/sync.js'

const token = 'fixture-agent-token-1234567890'
const title = { type: 'movie', title: 'Solstice', year: 2025, external: { tmdb: '1' } }
const now = Date.now()
const viewer = 'Ada'
const user = 'Plex user'
const services = ['plex', 'jellyfin', 'seerr', 'tautulli'].map((id) => ({
  id,
  name: id,
  type: id,
  apiKey: 'private-connector-secret',
  url: 'http://127.0.0.1:1',
  monitor: false,
  ...(id === 'tautulli' ? { plex: 'plex' } : {}),
}))
function seed(dir, port, mcpPort) {
  const cfg = {
    port,
    mcpPort,
    allowedHosts: ['127.0.0.1'],
    homeCountry: 'AU',
    syncMinutes: 60,
    services,
    agentToken: token,
    aliases: { 'plex:plex user': viewer, 'tautulli:plex user': viewer, 'seerr:requester': viewer },
  }
  writeFileSync(join(dir, 'config.json'), JSON.stringify(cfg))
  const db = storage(join(dir, 'reel.sqlite'))
  const play = {
    ...title,
    user,
    account: '1',
    engine: 'plex',
    item: '11',
    kind: 'play',
    at: now - 3000,
    uid: 'a',
    completed: true,
  }
  const request = {
    ...title,
    user: 'Requester',
    kind: 'request',
    countries: ['GB'],
    available: true,
    status: 'Approved',
  }
  db.commit(
    'plex',
    [
      { ...title, kind: 'copy', available: true, uid: '11', added: now - 1600 * DAY },
      { ...play, method: 'plex' },
      { ...play, method: 'plex', at: now - 2000 * DAY, uid: 'old' },
    ],
    now,
    true,
  )
  db.commit('tautulli', [{ ...play, method: 'tautulli', end: now - 2000, seconds: 64 }], now, true)
  db.commit(
    'jellyfin',
    [
      { ...title, kind: 'copy', available: true, uid: '11', added: now - 1600 * DAY },
      { kind: 'start', user: 'Other', uid: '1', at: now - 4000, item: 'missing', label: 'Unmatched' },
      { kind: 'state', uid: 'flag', at: now - 1700 * DAY, completed: true, user: 'Other', ...title },
    ],
    now,
    true,
  )
  db.commit(
    'seerr',
    [
      { ...request, at: now - 12000, uid: 'r1' },
      { ...request, at: now - 8000, uid: 'r2' },
      { ...request, at: now - 7000, uid: 'r3', user: 'Pat' },
    ],
    now,
    true,
  )
  db.close()
}

async function application(t, separateMcp = false) {
  const dir = mkdtempSync(join(tmpdir(), 'reel-agent-'))
  const sockets = separateMcp ? [createServer(), createServer()] : [createServer()]
  for (const sock of sockets) {
    sock.listen(0, '127.0.0.1')
    await once(sock, 'listening')
  }
  const [port, mcpPort] = sockets.map((sock) => sock.address().port)
  await Promise.all(sockets.map((sock) => new Promise((done) => sock.close(done))))
  seed(dir, port, mcpPort)
  mkdirSync(join(dir, 'dist'))
  writeFileSync(join(dir, 'dist/index.html'), 'demo')
  const child = spawn(process.execPath, [resolve('server/main.js'), '--data=' + dir], {
    cwd: dir,
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) {
      const exit = once(child, 'exit')
      child.kill()
      await exit
    }
    rmSync(dir, { recursive: true, force: true })
  })
  await Promise.race([
    once(child.stdout, 'data'),
    once(child, 'exit').then(() => {
      throw Error('Reel stopped before startup')
    }),
  ])
  const base = 'http://127.0.0.1:' + port
  return { dir, base, mcpBase: 'http://127.0.0.1:' + (mcpPort ?? port) }
}
const headers = { Authorization: 'Bearer ' + token }
const jsonHeaders = {
  ...headers,
  'Content-Type': 'application/json',
  Accept: 'application/json, text/event-stream',
}
test('the optional MCP port serves authenticated tools only', { timeout: 20000 }, async (t) => {
  const { base, mcpBase } = await application(t, true)
  assert.notEqual(base, mcpBase)
  assert.equal((await fetch(base + '/')).status, 200)
  for (const path of ['/', '/ui/settings', '/ui/status', '/api/v1/status', '/health']) {
    assert.equal((await fetch(mcpBase + path, { headers })).status, 404)
  }
  assert.equal(
    (await fetch(mcpBase + '/ui/sync', { method: 'POST', headers: { 'X-Reel': 'sync' } })).status,
    404,
  )
  const url = new URL(mcpBase + '/mcp')
  assert.equal((await fetch(url, { method: 'POST' })).status, 401)
  assert.equal((await fetch(url, { headers })).status, 405)
  assert.equal((await fetch(url, { method: 'POST', headers: { ...headers, Origin: base } })).status, 403)
  const client = new Client({ name: 'reel-mcp-only', version: '1' })
  await client.connect(new StreamableHTTPClientTransport(url, { requestInit: { headers } }))
  t.after(() => client.close())
  assert.equal((await client.listTools()).tools.length, 13)
  const result = await client.callTool({ name: 'get_source_health', arguments: {} })
  assert.equal(result.structuredContent.plays, 2)
})
test(
  'MCP and REST expose the same reconciled evidence through the running HTTP app',
  { timeout: 20000 },
  async (t) => {
    const { base, dir } = await application(t)
    const url = new URL(base + '/mcp')
    const client = new Client({ name: 'reel-checks', version: '1' })
    await client.connect(new StreamableHTTPClientTransport(url, { requestInit: { headers } }))
    t.after(() => client.close())
    const rest = async (path) => (await fetch(base + '/api/v1/' + path, { headers })).json()
    async function call(name, args = {}) {
      const r = await client.callTool({ name, arguments: args })
      assert.ok(!r.isError, r.content[0].text)
      assert.deepEqual(JSON.parse(r.content[0].text), r.structuredContent)
      for (const sensitive of ['private-connector-secret', token, services[0].url, '"account"'])
        assert.ok(!JSON.stringify(r).includes(sensitive))
      return r.structuredContent
    }
    await t.test('insight tools share REST totals without exposing a source URL or credentials', async () => {
      assert.equal((await call('get_playback_summary')).sessions, 2)
      assert.equal((await call('get_storage_review')).total, 0)
      assert.equal((await call('get_media_tracks')).items[0].trackStatus, 'unscanned')
      const r = await call('get_availability_history', { id: 'movie:tmdb:1', user: 'Ada' })
      assert.equal(r.viewerSeconds, null)
      assert.equal(r.librarySeconds, 0)
      const invalid = await client.callTool({
        name: 'get_season_progress',
        arguments: { id: 'movie:tmdb:1', user: 'Ada', season: 1 },
      })
      assert.equal(invalid.isError, true)
    })
    await t.test('only read-only tools and matching dashboard descriptions', async () => {
      const { tools } = await client.listTools()
      assert.equal(tools.length, 13)
      const required = (name) => tools.find((t) => t.name === name).inputSchema.required
      assert.deepEqual(required('get_season_progress').sort(), ['id', 'season', 'user'])
      assert.deepEqual(required('get_availability_history'), ['id'])
      assert.ok(
        tools.every(
          (t) => t.annotations.readOnlyHint && !t.annotations.destructiveHint && !t.annotations.openWorldHint,
        ),
      )
      const catalog = await (await fetch(base + '/ui/agent-tools')).json()
      assert.deepEqual(
        tools.map(({ name, description }) => ({ name, description })).sort(order),
        catalog.sort(order),
      )
      function order(a, b) {
        return a.name.localeCompare(b.name)
      }
    })
    await t.test(
      'a title resolves by name or provider ID and includes coverage limits by server',
      async () => {
        const match = await call('search_media', { q: 'solstice', type: 'movie' })
        const { id } = match.items[0]
        assert.equal((await call('search_media', { q: '1' })).items[0].id, id)
        const review = await call('evaluate_media_retention', { id })
        const expected = await rest('title?id=' + id)
        for (const result of [expected, review]) {
          assert.deepEqual(result.productionCountries, ['GB'])
          for (const key of ['homeCountry', 'foreignProduction', 'requesterLocation'])
            assert.ok(!Object.hasOwn(result, key))
        }
        assert.equal(review.window.sessions, 1)
        assert.equal(review.window.completed, expected.window.completed)
        assert.equal(review.review, 'keep')
        assert.equal(review.unresolvedStartsAcrossLibrary, 1)
        assert.deepEqual(review.shortHistorySources, ['jellyfin'])
        assert.equal(review.recentRequests, 3)
        assert.equal(review.window.secondsRecorded, 64)
        assert.ok(review.flags.includes('short_history'))
      },
    )
    await t.test(
      'aliases and repeated requests distinguish a subsequent watch from the first interval',
      async () => {
        const { items } = await call('get_request_history', { user: 'aDA', id: 'movie:tmdb:1' })
        assert.equal(items.length, 2)
        assert.equal(items[0].previous, 1)
        assert.equal(items[1].watchedBeforeNextRequest, 'no_evidence')
        assert.equal(items[1].watched, 'completed')
        const missing = await call('get_unwatched_requests')
        assert.equal(missing.total, 1)
        assert.equal(missing.items[0].user, 'Pat')
        assert.equal((await call('get_unwatched_requests', { availableOnly: true })).total, 1)
        assert.equal((await call('get_request_history', { filter: 'repeat' })).total, 1)
      },
    )
    await t.test('viewer totals use deduplicated plays and include people who only requested', async () => {
      const viewers = await call('get_viewer_summary', { years: 3 })
      assert.equal(viewers.total, 2)
      const ada = viewers.items.find((v) => v.user === viewer)
      assert.deepEqual(ada, (await rest('viewers?user=ada&years=3')).items[0])
      assert.equal(ada.sessions, 1)
      assert.equal(ada.titles, 1)
      assert.equal(ada.timed, 1)
      assert.equal(ada.completed, 1)
      assert.equal(ada.repeats, 1)
      assert.equal(ada.requests, 2)
      assert.equal(viewers.items.find((v) => v.user === 'Pat').sessions, 0)
      const found = await call('get_viewer_history', { user: viewer, years: 3, filter: 'completed' })
      assert.equal(found.total, 1)
      assert.equal(found.items[0].evidence.length, 2)
      assert.equal(
        (await call('get_viewer_history', { user: viewer, limit: 1, offset: 1 })).items[0].at,
        now - 2000 * DAY,
      )
      assert.equal(
        (await call('get_viewer_summary', { since: now - 3000, until: now - 3000 })).items[0].sessions,
        1,
      )
      assert.equal((await call('get_viewer_summary', { q: 'da' })).total, 1)
    })
    await t.test('coverage excludes imported state dates and includes unresolved evidence', async () => {
      const health = await call('get_source_health')
      assert.equal(health.sources.find((s) => s.type === 'jellyfin').firstPlayback, now - 4000)
      assert.equal(health.plays, (await rest('history')).total)
      const missing = await call('get_unresolved_plays')
      assert.equal(missing.total, 1)
      assert.equal(missing.items[0].count, 1)
    })
    await t.test('invalid filters, unknown IDs and oversized pages produce tool errors', async () => {
      for (const args of [
        { limit: 26 },
        { since: 3, until: 1 },
        { years: 1, since: 2000 },
        { user: '' },
        { unrecognised: true },
      ]) {
        assert.equal((await client.callTool({ name: 'get_viewer_summary', arguments: args })).isError, true)
      }
      assert.equal(
        (await client.callTool({ name: 'evaluate_media_retention', arguments: { id: 'unknown' } })).isError,
        true,
      )
    })
    await t.test('legacy clients can initialize and call tools without a persistent session', async () => {
      const post = async (method, params) => {
        const r = await fetch(url, {
          method: 'POST',
          headers: jsonHeaders,
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
        })
        assert.equal(r.status, 200)
        const body = await r.text()
        return JSON.parse(body.startsWith('event:') ? body.split('data: ')[1].split('\n')[0] : body).result
      }
      const init = await post('initialize', {
        protocolVersion: '2025-11-25',
        clientInfo: { name: 'test', version: '1' },
        capabilities: {},
      })
      assert.equal(init.serverInfo.name, 'reel')
      assert.equal(
        (await post('tools/call', { name: 'get_source_health', arguments: {} })).structuredContent.plays,
        2,
      )
    })
    await t.test('private access, same-origin policy and bounded HTTP requests', async () => {
      assert.equal((await fetch(url, { method: 'POST' })).status, 401)
      assert.equal((await fetch(url, { headers })).status, 405)
      assert.equal(
        (await fetch(url, { method: 'POST', headers: { ...jsonHeaders, Origin: 'https://example.invalid' } }))
          .status,
        403,
      )
      assert.equal(
        (await fetch(url, { method: 'POST', headers: jsonHeaders, body: ' '.repeat(66000) })).status,
        413,
      )
      assert.equal((await fetch(base + '/api/v1/status', { method: 'POST', headers })).status, 405)
    })
    await t.test('settings can rotate or disable the shared token without restarting', async () => {
      let cookie = ''
      const settings = async (path, body) => {
        const r = await fetch(base + '/ui/settings/' + path, {
          method: 'POST',
          headers: { Origin: base, 'X-Reel': 'settings', 'Content-Type': 'application/json', Cookie: cookie },
          body: JSON.stringify(body),
        })
        assert.equal(r.status, 200)
        cookie = r.headers.get('set-cookie')?.split(';')[0] || cookie
        return r.json()
      }
      const { form } = await settings('login', {
        code: readFileSync(join(dir, 'admin-setup.txt'), 'utf8').trim(),
        password: 'A local test password',
      })
      const rotated = await settings('save', { ...form, tokenAction: 'rotate' })
      for (const [secret, expected] of [
        [token, 401],
        [rotated.newToken, 405],
      ]) {
        assert.equal((await fetch(url, { headers: { Authorization: 'Bearer ' + secret } })).status, expected)
      }
      await settings('save', { ...rotated.form, tokenAction: 'disable' })
      for (const path of [url, base + '/api/v1/status']) {
        assert.equal(
          (await fetch(path, { headers: { Authorization: 'Bearer ' + rotated.newToken } })).status,
          401,
        )
      }
    })
  },
)
