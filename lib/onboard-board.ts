// THE ONBOARDING BOARD, READ (rules: lib/onboard-board-rules). Server only.
// Rows come from the open onboarding records; the readings from the Guesty listing mirror, the Breezeway list, the
// PriceLabs marks and the "sent to Pacer" log. A person's mark is one app_settings row per home and step
// ('onbmark:<code>:<unit>:<step>'), so two people ticking at once never overwrite each other.
// Leaves the server: owner names, dates, yes/no and the fee and tax figures. Never a tax ID, bank detail, code or email.
import 'server-only'
import { supabaseAdmin } from './supabase-admin'
import { getSettingFresh, setSetting } from './app-settings'
import { pageRows } from './db-page'
import { listRecords, readRecord } from './owner-onboard-server'
import { unitsOf, bareUnit, trackOf, type OORecord } from './owner-onboard'
import { unitListing } from './owner-onboard-listings'
import { priceLabsMarks, setPriceLabsMark } from './pricelabs-setup'
import { approvalText, approvalBlocks } from './channel-health'
import { readLive, isGone } from './channel-live'
import { readSteps, withMark, homeName, sortRows, common, isMark, isStep, B_STEPS, type BRow, type BMark, type BChannel, type BState, type BStepKey, type BFacts } from './onboard-board-rules'

const PREFIX = 'onbmark:'
const UNIT_RE = /^[A-Za-z0-9_-]{1,40}$/
const CH: { key: string; label: string }[] = [{ key: 'airbnb2', label: 'Airbnb' }, { key: 'homeaway2', label: 'Vrbo' }, { key: 'bookingCom', label: 'Booking.com' }, { key: 'expedia', label: 'Expedia' }, { key: 'googleVacationRentals', label: 'Google' }]
const num = (v: any) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v))
const taxSum = (v: any) => (Array.isArray(v) && v.length ? v.filter((t: any) => t?.units !== 'FIXED').reduce((a: number, t: any) => a + (Number(t?.amount) || 0), 0) : null)

async function marks(): Promise<Map<string, BMark>> {
  const out = new Map<string, BMark>()
  const { rows, truncated } = await pageRows<any>((a, b) => supabaseAdmin().from('app_settings').select('key,value').like('key', PREFIX + '%').order('key').range(a, b))
  if (truncated) throw new Error('Could not read all the marks. Try again.')
  for (const r of rows) try { const m = typeof r.value === 'string' ? JSON.parse(r.value) : r.value; if (m && isMark(m.s)) out.set(String(r.key).slice(PREFIX.length), { ...m, by: String(m.by || '').split('@')[0] }) } catch { /* a bad row reads as unmarked */ }
  return out
}

type Home = { rec: OORecord; unit: string; name: string; listingId: string; units: number }
/** The homes on one record: its units, then any Guesty listing made for it that is not one of them (a combo). */
function homesOf(rec: OORecord): Home[] {
  const prop = String(rec.attach?.property || '').trim(), us = unitsOf(rec), main = String(rec.attach?.listingId || '')
  const label = (u: unknown) => [prop, bareUnit(u)].filter(Boolean).join(' ') || rec.custom?.ownerName || 'Home'
  if (rec.custom?.paperworkOnly) return [{ rec, unit: 'u0', name: prop || label(rec.attach?.unitLabel), listingId: main, units: Math.max(1, us.length) }]
  const out: Home[] = us.length ? us.map((h, i) => ({ rec, unit: i === 0 ? 'u0' : 'u' + (h.uid || i), name: label(h.unit || (us.length > 1 ? i + 1 : rec.attach?.unitLabel)), listingId: unitListing(main, h, i), units: 1 }))
    : [{ rec, unit: 'u0', name: label(rec.attach?.unitLabel), listingId: main, units: 1 }]
  for (const s of rec.guestySkeletons || []) if (s.listingId && !out.some(h => h.listingId === s.listingId)) out.push({ rec, unit: s.listingId, name: s.nickname || prop, listingId: s.listingId, units: 1 })
  return out
}
const openRecords = async () => (await Promise.all((await listRecords()).filter(r => !r.archived && !r.completed).slice(0, 150).map(r => readRecord(r.code)))).filter((r): r is OORecord => !!r && !r.archived && !r.completedAt)

export async function boardRows(): Promise<{ rows: BRow[]; syncedAt: string }> {
  const db = supabaseAdmin()
  const homes = (await openRecords()).flatMap(homesOf)
  const ids = Array.from(new Set(homes.map(h => h.listingId).filter(Boolean)))
  const some = ids.length ? ids : ['none']
  const [ls, slim, bz, pl, pacer, mk, live] = await Promise.all([
    db.from('guesty_listings').select('id,nickname,building,bedrooms,address_city,last_optimized,pictures,synced_at,active:raw->>active,owners:raw->owners,prices:raw->prices,taxes:raw->taxes,uat:raw->>useAccountTaxes,acct:raw->accountTaxes,integrations:raw->integrations').in('id', some),
    db.from('guesty_listings').select('id,building,bedrooms,address_city,listed:raw->>isListed,uat:raw->>useAccountTaxes,fee:raw->prices->>cleaningFee').limit(1000), // deliberate cap: about 340 listings in all, and it only feeds the same-building comparison
    db.from('breezeway_properties').select('reference_property_id').in('reference_property_id', some),
    priceLabsMarks(), getSettingFresh<any>('pacer_new_units', null), marks(), readLive(),
  ])
  if (ls.error) throw new Error(ls.error.message)
  const L = new Map(((ls.data || []) as any[]).map(l => [String(l.id), l]))
  const all = ((slim.data || []) as any[]).filter(x => x.listed === 'true')
  // The tax rate our other homes in the same city use, when most of them carry their own.
  const cities = Array.from(new Set(Array.from(L.values()).map(l => String(l.address_city || '')).filter(Boolean)))
  const cityTax = new Map<string, number | null>()
  const ownIds = all.filter(x => cities.includes(String(x.address_city)) && x.uat === 'false' && !ids.includes(String(x.id))).map(x => String(x.id)).slice(0, 60)
  const own = ownIds.length ? ((await db.from('guesty_listings').select('id,address_city,taxes:raw->taxes').in('id', ownIds)).data || []) as any[] : []
  for (const c of cities) {
    const others = all.filter(x => x.address_city === c && !ids.includes(String(x.id)))
    const rates = own.filter(x => x.address_city === c).map(x => taxSum(x.taxes)).filter((x): x is number => x !== null)
    cityTax.set(c, rates.length * 2 > others.length ? common(rates) : null)
  }
  const inBz = new Set(((bz.data || []) as any[]).map(x => String(x.reference_property_id)))

  const rows = homes.flatMap((h): BRow[] => {
    const r = h.rec, l: any = L.get(h.listingId) || null, t = trackOf(r)
    // a listing that was made and then switched off is not a home being set up, unless it is one of the owner's units
    if (!h.unit.startsWith('u') && (!l || l.active === 'false')) return []
    const step = (k: string) => String(r.steps?.find(s => s.key === k)?.status || '')
    const like = l ? all.filter(x => x.building && x.building === l.building && x.bedrooms === l.bedrooms && !ids.includes(String(x.id))).map(x => Number(x.fee)).filter(x => x > 0) : []
    const channels: BChannel[] = l ? CH.map(c => {
      const e = (Array.isArray(l.integrations) ? l.integrations : []).find((i: any) => i?.platform === c.key), sub = e?.[c.key] || {}
      const st = String(sub.status || '').toUpperCase()
      if (!e || st === 'NOT_STARTED') return { ...c, state: 'off' }
      const says = c.key === 'airbnb2' ? approvalText(sub.approvalStatus) : null
      if (says && approvalBlocks(says)) return { ...c, state: 'failed', why: 'Airbnb says ' + says.slice(0, 90) }
      if (isGone(live, h.listingId, c.key, e.externalUrl || null, null)) return { ...c, state: 'failed', why: 'the page does not open' }
      return { ...c, state: st === 'COMPLETED' || (c.key === 'expedia' && e.externalUrl) ? 'live' : st === 'FAILED' || st === 'DISCONNECTED' ? 'failed' : 'pending' }
    }) : []
    const f: BFacts = {
      agreement: !!r.agreement, w9: t.w9, ach: t.ach, paperworkOnly: !!r.custom?.paperworkOnly,
      walkDone: r.walk?.doneAt || '', suppliesDone: step('supplies') === 'done', photosStep: step('photos'),
      callAt: r.call?.at || '', callDone: step('call') === 'done', now: Date.now(),
      listing: l ? {
        ownerLinked: Array.isArray(l.owners) && l.owners.length > 0, photos: Array.isArray(l.pictures) ? l.pictures.length : 0, optimizedAt: l.last_optimized || '',
        fee: num(l.prices?.cleaningFee), feeLikeUnits: common(like), city: String(l.address_city || ''), cityTax: cityTax.get(String(l.address_city || '')) ?? null,
        taxOwn: l.uat === 'true' ? null : taxSum(l.taxes), taxAccount: l.uat === 'true' ? taxSum(l.acct) : null, channels,
      } : null,
      breezeway: inBz.has(h.listingId), pacerSent: String(pacer?.sent?.[h.listingId] || ''), pricelabs: (h.listingId && pl[h.listingId]) || null,
    }
    const auto = readSteps(f), cells = {} as BRow['cells']
    for (const s of B_STEPS) {
      let m = mk.get(r.code + ':' + h.unit + ':' + s.key)
      // PriceLabs "done" lives in the mark the launch checks already use, so clearing it there clears it here.
      if (s.key === 'pricelabs' && m?.s === 'done' && !f.pricelabs) m = undefined
      cells[s.key] = withMark(auto[s.key], m)
    }
    return [{ key: r.code + ':' + h.unit, code: r.code, unit: h.unit, name: (!r.custom?.paperworkOnly && l && homeName(l.nickname)) || h.name, owner: r.custom?.ownerName || '', listingId: h.listingId, liveDate: r.deal?.liveDate || '', live: step('live') === 'done', units: h.units, cells }]
  })
  return { rows: sortRows(rows), syncedAt: ((ls.data || []) as any[]).map(x => String(x.synced_at || '')).sort().pop() || '' }
}

/** Set one step on one home, or clear the mark (state null) so the reading shows again. */
export async function setMark(p: { code: string; unit: string; step: BStepKey; state: BState | null; note: string; by: string }): Promise<{ ok: boolean; error?: string }> {
  if (!UNIT_RE.test(p.unit) || !isStep(p.step)) return { ok: false, error: 'Unknown home or step.' }
  const rec = await readRecord(p.code)
  const home = rec ? homesOf(rec).find(h => h.unit === p.unit) : null
  if (!home) return { ok: false, error: 'That home is no longer on the board.' }
  const key = PREFIX + p.code + ':' + p.unit + ':' + p.step
  if (p.step === 'pricelabs') {
    if (p.state === 'done' && !home.listingId) return { ok: false, error: 'Create the Guesty listing first.' }
    if (home.listingId) { const r = await setPriceLabsMark(home.listingId, p.state === 'done', p.by); if (!r.ok) return r }
  }
  if (p.state === null) { const { error } = await supabaseAdmin().from('app_settings').delete().eq('key', key); return error ? { ok: false, error: error.message } : { ok: true } }
  const m: BMark = { s: p.state, by: p.by, at: new Date().toISOString(), ...(p.note ? { note: p.note } : {}) }
  return setSetting(key, m, p.by)
}
