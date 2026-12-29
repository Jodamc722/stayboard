// NEW UNITS TO PACER (Jon, 2026-12-16: "Once listing is up and created it should auto send email eod all live units to
// Pacer for review"). Pacer Revenue (Kyle, Justin) runs our pricing in PriceLabs; this is their brief for each new listing.
// Pure rules, no server imports, so lib/__tests__/pacer-new-units.test.mjs loads them with plain node.
//
// Jon, 2026-12-23:
//  - THE LOOK is the branded email of Dec 17 that Pacer liked: logo, intro, a button, a UNIT DETAILS table, signature.
//  - ONE EMAIL PER PROPERTY. Units at the same address go together, each with its own link and its own table, and one line
//    says whether they share an owner. Owner names are never in it.
//  - SENT ONCE A LISTING IS FINISHED, not when it is created (a new listing has no beds, photos or live date yet), and
//    never twice for the same unit.
//
// WHAT IS NEVER SENT: owner names or contacts, the management fee, door codes, Wi-Fi, guest names, agreement terms.

export type PacerHome = { sqft: number; bedrooms: number; bathrooms: number; guests: number; beds: Record<string, number> }
/** `ownerKey` only tells owners apart; it is never printed. `home` is null until the owner has filled in the form. */
export type PacerOnboard = { ownerKey: string; liveDate: string; home: PacerHome | null }
export type PacerComp = { nickname: string; bedrooms: number | null; minNights: number | null }
export type PacerUnit = {
  id: string; nickname: string; name: string; title: string; street: string; city: string; propertyKey: string
  bedrooms: number | null; bathrooms: number | null; accommodates: number | null; beds: string; sqft: number | null
  basePrice: number | null; cleaningFee: number | null; minNights: number | null; photos: number
  ownerKey: string; liveDate: string; comps: PacerComp[]; holds: string[]
}

const num = (v: any): number | null => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v))
const str = (v: any, n = 200) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n)
const BED: Record<string, string> = { KING_BED: 'King', QUEEN_BED: 'Queen', DOUBLE_BED: 'Full', SINGLE_BED: 'Twin', SOFA_BED: 'Sofa bed', BUNK_BED: 'Bunk', AIR_MATTRESS: 'Air mattress', FLOOR_MATTRESS: 'Floor mattress', TODDLER_BED: 'Toddler bed', CRIB: 'Crib', WATER_BED: 'Water bed', HAMMOCK: 'Hammock', COUCH: 'Couch' }
const count = (n: number, name: string) => `${n} ${name}${n > 1 ? 's' : ''}`

/** "1 King + 2 Twins" from Guesty's rooms, or from the owner's form while Guesty has none. */
export function bedsText(raw: any, home?: PacerHome | null): string {
  const per = new Map<string, number>()
  for (const r of Array.isArray(raw?.listingRooms) ? raw.listingRooms : []) for (const b of Array.isArray(r?.beds) ? r.beds : []) {
    const q = Number(b?.quantity), name = BED[String(b?.type)] || str(b?.type, 30).toLowerCase().replace(/_/g, ' ')
    if (q > 0 && name) per.set(name, (per.get(name) || 0) + q)
  }
  if (!per.size && home) for (const [k, q] of Object.entries(home.beds || {})) if (Number(q) > 0) per.set(k, Number(q))
  return Array.from(per, ([k, q]) => count(q, k)).join(' + ')
}

const WORD: Record<string, string> = { street: 'st', avenue: 'ave', av: 'ave', drive: 'dr', road: 'rd', boulevard: 'blvd', court: 'ct', lane: 'ln', place: 'pl', terrace: 'ter', highway: 'hwy', circle: 'cir', north: 'n', south: 's', east: 'e', west: 'w', northeast: 'ne', northwest: 'nw', southeast: 'se', southwest: 'sw' }
/** The street with its unit taken off: "200 SE 9th St #2" → "200 SE 9th St". */
const bareStreet = (v: any) => str(v).split(',')[0].replace(/\s*(#|\b(apt|apartment|unit|units|suite|ste|ph)\b).*$/i, '').trim()
/** Same building or lot, however Guesty wrote it: "400 Example Avenue" and "400 Example Ave #306" are one property. */
export function propertyKey(address: any, id: string): string {
  const s = bareStreet(address?.street || address?.full).toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter(Boolean).map(w => WORD[w] || w).join(' ')
  if (!/^\d/.test(s) || !s.includes(' ')) return 'id:' + id
  return s + '|' + (str(address?.zipcode, 10) || str(address?.city, 40).toLowerCase())
}
/** "Tower 1101 - 2BR" → "Tower 1101". */
export const cleanName = (nickname: string) => str(nickname, 80).replace(/\s+-\s+(studio|\d+\s*br)\b.*$/i, '')

/** One new listing, from Guesty's raw listing, the onboarding record and our other units at the same address. */
export function pacerUnit(row: { id: string; nickname?: string | null; raw: any }, x: { onboard: PacerOnboard | null; comps: PacerComp[] }): PacerUnit {
  const r = row.raw && typeof row.raw === 'object' ? row.raw : {}
  const home = x.onboard?.home || null
  const sq = num(r.areaSquareFeet), sane = (n: number | null) => (n !== null && n >= 150 && n <= 8000 ? Math.round(n) : null)
  const nickname = str(row.nickname || r.nickname, 80)
  const u: PacerUnit = {
    id: row.id, nickname, name: cleanName(nickname), title: str(r.title, 120),
    street: bareStreet(r.address?.full) || bareStreet(r.address?.street), city: str(r.address?.city, 60), propertyKey: propertyKey(r.address, row.id),
    bedrooms: num(r.bedrooms), bathrooms: num(r.bathrooms), accommodates: num(r.accommodates), beds: bedsText(r, home),
    sqft: sane(home?.sqft || null) ?? sane(sq), basePrice: num(r.prices?.basePrice), cleaningFee: num(r.prices?.cleaningFee), minNights: num(r.terms?.minNights),
    photos: Array.isArray(r.pictures) ? r.pictures.length : 0,
    ownerKey: x.onboard?.ownerKey || '', liveDate: str(x.onboard?.liveDate, 10), comps: x.comps, holds: [],
  }
  u.holds = pacerHolds(u, { listed: r.isListed === true, ownerBedrooms: home ? home.bedrooms : null })
  return u
}

/** What still has to be done before a listing counts as finished. Empty = finished, so it can go to Pacer. */
export function pacerHolds(u: PacerUnit, x: { listed: boolean; ownerBedrooms: number | null }): string[] {
  const h: string[] = []
  if (u.photos < 5) h.push('photos')
  if (!u.title || u.title.toLowerCase() === u.nickname.toLowerCase() || u.title.toLowerCase() === u.name.toLowerCase()) h.push('guest title')
  if (u.bedrooms === null) h.push('bedrooms')
  else if (x.ownerBedrooms !== null && x.ownerBedrooms !== u.bedrooms) h.push(`bedrooms (owner says ${x.ownerBedrooms}, Guesty says ${u.bedrooms})`)
  if (!u.bathrooms) h.push('bathrooms')
  if (!u.accommodates) h.push('guest count')
  if (!u.beds) h.push('beds')
  if (!u.cleaningFee || u.cleaningFee <= 0) h.push('cleaning fee')
  // A unit with no onboarding record has no live date to wait for: being listed in Guesty is its sign.
  if (!u.liveDate && !x.listed) h.push('live date')
  return h
}

/** Listings created on or after `since`, active, not already sent. Oldest first. */
export function pickNew(rows: { id: string; raw: any }[], since: string, sent: Record<string, string>): string[] {
  return rows
    .filter(r => r.raw?.active !== false && String(r.raw?.createdAt || '') >= since && !sent[r.id])
    .sort((a, b) => String(a.raw?.createdAt || '').localeCompare(String(b.raw?.createdAt || '')))
    .map(r => r.id)
}

const daysTo = (ymd: string, today: string) => (/^\d{4}-\d{2}-\d{2}$/.test(ymd) ? Math.round((Date.parse(ymd + 'T12:00:00Z') - Date.parse(today + 'T12:00:00Z')) / 86400000) : null)
/** Soonest live date first, then by name, with a combined listing ("Cottage 1+2") after the units it is made of. */
const inOrder = (a: PacerUnit, b: PacerUnit) => (a.liveDate || '9999').localeCompare(b.liveDate || '9999') || Number(a.name.includes('+')) - Number(b.name.includes('+')) || a.name.localeCompare(b.name, undefined, { numeric: true })

/**
 * Tonight's emails, one per property, and who is waiting for what. A finished unit waits for its owner's other new
 * listings at the same property, so they arrive in one email, unless it goes live within 3 days.
 */
export function planPacer(units: PacerUnit[], today: string): { emails: PacerUnit[][]; waiting: { id: string; name: string; needs: string[] }[] } {
  const groups = new Map<string, PacerUnit[]>()
  for (const u of units) groups.set(u.propertyKey, [...(groups.get(u.propertyKey) || []), u])
  const emails: PacerUnit[][] = [], waiting: { id: string; name: string; needs: string[] }[] = []
  for (const g of Array.from(groups.values())) {
    const go: PacerUnit[] = []
    for (const u of g) {
      if (u.holds.length) { waiting.push({ id: u.id, name: u.name, needs: u.holds }); continue }
      const d = daysTo(u.liveDate, today)
      const sib = d !== null && d <= 3 ? [] : g.filter(o => o !== u && o.holds.length && u.ownerKey && o.ownerKey === u.ownerKey)
      if (sib.length) waiting.push({ id: u.id, name: u.name, needs: sib.map(o => `${o.name} to be finished`) })
      else go.push(u)
    }
    if (go.length) emails.push(go.sort(inOrder))
  }
  return { emails: emails.sort((a, b) => inOrder(a[0], b[0])), waiting }
}

/** The property's name from its units' names: "Harbor 306" and "Harbor 303" → "Harbor". */
export function propertyName(units: PacerUnit[]): string {
  if (units.length === 1) return units[0].name
  const w = units.map(u => u.name.split(' '))
  let i = 0
  while (i < w[0].length && w.every(x => x[i] === w[0][i])) i++
  return w[0].slice(0, i).join(' ') || units[0].street || units[0].name
}

const WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten']
const word = (n: number) => WORDS[n] || String(n)
const listOf = (a: string[]) => (a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1])
/** Whether the units share an owner, with no names. Nothing when we do not know every owner. */
export function ownerLine(units: PacerUnit[]): string {
  if (units.length < 2 || units.some(u => !u.ownerKey)) return ''
  const by = new Map<string, string[]>()
  for (const u of units) by.set(u.ownerKey, [...(by.get(u.ownerKey) || []), u.name])
  if (by.size === 1) return units.length === 2 ? 'Both listings have the same owner.' : `All ${word(units.length)} listings have the same owner.`
  if (by.size === units.length) return units.length === 2 ? 'These two units have different owners.' : `Each of these ${word(units.length)} units has a different owner.`
  return `These units have ${word(by.size)} different owners. ` + Array.from(by.values()).filter(n => n.length > 1).map(n => `${listOf(n)} share one.`).join(' ')
}

const esc = (s: any) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const day = (ymd: string) => new Date(ymd + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
const isDay = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s)
const size = (u: PacerUnit) => (u.bedrooms === 0 ? 'studio' : `${u.bedrooms}BR`)

function compText(u: PacerUnit): string {
  const same = u.comps.filter(c => c.bedrooms === u.bedrooms).slice(0, 4)
  if (same.length) return `${listOf(same.map(c => cleanName(c.nickname)))}, same ${size(u)} layout`
  return listOf(u.comps.slice(0, 4).map(c => cleanName(c.nickname) + (c.bedrooms === null ? '' : c.bedrooms === 0 ? ' (studio)' : ` (${c.bedrooms}BR)`)))
}
function minText(u: PacerUnit): string {
  if (u.minNights && u.minNights > 1) return `${u.minNights} nights`
  const others = Array.from(new Set(u.comps.map(c => c.minNights || 0).filter(n => n > 1)))
  return 'None set yet, please recommend one' + (others.length === 1 ? `. Our other units here run ${others[0]} nights.` : '')
}
/** A planned date that has gone by is not a go-live date any more: say so instead of printing it as one. */
const goLive = (u: PacerUnit, today: string) => (!isDay(u.liveDate) ? 'To be confirmed' : u.liveDate < today ? `To be confirmed. It was planned for ${day(u.liveDate)}.` : day(u.liveDate))
export function unitRows(u: PacerUnit, today: string): [string, string][] {
  const rows: [string, string][] = [
    ['Address', [u.street, u.city].filter(Boolean).join(', ')],
    ['Layout', [u.bedrooms === 0 ? 'Studio' : `${u.bedrooms} bedroom${u.bedrooms === 1 ? '' : 's'}`, `${u.bathrooms} bath${u.bathrooms === 1 ? '' : 's'}`].join(', ') + ` · ${u.beds} · sleeps ${u.accommodates}` + (u.sqft ? ` · ${u.sqft.toLocaleString('en-US')} sq ft` : '')],
    ['Cleaning fee', u.cleaningFee ? '$' + u.cleaningFee.toLocaleString('en-US') : ''],
    ['Minimum stay', minText(u)],
    ['Comp', compText(u)],
    ['Base rate', u.basePrice ? 'Placeholder only in Guesty, not a real rate' : 'None in Guesty yet'],
    ['Go-live', goLive(u, today)],
    ['Guesty ID', u.id],
  ]
  return rows.filter(([, v]) => v)
}

export function pacerSubject(units: PacerUnit[], today: string): string {
  const first = units.map(u => u.liveDate).filter(d => isDay(d) && d >= today).sort()[0]
  const names = units.length === 1 ? `New listing to price: ${units[0].name}` : `New listings to price: ${listOf(units.map(u => u.name))}`
  return names + (first ? `, live ${units.length > 1 ? 'from ' : ''}${day(first).replace(/, \d{4}$/, '')}` : '')
}

const F = 'font-family:Arial,Helvetica,sans-serif;'
const para = (html: string, gap = 16) => `<p style="margin:0 0 ${gap}px 0;${F}font-size:15px;line-height:1.6;color:#142143">${html}</p>`
const button = (label: string, url: string) => `<table cellpadding="0" cellspacing="0" style="margin:0 0 22px 0"><tr><td bgcolor="#07185F" style="border-radius:6px"><a href="${esc(url)}" style="display:inline-block;padding:12px 22px;${F}font-size:15px;font-weight:bold;color:#ffffff;letter-spacing:.5px;text-decoration:none">${esc(label)}</a></td></tr></table>`
const details = (rows: [string, string][]) => `<p style="margin:0 0 6px 0;${F}font-size:11px;letter-spacing:2px;font-weight:bold;color:#6d7480">UNIT DETAILS</p><table width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 22px 0;border-top:1px solid #e6e1d6">${rows.map(([k, v]) => `<tr><td valign="top" style="padding:7px 14px 7px 0;border-bottom:1px solid #e6e1d6;${F}font-size:13px;line-height:20px;color:#6d7480;white-space:nowrap">${esc(k)}</td><td valign="top" style="padding:7px 0;border-bottom:1px solid #e6e1d6;${F}font-size:14px;line-height:20px;color:#142143">${esc(v)}</td></tr>`).join('')}</table>`

/** One property's email. `origin` is Lighthouse's public address (for the logo and photo). */
export function pacerHtml(units: PacerUnit[], today: string, origin: string): string {
  const site = origin.replace(/\/+$/, ''), many = units.length > 1, u0 = units[0]
  const soon = (u: PacerUnit) => { const d = daysTo(u.liveDate, today); return d !== null && d <= 7 }
  const intro = many
    ? `We have ${word(units.length)} new listings ready for pricing at <strong>${esc(propertyName(units))}</strong>${u0.city ? ' in ' + esc(u0.city) : ''}. Each one has its own link and details below.`
    : `We have a new listing ready for pricing: <strong>${esc(u0.name)}</strong>, a ${size(u0)}${u0.city ? ' in ' + esc(u0.city) : ''}${isDay(u0.liveDate) && u0.liveDate >= today ? `, going live <strong>${esc(day(u0.liveDate))}</strong>` : ''}.`
  const tag = (u: PacerUnit) => (soon(u) ? ` <span style="font-size:12px;font-weight:bold;letter-spacing:.5px;color:#a3341f">URGENT, PLEASE PRICE FIRST</span>` : '')
  const block = (u: PacerUnit) => (many ? `<div style="margin:6px 0 14px 0;border-top:2px solid #0a175f;padding-top:16px;${F}font-size:19px;line-height:26px;font-weight:bold;color:#0a175f">${esc(u.name)}${tag(u)}</div>` : '')
    + button('Open the listing in Guesty', 'https://app.guesty.com/properties/' + u.id) + details(unitRows(u, today))
  const owners = ownerLine(units)
  const line = `${F}font-size:13px;line-height:20px`
  return `<table width="100%" cellpadding="0" cellspacing="0" bgcolor="#FBF7F4"><tr><td align="center" bgcolor="#FBF7F4" style="padding:24px 12px"><table width="100%" cellpadding="0" cellspacing="0" bgcolor="#ffffff" style="max-width:600px;border-radius:10px;overflow:hidden;border:1px solid #e6e1d6">`
    + `<tr><td bgcolor="#0A175F" style="padding:28px 32px 24px 32px"><img src="${esc(site)}/stay-logo-white.png" width="150" height="63" alt="STAY HOSPITALITY" style="display:block;width:150px;height:auto;border:0;color:#ffffff;${F}font-size:14px;letter-spacing:3px;font-weight:bold"><table cellpadding="0" cellspacing="0" style="margin-top:18px"><tr><td width="48" height="2" bgcolor="#F3EADB" style="width:48px;height:2px;font-size:0;line-height:0">&nbsp;</td></tr></table></td></tr>`
    + `<tr><td bgcolor="#ffffff" style="padding:30px 32px 28px 32px">${para('Hi Kyle and Justin,')}${para(intro)}${owners ? para(esc(owners)) : ''}${!many && soon(u0) ? para('<strong>This one is urgent, so please price it first.</strong>') : ''}${units.map(block).join('')}`
    + para(`Please set the pricing in PriceLabs, and reply here once it's saved and synced. Our team manages the calendar${many ? 's' : ''}, so please don't open or change availability.`) + para('Thanks,', 4)
    + `<table cellpadding="0" cellspacing="0" border="0" width="100%" style="margin:14px 0 4px 0;border-top:1px solid #e6e1d6"><tr><td style="padding-top:20px"><table cellpadding="0" cellspacing="0" border="0"><tr><td valign="top" width="68" style="padding:2px 14px 0 0"><img src="${esc(site)}/sig-jon-mcgill.png" width="68" height="68" alt="Jon McGill" style="display:block;width:68px;height:68px;border:0;border-radius:50%"></td><td valign="top" style="padding:0 0 0 14px;border-left:2px solid #0a175f"><div style="${F}font-size:17px;line-height:22px;font-weight:bold;color:#142143">Jon McGill</div><div style="${F}font-size:13px;line-height:18px;color:#6d7480">General Manager</div><div style="${line};padding-top:6px"><a href="tel:+19543912116" style="color:#142143;text-decoration:none">(954) 391-2116</a></div><div style="${line}"><a href="mailto:jon@stay-hospitality.com" style="color:#142143;text-decoration:none">jon@stay-hospitality.com</a></div><div style="${line}"><a href="https://www.stay-hospitality.com/" style="color:#142143;text-decoration:none;font-weight:bold">stay-hospitality.com</a></div></td></tr></table></td></tr></table></td></tr>`
    + `<tr><td bgcolor="#0A175F" align="center" style="padding:22px 32px"><div style="${F}font-size:11px;letter-spacing:3px;font-weight:bold;color:#ffffff">STAY HOSPITALITY</div><div style="${F}font-size:12px;line-height:18px;padding-top:6px"><a href="https://www.stay-hospitality.com/" style="color:#c9cfe6;text-decoration:none">stay-hospitality.com</a></div></td></tr></table></td></tr></table>`
}
