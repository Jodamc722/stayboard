// THE WALKTHROUGH COUNT SHEET's server side, shared by its two doors:
//   /api/join/<code>/walk?k=   the owner-code link (older; carries the owner's onboarding code)
//   /api/inv/<key>             the crew link (Vic 12-18): the walk key alone, so a sheet sent to staff in Slack or
//                              anywhere else never carries the owner's code (/join/<code> is the owner's own page).
// Both check the long random walk key on every call. Entry and parking notes pass through noCodes on the way out.
import { NextResponse } from 'next/server'
import crypto from 'crypto'
import { saveRecord, itemsFor, ownerItems, mergeCounts, linenCountsChanged, closeInventory } from '@/lib/owner-onboard-server'
import { stockOf, unitsOf, linenLines } from '@/lib/owner-onboard'
import { noCodes } from '@/lib/briefs/field-recap'
import { notify } from '@/lib/notify'

export const NO_STORE = { 'Cache-Control': 'no-store' }
const hits = new Map<string, number[]>()
export const limited = (k: string, max = 120) => { const now = Date.now(), w = (hits.get(k) || []).filter(t => now - t < 60_000); w.push(now); hits.set(k, w); if (hits.size > 5000) hits.clear(); return w.length > max }
export const keyOk = (want: string | undefined, got: string) => !!want && want.length === got.length && crypto.timingSafeEqual(Buffer.from(want), Buffer.from(got))
export const NOPE = () => NextResponse.json({ ok: false, error: 'This walkthrough link is not active. Ask the office for a new one.' }, { status: 404, headers: NO_STORE })

export async function walkSheet(r: any) {
  const all = await itemsFor(r)
  // what the owner said they do not want is not counted: it is not being bought (Jon, 2026-11-18)
  const items = ownerItems(all).filter(i => r.marks?.[i.key] !== 'skip').map(i => ({ key: i.key, name: i.name, group: i.group, qty: i.qty, unit: i.unit, unitLabel: i.unitLabel, owner: stockOf(r, i).owner }))
  // LINEN, ITS OWN SECTION (Jon, 2026-11-17): what the unit should have at par, counted the same way; what is there comes off the linen order
  const linen = linenLines(r, all).map(e => ({ key: e.key, name: e.name + (e.size ? ' · ' + e.size : ''), group: 'Linen', qty: e.par, unit: e.unit, unitLabel: e.unitLabel, owner: null }))
  const units = unitsOf(r).map((h: any, i: number) => ({ label: h.unit ? 'Unit ' + h.unit : 'Unit ' + (i + 1), address: h.address, access: noCodes(h.access || ''), parking: noCodes(h.parking || '') }))
  return { ok: true, place: r.attach.property || '', units, stock: r.stock || '', items, linen, counts: r.walk?.counts || {}, note: r.walk?.note || '', by: r.walk?.by || '', doneAt: r.walk?.doneAt || '' }
}

/** Saves counts/note/by as they go; done finishes it and tells the team. The caller has checked the key. */
export async function walkSave(r: any, b: any) {
  const w = r.walk
  // CLOSED OUT (Jon, 2026-11-17: "when team completes it close it out"): once finished, the sheet is locked. The office reopens it.
  if (w.doneAt) return NextResponse.json({ ...(await walkSheet(r)), ok: false, error: 'This inventory check is closed. Ask the office to reopen it if a count needs to change.' }, { status: 409, headers: NO_STORE })
  if (!w.startedAt) w.startedAt = new Date().toISOString()
  // only items on this home's list can be counted
  const all = await itemsFor(r)
  const valid = new Set([...ownerItems(all).map(i => i.key), ...linenLines(r, all).map(e => e.key)])
  const clean: Record<string, any> = {}
  if (b.counts && typeof b.counts === 'object') for (const [k, v] of Object.entries(b.counts)) if (valid.has(k)) clean[k] = v
  w.counts = mergeCounts(w.counts || {}, clean)
  linenCountsChanged(r, clean)
  if (typeof b.note === 'string') w.note = b.note.slice(0, 2000)
  if (typeof b.by === 'string') w.by = b.by.trim().slice(0, 80)
  const finishing = !!b.done && !w.doneAt
  const closed = finishing ? closeInventory(r, w.by || '') : ''
  const s = await saveRecord(r, 'walk:' + (w.by || r.code))
  if (!s.ok) return NextResponse.json(s, { status: 500, headers: NO_STORE })
  if (finishing) {
    try { await notify([r.createdBy, r.custom.gm.email].filter(Boolean), { kind: 'owner_onboarding', title: `Inventory closed out: ${[r.attach.property, r.attach.unitLabel].filter(Boolean).join(' · ') || r.custom.ownerName || 'a new home'}`, body: `${w.by || 'The team'} counted ${Object.keys(w.counts).length} items. ${closed}`, link: '/owner-onboarding/' + r.code }) } catch { /* saved; the bell is a courtesy */ }
  }
  return NextResponse.json(await walkSheet(r), { headers: NO_STORE })
}
