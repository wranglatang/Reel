#!/bin/sh
# Uses a disposable Docker volume. Reproduces a large second update with a read-only root.
set -eu
image=${1:-reel:local}
name="reel-smoke-$$"
cleanup() { docker rm -fv "$name" >/dev/null 2>&1 || true; }
trap cleanup EXIT
docker run -d --name "$name" --read-only --cap-drop=ALL --security-opt=no-new-privileges:true \
  --tmpfs=/tmp:rw,noexec,nosuid,size=64m "$image" >/dev/null
attempt=0
until docker exec "$name" node -e "fetch('http://127.0.0.1:8796/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"; do
  attempt=$((attempt+1))
  if [ "$attempt" -ge 20 ]; then docker logs "$name"; exit 1; fi
  sleep 1
done
docker exec -i "$name" node --input-type=module - <<'JS'
import {storage,configuration} from './server/storage.js'
import assert from 'node:assert/strict'
const db=storage('/config/check.sqlite')
const rows=Array.from({length:1500},(_,uid)=>({kind:'copy',uid,title:'Long '.repeat(100)}))
db.commit('smoke',rows,Date.now(),true)
db.commit('smoke',rows,Date.now(),false)
assert.equal(db.read(['smoke']).length,rows.length)
db.close()
const token=configuration('/config').agentToken
assert.ok(token)
const url='http://127.0.0.1:8796/api/v1/status'
assert.equal((await fetch(url)).status,401)
const headers={Authorization:'Bearer '+token}
const result=await fetch(url,{headers})
assert.equal(result.status,200)
assert.equal((await result.text()).includes(token),false)
assert.equal((await fetch(url,{method:'POST',headers})).status,405)
console.log('Container checks passed')
JS
