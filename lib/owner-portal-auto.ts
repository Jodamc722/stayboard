// THE GUESTY OWNER, MADE WHEN THE LISTING IS (Jon, 2026-12-09). Runs after each listings sync
// (app/api/cron/guesty-catalog). For each new listing no Guesty owner holds, finds the owner onboarding it
// belongs to (lib/owner-portal-auto-rules.ts) and puts the listing on that owner in Guesty: the owner
// account (or the LLC's, with its own Guesty email) is created if Guesty has none for that email, else the
// listing is added to the existing one. Nothing goes to the owner — the portal invite stays Jon's call.
import 'server-only'
import { supabaseAdmin } from './supabase-admin'
import { pageRows } from './db-page'
import { guestyGet, guestyWrite } from './guesty'
import { getSettingFresh, setSetting } from './app-settings'
import { recordRun } from './automation-runs'
import { listRecords, readRecord } from './owner-onboard-server'
import { unitsOf } from './owner-onboard'
import { PORTAL_AUTO_KEY, LOOKBACK_DAYS, cleanPAState, streetOf, matchListings, type PAListing, type PARecord, type PAMatch, type PASkip } from './owner-portal-auto-rules'

const str = (v: any) => (v == null ? '' : String(v)).trim()

export type PortalAutoRun = { ok: boolean; fresh: number; made: { listingId: string; code: string; ownerId: string; email: string; created: boolean }[]; skips: PASkip[]; plan?: PAMatch[]; error?: string }

export async function runOwnerPortalAuto(opts: { dry?: boolean; by?: string } = {}): Promise<PortalAutoRun> {
  const started = Date.now(), by = opts.by || 'owner-portal-auto'
  try {
    const sb = supabaseAdmin()
    const since = new Date(Date.now() - LOOKBACK_DAYS * 86400000).toISOString()
    const [{ rows: owners }, { data: ls }, raw] = await Promise.all([
      pageRows<any>((a, b) => sb.from('guesty_owners').select('id, email, listing_ids').order('id').range(a, b)),
      sb.from('guesty_listings').select('id, nickname, title, created:raw->>createdAt, addr:raw->address->>full').gte('raw->>createdAt', since).limit(500),
      getSettingFresh<unknown>(PORTAL_AUTO_KEY, null),
    ])
    const state = cleanPAState(raw)
    const ownerOf = new Map<string, string>()
    const ownerByEmail = new Map<string, { id: string; listings: string[] }>()
    for (const o of owners) {
      const email = str(o.email).toLowerCase(), ids = (o.listing_ids || []).map(str)
      for (const id of ids) ownerOf.set(id, email || o.id)
      if (email && !ownerByEmail.has(email)) ownerByEmail.set(email, { id: str(o.id), listings: ids })
    }
    const listings: PAListing[] = (ls || []).map((l: any) => ({ id: str(l.id), name: str(l.nickname) || str(l.title), address: str(l.addr), createdAt: str(l.created), ownerEmail: ownerOf.get(str(l.id)) || null }))
    const fresh = listings.filter(l => !l.ownerEmail && !state.done[l.id])
    if (!fresh.length) return { ok: true, fresh: 0, made: [], skips: [] }

    // Streets where a Guesty owner already holds a listing — read for the fresh listings' streets only.
    const streets = new Set(fresh.map(l => streetOf(l.address)).filter(Boolean))
    const ownedStreets = new Map<string, Set<string>>()
    const { rows: all } = await pageRows<any>((a, b) => sb.from('guesty_listings').select('id, addr:raw->address->>full').order('id').range(a, b))
    for (const l of all) {
      const k = streetOf(str(l.addr)), who = ownerOf.get(str(l.id))
      if (!k || !who || !streets.has(k)) continue
      if (!ownedStreets.has(k)) ownedStreets.set(k, new Set())
      ownedStreets.get(k)!.add(who)
    }

    const idx = (await listRecords()).filter(x => !x.archived)
    const records: PARecord[] = []
    for (const x of idx) {
      const r = await readRecord(x.code).catch(() => null)
      if (!r || r.archived) continue
      records.push({
        code: r.code, ownerName: str(r.custom.ownerName), ownerEmail: str(r.custom.ownerEmail), ownerPhone: str(r.custom.ownerPhone), property: str(r.attach.property),
        // A record whose owner hasn't filled in the home yet still counts by its attached listing (Salato 306, 12-29).
        homes: unitsOf(r).length
          ? unitsOf(r).map((h, i) => ({ address: str(h.address), unit: str(h.unit), entity: h.entity, listingId: str(h.listingId || (i === 0 ? r.attach?.listingId : '')) }))
          : str(r.attach?.listingId) ? [{ address: '', unit: '', listingId: str(r.attach.listingId) }] : [],
        entities: (r.entities || []).map(e => ({ id: e.id, name: str(e.name), guestyEmail: str(e.guestyEmail) })),
      })
    }
    const { matches, skips } = matchListings(fresh, records, ownedStreets, state, new Date())
    if (opts.dry) return { ok: true, fresh: fresh.length, made: [], skips, plan: matches }

    const made: PortalAutoRun['made'] = []
    // One Guesty owner per email: listings for the same owner go on in one write.
    const byEmail = new Map<string, PAMatch[]>()
    for (const m of matches) byEmail.set(m.owner.email, [...(byEmail.get(m.owner.email) || []), m])
    const now = new Date().toISOString()
    for (const [email, ms] of Array.from(byEmail.entries())) {
      const o = ms[0].owner, ids = ms.map(m => m.listingId)
      try {
        let ownerId = '', created = false
        const known = ownerByEmail.get(email)
        if (known) {
          // Read the live list first: Guesty's update takes the whole list, so it is the union.
          const live: any = await guestyGet('/owners/' + encodeURIComponent(known.id)).catch(() => null)
          const have = Array.isArray(live?.listings) ? live.listings.map((x: any) => str(typeof x === 'object' ? x?._id : x)).filter(Boolean) : known.listings
          await guestyWrite('/owners/' + encodeURIComponent(known.id), { listings: Array.from(new Set([...have, ...ids])) }, 'PUT')
          ownerId = known.id
        } else {
          const body: any = { email, firstName: o.firstName, lastName: o.lastName, fullName: o.fullName, listings: ids }
          if (o.phone) body.phone = o.phone
          if (o.businessName) body.businessInformation = { businessType: { type: 'LLC_LTD' }, businessName: o.businessName }
          const res: any = await guestyWrite('/owners', body)
          ownerId = str(res?._id || res?.id)
          created = true
        }
        if (!ownerId) throw new Error('Guesty gave no owner id')
        // Keep the mirror honest so the next run (and every report) sees the listings as owned.
        const prev = ownerByEmail.get(email)?.listings || []
        await sb.from('guesty_owners').upsert([{ id: ownerId, full_name: o.businessName || o.fullName, email, phone: o.phone || null, listing_ids: Array.from(new Set([...prev, ...ids])), synced_at: now }], { onConflict: 'id' })
        ownerByEmail.set(email, { id: ownerId, listings: Array.from(new Set([...prev, ...ids])) })
        for (const m of ms) { state.done[m.listingId] = { ownerId, code: m.code, at: now }; made.push({ listingId: m.listingId, code: m.code, ownerId, email, created }) }
      } catch (e: any) {
        for (const m of ms) skips.push({ listingId: m.listingId, why: 'Guesty refused: ' + String(e?.message || e).slice(0, 160) })
      }
    }
    for (const s of skips) state.skipped[s.listingId] = s.why
    state.lastRun = now
    state.lastError = null
    await setSetting(PORTAL_AUTO_KEY, state, by)
    recordRun({ name: 'owner-portal-auto', ok: true, itemCount: made.length, detail: { fresh: fresh.length, made, skips }, error: null, ms: Date.now() - started })
    return { ok: true, fresh: fresh.length, made, skips }
  } catch (e: any) {
    const error = String(e?.message || e).slice(0, 300)
    if (!opts.dry) recordRun({ name: 'owner-portal-auto', ok: false, itemCount: 0, detail: null, error, ms: Date.now() - started })
    return { ok: false, fresh: 0, made: [], skips: [], error }
  }
}
