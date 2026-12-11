// OWNER CONTACTS, THE LOADER (rules: lib/owner-contacts). Reads the Guesty mirror tables and the owner onboarding
// records; makes no Guesty call. The onboarding payout is read here and reduced to yes/no before anything leaves:
// no tax ID, routing or account field (not even the last four) is ever copied out.
import 'server-only'
import { supabaseAdmin } from './supabase-admin'
import { listRecords, readRecord } from './owner-onboard-server'
import { entityPayouts, ownersOf, stageOf, unitsOf, type OORecord } from './owner-onboard'
import { buildBoard, forAgents, type OCBoard, type OCListing, type OCNote, type OCOnboarding, type OCOwnerRow, type OCStatement } from './owner-contacts'

const low = (v: any) => String(v ?? '').trim().toLowerCase()

/** One onboarding record, reduced to what the owner card may show. */
export function onboardingFacts(r: OORecord): OCOnboarding {
  const ask = r.custom || ({} as OORecord['custom'])
  const pays = entityPayouts(r)
  const ents = (r.entities || []).map(e => String(e.name || '').trim()).filter(Boolean)
  const llc = String(r.deal?.llc || '').trim()
  const emails = ownersOf(r).map(o => low(o.email)).concat((r.entities || []).map(e => low(e.guestyEmail))).filter(Boolean)
  const listingIds = unitsOf(r).map(h => String(h.listingId || '')).concat([String(r.attach?.listingId || '')]).filter(Boolean)
  return {
    code: r.code, archived: !!r.archived,
    names: ownersOf(r).map(o => String(o.name || '').trim()).filter(Boolean),
    entities: (llc ? [llc] : []).concat(ents.filter(e => e !== llc)),
    emails: emails.filter((e, i) => emails.indexOf(e) === i),
    listingIds: listingIds.filter((e, i) => listingIds.indexOf(e) === i),
    fee: r.deal?.fee ?? null, liveDate: String(r.deal?.liveDate || ''),
    agreement: !!r.agreement,
    w9: ask.askPayout === false ? 'na' : pays.every(e => !!e.payout?.w9),
    ach: ask.askPayout === false ? 'na' : pays.every(e => !!e.payout?.ach),
    paperworkOnly: !!ask.paperworkOnly,
    stage: stageOf(r),
  }
}

export async function loadOwnerBoard(): Promise<OCBoard> {
  const db = supabaseAdmin()
  const [owners, listings, statements, notes, index] = await Promise.all([
    db.from('guesty_owners').select('id, full_name, email, phone, listing_ids, synced_at, raw').limit(2000),
    db.from('guesty_listings').select('id, nickname, building, active:raw->>active').limit(2000),
    // Only the newest few months: the card shows the latest statement per owner.
    db.from('guesty_owner_statements').select('owner_id, period_month, period_end, due_to_owner, status:raw->>status').order('period_end', { ascending: false }).limit(1500),
    // Team notes (migration 206). A missing table means no notes yet, never an error on the page.
    db.from('owner_contact_notes').select('owner_id, note, updated_by, updated_at').limit(2000),
    listRecords().catch(() => []),
  ])
  if (owners.error) throw new Error('owners: ' + owners.error.message)
  const recs = await Promise.all((index || []).map(x => readRecord(x.code).catch(() => null)))
  return buildBoard({
    owners: (owners.data || []) as OCOwnerRow[],
    listings: ((listings.data || []) as any[]).map(l => ({ id: String(l.id), nickname: l.nickname, building: l.building, active: String(l.active) === 'true' })) as OCListing[],
    statements: ((statements.data || []) as any[]).map(x => ({ ...x, owner_id: String(x.owner_id) })) as OCStatement[],
    notes: notes.error ? [] : ((notes.data || []) as OCNote[]),
    onboarding: recs.filter((r): r is OORecord => !!r).map(onboardingFacts),
  })
}

/** For Eve and the agents: the same board without mailing addresses or team notes. */
export async function ownerBoardForAgents(): Promise<OCBoard> {
  return forAgents(await loadOwnerBoard())
}
