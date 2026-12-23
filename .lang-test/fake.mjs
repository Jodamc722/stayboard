// Stand-in for the database, on the test machine only: one signed-in person, every table empty.
import http from 'node:http'; import fs from 'node:fs'
const email = /const SUPERADMIN = '([^']+)'/.exec(fs.readFileSync('middleware.ts','utf8'))[1]
export const user = { id:'00000000-0000-4000-8000-000000000001', aud:'authenticated', role:'authenticated', email, app_metadata:{}, user_metadata:{}, created_at:'2026-01-01T00:00:00Z' }
if (process.argv[2]==='serve') http.createServer((q,r)=>{
  q.resume(); const u=q.url||''; const h={'content-type':'application/json','access-control-allow-origin':'*','access-control-allow-headers':'*','access-control-allow-methods':'*','content-range':'*/0'}
  if(q.method==='OPTIONS'){r.writeHead(204,h);return r.end()}
  if(u.startsWith('/auth/v1/user')){r.writeHead(200,h);return r.end(JSON.stringify(user))}
  if(u.startsWith('/auth/')){r.writeHead(400,h);return r.end('{"error":"none"}')}
  if(u.startsWith('/rest/')){ if(/pgrst\.object/.test(q.headers.accept||'')){r.writeHead(406,h);return r.end('{"code":"PGRST116","message":"0 rows","details":"The result contains 0 rows","hint":null}')} r.writeHead(200,h);return r.end('[]')}
  r.writeHead(404,h); r.end('{}')
}).listen(54321,()=>console.log('fake up'))
