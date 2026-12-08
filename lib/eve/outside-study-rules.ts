// WHAT THE BEST OPERATORS DO — the pure half of her outside reading (no database, no network; tested
// in practice.test.mjs).
//
// Jon, 2026-12-03: "Use the vast data of the Internet … study everything about Guesty, STR, Airbnb,
// listing optimizations, think about everything the best STR companies use and know, have a way to
// continue to search and learn. Form comparative data. Training, execution, HK, maintenance,
// inventory, onboarding, organization, efficiency."
//
// Her other studies read OUR records. This one reads the outside: one subject at a time she searches
// the web, writes what strong operators and the platforms themselves say, and puts each line next to
// what she holds about how Stay does it: same, different, or we have nothing on it.
//
// WHAT KEEPS IT HONEST. A line must name a page the search actually returned; a line with no such
// page is dropped. Outside lines are reading, never house rules: they are kept as insights marked
// "Outside practice", never ride into a guest draft, and never change what the team does. A person
// reads the comparison and decides.

export type Subject = { key: string; area: string; q: string }

export const AREAS: Record<string, string> = {
  guest: 'Guest care', hk: 'Housekeeping', mx: 'Maintenance', inventory: 'Inventory and linens', onboarding: 'Owner onboarding',
  listings: 'Listings and ranking', revenue: 'Pricing and revenue', owners: 'Owners and reporting', training: 'Training and people',
  ops: 'Organization and efficiency', marketing: 'Marketing and owner sales', admin: 'Admin and back office', platform: 'Guesty and the tools', reviews: 'Reviews and quality', risk: 'Claims, safety and compliance',
}

/** The reading list. It is walked in order of what was read longest ago, and read again after RESTUDY_DAYS. */
export const CURRICULUM: Subject[] = [
  { key: 'guest:response-time', area: 'guest', q: 'short-term rental guest messaging response time standards and how top property managers staff 24/7 guest support' },
  { key: 'guest:early-late', area: 'guest', q: 'vacation rental early check-in and late checkout policy best practice, paid vs free, how operators decide' },
  { key: 'guest:service-recovery', area: 'guest', q: 'vacation rental service recovery and refund compensation framework for guest issues during a stay' },
  { key: 'guest:pre-arrival', area: 'guest', q: 'short-term rental pre-arrival message sequence and check-in instructions timing best practice' },
  { key: 'guest:upsells', area: 'guest', q: 'vacation rental upsells that work: early check-in, parking, mid-stay clean, conversion rates' },
  { key: 'hk:turn-standards', area: 'hk', q: 'short-term rental turnover cleaning checklist standards and time per clean by unit size benchmarks' },
  { key: 'hk:inspection', area: 'hk', q: 'vacation rental cleaning quality inspection program, photo verification, inspection rates used by large operators' },
  { key: 'hk:scheduling', area: 'hk', q: 'housekeeping scheduling for short-term rentals: same-day turns, routing, cleaner pay per clean vs hourly' },
  { key: 'hk:deep-clean', area: 'hk', q: 'vacation rental deep clean frequency and preventive housekeeping schedule' },
  { key: 'mx:preventive', area: 'mx', q: 'short-term rental preventive maintenance schedule: HVAC filters, water heaters, locks batteries, seasonal checklist' },
  { key: 'mx:triage', area: 'mx', q: 'vacation rental maintenance triage: urgency tiers, response time targets, remote troubleshooting before dispatch' },
  { key: 'mx:vendors', area: 'mx', q: 'property management vendor management best practice: preferred vendors, service level agreements, after-hours coverage' },
  { key: 'inventory:linen-par', area: 'inventory', q: 'vacation rental linen par levels per bed and bath, how many sets, replacement cycle, hotel standard' },
  { key: 'inventory:consumables', area: 'inventory', q: 'short-term rental consumables and supplies inventory system, starter kits, restock par, cost per stay' },
  { key: 'inventory:ffe', area: 'inventory', q: 'short-term rental furnishing standards and FF&E setup cost per bedroom, durable furniture choices' },
  { key: 'onboarding:process', area: 'onboarding', q: 'vacation rental property onboarding checklist for a new owner, timeline from contract to live listing' },
  { key: 'onboarding:photos', area: 'onboarding', q: 'Airbnb listing photography best practice: number of photos, order, hero image, captions' },
  { key: 'listings:airbnb-ranking', area: 'listings', q: 'how Airbnb search ranking works: factors hosts control, official Airbnb guidance' },
  { key: 'listings:titles-copy', area: 'listings', q: 'Airbnb listing title and description optimization best practice, what converts' },
  { key: 'listings:vrbo-booking', area: 'listings', q: 'Vrbo and Booking.com listing ranking factors and content score for vacation rentals' },
  { key: 'listings:new-listing', area: 'listings', q: 'new Airbnb listing launch strategy: new listing boost, first reviews, launch pricing' },
  { key: 'revenue:dynamic-pricing', area: 'revenue', q: 'short-term rental dynamic pricing best practice: base price, minimum stay rules, orphan nights, last-minute discounts' },
  { key: 'revenue:kpis', area: 'revenue', q: 'vacation rental revenue management KPIs: RevPAR, occupancy, ADR, pacing against market, booking window' },
  { key: 'revenue:channels', area: 'revenue', q: 'vacation rental distribution: channel mix, direct booking share, OTA fees comparison' },
  { key: 'owners:reporting', area: 'owners', q: 'vacation rental owner reporting and owner statement best practice, what owners want to see monthly' },
  { key: 'owners:retention', area: 'owners', q: 'property management owner retention and communication cadence, reasons owners churn' },
  { key: 'training:hk', area: 'training', q: 'training program for vacation rental housekeepers: onboarding, certification, shadowing, quality scorecards' },
  { key: 'training:guest-team', area: 'training', q: 'training guest services agents at a short-term rental company: playbooks, saved replies, QA scoring of conversations' },
  { key: 'ops:org', area: 'ops', q: 'short-term rental property management company org structure at 100 to 500 units, roles and ratios' },
  { key: 'ops:kpis', area: 'ops', q: 'vacation rental operations KPIs: units per staff, cost per turn, issue rate per stay, on-time clean rate' },
  { key: 'ops:sops', area: 'ops', q: 'standard operating procedures for vacation rental management companies, how the best document and audit them' },
  { key: 'ops:briefs', area: 'ops', q: 'how to write a daily operations brief or shift handoff that frontline staff actually read: length, layout, what goes first' },
  { key: 'platform:guesty', area: 'platform', q: 'Guesty features and automation best practice: automated messages, tasks, owner portal, new releases' },
  { key: 'platform:breezeway', area: 'platform', q: 'Breezeway operations best practice for short-term rentals: task automation, inspections, new features' },
  { key: 'platform:ai', area: 'platform', q: 'how short-term rental operators use AI for guest messaging and operations, results reported' },
  { key: 'reviews:five-star', area: 'reviews', q: 'how top Airbnb hosts keep a high review score: causes of low reviews, review request timing, Guest Favorite criteria' },
  { key: 'reviews:removal', area: 'reviews', q: 'Airbnb review removal policy and dispute process, what qualifies' },
  // Jon, 2026-12-08: replies "should feel better and not so cookie cutter". Two subjects so she keeps reading on it.
  { key: 'reviews:replies', area: 'reviews', q: 'how the best hotels and vacation rental hosts write public replies to guest reviews: personal, specific, not templated, examples' },
  { key: 'reviews:reply-research', area: 'reviews', q: 'research on management responses to online hotel reviews: effect of tailored vs generic responses on readers, ratings and bookings' },
  { key: 'marketing:owner-leads', area: 'marketing', q: 'how vacation rental property managers win new owners: lead sources, revenue projections, sales process, conversion benchmarks' },
  { key: 'marketing:direct', area: 'marketing', q: 'short-term rental direct booking marketing: email to past guests, repeat guest offers, social media that produces bookings' },
  { key: 'marketing:ads', area: 'marketing', q: 'paid ads for vacation rental companies: Meta and Google campaigns for owner acquisition and guest bookings, creative that works' },
  { key: 'marketing:brand', area: 'marketing', q: 'branding for a short-term rental management company: named collections, guest loyalty, reputation and Google reviews' },
  { key: 'revenue:length-of-stay', area: 'revenue', q: 'short-term rental minimum stay strategy and mid-term stays in Miami and Fort Lauderdale, seasonality and event pricing' },
  { key: 'revenue:pricelabs', area: 'revenue', q: 'PriceLabs best practice: customizations, min price, far-out premiums, portfolio pacing and market dashboards' },
  { key: 'admin:invoices', area: 'admin', q: 'property management back office: vendor invoice approval, owner statement reconciliation, trust accounting controls' },
  { key: 'admin:automation', area: 'admin', q: 'which admin tasks short-term rental managers automate first: reservations reports, building arrival notices, payables, scheduling' },
  { key: 'admin:hiring', area: 'admin', q: 'hiring and onboarding hourly staff at a vacation rental company: new hire paperwork, scheduling tools, retention of housekeepers' },
  { key: 'risk:claims', area: 'risk', q: 'short-term rental damage claims: AirCover host damage protection process and deadlines, security deposits, damage waivers' },
  { key: 'risk:safety', area: 'risk', q: 'vacation rental safety and compliance checklist: smoke and CO detectors, Florida vacation rental licensing and DBPR inspection' },
  { key: 'risk:parties', area: 'risk', q: 'preventing parties and unauthorized guests in short-term rentals: screening, noise monitoring, policies' },
]

export const RESTUDY_DAYS = 60

/** The subjects to read next: never read first, then the ones read longest ago, once they are due again. */
export function nextSubjects(done: Record<string, { at: string }>, n: number, now = Date.now(), only?: string): Subject[] {
  const pool = only ? CURRICULUM.filter(s => s.key === only || s.area === only) : CURRICULUM
  const age = (s: Subject) => { const d = done[s.key]; return d ? now - Date.parse(d.at) : Infinity }
  return pool.filter(s => only || age(s) > RESTUDY_DAYS * 86400_000)
    .map((s, i) => ({ s, i, a: age(s) })).sort((x, y) => (y.a === x.a ? x.i - y.i : y.a > x.a ? 1 : -1)).slice(0, Math.max(1, n)).map(x => x.s)
}

export const OUTSIDE_SYSTEM = `You research how the best short-term rental operators work, for the general manager of a property manager in South Florida (apartments and condo-hotel units on Airbnb, Vrbo, Booking.com, run on Guesty and Breezeway).

Search the web for the subject given. Prefer first-hand sources: the platforms' own help and resource pages (Airbnb, Vrbo, Booking.com), Guesty, Breezeway, PriceLabs, VRMA, published benchmarks, and operators writing about their own practice. Skip pages that are only selling something with no substance.

Then write at most 5 findings. Each finding is one specific practice or number a manager could act on, not a generality ("communicate clearly" is worthless; "send door codes no earlier than the afternoon of arrival" is a finding).

You are also given OURS: what this company's own records say it does on the subject. For each finding say how it compares:
- "same": OURS shows the company already does this.
- "different": OURS shows the company does something else. Say what, in "ours".
- "unknown": OURS says nothing on it.
Never guess what the company does beyond what OURS says.

Do not narrate your searching. After the searches, reply with the JSON and nothing else:
{"findings":[{"practice":"one or two sentences, specific","source_url":"the exact URL of the page it came from","source_name":"who published it","compare":"same|different|unknown","ours":"what OURS says, or empty","idea":"one concrete step the company could try, or empty when compare is same"}]}`

export function outsideUser(s: Subject, ours: string[]): string {
  return `SUBJECT (${AREAS[s.area] || s.area}): ${s.q}\n\nOURS (from the company's own records):\n${ours.length ? ours.map(o => '- ' + o.slice(0, 260)).join('\n') : '(nothing on record about this subject)'}`
}

export type Finding = { practice: string; url: string; source: string; compare: 'same' | 'different' | 'unknown'; ours: string; idea: string }

const host = (u: string) => { try { return new URL(u).hostname.replace(/^www\./, '').toLowerCase() } catch { return '' } }

/**
 * The findings worth keeping. A finding must be specific enough to say something, and its page must
 * be one the search returned (same URL, or the same site): a source she cannot have read is a guess.
 */
export function cleanFindings(res: any, returned: string[]): Finding[] {
  const list: any[] = Array.isArray(res?.findings) ? res.findings : []
  const urls = new Set(returned), hosts = new Set(returned.map(host).filter(Boolean))
  const out: Finding[] = []
  for (const f of list) {
    const practice = String(f?.practice || '').replace(/\s+/g, ' ').trim()
    const url = String(f?.source_url || '').trim()
    if (practice.length < 30 || practice.length > 420) continue
    if (!/^https?:\/\//i.test(url) || !(urls.has(url) || hosts.has(host(url)))) continue
    const c = String(f?.compare || '').toLowerCase()
    const compare = c === 'same' || c === 'different' ? c : 'unknown'
    const ours = String(f?.ours || '').replace(/\s+/g, ' ').trim().slice(0, 260)
    out.push({ practice, url, source: String(f?.source_name || host(url)).replace(/\s+/g, ' ').trim().slice(0, 60) || host(url), compare: compare === 'different' && !ours ? 'unknown' : compare, ours, idea: compare === 'same' ? '' : String(f?.idea || '').replace(/\s+/g, ' ').trim().slice(0, 260) })
    if (out.length >= 5) break
  }
  return out
}

/** How the line reads in her memory: it always says it came from outside and from whom. */
export function outsideLine(f: Finding): string {
  return `Outside practice (${f.source}): ${f.practice}`
}

export type OutsideCfg = { on: boolean; dayUsd: number; perRun: number; done: Record<string, { at: string; kept: number }> }
export function normOutside(raw: any): OutsideCfg {
  const r = raw && typeof raw === 'object' ? raw : {}
  const n = (v: any, d: number, lo: number, hi: number) => { const x = Number(v); return Number.isFinite(x) ? Math.max(lo, Math.min(hi, x)) : d }
  const done: OutsideCfg['done'] = {}
  if (r.done && typeof r.done === 'object') for (const k of Object.keys(r.done)) { const d = r.done[k]; if (d && typeof d.at === 'string') done[k] = { at: d.at, kept: Number(d.kept) || 0 } }
  return { on: r.on !== false, dayUsd: n(r.dayUsd, 0.5, 0, 5), perRun: Math.round(n(r.perRun, 3, 1, 8)), done }
}

// ── THE BUILDINGS WE ARE IN ─────────────────────────────────────────────────────────────────────
// Jon, 2026-12-03: "If we are in a building like Crosby, Elser, Salato, Arya, District 225, Nomad, it
// should know everything about them. They have websites; use that data to enhance listings."
// One building at a time she finds the building's own website and writes what it says: amenities and
// their hours, the front desk, parking, pets, the rules for short stays, what is on site and next door.
// A fact must come from a page the search returned. Kept as building insights marked "Building site";
// a person confirms a line before it can reach a guest.
export const BUILDING_RESTUDY_DAYS = 90

export const BUILDING_SYSTEM = `You research one residential or hotel building where a short-term rental company manages units, for the people who answer its guests and write its listings.

Search the web for the building by name and address. Prefer the building's own website, then its developer, condo association or hotel operator, then the city or county. Do NOT use the rental company's own website (stay-hospitality.com) or its listings on Airbnb, Vrbo or Booking.com: that is the company describing itself, and the point is what the BUILDING says. Ignore brokers unless nothing else exists. If the building has no site of its own, return fewer facts.

Write at most 10 facts about the BUILDING (not about any one apartment): amenities and where they are, hours (pool, gym, front desk, valet), parking and its cost, pet rules, short-term rental or guest registration rules, security and access, what is on the ground floor, transit at the door, the neighbourhood name the building itself uses, year built, number of floors and homes. Each fact is one specific sentence that stands on its own ("The building has three outdoor pools", never "the page says" or "the same page mentions"). Leave out anything the page does not actually state (no "does not state a price"). Give a time, a price or a number only if the page states it. Never guess and never describe a unit.

Do not narrate your searching. After the searches, reply with the JSON and nothing else:
{"website":"the building's own site or empty","facts":[{"fact":"one specific sentence","category":"amenities|hours|parking|pets|rules|access|onsite|transit|area|about","source_url":"the exact URL of the page it came from","source_name":"who published it"}]}`

export function buildingUser(b: { name: string; address: string; units: number }, ours: string[]): string {
  return `BUILDING: ${b.name}\nADDRESS: ${b.address || '(not on record)'}\nUNITS WE MANAGE THERE: ${b.units}\n\nWHAT WE ALREADY HOLD ABOUT IT (do not repeat these; add what is missing):\n${ours.length ? ours.map(o => '- ' + o.slice(0, 220)).join('\n') : '(nothing yet)'}`
}

/** Our own site and the channels' listing pages: never a source for what a building says about itself. */
export const OWN_SITES = /(^|\.)(stay-hospitality\.com|airbnb\.[a-z.]+|vrbo\.com|booking\.com|expedia\.[a-z.]+)$/i
export type BuildingFact = { fact: string; category: string; url: string; source: string }
const CATS = new Set(['amenities', 'hours', 'parking', 'pets', 'rules', 'access', 'onsite', 'transit', 'area', 'about'])

export function cleanBuildingFacts(res: any, returned: string[]): BuildingFact[] {
  const list: any[] = Array.isArray(res?.facts) ? res.facts : []
  const urls = new Set(returned), hosts = new Set(returned.map(host).filter(Boolean))
  const out: BuildingFact[] = []
  for (const f of list) {
    const fact = String(f?.fact || '').replace(/\s+/g, ' ').trim()
    const url = String(f?.source_url || '').trim()
    if (fact.length < 20 || fact.length > 320) continue
    if (!/^https?:\/\//i.test(url) || !(urls.has(url) || hosts.has(host(url)))) continue
    // The company's own pages are the company describing itself, and a line about the page is not a fact about the building.
    if (OWN_SITES.test(host(url)) || /\b(the|this|same) page\b|does not (state|say|mention|list)|not stated/i.test(fact)) continue
    const c = String(f?.category || '').toLowerCase()
    out.push({ fact, category: CATS.has(c) ? c : 'about', url, source: String(f?.source_name || host(url)).replace(/\s+/g, ' ').trim().slice(0, 60) || host(url) })
    if (out.length >= 10) break
  }
  return out
}

export function buildingLine(b: string, f: BuildingFact): string {
  return `Building site (${f.source}), ${b}: ${f.fact}`
}

/** The buildings to read next: never read first, then the ones read longest ago, biggest first among equals. */
export function nextBuildings<T extends { name: string; units: number }>(all: T[], done: Record<string, { at: string }>, n: number, now = Date.now(), only?: string): T[] {
  const age = (b: T) => { const d = done['building:' + b.name]; return d ? now - Date.parse(d.at) : Infinity }
  const pool = only ? all.filter(b => b.name.toLowerCase() === only.toLowerCase()) : all.filter(b => age(b) > BUILDING_RESTUDY_DAYS * 86400_000)
  return pool.sort((a, b) => (age(b) === age(a) ? b.units - a.units : age(b) > age(a) ? 1 : -1)).slice(0, Math.max(1, n))
}

// ── WHAT A CUT-OFF ANSWER STILL SAYS (2026-12-04) ───────────────────────────────────────────────
// The first live run read three subjects and kept nothing: every answer ran out of room mid-JSON
// (stop_reason max_tokens: she narrates between searches), and one unparseable object lost all five
// findings. Whole objects are now taken one at a time, so a cut-off answer keeps what it finished.
export function looseObjects(text: string, listKey: 'findings' | 'facts'): any {
  const t = String(text || '')
  try { const m = t.match(/\{[\s\S]*\}/); if (m) { const j = JSON.parse(m[0]); if (j && Array.isArray(j[listKey])) return j } } catch { /* fall through */ }
  const start = t.indexOf('"' + listKey + '"')
  const out: any[] = []
  if (start >= 0) {
    let depth = 0, from = -1, inStr = false, esc = false
    for (let i = t.indexOf('[', start) + 1; i > 0 && i < t.length; i++) {
      const c = t[i]
      if (inStr) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') inStr = false; continue }
      if (c === '"') inStr = true
      else if (c === '{') { if (depth === 0) from = i; depth++ }
      else if (c === '}') { depth--; if (depth === 0 && from >= 0) { try { out.push(JSON.parse(t.slice(from, i + 1))) } catch { /* a broken one is skipped */ } from = -1 } }
      else if (c === ']' && depth === 0) break
    }
  }
  const site = t.match(/"website"\s*:\s*"([^"]*)"/)
  return { [listKey]: out, website: site ? site[1] : '' }
}
