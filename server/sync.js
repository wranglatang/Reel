import { collect, ServiceError } from './connectors.js'

export const DAY = 86400000
export async function sync(c, db, full = false, progress = () => {}) {
  // Limit traffic to the media server while other sources continue if one fails.
  const queue = c.services.filter((s) => !s.archived)
  const active = new Set()
  async function worker() {
    while (queue.length) {
      const s = queue.shift(),
        start = Date.now()
      active.add(s.id)
      progress([...active])
      const last = db.status(s.id)
      const all = full || !last.full || start - last.full >= DAY
      try {
        const rows = await collect(s, db, all ? 0 : last.success - 2 * DAY)
        db.commit(s.id, rows, start, all, c.syncMinutes * 60000 || 3600000)
        console.log(s.id, 'ok', JSON.stringify(JSON.parse(db.status(s.id).stats)), 'received', rows.length)
      } catch (e) {
        const err =
          e instanceof ServiceError
            ? e.message
            : e.name === 'TimeoutError'
              ? 'Request timed out'
              : e.code === 'ERR_SQLITE_ERROR'
                ? 'Database write failed (SQLite ' + e.errcode + '). Check storage and /tmp'
                : e.cause?.code || 'Check connection and response format'
        console.error(
          s.id,
          err,
          e.stack
            ?.split('\n')
            .find((line) => line.includes('file:///'))
            ?.trim() || '',
        )
        db.fail(s.id, err, start, c.syncMinutes * 60000 || 3600000)
      }
      active.delete(s.id)
      progress([...active])
    }
  }
  await Promise.all([worker(), worker()])
}
