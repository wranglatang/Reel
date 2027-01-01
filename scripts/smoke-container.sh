#!/bin/sh
# Exercise the Unraid identity and mounts without touching host appdata.
set -eu
image=${1:-reel:local}
volume=$(docker volume create)
# A fresh empty mount must retain its Unraid ownership when the app starts.
# Otherwise Docker copies the image's /config metadata into the empty volume.
mount="type=volume,source=$volume,target=/config,volume-nocopy"
name=''
cleanup() {
  if [ -n "$name" ]; then docker rm -f "$name" >/dev/null || true; fi
  docker volume rm "$volume" >/dev/null
}
trap cleanup EXIT
docker run --rm --network none --user 0:0 --cap-drop=ALL --cap-add=CHOWN --read-only \
  --mount "$mount" --entrypoint chown "$image" 99:100 /config
start_reel() {
  name=$(docker run -d --network none --user=99:100 --read-only --cap-drop=ALL \
    --security-opt=no-new-privileges:true --tmpfs=/tmp:rw,noexec,nosuid,size=64m \
    --mount "$mount" "$image")
  attempt=0
  until docker exec "$name" node -e "fetch('http://127.0.0.1:8796/health').then(r=>process.exit(r.ok?0:1))" 2>/dev/null; do
    attempt=$((attempt+1))
    if [ "$attempt" -ge 20 ] || [ "$(docker inspect -f '{{.State.Running}}' "$name")" != true ]; then
      docker logs "$name"
      exit 1
    fi
    sleep 1
  done
}
start_reel
docker exec -i "$name" node --input-type=module - <<'JS'
import {storage,configuration} from './server/storage.js'
import assert from 'node:assert/strict'
import {existsSync,statSync,readFileSync,writeFileSync} from 'node:fs'
assert.equal(process.getuid(),99)
assert.equal(process.getgid(),100)
for(const tool of ['npm','npx','corepack','yarn','yarnpkg']) {
  assert.equal(existsSync('/usr/local/bin/'+tool),false)
}
for(const file of ['config.json','admin-setup.txt','reel.sqlite']) {
  assert.equal(statSync('/config/'+file).mode & 0o077,0)
}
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
const c=JSON.parse(readFileSync('/config/config.json'))
c.mcpPort=8797
writeFileSync('/config/config.json', JSON.stringify(c))
console.log('First start, SQLite and REST checks passed')
JS
docker stop "$name" >/dev/null
docker rm "$name" >/dev/null
start_reel
docker exec -i "$name" node --input-type=module - <<'JS'
import {storage,configuration} from './server/storage.js'
import assert from 'node:assert/strict'
const db=storage('/config/check.sqlite')
assert.equal(db.read(['smoke']).length,1500)
db.close()
const token=configuration('/config').agentToken
const base='http://127.0.0.1:8797'
assert.equal((await fetch(base+'/ui/status')).status,404)
assert.equal((await fetch(base+'/api/v1/status')).status,404)
assert.equal((await fetch(base+'/mcp',{method:'POST'})).status,401)
const result=await fetch(base+'/mcp',{
  method:'POST',
  headers:{Authorization:'Bearer '+token,'Content-Type':'application/json',Accept:'application/json, text/event-stream'},
  body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/list',params:{}})
})
assert.equal(result.status,200)
const raw=await result.text()
const reply=JSON.parse(raw.startsWith('event:') ? raw.split('data: ')[1].split('\n')[0] : raw)
assert.equal(reply.result.tools.length,13)
console.log('Recreation, persistence and MCP checks passed')
JS
