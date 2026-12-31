import { configuration, storage } from './storage.js'
import { sync } from './sync.js'
import { join } from 'node:path'
process.umask(0o077)
const dir = process.argv[2] || 'data',
  dbConfig = configuration(dir)
const db = storage(join(dir, 'reel.sqlite'))
if (process.argv[3]) dbConfig.services = dbConfig.services.filter((s) => process.argv.slice(3).includes(s.id))
await sync(dbConfig, db, true)
if (dbConfig.services.some((s) => db.status(s.id).error)) process.exitCode = 1
db.close()
