// WHICH FILES BELONG TO WHICH PART OF THE APP. A file goes to the first part whose screens reach it, field team first,
// so the words the team needs most sit in the smallest files and get checked hardest.
import fs from 'node:fs'
import path from 'node:path'
import { extractSource, walk, importsOf, apiCallsOf, root } from './extract-lib.mjs'

const rel = f => path.relative(root, f)
// Owner, guest and vendor pages: read by people outside the team, in the language Stay writes to them.
export const OUTSIDE = /^app\/(book|catalog|delivery|g|guide|job|join|m|new-order|order|owner-orders|parking|permit|portal|private|r|report|salato|share|vendor|verify|welcome|tools)(\/|$)/
// Pieces of team screens that show what an owner, a guest or a viewer will see, in the language it goes out in. Their
// outer element carries translate="no", so Spanish leaves them alone.
export const AS_SENT = new Set(['GuidebookView', 'GuideView', 'GuideMobile', 'GuestOrderForm', 'FreeTool', 'SalesCmaSlides', 'WeeklyDeck', 'ReportView', 'SalesMagazine'].map(x => 'components/' + x + '.tsx'))
const FIELD = 'login no-access command plan schedule scheduler day tasks task-questions checklist ops-board ops market maintenance upkeep requests inventory count kit glitches lost-found lot lots walk walks field audit audits board blocked team timecards team-add learn hire ir inv facts doorcode messages briefs training scoreboard orders orders-live project fixes bulletin account vendors front-desk approve library'.split(' ')
const DESKS = 'garden inbox reservations reservation-emails reviews welcome-calls claims cs-review guests contacts guest-orders faq refunds buildings listings admin channels photos photo guidebooks onboard onboarding ffe catalogs owner-onboarding owner-notes owners weekly labor cleaners clean-invoices billing boards gm kpi history eve learning'.split(' ')
export const partOfPage = p => { if (OUTSIDE.test(p)) return null; const top = p.replace(/^app\//, '').split('/')[0]; return FIELD.includes(top) ? 'field' : DESKS.includes(top) ? 'desks' : 'rest' }

function reach(starts) {
  const seen = new Set(), st = starts.slice()
  while (st.length) { const f = st.pop(); if (seen.has(f)) continue; seen.add(f); for (const y of importsOf(f)) st.push(y) }
  return seen
}
const UI = f => /^(app|components)\/.*\.tsx$/.test(f) || /^components\/.*\.ts$/.test(f)
/** { core: [files], field: [...], desks: [...], rest: [...] } screens only */
export function screenFiles() {
  const pages = walk('app', p => /(page|layout|error|loading|not-found)\.tsx$/.test(p)).map(p => p.split(path.sep).join('/'))
  const taken = new Set(), out = {}
  const give = (name, starts) => { const l = []; for (const f of reach(starts.map(x => path.join(root, x)))) { const r = rel(f); if (!taken.has(r) && !AS_SENT.has(r) && (UI(r) || /^lib\/(?!eve\/|adx\/|briefs\/|__tests__)/.test(r))) { taken.add(r); l.push(r) } } out[name] = l.sort() }
  give('core', ['components/Shell.tsx', 'app/layout.tsx'])
  for (const part of ['field', 'desks', 'rest']) give(part, pages.filter(p => partOfPage(p) === part))
  return out
}
const memo = new Map()
export function linesOf(f) { if (!memo.has(f)) memo.set(f, extractSource(f, fs.readFileSync(path.join(root, f), 'utf8'))); return memo.get(f) }

// Text Lighthouse makes on the server and a team screen then shows: statuses, reasons, labels, errors. Left out: what goes
// to someone outside the screens (mails, Slack, prompts for the AI, ads, sales pages, exports) and files with their own Spanish.
const NOT_SHOWN = /^(lib\/(i18n|adx|eve\/(?!(unit360|needs|open-loops|learning))|briefs|ad-|sales|email|gmail|resend|slack|telegram|xlsx|guide\.|guidebook|onboarding-copy|onboarding-report|onboarding-catalog|training-|weekly-meeting-words|brief-lang|market-dash|dispatch-rules|command-center|bulletin-today|south-florida|places|brand-|garden\/(adam|morning|port|botanica|airbnb)|listing-ai|listingIntel|photo-(order|import|search|kit)|ffe-starter|agent-ops|agent-mode|ai-models|fix\/|api-v1|owner-(audit|onboard-(mail|auth|entities)|contacts)|onboard-mail|guest-orders|guest-reply|guest-name|review-reply|drr|supabase|marketing-calendar|history-timeline|starter-kit|amenity|guesty-(amenities|v3)|ota-playbook|ship-|dbpr|building-licenses|need-list|need-buy|agent-desk|boards-agents|cos-|zip|homebase|breezeway\.|guesty\.)|app\/api\/(public|cron|telegram|slack|eve|agent|ads|adx|sales|reports?|guidebook|tools|fix|r|report-|optimize|listing|webhooks?|v1|drr|book|onboard|owner|join|marketing|settings\/system-check|garden|billing\/export|projections|links)(?![a-z]*-next))|(mail|prompt|copy|seed|report)[a-z-]*\.ts$/
export const serverFiles = () => walk('lib', p => /\.ts$/.test(p)).concat(walk('app/api', p => /route\.ts$/.test(p))).map(f => f.split(path.sep).join('/')).filter(f => !NOT_SHOWN.test(f))
/** One server line a person could read: not a prompt, not a query, not a log. */
export const readable = k => k.length <= 260 && !/^(You are|Return|Respond|Reply with|Output|Write |JSON|Rules?:|Never |SELECT|Bearer|application|Given )/.test(k) && !/\b(JSON|null|undefined|jsonb|https?:)\b/.test(k) && !/^[a-z_,.()*!:\s]+$/.test(k.replace(/\{\d\}/g, '')) || /^[a-z' ]{4,60}$/.test(k.replace(/\{\d\} ?/g, ''))
