// GM DESK — LOOK UP FIRST (Jon 2026-12-26: "you easily have access to all of that information. Everything you have
// should be drafted should be world class"). Before the sorter drafts a reply, it gets the facts Lighthouse already
// holds about the people on the thread, each with a tag (F1, F2 …) the draft and its check can point to:
//   - owners: guesty_owners (name, their listings), the owner portal (status, target / live date), onboarding units
//   - guests: guesty_reservations by the guest's email or a confirmation code written in the thread
//   - listings: nickname, building, address, bedrooms, status for every listing named above
//   - other open desk items with the same person (so one reply can cover them)
//   - public channel links for those listings (Guesty's own externalUrl)
//   - Jon's busy times on his calendar (free/busy only, never event titles) when the thread talks about a time
//   - the team: app_settings gm_desk_team (name, email, what they cover), else active Stay users (name + email only)
// Read-only. Never phones, never door or Wi-Fi codes (maskSecrets), never private desk rows. Short: the model reads it
// on every drafted thread, so it is capped.
import 'server-only'
import { supabaseAdmin } from './supabase-admin'
import { getSettingFresh } from './app-settings'
import { maskSecrets, isMachineMail, addressesIn, cleanTeam, codesIn, busyLine, TIMEY, contactMatches, splitCodeReservations, CODE_NOT_ON_THREAD, type TeamEntry } from './gm-desk-rules'
import { otaLinksFrom } from './ota-links'
import { busyBlocks } from './booking'

const str = (v: unknown): string => (typeof v === 'string' ? v : v == null ? '' : String(v))
const low = (v: unknown) => str(v).trim().toLowerCase()
const day = (v: unknown) => str(v).slice(0, 10)
const MAX_LINES = 24
const MAX_CHARS = 3500

const nameFromAddr = (a: unknown) => str(a).split('@')[0].split(/[._-]+/).filter(Boolean).map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ')

export async function gatherFacts(x: { contacts: string[]; text: string; mailbox: string; skipItem?: string; skipIds?: Set<string> }): Promise<{ facts: string; team: TeamEntry[]; calendar: string }> {
  const sb = supabaseAdmin()
  const people = Array.from(new Set(x.contacts.flatMap(c => addressesIn(c)).map(low).filter(a => a && a !== low(x.mailbox) && !a.endsWith('@stay-hospitality.com') && !isMachineMail(a)))).slice(0, 10)
  const lines: string[] = []
  const add = (l: string) => { if (lines.length < MAX_LINES) lines.push('F' + (lines.length + 1) + ': ' + maskSecrets(l.replace(/\s+/g, ' ').trim()).slice(0, 300)) }
  const listingIds = new Set<string>()
  try {
    if (people.length) {
      const [go, po, ou, gr] = await Promise.all([
        sb.from('guesty_owners').select('full_name,email,listing_ids').in('email', people).limit(5),
        sb.from('owners').select('full_name,email,status,target_live_date,live_date,onboarding_start_date').in('email', people).limit(5),
        sb.from('onboarding_units').select('name,building,unit_no,address,owner_name,owner_contact,status,listing_id,updated_at').or(people.map(p => `owner_contact.ilike.%${p.replace(/[%,()]/g, '')}%`).join(',')).limit(10),
        sb.from('guesty_reservations').select('listing_id,listing_name,guest_name,guest_email,check_in,check_out,nights,status,source,confirmation_code').in('guest_email', people).order('check_in', { ascending: false }).limit(4),
      ])
      for (const o of (go.data || []) as any[]) {
        const ids = (Array.isArray(o.listing_ids) ? o.listing_ids : []).map(str).filter(Boolean)
        ids.slice(0, 8).forEach((i: string) => listingIds.add(i))
        add(`Owner ${str(o.full_name)} <${low(o.email)}> owns ${ids.length} listing(s) in Guesty (guesty_owners).`)
      }
      for (const o of (po.data || []) as any[]) add(`Owner portal: ${str(o.full_name)} <${low(o.email)}>, status ${str(o.status) || 'unknown'}${o.onboarding_start_date ? ', onboarding started ' + day(o.onboarding_start_date) : ''}${o.target_live_date ? ', target live ' + day(o.target_live_date) : ''}${o.live_date ? ', live ' + day(o.live_date) : ''} (owners).`)
      // owner_contact is free text: keep a row only when one of its addresses IS a thread person (Vic: no substring match).
      for (const u of ((ou.data || []) as any[]).filter(u => contactMatches(u.owner_contact, people))) {
        if (u.listing_id) listingIds.add(str(u.listing_id))
        add(`Onboarding unit ${str(u.name) || [u.building, u.unit_no].filter(Boolean).join(' ')}${u.address ? ', ' + str(u.address) : ''}, owner ${str(u.owner_name)}, status ${str(u.status) || 'open'} (onboarding_units, updated ${day(u.updated_at)}).`)
      }
      for (const r of (gr.data || []) as any[]) {
        if (r.listing_id) listingIds.add(str(r.listing_id))
        add(`Reservation ${str(r.confirmation_code)}: ${str(r.guest_name)} at ${str(r.listing_name)}, ${day(r.check_in)} to ${day(r.check_out)} (${str(r.nights)} nights), ${str(r.status)}, via ${str(r.source)} (guesty_reservations).`)
      }
    }
    const codes = codesIn(x.text)
    if (codes.length) {
      const { data } = await sb.from('guesty_reservations').select('listing_id,listing_name,guest_name,guest_email,check_in,check_out,nights,status,source,confirmation_code').in('confirmation_code', codes).limit(4)
      // A code anyone can type: its booking is used only when its guest is on this thread (Vic 12-26). Otherwise one
      // line with no details, so a stranger's mail never gets a reply built on another guest's stay.
      const { mine, others } = splitCodeReservations((data || []) as any[], people)
      if (others) add(CODE_NOT_ON_THREAD)
      for (const r of mine) {
        if (r.listing_id) listingIds.add(str(r.listing_id))
        add(`Reservation ${str(r.confirmation_code)}: ${str(r.guest_name)} at ${str(r.listing_name)}, ${day(r.check_in)} to ${day(r.check_out)} (${str(r.nights)} nights), ${str(r.status)}, via ${str(r.source)} (guesty_reservations).`)
      }
    }
    if (listingIds.size) {
      const { data } = await sb.from('guesty_listings').select('id,nickname,title,building,address_full,bedrooms,bathrooms,max_occupancy,status,integrations:raw->integrations').in('id', Array.from(listingIds).slice(0, 10))
      for (const l of (data || []) as any[]) {
        const links = otaLinksFrom({ integrations: l.integrations }).slice(0, 3).map(o => o.name + ' ' + o.url).join(', ')
        add(`Listing ${str(l.nickname) || str(l.title)}: ${str(l.address_full)}, ${str(l.bedrooms)} BR / ${str(l.bathrooms)} BA, sleeps ${str(l.max_occupancy)}, status ${str(l.status)}${links ? '; public links: ' + links : ''} (guesty_listings).`)
      }
    }
    if (people.length) {
      // Other open desk items with the same person, so one reply can cover them all. Never a private row.
      const { data } = await sb.from('gm_desk_items').select('id,title,todo,contacts').eq('status', 'open').eq('private', false).overlaps('contacts', people).limit(6)
      for (const d of (data || []) as any[]) if (str(d.id) !== x.skipItem && !x.skipIds?.has(str(d.id))) add(`Also open on Jon's desk with this person: "${str(d.title)}". To do: ${str(d.todo)} (gm_desk_items).`)
    }
  } catch { /* facts are a help, not a gate: a failed read drafts with what it has */ }
  // Jon's calendar, free/busy only: read when the thread talks about a day or a time, so a draft never offers a time he
  // is not free. No calendar read = the draft must not offer a time (the prompt and the check both say so).
  let calendar = ''
  if (TIMEY.test(x.text)) {
    const from = new Date(), to = new Date(from.getTime() + 10 * 86400_000)
    const b = await busyBlocks(x.mailbox, from, to).catch(() => null)
    if (b?.ok) calendar = busyLine(b.busy)
  }
  let team = cleanTeam(await getSettingFresh<any>('gm_desk_team', []).catch(() => []))
  if (!team.length) {
    // No team list yet: active Stay users, name and address only (no titles), so a draft can ask the right person.
    const { data } = await sb.from('app_users').select('email,profile').eq('status', 'active').ilike('email', '%@stay-hospitality.com').limit(40)
    team = cleanTeam(((data || []) as any[]).filter(u => low(u.email) !== low(x.mailbox)).map(u => ({ name: str(u.profile?.name || u.profile?.full_name) || nameFromAddr(u.email), email: u.email, covers: '' })), true)
  }
  let facts = lines.join('\n')
  if (facts.length > MAX_CHARS) facts = facts.slice(0, MAX_CHARS)
  return { facts, team, calendar }
}
