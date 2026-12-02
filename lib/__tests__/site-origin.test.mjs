// node lib/__tests__/site-origin.test.mjs
// An owner email must never carry a per-deployment Vercel address (2026-12-01: reminders went out with dead links).
import { siteOrigin, PUBLIC_SITE } from '../site-origin.ts'
let pass = 0, fail = 0
const ok = (n, c, x) => { if (c) pass++; else { fail++; console.error('FAIL', n, x === undefined ? '' : JSON.stringify(x)) } }
delete process.env.NEXT_PUBLIC_SITE_URL
ok('cron arrives on a deployment host → public address', siteOrigin('https://stayboard-l99w6c36y-jodamc722s-projects.vercel.app') === PUBLIC_SITE)
ok('git-branch alias → public address', siteOrigin('https://stayboard-git-main-jodamc722s-projects.vercel.app/') === PUBLIC_SITE)
ok('the public address stays', siteOrigin('https://lighthouse-stay.vercel.app') === PUBLIC_SITE)
ok('a custom domain is kept', siteOrigin('https://owners.stay-hospitality.com/') === 'https://owners.stay-hospitality.com')
ok('localhost is kept', siteOrigin('http://localhost:3000') === 'http://localhost:3000')
ok('nothing given → public address', siteOrigin('') === PUBLIC_SITE && siteOrigin(null) === PUBLIC_SITE && siteOrigin('not a url') === PUBLIC_SITE)
process.env.NEXT_PUBLIC_SITE_URL = 'https://portal.example.com/'
ok('the setting wins, without its slash', siteOrigin('https://stayboard-abc.vercel.app') === 'https://portal.example.com')
console.log(`site-origin: ${pass} passed, ${fail} failed`); if (fail) process.exit(1)
