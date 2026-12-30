// THE ONBOARDING BOARD, READ (rules: lib/onboard-board-rules). Server only.
// Rows come from the open onboarding records; the readings from the Guesty listing mirror, the Breezeway list, the
// PriceLabs marks and the "sent to Pacer" log. A person's mark is one app_settings row per home and step
// ('onbmark:<code>:<unit>:<step>'), so two people ticking at once never overwrite each other.
// Leaves the server: owner names, dates, yes/no and the fee and tax figures. Never an onboarding code (it opens the owner's page), a tax ID, bank detail, code or email.
import 'server-only'
import { supabaseAdmin } from './supabase-admin'
import { getSettingFresh, setSetting } from './app-settings'
import { pageRows } from './db-page'
import { hmacHex } from './signing'
import { listRecords, readRecord } from './owner-onboard-server'
import { unitsOf, bareUnit, trackOf, type OORecord } from './owner-onboard'
import { unitListing } from './owner-onboard-listings'
import { priceLabsMarks, setPriceLabsMark } from './pricelabs-setup'
import { approvalText, approvalBlocks } from './channel-health'
import { portalList, currentOwners, stepsFor, type GPOwner, type GPListing } from './guesty-portal-weekly-rules'
import { readLive, isGone } from './channel-live'
import { readSteps, withMark, homeName, forBrowser, sortRows, common, isMark, isStep, B_STEPS, type BRow, type BTask, type BMark, type BChannel, type BState, type BStepKey, type BFacts } from './onboard-board-rules'

const PREFIX = 'onbmark:'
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

/** The row's handle in the browser. The onboarding code opens the owner's own page, so it never leaves the server. */
const handle = (code: string, unit: string) => hmacHex('onboard-board', code + ':' + unit).slice(0, 32)
/** The home behind a handle, read fresh from the open records. */
async function homeOf(key: string): Promise<Home | null> {
  if (!/^[a-f0-9]{32}$/.test(key)) return null
  return (await openRecords()).flatMap(homesOf).find(h => handle(h.rec.code, h.unit) === key) || null
}

/** The owner's own handle, so the to-dos page can match its cards to these rows without a code in the answer. */
export const ownerRef = (code: string) => handle(code, 'owner')

type Row = BRow & { code: string }
export async function readBoard(withTasks: boolean): Promise<{ rows: BRow[]; tasks: BTask[] | null; syncedAt: string }> {
  const [b, t] = await Promise.all([boardRows(), withTasks ? supabaseAdmin().from('owner_todos').select('id,owner_name,oo_code,property,title,status,due_date,assignee').is('deleted_at', null).is('checklist_key', null).eq('status', 'open').order('created_at', { ascending: false }).limit(1000) : null]) // deliberate cap: open tasks only, about 25 today
  if (t?.error) throw new Error(t.error.message)
  return { ...forBrowser(b.rows, t ? ((t.data || []) as any[]) : null), syncedAt: b.syncedAt }
}
export async function addTask(p: { row: string; title: string; assignee: string; due: string | null; by: string | null }): Promise<{ ok: boolean; error?: string }> {
  const h = await homeOf(p.row)
  if (!h) return { ok: false, error: 'That home is no longer on the board.' }
  const { data } = h.listingId ? await supabaseAdmin().from('guesty_listings').select('nickname').eq('id', h.listingId).limit(1) : { data: null }
  const name = rowName(h, (data as any)?.[0]?.nickname)
  const { error } = await supabaseAdmin().from('owner_todos').insert({ owner_name: h.rec.custom?.ownerName || name, oo_code: h.rec.code, property: name, source: 'lighthouse', title: p.title, due_date: p.due, assignee: p.assignee || null, priority: 'normal', created_by: p.by })
  return dbDone(error)
}
export async function tickTask(id: string, done: boolean, by: string | null): Promise<{ ok: boolean; error?: string }> {
  const now = new Date().toISOString()
  const { error } = await supabaseAdmin().from('owner_todos').update({ status: done ? 'done' : 'open', done_at: done ? now : null, done_by: done ? by : null, updated_at: now }).eq('id', id).is('deleted_at', null)
  return dbDone(error)
}
const rowName = (h: Home, nickname: unknown) => (!h.rec.custom?.paperworkOnly && homeName(nickname)) || h.name
function dbDone(error: { message: string } | null) { if (error) console.error('[onboard-board]', error.message); return error ? { ok: false, error: 'Could not save. Try again.' } : { ok: true } }

async function boardRows(): Promise<{ rows: Row[]; syncedAt: string }> {
  const db = supabaseAdmin()
  const homes = (await openRecords()).flatMap(homesOf)
  const ids = Array.from(new Set(homes.map(h => h.listingId).filter(Boolean)))
  const some = ids.length ? ids : ['none']
  const [ls, slim, bz, pl, pacer, mk, live, gOwners, ticked] = await Promise.all([
    db.from('guesty_listings').select('id,nickname,building,bedrooms,address_city,last_optimized,pictures,synced_at,active:raw->>active,owners:raw->owners,prices:raw->prices,taxes:raw->taxes,model:raw->businessModel,uat:raw->>useAccountTaxes,acct:raw->accountTaxes,integrations:raw->integrations').in('id', some),
    db.from('guesty_listings').select('id,nickname,active:raw->>active,building,bedrooms,address_city,listed:raw->>isListed,uat:raw->>useAccountTaxes,fee:raw->prices->>cleaningFee').limit(1000), // deliberate cap: about 340 listings in all, and it only feeds the same-building comparison
    db.from('breezeway_properties').select('reference_property_id').in('reference_property_id', some),
    priceLabsMarks(), getSettingFresh<any>('pacer_new_units', null), marks(), readLive(),
    db.from('guesty_owners').select('id,full_name,email,listing_ids,synced_at,active:raw->>active').limit(1000), // deliberate cap: about 60 owners
    db.from('owner_todos').select('oo_code').eq('checklist_key', 'automations').eq('status', 'done').is('deleted_at', null).limit(1000), // deliberate cap: one row per owner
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
  if (ticked.error) throw new Error(ticked.error.message)
  const autoTicked = new Set(((ticked.data || []) as any[]).map(x => String(x.oo_code)))
  if (gOwners.error) throw new Error(gOwners.error.message)
  // Portal access is judged by the same rules as Friday's "add to the Guesty portal" email, so the two agree.
  const owners: GPOwner[] = ((gOwners.data || []) as any[]).map(o => ({ id: String(o.id), name: String(o.full_name || ''), email: String(o.email || ''), active: o.active === 'true', listingIds: (o.listing_ids || []).map(String), syncedAt: String(o.synced_at || '') }))
  // The listing's own copy can lag the owner list, so an owner on either one counts.
  const held = new Set(currentOwners(owners).flatMap(o => o.listingIds))
  const gl: GPListing[] = ((slim.data || []) as any[]).map(x => ({ id: String(x.id), name: String(x.nickname || ''), active: x.active === 'true' }))
  const portalGap = (h: Home, active: boolean): string | null => {
    if (!active) return 'The Guesty listing is switched off'
    const [row] = portalList([{ code: 'x', name: '', home: '', emails: (h.rec.owners || []).map(o => String(o.email || '')).concat(h.rec.custom?.ownerEmail || '').filter(Boolean), listingIds: [h.listingId], createdAt: '', liveDate: '' }], owners, gl, Date.now())
    return row ? stepsFor(row) : null
  }
  const inBz = new Set(((bz.data || []) as any[]).map(x => String(x.reference_property_id)))

  const rows = homes.flatMap((h): Row[] => {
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
      dealFee: r.deal?.fee ?? null, agreement: !!r.agreement, w9: t.w9, ach: t.ach, paperworkOnly: !!r.custom?.paperworkOnly,
      walkDone: r.walk?.doneAt || '', suppliesDone: step('supplies') === 'done', photosStep: step('photos'),
      callAt: r.call?.at || '', callDone: step('call') === 'done', now: Date.now(),
      listing: l ? {
        ownerLinked: held.has(h.listingId) || (Array.isArray(l.owners) && l.owners.length > 0), model: String(l.model?.name || '').trim(), portal: portalGap(h, l.active !== 'false'), photos: Array.isArray(l.pictures) ? l.pictures.length : 0, optimizedAt: l.last_optimized || '',
        fee: num(l.prices?.cleaningFee), feeLikeUnits: common(like), city: String(l.address_city || ''), cityTax: cityTax.get(String(l.address_city || '')) ?? null,
        taxOwn: l.uat === 'true' ? null : taxSum(l.taxes), taxAccount: l.uat === 'true' ? taxSum(l.acct) : null, channels,
      } : null,
      automationsTicked: autoTicked.has(r.code), breezeway: inBz.has(h.listingId), pacerSent: String(pacer?.sent?.[h.listingId] || ''), pricelabs: (h.listingId && pl[h.listingId]) || null,
    }
    const auto = readSteps(f), cells = {} as BRow['cells']
    for (const s of B_STEPS) {
      let m = mk.get(r.code + ':' + h.unit + ':' + s.key)
      // PriceLabs "done" lives in the mark the launch checks already use, so clearing it there clears it here.
      if (s.key === 'pricelabs' && m?.s === 'done' && !f.pricelabs) m = undefined
      cells[s.key] = withMark(auto[s.key], m)
    }
    return [{ key: handle(r.code, h.unit), ref: ownerRef(r.code), code: r.code, name: rowName(h, l?.nickname), owner: r.custom?.ownerName || '', listingId: h.listingId, liveDate: r.deal?.liveDate || '', live: step('live') === 'done', units: h.units, cells }]
  })
  return { rows: sortRows(rows), syncedAt: ((ls.data || []) as any[]).map(x => String(x.synced_at || '')).sort().pop() || '' }
}

/** Set one step on one home, or clear the mark (state null) so the reading shows again. */
export async function setMark(p: { row: string; step: BStepKey; state: BState | null; note: string; by: string }): Promise<{ ok: boolean; error?: string }> {
  if (!isStep(p.step)) return { ok: false, error: 'Unknown step.' }
  const home = await homeOf(p.row)
  if (!home) return { ok: false, error: 'That home is no longer on the board.' }
  const key = PREFIX + home.rec.code + ':' + home.unit + ':' + p.step
  if (p.step === 'pricelabs') {
    if (p.state === 'done' && !home.listingId) return { ok: false, error: 'Create the Guesty listing first.' }
    if (home.listingId) { const r = await setPriceLabsMark(home.listingId, p.state === 'done', p.by); if (!r.ok) return r }
  }
  if (p.state === null) { const { error } = await supabaseAdmin().from('app_settings').delete().eq('key', key); return dbDone(error) }
  const m: BMark = { s: p.state, by: p.by, at: new Date().toISOString(), ...(p.note ? { note: p.note } : {}) }
  return dbDone(((r) => r.ok ? null : { message: r.error || '' })(await setSetting(key, m, p.by)))
}
