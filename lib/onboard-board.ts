// THE ONBOARDING PAGE'S HOMES, READ AND SAVED (rules: lib/onboard-board-rules). Server only.
// Rows come from the open onboarding records; the readings from the Guesty listing mirror, the Breezeway list, the
// PriceLabs marks and the "sent to Pacer" log. A person's mark is one app_settings row per home and step
// ('onbmark:<code>:<unit>:<step>'), so two people ticking at once never overwrite each other. What's in the way is one row per home ('onbway:<code>:<unit>').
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
import { launchListings } from './onboarding-launch-server'
import { detectLaunch } from './onboarding-launch'
import { cleanText } from './api-v1-text'
import { stepsForHome } from './building-rules'
import { ASK_ID, dueFor, isForHome } from './building-steps'
import { licensesFor } from './building-licenses'
import { noCodes } from './briefs/field-recap'
import { readSteps, withMark, homeName, forBrowser, sortRows, common, isMark, isStep, progress, cleanWay, stepOfTodo, B_STEPS, type LaunchKey, type BWay, type BRow, type BTask, type BMark, type BChannel, type BState, type BStepKey, type BFacts } from './onboard-board-rules'

const PREFIX = 'onbmark:', WAY = 'onbway:'
const LAUNCH: LaunchKey[] = ['checkin', 'parking', 'trash', 'guidebook']
/** Steps ticked by hand on the launch checklist, before it became part of this one (owner_todos.checklist_key). */
const OLD_KEYS: Record<string, BStepKey> = { automations: 'automations', house_rules: 'house_rules', checkin: 'checkin', parking: 'parking', trash: 'trash', guest_portal: 'guidebook' }
const CH: { key: string; label: string }[] = [{ key: 'airbnb2', label: 'Airbnb' }, { key: 'homeaway2', label: 'Vrbo' }, { key: 'bookingCom', label: 'Booking.com' }, { key: 'expedia', label: 'Expedia' }, { key: 'googleVacationRentals', label: 'Google' }]
const num = (v: any) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v))
const taxSum = (v: any) => (Array.isArray(v) && v.length ? v.filter((t: any) => t?.units !== 'FIXED').reduce((a: number, t: any) => a + (Number(t?.amount) || 0), 0) : null)

async function settingsUnder<T>(prefix: string, read: (v: any) => T | null): Promise<Map<string, T>> {
  const out = new Map<string, T>()
  const { rows, truncated } = await pageRows<any>((a, b) => supabaseAdmin().from('app_settings').select('key,value').like('key', prefix + '%').order('key').range(a, b))
  if (truncated) throw new Error('Could not read all the marks. Try again.')
  for (const r of rows) try { const v = read(typeof r.value === 'string' ? JSON.parse(r.value) : r.value); if (v) out.set(String(r.key).slice(prefix.length), v) } catch { /* a bad row reads as unmarked */ }
  return out
}
const nameOf = (by: unknown) => String(by || '').split('@')[0]
const marks = () => settingsUnder<BMark>(PREFIX, m => (m && isMark(m.s) ? { ...m, by: nameOf(m.by) } : null))
/** People type gate and lockbox codes into free text, so the line is masked on the way in and on the way out. */
const mask = (v: unknown) => noCodes(cleanText(String(v || '')) || '')
const safeWay = (w: any, by: string, at: string) => cleanWay({ text: mask(w?.text), who: mask(w?.who), follow: w?.follow }, by, at)
const ways = () => settingsUnder<BWay>(WAY, w => safeWay(w, nameOf(w?.by), String(w?.at || '')))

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
const homeIn = (homes: Home[], key: string): Home | null => homes.find(h => handle(h.rec.code, h.unit) === key) || null
async function homeOf(key: string): Promise<Home | null> {
  return /^[a-f0-9]{32}$/.test(key) ? homeIn((await openRecords()).flatMap(homesOf), key) : null
}

/** The owner's own handle, so the page can match an owner's next step and notes to these rows without a code in the answer. */
export const ownerRef = (code: string) => handle(code, 'owner')

type Row = BRow & { code: string }
export async function readBoard(withTasks: boolean): Promise<{ rows: BRow[]; tasks: BTask[] | null; syncedAt: string }> {
  const [b, t] = await Promise.all([boardRows(), withTasks ? supabaseAdmin().from('owner_todos').select('id,owner_name,oo_code,property,title,status,due_date,assignee,detail').is('deleted_at', null).is('checklist_key', null).eq('status', 'open').order('created_at', { ascending: false }).limit(1000) : null]) // deliberate cap: open tasks only, about 25 today
  if (t?.error) throw new Error(t.error.message)
  return { ...forBrowser(b.rows, t ? ((t.data || []) as any[]).map(x => ({ ...x, detail: x.detail ? String(x.detail).slice(0, 600) : null })) : null), syncedAt: b.syncedAt }
}
/** Each open owner's homes with their place on the checklist, for the Monday email. The code stays on the server. */
export async function checklistByOwner(): Promise<Map<string, { name: string; done: number; total: number; left: string[] }[]>> {
  const out = new Map<string, { name: string; done: number; total: number; left: string[] }[]>()
  for (const r of (await boardRows()).rows) out.set(r.code, [...(out.get(r.code) || []), { name: r.name, ...progress(r), left: B_STEPS.filter(s => !['done', 'na'].includes(r.cells[s.key].state)).map(s => s.label) }])
  return out
}
export async function addTask(p: { row: string; title: string; assignee: string; due: string | null; by: string | null }): Promise<{ ok: boolean; error?: string }> {
  const h = await homeOf(p.row)
  if (!h) return { ok: false, error: 'That home is no longer on the board.' }
  const name = await nameFor(h)
  const { error } = await supabaseAdmin().from('owner_todos').insert({ owner_name: h.rec.custom?.ownerName || name, oo_code: h.rec.code, property: name, source: 'lighthouse', title: p.title, due_date: p.due, assignee: p.assignee || null, priority: 'normal', created_by: p.by })
  return dbDone(error)
}
/** The building's steps for a home, each with the to-do it became (open or done), and the certificates and licenses on file. */
export async function buildingSteps(row: string, withTasks: boolean) {
  const h = await homeOf(row)
  if (!h) return null
  const name = await nameFor(h), s = await stepsForHome(name)
  const [todos, lic] = await Promise.all([withTasks ? stepTodos(h) : null, s.building ? licensesFor(s.building) : null])
  if (lic && lic.error) throw new Error(lic.error)
  const by = new Map((todos || []).map(t => [String(t.building_step).slice(h.unit.length + 1), t]))
  return { ...s, home: name, steps: s.steps.map(x => ({ ...x, todo: by.get(x.id)?.status as 'open' | 'done' | undefined })),
    files: (lic?.rows || []).filter(l => isForHome(l.home, name)).map(l => ({ type: l.license_type, home: l.home || null, expires_on: l.expires_on, status: l.status, link: l.source_link })) }
}
/** Puts steps on the home's to-dos. One already there, open or done, is never added twice. */
export async function addSteps(p: { row: string; ids: string[]; live: string | null; by: string | null }): Promise<{ ok: boolean; added?: number; error?: string }> {
  const h = await homeOf(p.row)
  if (!h) return { ok: false, error: 'That home is no longer on the board.' }
  const name = await nameFor(h), { steps, ask } = await stepsForHome(name), have = new Set((await stepTodos(h)).map(t => t.building_step))
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())
  const rows = steps.filter(s => p.ids.includes(s.id) && !have.has(h.unit + ':' + s.id)).map(s => ({
    owner_name: h.rec.custom?.ownerName || name, oo_code: h.rec.code, property: name, source: 'lighthouse', title: s.title, priority: 'normal', created_by: p.by, building_step: h.unit + ':' + s.id,
    due_date: dueFor(s.lead_days, p.live, today), detail: mask([s.id === ASK_ID ? ask.join('. ') : s.why, s.attach.length ? 'Send: ' + s.attach.join(', ') + '.' : ''].filter(Boolean).join(' ')) || null }))
  if (!rows.length) return { ok: true, added: 0 }
  const { error } = await supabaseAdmin().from('owner_todos').insert(rows)
  if (error?.code === '23505') return { ok: false, error: 'Someone just added some of these. Refresh to see them.' }
  return { ...dbDone(error), added: rows.length }
}
async function nameFor(h: Home): Promise<string> {
  const { data } = h.listingId ? await supabaseAdmin().from('guesty_listings').select('nickname').eq('id', h.listingId).limit(1) : { data: null }
  return rowName(h, (data as any)?.[0]?.nickname)
}
async function stepTodos(h: Home): Promise<{ building_step: string; status: string }[]> {
  const { data, error } = await supabaseAdmin().from('owner_todos').select('building_step,status').eq('oo_code', h.rec.code).like('building_step', h.unit + ':%').is('deleted_at', null).limit(200) // deliberate cap: one home's steps
  if (error) throw new Error(error.message)
  return (data || []) as any[]
}
const doneFields = (done: boolean, by: string | null, now: string) => ({ status: done ? 'done' : 'open', done_at: done ? now : null, done_by: done ? by : null, updated_at: now })
/** Tick a to-do, or change who has it and when it is due. */
export async function changeTask(id: string, p: { done?: boolean; assignee?: string; due?: string | null }, by: string | null): Promise<{ ok: boolean; error?: string }> {
  const now = new Date().toISOString()
  const { error } = await supabaseAdmin().from('owner_todos').update({ updated_at: now, ...(p.done === undefined ? {} : doneFields(p.done, by, now)), ...(p.assignee === undefined ? {} : { assignee: p.assignee || null }), ...(p.due === undefined ? {} : { due_date: p.due }) }).eq('id', id).is('deleted_at', null)
  return dbDone(error)
}
/** A to-do that only repeats a step closes with it ("Schedule photos" when Photos is ticked). Only this home's, only on a tick. */
async function closeRepeats(home: Home, homes: Home[], step: BStepKey, by: string): Promise<string[]> {
  const { data, error } = await supabaseAdmin().from('owner_todos').select('id,title,property,oo_code').eq('oo_code', home.rec.code).eq('status', 'open').is('deleted_at', null).is('checklist_key', null).limit(200) // deliberate cap: one owner's open to-dos
  if (error) throw new Error(error.message)
  const hits = ((data || []) as any[]).filter(t => stepOfTodo(String(t.title || '')) === step)
  if (!hits.length) return []
  const mine = homes.filter(h => h.rec.code === home.rec.code)
  const ids = mine.map(h => h.listingId).filter(Boolean)
  const { data: ls, error: e2 } = ids.length ? await supabaseAdmin().from('guesty_listings').select('id,nickname').in('id', ids) : { data: [], error: null }
  if (e2) throw new Error(e2.message)
  const nick = new Map(((ls || []) as any[]).map(l => [String(l.id), l.nickname]))
  const rows = mine.map(h => ({ key: h.unit, code: h.rec.code, name: rowName(h, nick.get(h.listingId)) }))
  // With several homes, one that doesn't name its home could be about any of them, so it stays open.
  const close = hits.filter(t => (mine.length === 1 ? true : rows.some(r => r.name === t.property && r.key === home.unit))).map(t => String(t.id))
  if (!close.length) return []
  const { error: e3 } = await supabaseAdmin().from('owner_todos').update(doneFields(true, by, new Date().toISOString())).in('id', close)
  if (e3) throw new Error(e3.message)
  return close
}
/** What's in the way of one home; empty text clears it. */
export async function setWay(row: string, w: { text: string; who: string; follow: string }, by: string): Promise<{ ok: boolean; error?: string }> {
  const home = await homeOf(row)
  if (!home) return { ok: false, error: 'That home is no longer on the board.' }
  const key = WAY + home.rec.code + ':' + home.unit, way = safeWay(w, by, new Date().toISOString())
  if (!way) { const { error } = await supabaseAdmin().from('app_settings').delete().eq('key', key); return dbDone(error) }
  const r = await setSetting(key, way, by)
  return dbDone(r.ok ? null : { message: r.error || '' })
}
const rowName = (h: Home, nickname: unknown) => (!h.rec.custom?.paperworkOnly && homeName(nickname)) || h.name
function dbDone(error: { message: string } | null) { if (error) console.error('[onboard-board]', error.message); return error ? { ok: false, error: 'Could not save. Try again.' } : { ok: true } }

async function boardRows(): Promise<{ rows: Row[]; syncedAt: string }> {
  const db = supabaseAdmin()
  const homes = (await openRecords()).flatMap(homesOf)
  const ids = Array.from(new Set(homes.map(h => h.listingId).filter(Boolean)))
  const some = ids.length ? ids : ['none']
  const [ls, slim, bz, pl, pacer, mk, way, live, gOwners, ticked, launch] = await Promise.all([
    db.from('guesty_listings').select('id,nickname,building,bedrooms,address_city,last_optimized,pictures,synced_at,active:raw->>active,owners:raw->owners,prices:raw->prices,taxes:raw->taxes,model:raw->businessModel,uat:raw->>useAccountTaxes,acct:raw->accountTaxes,integrations:raw->integrations').in('id', some),
    db.from('guesty_listings').select('id,nickname,active:raw->>active,building,bedrooms,address_city,listed:raw->>isListed,uat:raw->>useAccountTaxes,fee:raw->prices->>cleaningFee').limit(1000), // deliberate cap: about 340 listings in all, and it only feeds the same-building comparison
    db.from('breezeway_properties').select('reference_property_id').in('reference_property_id', some),
    priceLabsMarks(), getSettingFresh<any>('pacer_new_units', null), marks(), ways(), readLive(),
    db.from('guesty_owners').select('id,full_name,email,listing_ids,synced_at,active:raw->>active').limit(1000), // deliberate cap: about 60 owners
    db.from('owner_todos').select('oo_code,checklist_key,done_by,done_at').not('checklist_key', 'is', null).eq('status', 'done').eq('status_by_hand', true).is('deleted_at', null).limit(1000), // deliberate cap: at most seven per owner
    launchListings(ids),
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
  const oldTick = new Map(((ticked.data || []) as any[]).filter(x => OLD_KEYS[x.checklist_key]).map(x => [String(x.oo_code) + ':' + OLD_KEYS[x.checklist_key], { s: 'done', by: nameOf(x.done_by), at: String(x.done_at || '') } as BMark]))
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
    const seen = launch.get(h.listingId)
    const f: BFacts = {
      dealFee: r.deal?.fee ?? null, agreement: !!r.agreement, w9: t.w9, ach: t.ach, paperworkOnly: !!r.custom?.paperworkOnly,
      detailsStep: step('details'), suppliesStep: r.custom?.askSupplies === false ? 'na' : step('supplies'), walkDone: r.walk?.doneAt || '', photosStep: step('photos'),
      callAt: r.call?.at || '', callDone: step('call') === 'done', now: Date.now(),
      listing: l ? {
        ownerLinked: held.has(h.listingId) || (Array.isArray(l.owners) && l.owners.length > 0), model: String(l.model?.name || '').trim(), portal: portalGap(h, l.active !== 'false'), photos: Array.isArray(l.pictures) ? l.pictures.length : 0, optimizedAt: l.last_optimized || '',
        fee: num(l.prices?.cleaningFee), feeLikeUnits: common(like), city: String(l.address_city || ''), cityTax: cityTax.get(String(l.address_city || '')) ?? null,
        taxOwn: l.uat === 'true' ? null : taxSum(l.taxes), taxAccount: l.uat === 'true' ? taxSum(l.acct) : null, channels,
      } : null,
      launch: seen ? Object.fromEntries(LAUNCH.map(k => [k, detectLaunch(k, seen)])) as BFacts['launch'] : null, breezeway: inBz.has(h.listingId), pacerSent: String(pacer?.sent?.[h.listingId] || ''), pricelabs: (h.listingId && pl[h.listingId]) || null,
    }
    const auto = readSteps(f), cells = {} as BRow['cells']
    for (const s of B_STEPS) {
      let m = mk.get(r.code + ':' + h.unit + ':' + s.key) || oldTick.get(r.code + ':' + s.key)
      // PriceLabs "done" lives in the mark the launch checks already use, so clearing it there clears it here.
      if (s.key === 'pricelabs' && m?.s === 'done' && !f.pricelabs) m = undefined
      cells[s.key] = withMark(auto[s.key], m)
    }
    return [{ key: handle(r.code, h.unit), ref: ownerRef(r.code), code: r.code, name: rowName(h, l?.nickname), owner: r.custom?.ownerName || '', listingId: h.listingId, liveDate: r.deal?.liveDate || '', live: step('live') === 'done', units: h.units, cells, way: way.get(r.code + ':' + h.unit) || null }]
  })
  return { rows: sortRows(rows), syncedAt: ((ls.data || []) as any[]).map(x => String(x.synced_at || '')).sort().pop() || '' }
}

/** Set one step on one home, or clear the mark (state null) so the reading shows again. `closed` = the to-dos that only repeated it. */
export async function setMark(p: { row: string; step: BStepKey; state: BState | null; note: string; by: string; tasks: boolean }): Promise<{ ok: boolean; error?: string; closed?: string[] }> {
  if (!isStep(p.step)) return { ok: false, error: 'Unknown step.' }
  const homes = /^[a-f0-9]{32}$/.test(p.row) ? (await openRecords()).flatMap(homesOf) : [], home = homeIn(homes, p.row)
  if (!home) return { ok: false, error: 'That home is no longer on the board.' }
  const key = PREFIX + home.rec.code + ':' + home.unit + ':' + p.step
  if (p.step === 'pricelabs') {
    if (p.state === 'done' && !home.listingId) return { ok: false, error: 'Create the Guesty listing first.' }
    if (home.listingId) { const r = await setPriceLabsMark(home.listingId, p.state === 'done', p.by); if (!r.ok) return r }
  }
  if (p.state === null) { const { error } = await supabaseAdmin().from('app_settings').delete().eq('key', key); return dbDone(error) }
  const m: BMark = { s: p.state, by: p.by, at: new Date().toISOString(), ...(p.note ? { note: p.note } : {}) }
  const w = await setSetting(key, m, p.by)
  if (!w.ok) return dbDone({ message: w.error || '' })
  // The tick is saved; a to-do that could not be closed with it stays open for a person.
  const closed = p.state === 'done' && p.tasks ? await closeRepeats(home, homes, p.step, p.by).catch(e => { console.error('[onboard-board]', e?.message || e); return [] as string[] }) : []
  return { ok: true, closed }
}
