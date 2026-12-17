// NEW UNITS TO PACER, end of day (Jon, 2026-12-16: "Once listing is up and created it should auto send email eod all
// live units to Pacer for review" · "Should share all details about property, cleaning fee, management fee, etc.
// Everything"). Pacer Revenue (Kyle, Justin) runs our pricing in PriceLabs; this is their brief for each new listing.
// Pure rules, no server imports, so lib/__tests__/pacer-new-units.test.mjs loads them with plain node.
//
// WHAT IS NEVER SENT: door codes, Wi-Fi, guest names, the owner's email or phone, the owning LLC and the agreement's
// special terms (team and accounting only on the onboarding record). The management fee IS sent: Jon asked for it.

export type PacerComp = { nickname: string; bedrooms: number | null; basePrice: number | null; cleaningFee: number | null; minNights: number | null }
export type PacerOnboard = { ownerName: string; liveDate: string; fee: number | null; home: { sqft: number; bedrooms: number; bathrooms: number; guests: number; beds: Record<string, number>; parking: string } | null }
export type PacerUnit = {
  id: string; nickname: string; building: string; title: string; address: string; unit: string; createdAt: string
  propertyType: string; bedrooms: number | null; bathrooms: number | null; accommodates: number | null; beds: string; sqft: number | null
  basePrice: number | null; weekendPrice: number | null; cleaningFee: number | null; extraGuestFee: number | null; guestsIncluded: number | null
  deposit: number | null; weeklyDiscount: number | null; monthlyDiscount: number | null; minNights: number | null; maxNights: number | null
  checkIn: string; checkOut: string; taxes: string; markups: string[]; channels: string[]; cover: string
  pricelabs: boolean; onboard: PacerOnboard | null; comps: PacerComp[]; flags: string[]
}

const num = (v: any): number | null => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v))
const str = (v: any, n = 200) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n)
/** "16:00" → "4:00 PM" (Guesty stores 24-hour times). */
export function clock(v: any): string {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(v ?? '').trim())
  if (!m) return str(v, 10)
  const h = Number(m[1]) % 24
  return `${h % 12 || 12}:${m[2]} ${h < 12 ? 'AM' : 'PM'}`
}
const BED: Record<string, string> = { KING_BED: 'King', QUEEN_BED: 'Queen', DOUBLE_BED: 'Full', SINGLE_BED: 'Twin', SOFA_BED: 'Sofa bed', BUNK_BED: 'Bunk', AIR_MATTRESS: 'Air mattress', FLOOR_MATTRESS: 'Floor mattress', TODDLER_BED: 'Toddler bed', CRIB: 'Crib', WATER_BED: 'Water bed', HAMMOCK: 'Hammock', COUCH: 'Couch' }
const CHANNEL: Record<string, string> = { airbnb2: 'Airbnb', airbnb: 'Airbnb', bookingCom: 'Booking.com', homeaway2: 'Vrbo', homeaway: 'Vrbo', expedia: 'Expedia', agoda: 'Agoda', googleVr: 'Google', hvmb: 'HVMB', misterbnb: 'Misterb&b' }

/** "King, Queen · 2 beds" from Guesty's listingRooms (bedrooms first, each bed type counted). */
export function bedsText(raw: any): string {
  const rooms: any[] = Array.isArray(raw?.listingRooms) ? raw.listingRooms : []
  const per: string[] = []
  let total = 0
  for (const r of rooms) {
    const beds: any[] = Array.isArray(r?.beds) ? r.beds : []
    const parts = beds.filter(b => Number(b?.quantity) > 0).map(b => { total += Number(b.quantity); return (Number(b.quantity) > 1 ? b.quantity + ' ' : '') + (BED[String(b?.type)] || str(b?.type, 30).toLowerCase().replace(/_/g, ' ')) })
    if (parts.length) per.push(parts.join(' + '))
  }
  return per.length ? per.join(', ') + ' · ' + total + (total === 1 ? ' bed' : ' beds') : ''
}

export function channelsOf(integrations: any): string[] {
  const list: any[] = Array.isArray(integrations) ? integrations : []
  return Array.from(new Set(list.map(i => CHANNEL[String(i?.platform || '')] || '').filter(Boolean)))
}

function markupsOf(raw: any): string[] {
  const m = raw?.markups && typeof raw.markups === 'object' ? raw.markups : {}
  const out: string[] = []
  // Audit 12-16: a new listing has markups {} and useAccountMarkups true, i.e. the account's markups apply, not none.
  if (raw?.useAccountMarkups === true && !Object.keys(m).length) return ['Account default markups']
  for (const [k, v] of Object.entries<any>(m)) {
    const pct = num(v?.amount ?? v?.value ?? v)
    if (pct !== null && pct !== 0) out.push((CHANNEL[k] || (k === 'manual' ? 'Direct' : k)) + ' ' + (pct > 0 ? '+' : '') + pct + (v?.units === 'FIXED' ? '' : '%'))
  }
  return out
}

/** One new listing's brief, from Guesty's raw listing, the onboarding record and the building's other units. */
export function pacerUnit(row: { id: string; nickname?: string | null; building?: string | null; raw: any }, x: { pricelabs: boolean; onboard: PacerOnboard | null; comps: PacerComp[] }): PacerUnit {
  const r = row.raw && typeof row.raw === 'object' ? row.raw : {}
  const p = r.prices || {}
  const t = r.terms || {}
  const sqft = num(r.areaSquareFeet)
  const minNights = num(t.minNights)
  const u: PacerUnit = {
    id: row.id, nickname: str(row.nickname || r.nickname, 80), building: str(row.building, 60), title: str(r.title, 120),
    address: str(r.address?.full, 200), unit: str(r.address?.unit || r.address?.apt, 30), createdAt: str(r.createdAt, 30),
    propertyType: str(r.propertyType, 40), bedrooms: num(r.bedrooms), bathrooms: num(r.bathrooms), accommodates: num(r.accommodates),
    beds: bedsText(r), sqft: sqft !== null ? Math.round(sqft) : null,
    basePrice: num(p.basePrice), weekendPrice: num(p.weekendBasePrice), cleaningFee: num(p.cleaningFee), extraGuestFee: num(p.extraPersonFee),
    guestsIncluded: num(p.guestsIncludedInRegularFee), deposit: num(p.securityDepositFee),
    weeklyDiscount: num(p.weeklyPriceFactor) !== null && Number(p.weeklyPriceFactor) < 1 ? Math.round((1 - Number(p.weeklyPriceFactor)) * 100) : null,
    monthlyDiscount: num(p.monthlyPriceFactor) !== null && Number(p.monthlyPriceFactor) < 1 ? Math.round((1 - Number(p.monthlyPriceFactor)) * 100) : null,
    minNights, maxNights: num(t.maxNights), checkIn: clock(r.defaultCheckInTime), checkOut: clock(r.defaultCheckOutTime),
    taxes: Array.isArray(r.taxes) && r.taxes.length ? 'Listing-specific' : r.useAccountTaxes ? 'Account default' : 'Not set',
    markups: markupsOf(r), channels: channelsOf(r.integrations),
    cover: str(r.picture?.regular || r.picture?.large || (Array.isArray(r.pictures) && (r.pictures[0]?.original || r.pictures[0]?.thumbnail)) || '', 500),
    pricelabs: x.pricelabs, onboard: x.onboard, comps: x.comps.slice(0, 12), flags: [],
  }
  u.flags = pacerFlags(u)
  return u
}

/** What Pacer should know is off before they price it (they are told, nothing is changed). */
export function pacerFlags(u: PacerUnit): string[] {
  const f: string[] = []
  if (!u.pricelabs) f.push('PriceLabs not marked set up yet')
  if (u.sqft !== null && (u.sqft > 8000 || u.sqft < 150)) f.push(`Square feet in Guesty (${u.sqft.toLocaleString('en-US')}) looks wrong`)
  if (u.onboard?.home?.bedrooms && u.bedrooms !== null && u.onboard.home.bedrooms !== u.bedrooms) f.push(`Owner says ${u.onboard.home.bedrooms} bedrooms, Guesty says ${u.bedrooms}`)
  if (!u.onboard) f.push('No owner onboarding record linked')
  else {
    if (!u.onboard.liveDate) f.push('No live date on the onboarding record')
    if (u.onboard.fee === null) f.push('No management fee on the onboarding record')
  }
  if (u.basePrice === null || u.basePrice <= 0) f.push('No base price')
  if (u.cleaningFee === null || u.cleaningFee <= 0) f.push('No cleaning fee')
  return f
}

/** The listings to send: created on or after `since`, active, not already sent. Oldest first. */
export function pickNew(rows: { id: string; raw: any }[], since: string, sent: Record<string, string>): string[] {
  return rows
    .filter(r => r.raw?.active !== false && String(r.raw?.createdAt || '') >= since && !sent[r.id])
    .sort((a, b) => String(a.raw?.createdAt || '').localeCompare(String(b.raw?.createdAt || '')))
    .map(r => r.id)
}

/** The Eastern-time day of an ISO time (a listing made at 7:56pm ET on the 16th is 00:56Z on the 17th). */
export const etDay = (iso: string) => { const d = new Date(iso); return isNaN(d.getTime()) ? String(iso).slice(0, 10) : new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(d) }
const esc = (s: string) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const money = (n: number | null) => (n === null ? '—' : '$' + n.toLocaleString('en-US', { maximumFractionDigits: 2 }))
const val = (v: any) => (v === null || v === undefined || v === '' ? '—' : esc(String(v)))
const day = (ymd: string) => { const d = new Date((ymd.slice(0, 10)) + 'T12:00:00Z'); return isNaN(d.getTime()) ? ymd : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) }

function rows(pairs: [string, string][]): string {
  return pairs.map(([k, v]) => `<tr><td style="padding:5px 12px 5px 0;color:#6b6b6b;font-size:13px;white-space:nowrap;vertical-align:top">${esc(k)}</td><td style="padding:5px 0;font-size:13px;color:#1a1a1a">${v}</td></tr>`).join('')
}

function unitHtml(u: PacerUnit): string {
  const ob = u.onboard
  const home = ob?.home
  const ownerBeds = home ? Object.entries(home.beds || {}).filter(([, n]) => Number(n) > 0).map(([k, n]) => (Number(n) > 1 ? n + ' ' : '') + k).join(', ') : ''
  const head = `<h2 style="margin:28px 0 4px;font-size:18px;color:#1a1a1a">${esc(u.nickname)}</h2><div style="font-size:13px;color:#6b6b6b;margin-bottom:10px">${esc(u.building || '')}${u.title ? ' · ' + esc(u.title) : ''}${u.createdAt ? ' · created ' + esc(day(etDay(u.createdAt))) : ''}</div>`
  const cover = u.cover ? `<img src="${esc(u.cover)}" alt="" width="320" style="display:block;border-radius:8px;margin:0 0 12px;max-width:100%">` : ''
  const flags = u.flags.length ? `<div style="background:#fff6e5;border:1px solid #f0d9a8;border-radius:8px;padding:8px 12px;margin:0 0 12px;font-size:13px;color:#7a5200"><b>Check:</b> ${u.flags.map(esc).join(' · ')}</div>` : ''
  const property = rows([
    ['Address', val(u.address) + (u.unit ? ' · Unit ' + esc(u.unit) : '')],
    ['Type', val(u.propertyType)],
    ['Bedrooms / baths', `${val(u.bedrooms)} bd · ${val(u.bathrooms)} ba`],
    ['Beds', val(u.beds)],
    ['Sleeps', val(u.accommodates)],
    ['Square feet', u.sqft === null ? '—' : esc(u.sqft.toLocaleString('en-US'))],
    ['Check-in / out', `${val(u.checkIn)} / ${val(u.checkOut)}`],
    ['Channels connected', u.channels.length ? esc(u.channels.join(', ')) : 'None yet'],
  ])
  const pricing = rows([
    ['Base price (weekday / weekend)', `${money(u.basePrice)} / ${money(u.weekendPrice)}`],
    ['Cleaning fee (guest)', money(u.cleaningFee)],
    ['Extra guest fee', u.extraGuestFee ? `${money(u.extraGuestFee)} per night after ${val(u.guestsIncluded)} guest${u.guestsIncluded === 1 ? '' : 's'}` : 'None'],
    ['Security deposit', money(u.deposit)],
    ['Min / max nights', `${val(u.minNights)} / ${val(u.maxNights)}`],
    ['Weekly / monthly discount', `${u.weeklyDiscount === null ? '—' : u.weeklyDiscount + '%'} / ${u.monthlyDiscount === null ? '—' : u.monthlyDiscount + '%'}`],
    ['Channel markups', u.markups.length ? esc(u.markups.join(' · ')) : 'None'],
    ['Taxes', val(u.taxes)],
    ['PriceLabs', u.pricelabs ? 'Set up' : '<b style="color:#a11">Not set up yet</b>'],
  ])
  const deal = ob ? rows([
    ['Owner', val(ob.ownerName)],
    ['Live date', ob.liveDate ? esc(day(ob.liveDate)) : '—'],
    ['Management fee', ob.fee === null ? '—' : esc(String(ob.fee).replace(/\.0+$/, '')) + '% of revenue'],
    ...(home ? [
      ['Owner says', `${val(home.bedrooms)} bd · ${val(home.bathrooms)} ba · sleeps ${val(home.guests)}${home.sqft ? ' · ' + esc(Number(home.sqft).toLocaleString('en-US')) + ' sq ft' : ''}`] as [string, string],
      ['Owner beds', val(ownerBeds)] as [string, string],
      ['Parking', val(home.parking)] as [string, string],
    ] : []),
  ]) : '<div style="font-size:13px;color:#6b6b6b">No owner onboarding record is linked to this listing.</div>'
  const comps = u.comps.length ? `<table style="border-collapse:collapse;width:100%;font-size:12.5px"><tr style="color:#6b6b6b;text-align:left"><th style="padding:4px 8px 4px 0;font-weight:600">Unit</th><th style="padding:4px 8px;font-weight:600">Bd</th><th style="padding:4px 8px;font-weight:600">Base</th><th style="padding:4px 8px;font-weight:600">Cleaning</th><th style="padding:4px 0 4px 8px;font-weight:600">Min nights</th></tr>${u.comps.map(c => `<tr style="border-top:1px solid #eee"><td style="padding:4px 8px 4px 0">${esc(c.nickname)}</td><td style="padding:4px 8px">${val(c.bedrooms)}</td><td style="padding:4px 8px">${money(c.basePrice)}</td><td style="padding:4px 8px">${money(c.cleaningFee)}</td><td style="padding:4px 0 4px 8px">${val(c.minNights)}</td></tr>`).join('')}</table>` : '<div style="font-size:13px;color:#6b6b6b">No other units of ours in this building.</div>'
  const h3 = (t: string) => `<h3 style="margin:16px 0 4px;font-size:13px;text-transform:uppercase;letter-spacing:.04em;color:#6b6b6b">${t}</h3>`
  return head + cover + flags + h3('Property') + `<table style="border-collapse:collapse">${property}</table>` + h3('Pricing in Guesty') + `<table style="border-collapse:collapse">${pricing}</table>` + h3('Owner and agreement') + (ob ? `<table style="border-collapse:collapse">${deal}</table>` : deal) + h3('Our other units in the building') + comps
}

export function pacerSubject(units: PacerUnit[], ymd: string): string {
  return units.length === 1 ? `New unit for pricing review: ${units[0].nickname}` : `${units.length} new units for pricing review — ${day(ymd)}`
}

export function pacerHtml(units: PacerUnit[], ymd: string): string {
  const intro = `<p style="font-size:14px;color:#1a1a1a;margin:0 0 6px">Hi Kyle and Justin,</p><p style="font-size:14px;color:#1a1a1a;margin:0 0 6px">${units.length === 1 ? 'A new listing was' : units.length + ' new listings were'} created in Guesty${units.every(u => u.createdAt && etDay(u.createdAt) === ymd) ? ` today (${esc(day(ymd))})` : ''}. Everything we have on ${units.length === 1 ? 'it' : 'each'} is below, for your pricing review and PriceLabs setup before it goes live. Reply to this email with any questions or changes.</p>`
  return `<div style="font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;max-width:680px;margin:0 auto;padding:8px">${intro}${units.map(unitHtml).join('<hr style="border:none;border-top:1px solid #e5e5e5;margin:28px 0 0">')}<p style="font-size:12px;color:#8a8a8a;margin:28px 0 0">Sent by Lighthouse at the end of the day a listing is created. Stay Hospitality.</p></div>`
}
