import React, { useState, useEffect, useRef } from 'react'
import {
  LockKeyhole,
  Plus,
  Check,
  ChevronRight,
  Trash2,
  Radio,
  ShieldCheck,
  KeyRound,
  Unplug,
  X,
  Clock3,
  UsersRound,
  ArrowRight,
} from 'lucide-react'
import './settings.css'

const tabs = [
  ['Services', Unplug],
  ['Playback & sync', Clock3],
  ['Matching', UsersRound],
  ['Access', ShieldCheck],
]
const types = {
  plex: 'Plex',
  jellyfin: 'Jellyfin',
  tautulli: 'Tautulli',
  seerr: 'Seerr',
  sonarr: 'Sonarr',
  radarr: 'Radarr',
  emby: 'Emby',
}
async function request(path = '', body) {
  const r = await fetch(
    '/ui/settings' + path,
    body
      ? {
          method: 'POST',
          headers: { 'X-Reel': 'settings', 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        }
      : {},
  )
  const data = await r.json()
  if (!r.ok) throw Error(data.error || 'Could not update settings.')
  return data
}
function Feedback({ message }) {
  return message ? (
    <div role="alert" className="set-error">
      {message}
    </div>
  ) : null
}
function Field({ label, hint, children }) {
  return (
    <label className="set-field">
      <span>{label}</span>
      {children}
      {hint && <small>{hint}</small>}
    </label>
  )
}
function Toggle({ value, change, children }) {
  return (
    <label className="set-toggle">
      <input type="checkbox" checked={!!value} onChange={(e) => change(e.target.checked)} />
      {children}
    </label>
  )
}
function Login({ setup, onLogin }) {
  const [error, fail] = useState(''),
    [busy, setBusy] = useState(false)
  return (
    <form
      className="card set-login"
      onSubmit={async (e) => {
        e.preventDefault()
        const { code, password, check } = Object.fromEntries(new FormData(e.currentTarget))
        if (setup && password !== check) return fail('The passwords do not match.')
        setBusy(true)
        try {
          onLogin(await request('/login', { code, password }))
        } catch (e) {
          fail(e.message)
          setBusy(false)
        }
      }}
    >
      <div className="set-symbol">
        <LockKeyhole size={22} />
      </div>
      <h2>{setup ? 'Set up administrator access' : 'Unlock settings'}</h2>
      <p>
        {setup
          ? 'Use the one-time code from your Reel appdata folder, then choose a password for settings.'
          : 'Enter your administrator password to manage Reel. Your dashboard and agent access use separate credentials.'}
      </p>
      {setup && (
        <Field label="Setup code" hint="On Unraid, open appdata/reel/admin-setup.txt.">
          <input
            name="code"
            required
            autoFocus
            autoComplete="one-time-code"
            placeholder="Paste your one-time code"
          />
        </Field>
      )}
      <input type="hidden" autoComplete="username" name="username" value="reel-admin" />
      <Field label={setup ? 'Choose a settings password' : 'Settings password'}>
        <input
          type="password"
          name="password"
          autoFocus={!setup}
          required
          minLength={12}
          autoComplete={setup ? 'new-password' : 'current-password'}
          placeholder={setup ? 'At least 12 characters' : 'Enter password'}
        />
      </Field>
      {setup && (
        <Field label="Confirm password">
          <input type="password" name="check" required autoComplete="new-password" />
        </Field>
      )}
      <Feedback message={error} />
      <button className="set-primary" disabled={busy}>
        {busy ? 'Checking…' : setup ? 'Create password' : 'Unlock settings'}
        <ArrowRight size={16} />
      </button>
    </form>
  )
}
function newService(type, list) {
  let id = type,
    n = 1
  while (list.some((s) => s.id === id)) id = type + '-' + ++n
  return {
    id,
    type,
    name: types[type] + (n > 1 ? ' ' + n : ''),
    url: '',
    enabled: true,
    plex: type === 'tautulli' ? list.find((s) => s.type === 'plex')?.id || '' : undefined,
  }
}
function Editor({ initial, config, close, save, Service }) {
  const ref = useRef()
  const [s, update] = useState(initial || newService('jellyfin', config.services))
  const [busy, wait] = useState(''),
    [error, fail] = useState(''),
    [ok, tested] = useState(false)
  const change = (o) => {
    update((v) => ({ ...v, ...o }))
    tested(false)
    fail('')
  }
  const active = s.enabled && !s.archived
  useEffect(() => {
    const d = ref.current
    d.showModal()
    return () => d.close()
  }, [])
  async function run(test) {
    wait(test ? 'test' : 'save')
    fail('')
    tested(false)
    try {
      if (test) {
        await request('/test', { revision: config.revision, service: s })
        tested(true)
      } else {
        const services = initial
          ? config.services.map((x) => (x.id === s.id ? s : x))
          : [...config.services, s]
        await save({ services })
        close()
      }
    } catch (e) {
      fail(e.message)
    } finally {
      wait('')
    }
  }
  return (
    <dialog
      className="set-editor"
      ref={ref}
      onCancel={(e) => {
        e.preventDefault()
        if (!busy) close()
      }}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault()
          run(false)
        }}
      >
        <div className="set-row">
          <h2>{initial ? 'Edit connection' : 'Add service'}</h2>
          <button type="button" className="icon" aria-label="Close editor" onClick={close} disabled={!!busy}>
            <X size={18} />
          </button>
        </div>
        <fieldset disabled={!!busy}>
          {initial ? (
            <div className="set-id">
              <Service type={s.type} />
              {types[s.type]} <code>{s.id}</code>
            </div>
          ) : (
            <>
              <Field label="Service">
                <select
                  value={s.type}
                  onChange={(e) => {
                    update(newService(e.target.value, config.services))
                    tested(false)
                    fail('')
                  }}
                >
                  {Object.entries(types).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Source ID" hint="A permanent ID for linking imported history.">
                <input
                  value={s.id}
                  required
                  pattern="[a-z][a-z0-9\-]*"
                  onChange={(e) => change({ id: e.target.value })}
                />
              </Field>
            </>
          )}
          <Field label="Display name">
            <input value={s.name} required onChange={(e) => change({ name: e.target.value })} />
          </Field>
          <Field
            label="Import mode"
            hint={
              s.archived
                ? 'Keep imported sessions in reports. Reel will stop contacting Tautulli.'
                : !s.enabled
                  ? 'Stop imports and hide this source. Saved records stay on disk.'
                  : 'Include this service in scheduled imports.'
            }
          >
            <select
              value={s.archived ? 'archive' : s.enabled ? 'active' : 'disabled'}
              onChange={(e) =>
                change({
                  enabled: e.target.value !== 'disabled',
                  archived: e.target.value === 'archive',
                  clearKey: false,
                })
              }
            >
              <option value="active">Active</option>
              {s.type === 'tautulli' && <option value="archive">History only</option>}
              <option value="disabled">Disabled</option>
            </select>
          </Field>
          <Field label="Server URL" hint="Use the address reachable from the Reel container.">
            <input
              type="url"
              placeholder="http://media:8096"
              value={s.url}
              required={active}
              onChange={(e) => change({ url: e.target.value })}
            />
          </Field>
          <Field
            label={s.type === 'plex' ? 'Plex token' : 'API key'}
            hint={
              s.hasKey
                ? 'The saved key stays on the server. Enter it again if the URL changes.'
                : 'Use a dedicated key with the necessary read permissions.'
            }
          >
            <input
              type="password"
              autoComplete="new-password"
              disabled={s.clearKey}
              placeholder={s.hasKey ? 'Saved · leave blank to keep' : 'Paste key'}
              required={active && !s.hasKey}
              value={s.apiKey || ''}
              onChange={(e) => change({ apiKey: e.target.value })}
            />
          </Field>
          {!active && s.hasKey && (
            <Toggle value={s.clearKey} change={(v) => change({ clearKey: v, apiKey: '' })}>
              Forget the saved key on save
            </Toggle>
          )}
          {s.type === 'tautulli' && (
            <Field label="Paired Plex server">
              <select value={s.plex || ''} onChange={(e) => change({ plex: e.target.value })}>
                <option value="">Unpaired</option>
                {config.services
                  .filter((x) => x.type === 'plex')
                  .map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.name}
                    </option>
                  ))}
              </select>
            </Field>
          )}
          {active &&
            [
              ['plex', 'history', 'Import Plex watch history'],
              ['jellyfin', 'activity', 'Import the Jellyfin activity log'],
              ['seerr', 'details', 'Look up title metadata'],
            ].map(
              ([type, k, label]) =>
                s.type === type && (
                  <Toggle key={k} value={s[k] !== false} change={(v) => change({ [k]: v })}>
                    {label}
                  </Toggle>
                ),
            )}
          {active && ['plex', 'jellyfin', 'emby'].includes(s.type) && (
            <Toggle value={s.monitor ?? s.type !== 'emby'} change={(v) => change({ monitor: v })}>
              Track live playback{s.type === 'emby' ? ' (preview)' : ''}
            </Toggle>
          )}
        </fieldset>
        <Feedback message={error} />
        {ok && (
          <div className="set-success" role="status">
            <Check size={16} />
            Connection verified
          </div>
        )}
        <div className="set-actions">
          {active && (
            <button type="button" className="set-secondary" disabled={!!busy} onClick={() => run(true)}>
              {busy === 'test' ? 'Testing…' : 'Test connection'}
            </button>
          )}
          <button className="set-primary" disabled={!!busy}>
            {busy === 'save' ? 'Saving…' : 'Save connection'}
          </button>
        </div>
      </form>
    </dialog>
  )
}
function Services({ config, status, save, Service }) {
  const [editing, edit] = useState(undefined)
  return (
    <>
      <div className="set-row">
        <div>
          <h2>Media services</h2>
          <p>Manage each server and library separately.</p>
        </div>
        <button className="set-primary" onClick={() => edit(null)}>
          <Plus size={16} />
          Add service
        </button>
      </div>
      <div className="set-list">
        {config.services.map((s) => {
          const last = status.sources.find((x) => x.id === s.id)
          const state = s.archived
            ? 'History only'
            : !s.enabled
              ? 'Disabled'
              : last?.error
                ? 'Check connection'
                : status.active.includes(s.id)
                  ? 'Syncing'
                  : last?.success
                    ? 'Connected'
                    : 'Pending'
          return (
            <button key={s.id} className="card set-card" onClick={() => edit(s)}>
              <span className="set-logo">
                <Service type={s.type} />
              </span>
              <span>
                <strong>{s.name}</strong>
                <small>{s.url || 'No URL configured'}</small>
              </span>
              <span className={'state ' + (state === 'Connected' ? 'green' : last?.error ? 'red' : '')}>
                {state}
              </span>
              <ChevronRight size={16} />
            </button>
          )
        })}
      </div>
      <div className="set-note">
        <ShieldCheck size={18} />
        Saved credentials stay on your server. Each save backs up the previous configuration.
      </div>
      {editing !== undefined && (
        <Editor {...{ config, save, Service }} initial={editing} close={() => edit(undefined)} />
      )}
    </>
  )
}
function Save({ children, submit, label = 'Save changes' }) {
  const [busy, wait] = useState(false),
    [error, fail] = useState('')
  return (
    <form
      className="card set-panel"
      onSubmit={async (e) => {
        e.preventDefault()
        const form = e.currentTarget,
          fields = Object.fromEntries(new FormData(form))
        wait(true)
        fail('')
        try {
          await submit(fields)
          form.reset()
        } catch (e) {
          fail(e.message)
        } finally {
          wait(false)
        }
      }}
    >
      <fieldset disabled={busy}>{children}</fieldset>
      <Feedback message={error} />
      <div className="set-actions">
        <button className="set-primary" disabled={busy}>
          {busy ? 'Saving…' : label}
        </button>
      </div>
    </form>
  )
}
function Playback({ config, save, status }) {
  return (
    <Save
      submit={(d) => save({ ...d, syncMinutes: Number(d.syncMinutes), pollSeconds: Number(d.pollSeconds) })}
    >
      <h2>Live playback</h2>
      <p>
        Reel checks active streams directly on Plex and Jellyfin. Emby tracking is optional. Enable tracking
        for individual connections under Services.
      </p>
      <div className="set-monitors">
        {status.monitors?.map((m) => (
          <div className="set-row" key={m.source}>
            <span>
              <Radio size={16} />
              {status.sources.find((s) => s.id === m.source)?.name}
            </span>
            <small>{m.error || (!m.success ? 'Checking…' : m.streams + ' playing or paused')}</small>
          </div>
        ))}
      </div>
      <Field
        label="Session check interval (seconds)"
        hint="10–120 seconds. A short session can fall between checks."
      >
        <input
          name="pollSeconds"
          type="number"
          min="10"
          max="120"
          required
          defaultValue={config.pollSeconds}
        />
      </Field>
      <h2>Historical imports</h2>
      <Field
        label="Import interval (minutes)"
        hint="Inventory, playback history and requests. Full history is refreshed daily."
      >
        <input
          name="syncMinutes"
          type="number"
          min="5"
          max="10080"
          required
          defaultValue={config.syncMinutes}
        />
      </Field>
    </Save>
  )
}
function Pairs({ items, set, fields }) {
  return (
    <div className="pair-list">
      {items.map((r, i) => (
        <div className="pair" key={i}>
          {r.map((v, j) => (
            <input
              key={j}
              placeholder={fields[j]}
              aria-label={fields[j]}
              value={v}
              required
              onChange={(e) =>
                set(
                  items.map((row, n) =>
                    n === i ? row.map((value, m) => (m === j ? e.target.value : value)) : row,
                  ),
                )
              }
            />
          ))}
          <button
            type="button"
            className="icon"
            aria-label="Remove mapping"
            onClick={() => set(items.filter((_, n) => n !== i))}
          >
            <Trash2 size={15} />
          </button>
        </div>
      ))}
    </div>
  )
}
function Matching({ config, save }) {
  const [aliases, setAliases] = useState(Object.entries(config.aliases)),
    [links, setLinks] = useState(Object.entries(config.itemMatches))
  const [missing, list] = useState([]),
    [key, pick] = useState(''),
    [q, find] = useState(''),
    [results, show] = useState([])
  useEffect(() => {
    fetch('/ui/unresolved')
      .then((r) => r.json())
      .then((d) => list(d.items || []))
      .catch(() => list([]))
  }, [])
  useEffect(() => {
    if (!q.trim()) {
      show([])
      return
    }
    const controller = new AbortController()
    const timer = setTimeout(
      () =>
        fetch('/ui/library?limit=8&q=' + encodeURIComponent(q), { signal: controller.signal })
          .then((r) => r.json())
          .then((d) => show(d.items || []))
          .catch(() => {}),
      200,
    )
    return () => {
      controller.abort()
      clearTimeout(timer)
    }
  }, [q])
  const selected = missing.find((m) => m.key === key)
  const choices = q.trim() ? results : selected?.candidates || []
  function convert(rows) {
    const entries = rows.map((row) => row.map((v) => v.trim()))
    if (new Set(entries.map((r) => r[0].toLowerCase())).size < rows.length)
      throw Error('A source can only be mapped once.')
    return Object.fromEntries(entries)
  }
  return (
    <Save submit={() => save({ aliases: convert(aliases), itemMatches: convert(links) })}>
      <h2>Account aliases</h2>
      <p>Link usernames to one viewer. For example, map both jellyfin:alex and plex:alex-p to Alex.</p>
      <Pairs items={aliases} set={setAliases} fields={['Source ID:username', 'Viewer name']} />
      <button type="button" className="link" onClick={() => setAliases([...aliases, ['', '']])}>
        <Plus size={15} />
        Add alias
      </button>
      <h2>Past Jellyfin plays</h2>
      <p>
        These activity records have no matching Jellyfin library ID. Linking a play is optional and only
        affects Reel. If you’re unsure, leave it unresolved.
      </p>
      <Field label="Unresolved items">
        <select
          value={key}
          onChange={(e) => {
            pick(e.target.value)
            find('')
          }}
        >
          <option value="">Choose an item…</option>
          {missing
            .filter((m) => !links.some(([k]) => m.key === k))
            .map((m) => (
              <option key={m.key} value={m.key}>
                {m.label} · {m.count} starts · {m.key.slice(-6)}
              </option>
            ))}
        </select>
      </Field>
      {key && (
        <>
          <p>
            {selected?.candidates?.length
              ? 'Multiple titles share this name. Check the year and type before linking.'
              : 'Reel found no exact title. Search for a different spelling or leave this play unresolved.'}
          </p>
          <Field label="Search your library">
            <input
              placeholder="Find a title or provider ID"
              value={q}
              onChange={(e) => find(e.target.value)}
            />
          </Field>
          {choices.map((m) => (
            <button
              type="button"
              className="set-result"
              key={m.id}
              onClick={() => {
                setLinks([...links, [key, m.id]])
                pick('')
                find('')
              }}
            >
              {m.title} · {m.type === 'movie' ? 'Movie' : 'TV series'}
              {m.year ? ' · ' + m.year : ''}
              <small>{m.id}</small>
              <Plus size={16} />
            </button>
          ))}
        </>
      )}
      <Pairs items={links} set={setLinks} fields={['Source item key', 'Reel title ID']} />
      <button type="button" className="link" onClick={() => setLinks([...links, ['', '']])}>
        <Plus size={15} />
        Add manual link
      </button>
    </Save>
  )
}
function Access({ config, save, password }) {
  const [token, show] = useState(''),
    [error, fail] = useState(''),
    [busy, wait] = useState(false)
  async function change(action) {
    if (config.agentEnabled && !confirm('Existing agent credentials will stop working. Continue?')) return
    wait(true)
    fail('')
    try {
      const result = await save({ tokenAction: action })
      show(result.newToken || '')
    } catch (e) {
      fail(e.message)
    } finally {
      wait(false)
    }
  }
  return (
    <>
      <section className="card set-panel">
        <h2>Agent access</h2>
        <p>
          {config.agentEnabled ? 'Read-only agent access is enabled.' : 'Agent access is disabled.'} MCP and
          the REST API share one token. New tokens are shown once.
        </p>
        {token && (
          <div className="set-token">
            <code>{token}</code>
            <button className="link" onClick={() => show('')}>
              Hide
            </button>
          </div>
        )}
        <Feedback message={error} />
        <div className="set-actions">
          {config.agentEnabled && (
            <button disabled={busy} className="set-secondary" onClick={() => change('disable')}>
              Disable agent access
            </button>
          )}
          <button disabled={busy} className="set-secondary" onClick={() => change('rotate')}>
            <KeyRound size={15} />
            {config.agentEnabled ? 'Rotate token' : 'Generate token'}
          </button>
        </div>
      </section>
      <Save
        label="Update dashboard access"
        submit={(d) => {
          if (!d.dashboardPassword && !d.remove) throw Error('Enter a password first.')
          return save({ dashboardPassword: d.dashboardPassword, removeDashboardPassword: !!d.remove })
        }}
      >
        <h2>Dashboard access</h2>
        <p>
          {config.passwordSet
            ? 'Dashboard login is enabled.'
            : 'Anyone who can reach Reel can view this dashboard.'}{' '}
          Set an optional password for the username <code>reel</code>. Your browser may ask you to sign in
          immediately.
        </p>
        <Field label="New dashboard password">
          <input
            name="dashboardPassword"
            type="password"
            minLength={12}
            placeholder="At least 12 characters"
            autoComplete="new-password"
          />
        </Field>
        {config.passwordSet && (
          <label className="set-toggle">
            <input name="remove" type="checkbox" />
            Remove dashboard password
          </label>
        )}
      </Save>
      <Save
        label="Change settings password"
        submit={(d) => {
          if (d.password !== d.check) throw Error('Passwords do not match.')
          return password(d.password)
        }}
      >
        <h2>Administrator access</h2>
        <p>Changing this password locks settings in other sessions.</p>
        <Field label="New settings password">
          <input name="password" type="password" required minLength={12} autoComplete="new-password" />
        </Field>
        <Field label="Confirm new password">
          <input name="check" required type="password" minLength={12} autoComplete="new-password" />
        </Field>
      </Save>
    </>
  )
}
export default function Settings({ status, Service, refresh }) {
  const [state, set] = useState(),
    [err, fail] = useState(''),
    [tab, select] = useState(0),
    [notice, notify] = useState('')
  useEffect(() => {
    if (!status.demo)
      request()
        .then(set)
        .catch((e) => fail(e.message))
  }, [status.demo])
  useEffect(() => {
    if (notice) {
      const timer = setTimeout(() => notify(''), 4500)
      return () => clearTimeout(timer)
    }
  }, [notice])
  if (status.demo)
    return <p>Sample data uses temporary settings. Open your own Reel server to manage connections.</p>
  if (!state) return <p>{err || 'Loading settings…'}</p>
  if (!state.form)
    return (
      <div className="settings">
        <Login setup={state.setup} onLogin={set} />
      </div>
    )
  async function save(fields) {
    const result = await request('/save', { ...state.form, ...fields })
    set({ form: result.form })
    notify('Changes saved')
    refresh()
    return result
  }
  async function password(value) {
    set(await request('/password', { password: value }))
    notify('Password updated')
  }
  const Page = [Services, Playback, Matching, Access][tab]
  return (
    <div className="settings">
      <div className="set-bar">
        <div className="set-tabs">
          {tabs.map(([name, Icon], i) => (
            <button
              key={name}
              aria-pressed={i === tab}
              onClick={() => {
                select(i)
                notify('')
              }}
            >
              <Icon size={16} />
              {name}
            </button>
          ))}
        </div>
        <button
          className="set-lock"
          onClick={async () => {
            try {
              set(await request('/logout', {}))
              select(0)
            } catch {
              location.reload()
            }
          }}
        >
          <LockKeyhole size={15} />
          Lock
        </button>
      </div>
      {status.running && <small>An import is running. You can save when it finishes.</small>}
      {notice && (
        <div className="set-success toast" role="status">
          <Check size={16} />
          {notice}
        </div>
      )}
      <Page
        key={tab === 2 ? state.form.revision : tab}
        config={state.form}
        {...{ status, Service, save, password }}
      />
    </div>
  )
}
