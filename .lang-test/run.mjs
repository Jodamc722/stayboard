import { spawn } from 'node:child_process'; import fs from 'node:fs'; import { user } from './fake.mjs'; import { walk } from '../scripts/i18n/extract-lib.mjs'; import { partOfPage } from '../scripts/i18n/scope.mjs'
const B='http://127.0.0.1:3000', wait=ms=>new Promise(r=>setTimeout(r,ms)); fs.mkdirSync('out',{recursive:true})
const all=walk('app',p=>/page\.tsx$/.test(p)).map(p=>p.replace(/\\/g,'/'))
const routes=all.filter(p=>partOfPage(p)&&!/^\s*(export default function \w+\([^)]*\)\s*\{\s*)?redirect\(/m.test(fs.readFileSync(p,'utf8'))).map(p=>'/'+p.replace(/^app\/|\/?page\.tsx$/g,'').replace(/\[[^\]]+\]/g,'x1').replace(/\([^)]*\)\/?/g,''))
const b64=s=>Buffer.from(s).toString('base64url')
const tok=b64('{"alg":"HS256","typ":"JWT"}')+'.'+b64(JSON.stringify({sub:user.id,exp:4e9,email:user.email,aud:'authenticated',role:'authenticated'}))+'.x'
const cookie='base64-'+b64(JSON.stringify({access_token:tok,refresh_token:'r',token_type:'bearer',expires_in:1e6,expires_at:4e9,user}))
const ch=spawn('google-chrome',['--headless=new','--no-sandbox','--disable-gpu','--remote-debugging-port=9222','--user-data-dir=/tmp/cp','about:blank'],{stdio:'ignore'}); for(let i=0;i<80;i++){try{await fetch('http://127.0.0.1:9222/json/version');await fetch(B+'/login');break}catch(e){await wait(500)}}
async function tab(lang,signed=true){
  const ctx=await (await fetch('http://127.0.0.1:9222/json/version')).json()
  const ws=new WebSocket(ctx.webSocketDebuggerUrl); await new Promise(r=>ws.onopen=r); let id=0; const p=new Map(), ev=[]
  ws.onmessage=m=>{const d=JSON.parse(m.data); if(d.id){p.get(d.id)?.(d.result||{error:d.error});p.delete(d.id)} else ev.push(d)}
  const send=(method,params={},sessionId)=>new Promise(r=>{const i=++id;p.set(i,r);ws.send(JSON.stringify({id:i,method,params,sessionId}));setTimeout(()=>{if(p.has(i)){p.delete(i);r({timeout:1})}},20000)})
  const {browserContextId}=await send('Target.createBrowserContext'); const {targetId}=await send('Target.createTarget',{url:'about:blank',browserContextId}); const {sessionId}=await send('Target.attachToTarget',{targetId,flatten:true})
  const s=(m,a)=>send(m,a,sessionId)
  for(const d of ['Page','Runtime','Network']) await s(d+'.enable')
  await s('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1.5,mobile:true}); await s('Emulation.setTouchEmulationEnabled',{enabled:true})
  if(signed) await s('Network.setCookie',{name:'sb-127-auth-token',value:cookie,url:B})
  if(lang) await s('Page.addScriptToEvaluateOnNewDocument',{source:`try{localStorage.setItem('lh:lang','${lang}')}catch(e){}`})
  await s('Page.addScriptToEvaluateOnNewDocument',{source:'window.alert=()=>{};window.confirm=()=>false;window.prompt=()=>null;window.print=()=>{};window.open=()=>null;'})
  const ev1=async x=>{const r=await s('Runtime.evaluate',{expression:x,returnByValue:true,awaitPromise:true});return r?.result?.value}
  const errs=()=>{const o=[];for(const e of ev.splice(0)){ if(e.method==='Runtime.exceptionThrown')o.push('EXC '+String(e.params.exceptionDetails.exception?.description||e.params.exceptionDetails.text).slice(0,220)); if(e.method==='Runtime.consoleAPICalled'&&e.params.type==='error')o.push('ERR '+e.params.args.map(a=>a.value||a.description||'').join(' ').slice(0,220)); if(e.method==='Network.requestWillBeSent'&&/\/i18n\//.test(e.params.request.url))o.push('I18N '+e.params.request.url.split('/').pop())} return o}
  const go=async(r,ms=3500)=>{ev.length=0;await s('Page.navigate',{url:B+r});await wait(ms)}
  const shot=async n=>{const r=await s('Page.captureScreenshot',{format:'jpeg',quality:60});if(r.data)fs.writeFileSync('out/'+n+'.jpg',Buffer.from(r.data,'base64'))}
  return {s,ev1,errs,go,shot,close:()=>send('Target.closeTarget',{targetId})}
}
const TEXT=`(()=>{const o=[];const w=document.createTreeWalker(document.body,4);let n;while(n=w.nextNode()){const e=n.parentElement;if(!e||/^(SCRIPT|STYLE|NOSCRIPT)$/.test(e.tagName)||e.closest('[translate=no]'))continue;const t=n.data.replace(/\\s+/g,' ').trim();if(t)o.push(t)}document.querySelectorAll('[placeholder],[title],[aria-label]').forEach(e=>{if(e.closest('[translate=no]'))return;for(const a of ['placeholder','title','aria-label']){const v=e.getAttribute(a);if(v)o.push('@'+v.trim())}});return o})()`
const WIDE=`(()=>{const W=innerWidth,o=[];const m=[...document.querySelectorAll('main,body,html')].find(e=>e.scrollWidth>e.clientWidth+1&&e.clientWidth>200);if(!m)return [];document.querySelectorAll('body *').forEach(e=>{const r=e.getBoundingClientRect();let p=e.parentElement,ok=true;for(;p&&p!==m;p=p.parentElement)if(getComputedStyle(p).overflowX!=='visible')ok=false;if(ok&&r.right>W+2&&o.length<4)o.push(e.tagName+'.'+String(e.className).slice(0,70)+' '+Math.round(r.right)+' '+e.innerText?.slice(0,30))});return ['by '+(m.scrollWidth-m.clientWidth)].concat(o)})()`
const CLIP=`(()=>{const o=[];document.querySelectorAll('button,a,th,label,h1,h2,h3,summary').forEach(e=>{const s=getComputedStyle(e);if(e.offsetParent&&s.overflow!=='visible'&&e.scrollWidth>e.clientWidth+2&&e.clientWidth>0)o.push(e.innerText.slice(0,50))});return o.slice(0,8)})()`
const CLICK=i=>`(()=>{const b=[...document.querySelectorAll('main button, main [role=tab], main summary, main select')].filter(e=>e.offsetParent&&!e.disabled&&!/Español|English|^\\s*(ES|EN)\\s*$|EN\\s*[/·]\\s*ES/.test(e.innerText));const e=b[${i}];if(!e)return null;if(e.tagName==='SELECT'){if(e.options.length>1){e.selectedIndex=1;e.dispatchEvent(new Event('change',{bubbles:true}))}}else e.click();return (e.innerText||e.getAttribute('aria-label')||'').slice(0,40)})()`
const SHOTS=/^\/(login|command|plan|day|tasks|scheduler|field|inventory|count|walk|requests|lot|doorcode|approve|team|timecards|ops|ops-board|reservations|onboard|admin|checklist|kit|inbox|bulletin|front-desk|glitches|learn|training)(\/x1)?$/
const res=[]; const [SH,OF]=(process.env.SHARD||'0/1').split('/').map(Number), q=routes.filter((_,i)=>i%OF===SH)
async function worker(){ const en=await tab('en'), es=await tab('es'); let r
  while(r=q.shift()){ const o={r}; for(const [k,t] of [['en',en],['es',es]]){ await t.go(r); o[k]={at:await t.ev1('location.pathname'),lang:await t.ev1('document.documentElement.lang'),text:await t.ev1(TEXT)||[],wide:await t.ev1(WIDE)||[],clip:await t.ev1(CLIP)||[],errs:t.errs()}
      if(SHOTS.test(r)) await t.shot(r.slice(1).replace(/\//g,'_')+'-'+k)
      const c=[]; for(let i=0;i<10;i++){const l=await t.ev1(CLICK(i)); if(l===null||l===undefined)break; c.push(l); await wait(250)} await wait(500)
      o[k].clicks=c; o[k].text2=await t.ev1(TEXT)||[]; o[k].errs2=t.errs(); o[k].dead=await t.ev1(`/Application error|Something went wrong|Algo salió mal/.test(document.body.innerText)`) }
    res.push(o); if(res.length%20===0)console.log('done',res.length,'of',routes.length) } }
await Promise.all([1,2,3,4,5,6].map(worker))
// The switch itself
const sw={}; { const t=await tab(null,false); await t.go('/login'); sw.reqs0=t.errs(); const a=await t.ev1(TEXT); const tap=`[...document.querySelectorAll('button')].find(b=>/^\\s*(Español|English)\\s*$/.test(b.innerText))`
  sw.found=await t.ev1(`!!${tap}`); await t.ev1(`${tap}.click()`); await wait(2500); sw.es=await t.ev1(TEXT); await t.shot('switch-1-es'); await t.go('/login'); sw.kept=await t.ev1('document.documentElement.lang'); await t.ev1(`${tap}.click()`); await wait(1500); const c=await t.ev1(TEXT); sw.back=JSON.stringify(a)===JSON.stringify(c); sw.a=a; sw.c=c }
{ const t=await tab('es'); await t.go('/command'); sw.walk=[]; for(const l of ['/tasks','/inventory','/requests','/reservations','/team','/command','/ops','/admin']){ const ok=await t.ev1(`(()=>{try{window.next.router.push('${l}');return true}catch(e){return String(e)}})()`); await wait(2500); sw.walk.push([l,ok,await t.ev1('location.pathname'),(await t.ev1(TEXT)||[]).slice(0,6),t.errs().filter(x=>/^EXC/.test(x))]) } }
fs.writeFileSync('out/res.json',JSON.stringify({res,sw}))
const real=x=>x.filter(e=>!/^I18N|Failed to load resource|status of 4|status of 5/.test(e))
const bad=res.filter(o=>real(o.es.errs).length>real(o.en.errs).length||o.es.dead&&!o.en.dead)
console.log('ROUTES',res.length,'signed-out',res.filter(o=>o.en.at==='/login'&&o.r!=='/login').length,'EN loaded words on',res.filter(o=>o.en.errs.some(e=>/^I18N/.test(e))).length)
console.log('NEW ERRORS IN SPANISH',bad.length); bad.forEach(o=>console.log(o.r,real(o.es.errs).slice(0,3),o.es.dead))
const b2=res.filter(o=>real(o.es.errs2).filter(e=>/^EXC/.test(e)).length>real(o.en.errs2).filter(e=>/^EXC/.test(e)).length); console.log('NEW CRASHES ON CLICK',b2.length); b2.forEach(o=>console.log(o.r,o.es.clicks,real(o.es.errs2).filter(e=>/^EXC/.test(e)).slice(0,2)))
console.log('WIDER IN SPANISH'); res.filter(o=>o.es.wide.length&&+(o.es.wide[0].slice(3))>+((o.en.wide[0]||'by 0').slice(3))+3).forEach(o=>console.log('WIDE',o.r,'EN',o.en.wide[0]||0,JSON.stringify(o.es.wide)))
console.log('SWITCH',JSON.stringify({...sw,a:undefined,c:undefined,es:sw.es?.slice(0,14)}))

const EN=/(^|[^A-Za-z@./-])(the|of|and|to|no|not|for|with|all|add|is|are|from|by|on|in|at|new|open|save|send|show|hide|today|yet|this|that|your|you|or|any|set|up|view|edit|delete|close|next|last|week|day|days|unit|units|task|tasks|clean|cleans|guest|guests|owner|search|loading|check|done|late|time|name|note|notes|date|total|per|out|what|who|when|how|here|nothing|could|only|each|has|was)(?![A-Za-z@/-])/i
const left=new Map(); for(const o of res){const e=new Set(o.en.text.concat(o.en.text2)); for(const t of new Set(o.es.text.concat(o.es.text2))) if(e.has(t)&&EN.test(t)&&/[a-z]{2}/.test(t)){ if(!left.has(t))left.set(t,[]); left.get(t).push(o.r)}}
console.log('STILL ENGLISH',left.size); for(const [t,r] of left)console.log('LEFT',JSON.stringify(t.slice(0,160)),r.length,r.slice(0,2).join(' '))
const mix=new Map(); for(const o of res)for(const t of new Set(o.es.text.concat(o.es.text2)))if(/\b(the|of|with|from|your|this|that|and)\b/.test(t)&&!(left.has(t)))mix.set(t,o.r); console.log('MIXED',mix.size); for(const [t,r] of [...mix].slice(0,80))console.log('MIX',JSON.stringify(t.slice(0,200)),r)
for(const o of res){const c=o.es.clip.filter(x=>x);if(c.length>o.en.clip.length)console.log('CLIP',o.r,JSON.stringify(c.slice(0,5)))}
console.log('WORDS', res.reduce((a,o)=>a+o.es.text.length,0))
for(const f of fs.readdirSync('out').filter(f=>/\.jpg$/.test(f)&&(/-es/.test(f)||/^(plan|team|admin)-en/.test(f)))){const b=fs.readFileSync('out/'+f).toString('base64');console.log('IMG '+f+' '+b.length);for(let i=0;i<b.length;i+=8000)console.log('IMGD '+b.slice(i,i+8000))}
await wait(3000); ch.kill(); process.exit(0)
