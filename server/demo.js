import { DAY } from './sync.js'
export function sample(c, db) {
  let seed = 173
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  const today = Date.now(),
    starts = Math.floor(today / DAY) * DAY
  const names = [
    'Solstice',
    'Deep Blue',
    'The Grove',
    'Night Shift',
    'Orbit',
    'Sundaze',
    'Violet City',
    'Ridgeline',
  ]
  const viewers = [
    'Nora',
    'Daniel',
    'Sam',
    'Alex',
    'Jamie',
    'Ollie',
    'Avery',
    'Jess',
    'Morgan',
    'Max',
    'Taylor',
    'Lewis',
  ]
  const records = { plex: [], jellyfin: [], seerr: [], tautulli: [], radarr: [], sonarr: [] }
  const info = names.map((title, i) => ({
    type: [1, 3, 6].includes(i) ? 'show' : 'movie',
    title,
    year: 2026 - (i % 5),
    external: { tmdb: String(i + 1) },
    demo: i,
  }))
  for (const [i, x] of info.entries()) {
    const versions = [
      {
        quality: '1080p',
        edition: 'standard',
        scanned: true,
        audio: [{ language: 'en', default: true }],
        subtitles: i % 2 ? [{ language: 'en' }] : [],
      },
    ]
    for (const source of ['plex', 'jellyfin', x.type === 'show' ? 'sonarr' : 'radarr']) {
      records[source].push({
        ...x,
        kind: 'copy',
        art: 'demo',
        uid: i + 1,
        local: source + ':' + i,
        available: true,
        bytes: ['radarr', 'sonarr'].includes(source) ? (i + 1) * 4500000000 : undefined,
        schedule:
          source === 'sonarr'
            ? Array.from({ length: 8 }, (_, n) => ({ season: 1, number: n + 1, air: today - 90 * DAY }))
            : undefined,
        versions: x.type === 'movie' ? versions : undefined,
        editions: ['standard'],
        audience: source === 'jellyfin' ? viewers : undefined,
        added: today - 1400 * DAY,
      })
      if (source === 'jellyfin' && x.type === 'show') {
        for (let n = 1; n <= 7; n++)
          records[source].push({
            ...x,
            kind: 'episode',
            uid: 'episode-' + i + '-' + n,
            local: source + ':' + i,
            episode: 'S01E0' + n,
            available: true,
            versions,
            editions: ['standard'],
            audience: [...viewers],
          })
      }
    }
  }
  for (let i = 0; i < 120; i++) {
    const count = 7 + Math.floor(random() * 22 + 6 * Math.sin(i * 1.7))
    for (let n = 0; n < count; n++) {
      const at = i === 0 ? today - (n + 1) * 2345678 : starts - i * DAY + Math.floor(random() * DAY)
      const j = Math.floor(8 * random() ** 1.25),
        m = info[j]
      const user = viewers[Math.floor(random() * viewers.length)]
      const base = { ...m, uid: i * 100 + n + 1, at, user }
      if (random() < 0.08)
        records.seerr.push({
          ...base,
          kind: 'request',
          status: 'Approved',
          available: true,
          countries: ['GB'],
        })
      const source = random() > 0.3 ? 'tautulli' : 'plex',
        percent = random() > 0.19 ? 100 : Math.floor(random() * 80)
      records[source].push({
        ...base,
        kind: 'play',
        engine: 'plex',
        method: source,
        account: user,
        episode: m.type === 'show' ? 'S01E0' + ((n % 8) + 1) : '',
        seconds: Math.floor(((m.type === 'show' ? 2790 : 6900) * percent) / 100),
        completed: percent === 100,
        playback: ['direct_play', 'direct_play', 'direct_stream', 'transcode', 'unknown'][n % 5],
        percent,
      })
    }
  }
  for (const s of c.services) db.commit(s.id, records[s.id], today, true)
}
