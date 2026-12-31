import { createHash, randomBytes, timingSafeEqual, scryptSync } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync, renameSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { runtimeConfig } from './storage.js'
import { client, ServiceError } from './connectors.js'

const secret = () => randomBytes(32).toString('hex')
const sessionKey = (id) => createHash('sha256').update(id).digest('hex')
function check(condition, message, status = 400) {
  if (!condition) throw Object.assign(new Error(message), { status })
}
function replace(path, content) {
  const temp = path + '.' + secret() + '.tmp'
  try {
    writeFileSync(temp, content, { mode: 0o600, flag: 'wx', flush: true })
    renameSync(temp, path)
  } finally {
    if (existsSync(temp)) unlinkSync(temp)
  }
}
const encode = (obj) => JSON.stringify(obj, null, 2) + '\n'
const flags = ['history', 'activity', 'details', 'monitor']
const text = (value, max) =>
  typeof value === 'string' && value.trim().length > 0 && value.length <= max && !/[\x00-\x1f]/.test(value)
const clean = (url) => (url || '').trim().replace(/\/+$/, '')
function validateMap(dict) {
  check(
    dict &&
      typeof dict === 'object' &&
      !Array.isArray(dict) &&
      Object.entries(dict).every(([k, v]) => text(k, 256) && text(v, 256)),
    'Every mapping needs two values.',
  )
  return dict
}
export function redacted(c, revision) {
  return {
    revision,
    syncMinutes: c.syncMinutes,
    pollSeconds: c.pollSeconds ?? 20,
    aliases: c.aliases || {},
    itemMatches: c.itemMatches || {},
    passwordSet: !!c.dashboardPassword,
    agentEnabled: !!c.agentToken,
    services: c.services.map((s) => ({
      id: s.id,
      name: s.name,
      type: s.type,
      url: s.url || '',
      hasKey: !!s.apiKey,
      enabled: s.enabled !== false,
      archived: !!s.archived,
      plex: s.plex,
      ...Object.fromEntries(flags.filter((k) => typeof s[k] === 'boolean').map((k) => [k, s[k]])),
    })),
  }
}

function service(old, input) {
  check(
    input && text(input.id, 64) && /^[a-z][a-z0-9-]*$/.test(input.id) && text(input.name, 100),
    'Choose a name and an ID using lowercase letters, numbers and hyphens.',
  )
  check(!old || old.type === input.type, 'The service type of an existing source cannot change.')
  const s = {
    ...old,
    id: input.id,
    type: input.type,
    name: input.name.trim(),
    url: clean(input.url),
    enabled: input.enabled !== false,
    archived: input.archived === true,
  }
  if (s.url) {
    let address
    try {
      address = new URL(s.url)
    } catch {}
    check(
      text(s.url, 2048) &&
        address &&
        ['http:', 'https:'].includes(address.protocol) &&
        !address.username &&
        !address.password &&
        !address.hash &&
        !address.search,
      'Use a service base URL without credentials, query or fragment.',
    )
  }
  // Never send a retained key to a different destination, even during testing.
  if (input.clearKey) s.apiKey = ''
  else if (input.apiKey) {
    check(text(input.apiKey, 4096) && !input.apiKey.includes('"'), 'Enter a valid service key.')
    s.apiKey = input.apiKey.trim()
  } else if (old?.apiKey) check(clean(old.url) === s.url, 'Re-enter the API key when changing a service URL.')
  if (s.type === 'tautulli' && input.plex !== undefined) s.plex = input.plex
  for (const f of flags) if (typeof input[f] === 'boolean') s[f] = input[f]
  return s
}
export function mergeConfig(old, form) {
  check(Array.isArray(form.services) && form.services.length <= 200, 'Invalid service list.')
  const services = form.services.map((input) =>
    service(
      old.services.find((s) => s.id === input.id),
      input,
    ),
  )
  check(
    old.services.every((s) => services.some((x) => x.id === s.id)),
    'Keep existing IDs. Disable or archive unused services.',
  )
  for (const s of services)
    if (s.type === 'tautulli' && s.plex)
      check(
        services.some((p) => p.id === s.plex && p.type === 'plex'),
        'Select the paired Plex source.',
      )
  const next = {
    ...old,
    services,
    syncMinutes: form.syncMinutes,
    pollSeconds: form.pollSeconds,
    aliases: validateMap(form.aliases),
    itemMatches: validateMap(form.itemMatches),
  }
  // Retire the legacy key on the next save, including saves from an older dashboard.
  delete next.homeCountry
  check(
    Number.isInteger(next.syncMinutes) && next.syncMinutes >= 5 && next.syncMinutes <= 10080,
    'Set the import interval between 5 and 10,080 minutes.',
  )
  if (form.removeDashboardPassword) next.dashboardPassword = ''
  else if (form.dashboardPassword) {
    check(
      text(form.dashboardPassword, 256) && form.dashboardPassword.length >= 12,
      'Use at least 12 characters for the dashboard password.',
    )
    next.dashboardPassword = form.dashboardPassword
  }
  if (form.tokenAction === 'rotate') next.agentToken = secret()
  if (form.tokenAction === 'disable') next.agentToken = ''
  let config
  try {
    config = runtimeConfig(next)
  } catch (e) {
    check(false, e.message)
  }
  return { next, config }
}

async function testService(c, input) {
  const s = service(
    c.services.find((x) => x.id === input.id),
    input,
  )
  let candidate
  try {
    candidate = runtimeConfig({ ...c, services: [{ ...s, enabled: true, archived: false }] }).services[0]
  } catch (e) {
    check(false, e.message)
  }
  const get = client(candidate, 12000)
  try {
    let ok
    switch (s.type) {
      case 'jellyfin':
      case 'emby':
        ok = Array.isArray(await get('/Users'))
        if (ok && s.type === 'emby' && s.monitor === true) ok = Array.isArray(await get('/Sessions'))
        break
      case 'plex':
        ok = !!(await get('/library/sections')).MediaContainer
        break
      case 'tautulli':
        ok = (await get('/api/v2', { cmd: 'get_history', length: 1 })).response?.result === 'success'
        break
      case 'seerr':
        ok = Array.isArray((await get('/api/v1/request', { take: 1 })).results)
        break
      default:
        ok = !!(await get('/api/v3/system/status')).version
    }
    check(ok, 'Service returned an unexpected response.', 422)
  } catch (e) {
    check(
      false,
      e instanceof ServiceError ? e.message : 'Could not verify this connection. Check the address and key.',
      422,
    )
  }
}
async function body(req) {
  check(req.headers['content-type']?.split(';')[0] === 'application/json', 'Expected JSON.', 415)
  let size = 0
  const chunks = []
  for await (const chunk of req) {
    size += chunk.length
    check(size <= 256 * 1024, 'Form is too large.', 413)
    chunks.push(chunk)
  }
  try {
    const v = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    if (v && typeof v === 'object' && !Array.isArray(v)) return v
  } catch {}
  check(false, 'Invalid form.')
}
function same(a, b) {
  const left = Buffer.from(a),
    right = Buffer.from(b)
  return left.length === right.length && timingSafeEqual(left, right)
}

// Admin credentials and sessions are independent of dashboard and read-only agent credentials.
export function settings(dir, initial, apply) {
  const admin = join(dir, 'admin.json'),
    setup = join(dir, 'admin-setup.txt'),
    file = join(dir, 'config.json')
  if (!existsSync(admin) && !existsSync(setup)) replace(setup, randomBytes(16).toString('hex') + '\n')
  let original = readFileSync(file, 'utf8'),
    raw = initial,
    revision = secret(),
    attempts = []
  const sessions = new Map()
  function issue(password) {
    check(text(password, 256) && password.length >= 12, 'Use a password of 12 to 256 characters.')
    const salt = secret()
    replace(admin, encode({ salt, hash: scryptSync(password, salt, 64).toString('hex') }))
    if (existsSync(setup)) unlinkSync(setup)
    sessions.clear()
  }
  return async (path, req, res, json) => {
    try {
      const value = req.headers.cookie?.match(/(?:^|;\s*)reel_admin=([a-f0-9]{64})(?:;|$)/)?.[1]
      const session = value && sessionKey(value)
      const signedIn = sessions.get(session) > Date.now()
      if (path === '/ui/settings' && req.method === 'GET') {
        return json(200, signedIn ? { form: redacted(raw, revision) } : { setup: !existsSync(admin) })
      }
      check(
        req.method === 'POST' &&
          req.headers['x-reel'] === 'settings' &&
          req.headers.origin &&
          new URL(req.headers.origin).host === req.headers.host &&
          (!req.headers['sec-fetch-site'] || req.headers['sec-fetch-site'] === 'same-origin'),
        'Use the Reel settings page.',
        403,
      )
      const data = await body(req)
      // Use a session cookie. Only the server tracks the eight-hour lifetime.
      const cookie = (id) =>
        res.setHeader(
          'Set-Cookie',
          'reel_admin=' +
            id +
            '; Path=/ui/settings; HttpOnly; SameSite=Strict' +
            (id ? '' : '; Max-Age=0') +
            (req.headers.origin.startsWith('https:') ? '; Secure' : ''),
        )
      const login = () => {
        const id = randomBytes(32).toString('hex')
        for (const [k, t] of sessions) if (t <= Date.now()) sessions.delete(k)
        sessions.set(sessionKey(id), Date.now() + 8 * 3600000)
        cookie(id)
        return json(200, { form: redacted(raw, revision) })
      }
      if (path === '/ui/settings/login') {
        attempts = attempts.filter((t) => t > Date.now() - 60000)
        check(attempts.length < 8, 'Too many attempts. Try again in one minute.', 429)
        attempts.push(Date.now())
        if (!existsSync(admin)) {
          check(
            typeof data.code === 'string' && same(data.code.trim(), readFileSync(setup, 'utf8').trim()),
            'Check your setup code.',
            401,
          )
          issue(data.password)
        } else {
          const { salt, hash } = JSON.parse(readFileSync(admin, 'utf8'))
          check(
            typeof data.password === 'string' &&
              data.password.length <= 256 &&
              same(scryptSync(data.password, salt, 64).toString('hex'), hash),
            'Check your settings password.',
            401,
          )
        }
        attempts = []
        return login()
      }
      check(signedIn && sessions.get(session) > Date.now(), 'Unlock settings again.', 401)
      if (path === '/ui/settings/logout') {
        sessions.delete(session)
        cookie('')
        return json(200, { setup: false })
      }
      if (path === '/ui/settings/password') {
        issue(data.password)
        return login()
      }
      check(
        data.revision === revision && readFileSync(file, 'utf8') === original,
        'Configuration changed. Reload settings before saving. Restart Reel after external file edits.',
        409,
      )
      if (path === '/ui/settings/test') {
        await testService(raw, data.service)
        return json(200, { ok: true })
      }
      check(path === '/ui/settings/save', 'Unknown settings action.', 404)
      const { next, config } = mergeConfig(raw, data)
      const activate = apply(config)
      replace(join(dir, 'config.previous.json'), original)
      const content = encode(next)
      replace(file, content)
      original = content
      raw = next
      revision = secret()
      activate()
      return json(200, {
        form: redacted(raw, revision),
        newToken: data.tokenAction === 'rotate' ? next.agentToken : undefined,
      })
    } catch (e) {
      return json(e.status || 500, {
        error: e.status ? e.message : 'Unable to apply settings. Check configuration and storage.',
      })
    }
  }
}
