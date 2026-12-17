// THE SHORT BRIEF — the data (rules: lib/brief-short-rules.ts). Four sections per team, from the full plan's own
// VIP rows plus three reads: the Slack watch (eve_slack_items), claims, and guest messages. It returns a Plan, so
// /briefs and the email draw it the same way as the full plan, with the same notes and edits.
import 'server-only'
import { supabaseAdmin } from './supabase-admin'
import { marketOf } from './segments'
import { askKindOf } from './eve/ccs-desk'
import { extensionAsks, daysBefore } from './briefs/field-run-rules'
import { unitShort, APP_URL } from './briefs/ui'
import { niceDay } from './ops-brief'
import { PLAN_NAMES, PLAN_FOR, addDays, type Plan, type PlanKey, type PlanRow, type PlanSection, type Tone } from './brief-plan-rules'
import { forTeam, rankSlack, ageText, isExtendAsk, CHANNEL_MARKET, type SlackItem, type Mkt } from './brief-short-rules'

const str = (v: any) => (typeof v === 'string' ? v : v == null ? '' : String(v))
const cut = (s: string, n: number) => { const t = str(s).replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n - 1).trimEnd() + '…' : t }
const CAP = 8

type ListingLite = { id: string; nickname: string; market: Mkt }
async function listingMarkets(ids: string[]): Promise<Record<string, ListingLite>> {
  const want = Array.from(new Set(ids.filter(Boolean)))
  if (!want.length) return {}
  const { data } = await supabaseAdmin().from('guesty_listings').select('id,nickname,building,city:raw->address->>city').in('id', want)
  const out: Record<string, ListingLite> = {}
  for (const l of (data || []) as any[]) out[str(l.id)] = { id: str(l.id), nickname: str(l.nickname), market: marketOf(l.building, l.city, l.nickname) as Mkt }
  return out
}

/** The short version of a team's plan. `full` is the team's full plan for the same day (its VIP rows are reused). */
export async function buildShortPlan(key: PlanKey, full: Plan): Promise<Plan> {
  const sb = supabaseAdmin()
  const today = full.day
  const tomorrow = addDays(today, 1)

  const [slackRows, claimRows, departing] = await Promise.all([
    Promise.resolve(sb.from('eve_slack_items').select('id,kind,summary,urgent,owner_name,channel,channel_name,listing_id,building,unit,first_seen').eq('status', 'open').order('first_seen', { ascending: true }).limit(300)).then(r => (r.data || []) as any[]).catch(() => [] as any[]),
    Promise.resolve(sb.from('claims').select('id,stage,unit_no,property,guest_name,listing_id,deadline_on,due_on,amount_sought').neq('stage', 'closed').is('deleted_at', null).is('assignee_email', null).limit(200)).then(r => (r.data || []) as any[]).catch(() => [] as any[]),
    Promise.resolve(sb.from('guesty_reservations').select('id,listing_id,guest_name,check_out,status,updated:raw->>lastUpdatedAt').gte('check_out', today).lte('check_out', tomorrow + 'T23:59:59').in('status', ['confirmed', 'checked_in']).limit(400)).then(r => (r.data || []) as any[]).catch(() => [] as any[]),
  ])
  const lm = await listingMarkets([...slackRows.map(s => str(s.listing_id)), ...claimRows.map(c => str(c.listing_id)), ...departing.map(d => str(d.listing_id))])

  // 1. Slack: open items, placed by unit when we can, else by the room they were said in.
  const slack: SlackItem[] = slackRows.filter(s => str(s.kind) !== 'guest_ask' || askKindOf(str(s.summary)) !== 'extension').map(s => ({
    id: str(s.id), kind: str(s.kind), summary: str(s.summary), urgent: !!s.urgent, owner: str(s.owner_name), channelName: str(s.channel_name), firstSeen: str(s.first_seen),
    market: (lm[str(s.listing_id)]?.market) || CHANNEL_MARKET[str(s.channel)] || null,
  }))
  const mySlack = rankSlack(slack.filter(s => forTeam(key, s.market)))
  const slackSection: PlanSection = { key: 'slack', title: 'Urgent and pending in Slack', tone: mySlack.some(s => s.urgent) ? 'red' : undefined, empty: 'Nothing open in Slack.',
    rows: mySlack.slice(0, CAP).map(s => ({ id: 'sl:' + s.id, title: cut(s.summary, 110), tone: (s.urgent ? 'red' : 'amber') as Tone,
      tags: [...(s.urgent ? [{ text: 'Urgent', tone: 'red' as const }] : []), { text: s.owner ? s.owner.split(/\s+/)[0] : 'Nobody on it', tone: s.owner ? 'grey' as const : 'amber' as const }],
      meta: [s.channelName, 'open ' + ageText(s.firstSeen)].filter(Boolean).join(' · ') })),
    more: mySlack.length > CAP ? `and ${mySlack.length - CAP} more` : undefined }

  // 2. Claims with nobody on them.
  const myClaims = claimRows.filter(c => forTeam(key, lm[str(c.listing_id)]?.market || null))
    .sort((a, b) => str(a.deadline_on || a.due_on || '9999').localeCompare(str(b.deadline_on || b.due_on || '9999')))
  const claimSection: PlanSection = { key: 'claims', title: 'Claims with nobody on them', tone: myClaims.length ? 'red' : undefined, empty: 'Every open claim has someone on it.',
    rows: myClaims.slice(0, CAP).map(c => { const dl = str(c.deadline_on || c.due_on).slice(0, 10); const late = dl && dl < today
      return { id: 'cl:' + c.id, title: unitShort(str(c.unit_no || c.property)) || 'Claim', tone: (late ? 'red' : 'amber') as Tone,
        tags: [{ text: late ? 'Deadline passed' : dl ? 'Due ' + niceDay(dl) : 'No deadline set', tone: late ? 'red' as const : 'amber' as const }],
        meta: [str(c.guest_name), str(c.stage), Number(c.amount_sought) > 0 ? '$' + Math.round(Number(c.amount_sought)).toLocaleString('en-US') : ''].filter(Boolean).join(' · '), href: `${APP_URL}/claims` } }),
    more: myClaims.length > CAP ? `and ${myClaims.length - CAP} more` : undefined }

  // 3. Guests asking to extend: an extension ask in Slack, or a departing guest who wrote asking to stay on.
  const extRows: PlanRow[] = []
  for (const s of slackRows.filter(s => str(s.kind) === 'guest_ask' && askKindOf(str(s.summary)) === 'extension')) {
    const m = (lm[str(s.listing_id)]?.market) || CHANNEL_MARKET[str(s.channel)] || null
    if (forTeam(key, m)) extRows.push({ id: 'ex:sl:' + s.id, title: cut(str(s.summary), 110), tone: 'amber', tags: [{ text: s.owner_name ? str(s.owner_name).split(/\s+/)[0] : 'Nobody on it', tone: s.owner_name ? 'grey' : 'amber' }], meta: [str(s.channel_name), 'asked ' + ageText(str(s.first_seen)) + ' ago'].join(' · ') })
  }
  const dep = departing.filter(d => forTeam(key, lm[str(d.listing_id)]?.market || null))
  if (dep.length) {
    const ids = dep.map(d => str(d.id))
    const convs = await Promise.resolve(sb.from('guesty_conversations').select('id,reservation_id').in('reservation_id', ids)).then(r => (r.data || []) as any[]).catch(() => [] as any[])
    const resOf: Record<string, string> = {}
    for (const c of convs) resOf[str(c.id)] = str(c.reservation_id)
    const since = daysBefore(today, 3) + 'T00:00:00Z'
    const msgs = convs.length ? await Promise.resolve(sb.from('guesty_messages').select('conversation_id,sender,body,sent_at,is_automated').in('conversation_id', Object.keys(resOf)).gte('sent_at', since).limit(2000)).then(r => (r.data || []) as any[]).catch(() => [] as any[]) : []
    const upd: Record<string, string> = {}
    for (const d of dep) if (d.updated) upd[str(d.id)] = str(d.updated)
    const asked = extensionAsks(ids, msgs.filter(m => isExtendAsk(str(m.body))).map(m => ({ ...m, reservation_id: resOf[str(m.conversation_id)] || '' })), since, upd)
    for (const d of dep) if (asked.has(str(d.id))) {
      const out = str(d.check_out).slice(0, 10)
      extRows.push({ id: 'ex:r:' + d.id, title: unitShort(lm[str(d.listing_id)]?.nickname || ''), tone: 'amber', tags: [{ text: out === today ? 'Leaves today' : 'Leaves tomorrow', tone: 'amber' }], meta: `${str(d.guest_name).split(/\s+/)[0] || 'Guest'} asked to stay longer · not extended yet` })
    }
  }
  const extSection: PlanSection = { key: 'extend', title: 'Guests asking to extend', tone: extRows.length ? 'amber' : undefined, empty: 'No guest has asked to stay longer.', rows: extRows.slice(0, CAP), more: extRows.length > CAP ? `and ${extRows.length - CAP} more` : undefined }

  // 4. VIP and owner arrivals: the full plan's VIP rows that are arrivals (an owner already in the unit is not news).
  const vipFull = full.sections.find(s => s.key === 'vip')
  const vipRows = (vipFull?.rows || []).filter(r => !r.id.startsWith('own:'))
  const vipSection: PlanSection = { key: 'vip', title: 'VIP and owner arrivals', empty: 'No VIP or owner arriving.', rows: vipRows.slice(0, CAP), more: vipRows.length > CAP ? `and ${vipRows.length - CAP} more` : undefined }

  const n = (s: PlanSection) => (s.rows || []).length + (s.more ? Number((s.more.match(/\d+/) || ['0'])[0]) : 0)
  return {
    ...full, name: PLAN_NAMES[key] + ' · short', forWhom: PLAN_FOR[key],
    tiles: [
      { label: 'Open in Slack', value: String(n(slackSection)), tone: mySlack.some(s => s.urgent) ? 'red' : 'none', note: mySlack.filter(s => s.urgent).length ? mySlack.filter(s => s.urgent).length + ' urgent' : undefined },
      ...(key === 'care' ? [{ label: 'Claims, nobody on them', value: String(myClaims.length), tone: (myClaims.length ? 'red' : 'green') as Tone }] : []),
      { label: 'Asking to extend', value: String(extRows.length), tone: extRows.length ? 'amber' : 'none' },
      { label: 'VIP and owner arrivals', value: String(vipRows.length), tone: 'none' },
    ],
    // Claims belong to Customer Care (Jon, 2026-12-17: "Claims are managed by CCS so should not live there").
    sections: key === 'care' ? [slackSection, claimSection, extSection, vipSection] : [slackSection, extSection, vipSection],
  }
}
