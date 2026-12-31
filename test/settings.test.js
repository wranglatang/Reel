import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtempSync, readFileSync, existsSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileConfig, runtimeConfig, storage } from '../server/storage.js'
import { settings, mergeConfig, redacted } from '../server/settings.js'
import { sync } from '../server/sync.js'
import { reconcile } from '../server/reconcile.js'

const example = {
  port: 8796,
  syncMinutes: 60,
  agentToken: 'old-bearer-abcdefghijklmnopqrstuvwxyz',
  allowedHosts: ['localhost'],
  services: [
    { id: 'plex', type: 'plex', name: 'Plex', url: 'http://plex:32400', apiKey: 'original' },
    {
      id: 'tt',
      type: 'tautulli',
      name: 'Stats',
      plex: 'plex',
      url: 'http://stats:8181',
      apiKey: 'secret-key',
      enabled: false,
    },
  ],
}

test('editing preserves stored keys and hidden host bindings, and never returns their values', () => {
  const original = { ...example, mcpPort: 8797 }
  const form = redacted(original, 'revision')
  assert.ok(!Object.hasOwn(form, 'mcpPort'))
  const data = JSON.stringify(form)
  for (const sensitive of ['original', 'secret-key', 'old-bearer', 'localhost'])
    assert.equal(data.includes(sensitive), false)
  form.services[0].name = 'Movies'
  const { next, config } = mergeConfig(original, { ...form, mcpPort: 7777 })
  assert.equal(config.mcpPort, 8797)
  assert.equal(next.services[0].apiKey, 'original')
  assert.equal(config.services.length, 1)
  assert.equal(next.services[1].apiKey, 'secret-key')
  assert.deepEqual(next.allowedHosts, ['localhost'])
})
test('the MCP port is optional and must be distinct from the dashboard port', () => {
  assert.equal(runtimeConfig(example).mcpPort, undefined)
  for (const mcpPort of [0, 1023, 65536, 8796, '8797', 8797.5])
    assert.throws(() => runtimeConfig({ ...example, mcpPort }), /mcpPort/)
})
test('legacy home country is ignored and removed when saving settings', () => {
  const old = { ...example, homeCountry: 'obsolete' }
  const form = redacted(old, 'revision')
  assert.ok(!Object.hasOwn(form, 'homeCountry'))
  assert.ok(!Object.hasOwn(runtimeConfig(old), 'homeCountry'))
  const { next } = mergeConfig(old, { ...form, homeCountry: 'GB' })
  assert.deepEqual(next, mergeConfig(example, form).next)
  assert.ok(!Object.hasOwn(next, 'homeCountry'))
})
test('changing destination requires a fresh credential. Duplicate IDs and invalid intervals are rejected', () => {
  const form = redacted(example, 'revision')
  form.services[0].url = 'http://new-plex:32400'
  assert.throws(() => mergeConfig(example, form), /Re-enter/)
  form.services[0].apiKey = 'replacement'
  assert.equal(mergeConfig(example, form).next.services[0].apiKey, 'replacement')
  assert.throws(() => mergeConfig(example, { ...form, services: [] }), /Keep existing/)
  assert.throws(() => mergeConfig(example, { ...form, pollSeconds: 1 }), /polling interval/)
  assert.throws(
    () => mergeConfig(example, { ...form, services: [...form.services, form.services[1]] }),
    /duplicate/,
  )
})
test('history-only Tautulli stays in the view and no import is attempted', async () => {
  const form = redacted(example, 'revision')
  form.services[0].enabled = false
  Object.assign(form.services[1], { enabled: true, archived: true, clearKey: true })
  const { config } = mergeConfig(example, form)
  const db = storage(':memory:')
  db.commit(
    'tt',
    [{ kind: 'play', method: 'tautulli', uid: '1', type: 'movie', title: 'Archive', at: 10, user: 'Alex' }],
    100,
    true,
  )
  await sync(config, db, true, () => assert.fail('No active source'))
  assert.equal(db.status('tt').success, 100)
  assert.equal(reconcile(db.read(config.services.map((s) => s.id)), config).plays.length, 1)
  assert.equal(config.services[0].apiKey, '')
  db.close()
})

test('settings require one-time setup, accepted origin and session. Changes survive restart and protect concurrent edits', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'reel-admin-'))
  const file = join(dir, 'config.json')
  writeFileSync(file, JSON.stringify(example))
  let active
  const handle = settings(dir, fileConfig(dir), (c) => () => {
    active = c
  })
  const server = createServer((req, res) =>
    handle(req.url, req, res, (code, body) =>
      res.writeHead(code, { 'Content-Type': 'application/json' }).end(JSON.stringify(body)),
    ),
  )
  t.after(() => {
    server.close()
    rmSync(dir, { recursive: true, force: true })
  })
  await new Promise((done) => server.listen(0, '127.0.0.1', done))
  const base = 'http://127.0.0.1:' + server.address().port
  let cookie = ''
  const send = async (path, body, origin = base) => {
    const response = await fetch(base + '/ui/settings' + path, {
      method: body ? 'POST' : 'GET',
      headers: {
        'Content-Type': 'application/json',
        Origin: origin,
        'X-Reel': 'settings',
        Cookie: cookie,
        Authorization: 'Bearer ' + example.agentToken,
      },
      body: JSON.stringify(body),
    })
    const setCookie = response.headers.get('set-cookie')
    cookie = setCookie?.split(';')[0] || cookie
    return { status: response.status, result: await response.json(), setCookie }
  }
  const code = readFileSync(join(dir, 'admin-setup.txt'), 'utf8').trim()
  const password = 'Sample long secret'
  assert.deepEqual((await send('')).result, { setup: true })
  assert.equal((await send('/save', {})).status, 401)
  assert.equal((await send('/login', { code, password }, 'http://other')).status, 403)
  assert.equal((await send('/login', { code: 'incorrect', password })).status, 401)
  const login = await send('/login', { code, password })
  const { form } = login.result
  assert.match(login.setCookie, /^reel_admin=[a-f0-9]{64}; Path=\/ui\/settings; HttpOnly; SameSite=Strict$/)
  const firstSession = cookie
  assert.ok(form.revision)
  assert.equal(existsSync(join(dir, 'admin-setup.txt')), false)
  assert.equal(readFileSync(join(dir, 'admin.json'), 'utf8').includes(password), false)
  const edited = { ...form, syncMinutes: 80 }
  const changed = await send('/save', edited)
  assert.equal(changed.status, 200)
  assert.equal(active.syncMinutes, 80)
  assert.equal(fileConfig(dir).syncMinutes, 80)
  assert.equal(statSync(file).mode & 0o777, 0o600)
  assert.equal(JSON.parse(readFileSync(join(dir, 'config.previous.json'))).syncMinutes, 60)
  assert.equal((await send('/save', form)).status, 409)
  const test = {
    revision: changed.result.form.revision,
    service: { ...form.services[0], url: 'http://changed' },
  }
  assert.equal((await send('/test', test)).status, 400)
  writeFileSync(file, JSON.stringify({ ...example, syncMinutes: 120 }))
  assert.equal((await send('/save', changed.result.form)).status, 409)
  const logout = await send('/logout', {})
  assert.equal(logout.status, 200)
  assert.match(logout.setCookie, /Max-Age=0/)
  cookie = firstSession
  assert.deepEqual((await send('')).result, { setup: false })
  assert.equal((await send('/login', { code, password: 'not correct' })).status, 401)
  const nextLogin = await send('/login', { password }, base.replace('http:', 'https:'))
  assert.ok(nextLogin.result.form)
  assert.match(nextLogin.setCookie, /; Secure$/)
  assert.notEqual(cookie, firstSession)
})
