// CORE tools — always loaded, every turn. Everything else lives behind open_domain().
//
// These are the thirteen tools Eve already had (minus the old `revenue`, which was a naive sum over
// money_total and is replaced by the money domain's `kpi`), plus her memory and the day sheet.
// The guardrails inside unit_status are load-bearing: she used to declare units vacant from an empty
// search result, which is the single worst thing an ops assistant can do.
import 'server-only'
import { getToken } from '@/lib/guesty'
import { buildDaySheet } from '@/lib/daysheet'
import { rollupBuilding } from '@/lib/optimize-score'
import type { EveTool } from './types'
import { obj, S } from './types'
import {
  clampLimit, clampDays, daysAgoISO, normStar, lc, has, safe, cap, pageRows, num, round2,
  resolveListing, listingCandidates, toolMeta,
} from './ctx'
import { reviewStats, channelLine, NEVER_BLEND } from './reviews'
import { LIVE_STAY_STATUSES, channelFeeOf, NET_BASIS_NOTE } from '@/lib/basis'
import { isOwnerOrFriendsFamily } from '@/lib/owner-audit'
import { loadMemories, saveMemory, normKind, MEMORY_KINDS, isPendingMemory } from './memory'
import { METRICS } from './metrics'
import { computeTrend, anomalyScan } from './trends'
import { createRecommendation, scorecard } from './recommendations'
import { runReview } from './review'
import { upcomingEvents, stormRisk } from './signals'
import { runCheck as doorCodeCheck, requestDoorCode, attachSlackPost, forPolicy } from './door-code'
import { doorCodePolicy, isSuperadmin } from '@/lib/access'
import { postDoorCodeApproval } from './approvals'
import { doorCodeSurface, doorCodeRoomName, slackDoorCodeSetting, NOT_HERE_LINE, OCCUPANCY_VERDICTS } from './door-code-rooms'
import { shareListedAnywhere } from '@/lib/code-share'
import { dmReleasedCode, openDm } from './door-code-dm'
import { runAudit, listAudits } from './audit'
import { askQuestion } from './questions'
import { agentAllowed, recordAgentAction } from './agent-mode'
import { ownYesApplies, actionAllowedHere, taskLink } from './task-askers'

const GBASE = process.env.GUESTY_BASE_URL || 'https://open-api.guesty.com/v1'
// AN EXAMPLE ONLY FOR A FIELD THAT CANNOT HOLD A SECRET (2026-09-28 audit, F1). guesty_fields used to
// show the first filled value of EVERY field as `example` — for the door-code field that was a live
// code, on every surface. Now only fields on this allow-list show one; the rest show how often they
// are filled, never what they say.
const SAFE_EXAMPLE_FIELD = /^(?:guest order form\s*\d*|order form|guidebook(?: link)?|bedrooms?|bathrooms?|beds?|floor|view|building|hub|market|zone|listing type|unit type|square (?:feet|footage)|sq\.? ?ft\.?|max guests|pets?(?: allowed| policy)?|pool|gym|elevator|laundry|trash (?:day|pickup)|check.?in time|check.?out time)$/i
// What guesty_live may read with a raw path (first segment). Objects Eve already reasons about.
const GUESTY_LIVE_PREFIXES = ['reservations', 'listings', 'calendar', 'availability-pricing', 'reviews', 'guests-crud', 'guests', 'custom-fields', 'tasks-open-api', 'owners']

// What each action's payload must carry before it goes anywhere (each entry: one of these keys).
// A task_create with no unit would otherwise reach the executor and fail late; a guest reply with
// no conversation would have nowhere to go. lib/eve/executors.ts validates again, per action.
const PAYLOAD_NEEDS: Record<string, string[][]> = {
  task_create: [['listingId', 'listing_id', 'unit'], ['title', 'name']],
  task_assign: [['taskId', 'task_id'], ['person', 'assignee', 'people', 'personIds']],
  task_note: [['taskId', 'task_id'], ['text', 'note']],
  task_cancel: [['taskId', 'task_id']],
  guest_reply_draft: [['conversationId', 'conversation_id', 'reviewId', 'review_id'], ['draft', 'body', 'text']],
  guest_reply_send: [['conversationId', 'conversation_id'], ['body', 'draft', 'text']],
  email_draft: [['to'], ['subject']],
  guesty_write: [['reservationId', 'reservation_id'], ['note', 'fieldId']],
  calendar_block: [['listingId', 'listing_id'], ['date']],
  slack_post: [['channel'], ['text']],
}

// DID THE PERSON ASK FOR THIS? (Jon, 2026-09-23 review). In a live test an analytical question in
// the web chat ("what is the biggest operational weakness right now?") ended with Eve calling propose_action slack_post on her
// own and posting into #vr-eve. The rung said slack_post may ACT, and the rung was built for her
// watches and crons — Eve noticing something at 6am and doing the obvious thing. It was never meant
// to let a conversation turn into an action nobody in it requested.
//
// The rule: an action that starts in a CONVERSATION may only execute if the person's latest message
// asked for it, with a verb that fits the action. Otherwise it is filed as a proposal (the approval
// queue) instead of done. Watches and crons call attemptAction directly and never come through
// here, so they are untouched. English and the Spanish the crews write in.
const SAY_VERBS = String.raw`post|send|tell(?! me\b| us\b)|let (?!me\b|us\b)[\w@#.'-]+(?: [\w@#.'-]+)? know|flag|ping|share (?:it|this|that|with)|notify|remind|publ[ií]ca(?:lo)?|manda(?:lo)?|m[aá]ndalo|env[ií]a(?:lo)?|av[ií]sa(?:le|les)?|dile|recu[eé]rda(?:le|les)?`
const ASK_VERBS: Record<string, string> = {
  slack_post: SAY_VERBS,
  task_create: String.raw`create|add (?:a |the |an )?(?:task|clean|inspection|work order)|(?:make|open|log|raise|put in|schedule) (?:a |an )?(?:task|clean|inspection|work order)|crea|agrega (?:una )?tarea|remind`,
  task_assign: String.raw`assign|reassign|give (?:it|this|that) to|asigna|reasigna`,
  task_note: String.raw`note|add (?:a )?note|comment|write|escribe|anota`,
  task_cancel: String.raw`cancel|call off|cancela`,
  guest_reply_draft: String.raw`draft|write|reply|respond|answer|escribe|redacta|responde|contesta`,
  guest_reply_send: String.raw`send|reply|respond|manda|env[ií]a|responde|contesta`,
  email_draft: String.raw`e-?mail|draft|write|send|escribe|redacta|manda|env[ií]a|correo`,
  guesty_write: String.raw`write|note|add|update|record|escribe|anota|actualiza`,
  calendar_block: String.raw`block|unblock|bloquea|desbloquea`,
}
// A plain go-ahead after she offered ("yes, do it", "go ahead", "dale") is an explicit request too.
const GO_AHEAD = String.raw`do it|go ahead|please do|hazlo|adelante|dale|h[aá]gale`
const NEGATED = /\b(?:don'?t|do not|never|no|not yet|ni)\s+(?:\w+\s+){0,2}?(?:post|send|tell|ping|notify|share|flag|create|assign|cancel|block|email|draft|write|publi|mand|env|avis|crea|asign|cancel|bloque|escrib)/i
const VERB_PAST: Record<string, [string, string]> = {
  slack_post: ['post', 'posted'], guest_reply_send: ['send', 'sent'], email_draft: ['draft', 'drafted'],
  guest_reply_draft: ['draft', 'drafted'], task_create: ['create', 'created'], task_assign: ['assign', 'assigned'],
  task_note: ['note', 'noted'], task_cancel: ['cancel', 'cancelled'], guesty_write: ['write', 'written'],
  calendar_block: ['block', 'blocked'],
}
function askedFor(action: string, said: string | undefined): boolean {
  const text = String(said || '')
  if (!text.trim()) return false
  if (NEGATED.test(text)) return false
  const verbs = ASK_VERBS[action]
  if (!verbs) return false
  return new RegExp(String.raw`\b(?:${verbs}|${GO_AHEAD})\b`, 'i').test(text)
}

/** The one listing a name or id means, by the scored resolver (throws AmbiguousUnit on a tie); null when the registry has no match. */
function pickListingId(ctx: any, input: any): string | null {
  const hit = resolveListing(ctx, { id: input?.id, name: input?.name })
  return hit ? hit.id : null
}
/** A name made safe to sit inside a PostgREST or(…ilike…) filter. */
const likeSafe = (v: any): string => String(v || '').replace(/[%,()*"\\]/g, ' ').trim()

export const CORE_TOOLS: EveTool[] = [
  // REMINDERS AT A TIME (Jon, 2026-10-01). Core, every domain, every surface. The time is given the
  // way she read it off the clock in her prompt — South Florida wall time — and lib/eve/reminders
  // makes it an instant. Delivery is the five-minute cron, back in the thread it was asked in.
  {
    name: 'set_reminder',
    description: 'Set a reminder for the person you are talking to (or for the room) at a specific South Florida time. Use whenever someone says "remind me at…", "ping me in…", "recuérdame a las…". when_local is the exact wall-clock time in America/New_York as "YYYY-MM-DD HH:mm" (24h) — work it out from NOW in your prompt ("in 20 minutes", "at 11", "tomorrow at 9" → a real date and time; "at 11" on its own means the next 11:00 that has not passed, AM or PM whichever is sooner). text is what to say, in the asker\'s language, written as a reminder to them. It posts in this Slack thread tagging them; from the web chat it goes to their Slack DM. Confirm the time back in words.',
    input_schema: obj({ text: S.str, when_local: S.str, for_whole_room: { type: 'boolean', description: 'true = do not tag the asker; the reminder is for everyone in the room' } }, ['text', 'when_local']),
    run: async (input, ctx) => {
      const { setReminder } = await import('./reminders')
      const r = await setReminder({ text: String(input?.text || ''), whenLocal: String(input?.when_local || ''), channel: ctx.slack?.channel || null, threadTs: ctx.slack?.thread || null, slackUser: input?.for_whole_room ? null : (ctx.slack?.user || null), createdBy: ctx.email || null, source: ctx.slack ? 'slack' : 'chat' })
      return r.ok ? { ok: true, id: r.id, due_south_florida: r.dueText, delivered: ctx.slack ? 'in this Slack thread' : 'by Slack DM (or #leadership if you have no Slack)' } : { ok: false, error: r.error }
    },
  },
  {
    name: 'my_reminders',
    description: 'The reminders still to come for the person you are talking to (and, in Slack, this room). Use for "what reminders do I have", "cancel that reminder" (list first, then cancel_reminder with the id).',
    input_schema: obj({}),
    run: async (_i, ctx) => {
      const { listReminders, fmtET } = await import('./reminders')
      const rows = await listReminders({ slackUser: ctx.slack?.user || null, createdBy: ctx.email || null })
      return { reminders: rows.map(r => ({ id: r.id, text: r.text, due_south_florida: fmtET(r.due_at), where: r.thread_ts ? 'this thread' : r.channel ? 'this channel' : 'DM' })) }
    },
  },
  {
    name: 'cancel_reminder',
    description: 'Cancel a reminder by id (from my_reminders).',
    input_schema: obj({ id: S.str }, ['id']),
    run: async (input, ctx) => { const { cancelReminder } = await import('./reminders'); return cancelReminder(String(input?.id || ''), ctx.email || null) },
  },
  // CHIEF OF STAFF (Jon, 2026-12-09): when it is not hers to do, she hands it to the agent lane that does it,
  // on the Agent desk, and comes back to the thread when it is done (lib/eve/handoff).
  {
    name: 'desk_handoff',
    description: 'Hand a piece of work to the agent who does it, on the Agent desk (Lighthouse → Agents). Use whenever someone asks for something you cannot do yourself or that belongs to another lane: a Lighthouse fix or feature, a guest claim or refund case, an owner or billing question, pricing or a listing change, Cloudbeds, crews or labor, maintenance follow-through, sales, ads, a number that looks wrong, wording for guests or owners, a security worry, or a decision only Jon can make. agent_key is one of the lanes in your prompt. title says what needs doing in one line, with the unit (building AND number), the person and the date. detail is what they need to act without coming back: what was asked, what you already checked, what is blocking. priority: now (a guest or a deadline today), week, later. link: an https link to the thread, task or page if you have one. Returns `say`: tell the person that line, in their language. Never put a door code, a guest\'s phone or email, or a card number in it.',
    input_schema: obj({ agent_key: S.str, title: S.str, detail: S.str, priority: { type: 'string', enum: ['now', 'week', 'later'] }, link: S.str }, ['agent_key', 'title', 'detail']),
    run: async (input, ctx) => {
      const { deskHandoff } = await import('./handoff')
      return deskHandoff(input || {}, { email: ctx.email || null, name: ctx.slack?.name || null, slack: ctx.slack ? { channel: ctx.slack.channel, thread: ctx.slack.thread || null } : null })
    },
  },
  {
    name: 'my_handoffs',
    description: 'What you have handed to the agent team and where each stands (Agent desk): coming up, in progress, done, with any review note. Use for "did that get done", "what did you hand over", "who has the 515 thing", and before you chase anything you handed over. open:true leaves out the finished ones.',
    input_schema: obj({ days: { type: 'number' }, open: { type: 'boolean' } }),
    run: async (input) => { const { myHandoffs } = await import('./handoff'); return myHandoffs({ days: Number(input?.days) || 14, open: !!input?.open }) },
  },
  {
    name: 'portfolio',
    description: 'Portfolio-wide awareness: total units and counts broken down by building and by status. Use for "how many", "across the portfolio", coverage questions.',
    input_schema: obj({}),
    run: async (_i, ctx) => {
      const byBuilding: Record<string, number> = {}
      const byStatus: Record<string, number> = {}
      const ids = Object.keys(ctx.listingMeta)
      for (const id of ids) {
        const m = ctx.listingMeta[id]
        byBuilding[m.rollup] = (byBuilding[m.rollup] || 0) + 1
        const st = m.status || 'unknown'
        byStatus[st] = (byStatus[st] || 0) + 1
      }
      return { total: ids.length, by_building: byBuilding, by_status: byStatus }
    },
  },

  {
    name: 'unit_status',
    description: 'Is a SPECIFIC unit occupied or vacant RIGHT NOW? Pass the unit name or listing id. Scopes reservations to that listing id, resolves active vs inactive listings, and cross-checks cleaningStatus + last checkout + open field work. NEVER infers vacant from missing data - returns occupancy as OCCUPIED / likely vacant / not-clearly-vacant / inconclusive with a note. Use this for any "is X vacant/occupied/available" question instead of an unscoped reservation search.',
    input_schema: obj({ name: S.str, id: S.str }),
    run: async (input, ctx) => {
      const db = ctx.db
      const qId = String(input?.id || '').trim()
      const qName = lc(input?.name).trim()
      if (!qId && !qName) return { error: 'Provide the unit name or id.' }
      // FROM THE REGISTRY, NOT FROM RAW (2026-09-28 audit, F4). This read EVERY listing with its raw
      // JSONB (descriptions, pictures — megabytes) on every call and matched in JS, on a database that
      // has saturated twice. The unit is resolved from ctx.listingMeta, already loaded; only a name
      // that is not in any nickname looks at titles, and then without raw. The cleaning status is one
      // JSON path on one row, below.
      // ONE UNIT, OR A QUESTION (2026-11-10). The registry match used to be "the first active unit
      // whose name contains the text" — and 1205 exists in more than one building. Matches are now
      // scored (lib/eve/ctx.ts: exact name, whole words, then substring); a tie between live units
      // throws AmbiguousUnit and comes back as { ambiguous, candidates } instead of an answer about
      // whichever sorted first.
      const hit = resolveListing(ctx, { id: qId, name: qId ? '' : qName })
      let ls: any[] = hit ? [{ id: hit.id, nickname: hit.meta.name, title: '', status: hit.meta.status, building: hit.meta.building }] : []
      const near = hit && qName ? listingCandidates(ctx, qName).filter(c => c.id !== hit.id).slice(0, 8) : []
      if (!ls.length && !ctx.scopedBuildings) {
        const safeQ = qName.replace(/[%,()]/g, '')
        const q0 = db.from('guesty_listings').select('id,nickname,title,status,building')
        const { data } = await (qId ? q0.eq('id', qId) : q0.or(`nickname.ilike.%${safeQ}%,title.ilike.%${safeQ}%`)).order('id').limit(20)
        ls = (data as any[]) || []
      }
      const matches = ls
      if (!matches.length) return { resolved: false, note: `No listing matches "${input?.id || input?.name}". This is INCONCLUSIVE - ask for the exact unit name, a guest name, or a confirmation code.` }
      const isActive = (l: any) => !/inactive|disabled|archived|deleted|pending/i.test(lc(l.status))
      const activeMatches = matches.filter(isActive)
      if (activeMatches.length > 1) {
        return {
          resolved: false, ambiguous: true,
          question: `Which one? "${input?.name || input?.id}" fits ${activeMatches.length} units.`,
          candidates: activeMatches.slice(0, 12).map((l: any) => ({ id: l.id, unit: l.nickname || l.title, building: rollupBuilding(l.building, l.nickname || l.title), status: l.status })),
          note: 'Do NOT pick one yourself. Ask which unit they mean (building AND number), or call again with the id.',
        }
      }
      const primary: any = activeMatches[0] || matches[0]
      const others = matches.filter((l: any) => String(l.id) !== String(primary.id)).map((l: any) => ({ id: l.id, name: l.nickname || l.title, status: l.status }))
        .concat(near.map(c => ({ id: c.id, name: c.name, status: c.status })))
      const { data: rv } = await db.from('guesty_reservations').select('guest_name,listing_id,check_in,check_out,status,nights,source').eq('listing_id', primary.id).order('check_out', { ascending: false }).limit(60)
      const live = (rv || []).filter((r: any) => !/cancel|declin|inquir/i.test(lc(r.status)))
      const today = ctx.today
      const inHouse = live.find((r: any) => String(r.check_in).slice(0, 10) <= today && today < String(r.check_out).slice(0, 10)) || null
      const upcoming = live.filter((r: any) => String(r.check_in).slice(0, 10) > today).sort((a: any, b: any) => String(a.check_in).localeCompare(String(b.check_in)))[0] || null
      const lastOut = live.filter((r: any) => String(r.check_out).slice(0, 10) <= today).sort((a: any, b: any) => String(b.check_out).localeCompare(String(a.check_out)))[0] || null
      let cleaningStatus: string | null = null
      try {
        const { data: cs } = await db.from('guesty_listings').select('cs:raw->>cleaningStatus,pcs:raw->pms->>cleaningStatus').eq('id', String(primary.id)).maybeSingle()
        cleaningStatus = (cs as any)?.cs || (cs as any)?.pcs || null
      } catch { /* the live read below may still have it */ }
      try {
        const token = await getToken()
        if (token) {
          const lr = await fetch(`${GBASE}/listings/${encodeURIComponent(String(primary.id))}`, { headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' }, cache: 'no-store' })
          if (lr.ok) { const lj: any = await lr.json().catch(() => ({})); cleaningStatus = lj?.cleaningStatus || lj?.pms?.cleaningStatus || cleaningStatus }
        }
      } catch { /* keep the cached value */ }
      const bld = rollupBuilding(primary.building, primary.nickname || primary.title)
      const { count: openWork } = await db.from('field_requests').select('*', { count: 'exact', head: true }).in('status', ['open', 'in_progress']).ilike('building', `%${bld}%`)
      const recentCheckout = !!lastOut && (Date.now() - new Date(String(lastOut.check_out).slice(0, 10) + 'T00:00:00').getTime()) <= 2 * 86400000
      const dirty = lc(cleaningStatus) === 'dirty'
      let occupancy = 'inconclusive'; let note = ''
      if (inHouse) { occupancy = 'OCCUPIED — guest in-house'; note = `${inHouse.guest_name || 'Guest'}: ${String(inHouse.check_in).slice(0, 10)} -> ${String(inHouse.check_out).slice(0, 10)}.` }
      else if (dirty || recentCheckout) { occupancy = 'NOT clearly vacant — recently occupied'; note = `No in-house reservation, but ${[dirty ? 'cleaningStatus is DIRTY' : '', recentCheckout ? `last checkout ${String(lastOut.check_out).slice(0, 10)}` : ''].filter(Boolean).join(' and ')}. Do NOT call this vacant — confirm first.` }
      else if (live.length === 0) { occupancy = 'no reservation on file for this listing'; note = `No reservation scoped to listing ${primary.id}. This is INCONCLUSIVE, not a confirmed vacancy. Verify with guesty_live or ask for a guest name / confirmation code before saying vacant.` }
      else { occupancy = 'likely vacant'; note = `No in-house reservation, clean status ${cleaningStatus || 'unknown'}, no recent checkout, ${openWork || 0} open field requests across the building (${bld}).` }
      return {
        resolved: true,
        listing: { id: primary.id, name: primary.nickname || primary.title, status: primary.status, building: bld, active: isActive(primary) },
        otherMatchingListings: others, scopedToListingId: primary.id, occupancy,
        inHouse: inHouse ? { guest: inHouse.guest_name, check_in: String(inHouse.check_in).slice(0, 10), check_out: String(inHouse.check_out).slice(0, 10) } : null,
        nextArrival: upcoming ? { guest: upcoming.guest_name, check_in: String(upcoming.check_in).slice(0, 10) } : null,
        lastCheckout: lastOut ? String(lastOut.check_out).slice(0, 10) : null,
        cleaningStatus, openFieldWork: openWork || 0,
        openFieldWork_scope: `the whole building (${bld}), not this unit alone — use unit_work_history or unit_360 for the unit's own open work`,
        note,
        _meta: toolMeta({ source: 'guesty_reservations + live Guesty cleaning status', window: 'now', n: live.length }),
      }
    },
  },

  {
    name: 'search_reservations',
    description: 'Search reservations. type: "checkin"|"checkout"|"inhouse"|"range". For range use from/to (YYYY-MM-DD on check_in). Filter by building, status, or scope to ONE unit with id (listing id) or name. Returns guest, listing, nights, dates, money_total (what the guest was charged in all, cleaning and taxes included) AND net_accommodation (the one revenue basis: accommodation after the channel fee), whether the row counts as a real stay (confirmed / checked in / checked out) and whether it is an owner or friends-and-family stay. `total_rows` is how many match in all; `totals` adds up ONLY the rows returned — for revenue over a period use kpi or unit_360, never a sum of these rows when truncated is true.',
    input_schema: obj({ type: S.str, date: S.str, from: S.str, to: S.str, building: S.str, status: S.str, id: S.str, name: S.str, limit: S.num }),
    money: true,
    run: async (input, ctx) => {
      const lim = clampLimit(input?.limit, 30, 100)
      // FILTER, THEN LIMIT (Jon, 2026-09-23 review). The building / unit filter used to run in JS
      // on the first `lim` rows of the WHOLE portfolio, ordered by listing name — so "check-ins at
      // Botanica today" returned whatever Botanica rows happened to sort into the first 30, and
      // said truncated:false. The scope now goes into the query as listing ids, the limit applies
      // to what is left, and truncation is measured with one extra row.
      let scopeIdsList: string[] | null = null
      if (input?.id) scopeIdsList = [String(input.id)]
      else if (input?.name || input?.building) {
        let ids: Set<string> | null = null
        if (input?.building) {
          ids = new Set<string>()
          ctx.idsForBuilding(String(input.building)).forEach(x => ids!.add(x))
          // The old filter also matched the building text inside the unit's name; keep that reach.
          ctx.idsForName(String(input.building)).forEach(x => ids!.add(x))
        }
        if (input?.name) {
          // A building AND a unit name narrow further, as before: the intersection.
          const byName = ctx.idsForName(String(input.name))
          ids = new Set(ids ? byName.filter(x => ids!.has(x)) : byName)
        }
        if (!ids || !ids.size) return { count: 0, truncated: false, scopedToListing: input?.name || null, reservations: [], note: `No listing matches "${input?.name || input?.building}". That is not the same as no reservations — check the unit or building name.` }
        scopeIdsList = Array.from(ids)
        // A NAME THAT IS EXACTLY ONE UNIT MEANS THAT UNIT (2026-11-10): "Eden 120" also sits inside
        // "Eden 1205" and "Eden 1201"; when one live unit matches the whole name, the search is that unit.
        if (input?.name) {
          const exact = listingCandidates(ctx, String(input.name), input?.building).filter(c => c.live && c.score >= 95)
          if (exact.length === 1) scopeIdsList = [exact[0].id]
        }
      }
      // Which units the search actually covers, so a name that spread across several is visible.
      const matchedUnits = scopeIdsList && !input?.id ? scopeIdsList.map(x => ctx.nameOf(x)) : null
      const matchedBuildings = scopeIdsList && !input?.id ? Array.from(new Set(scopeIdsList.map(x => ctx.buildingOf(x)))) : []
      const t = lc(input?.type)
      // ONE REVENUE BASIS (2026-11-10). money_total is the guest's whole bill; the number the revenue
      // pages quote is accommodation after the channel fee (lib/basis.ts). Both are returned, labelled,
      // read as JSON-path scalars (rule 1) — and if those paths cannot be read the plain row still is.
      const SLIM = 'guest_name,listing_id,listing_name,nights,money_total,status,source,check_in,check_out'
      const FULL = SLIM + ',fare:raw->money->>fareAccommodationAdjusted,fee:raw->money->>hostServiceFee,fee_inc:raw->money->>hostServiceFeeIncTax,tags:raw->tags'
      const build = (cols: string) => {
        let q = ctx.db.from('guesty_reservations').select(cols, { count: 'exact' })
        if (scopeIdsList) q = scopeIdsList.length === 1 ? q.eq('listing_id', scopeIdsList[0]) : q.in('listing_id', scopeIdsList)
        if (t === 'checkin') q = q.eq('check_in', input?.date || ctx.today).order('listing_name')
        else if (t === 'checkout') q = q.eq('check_out', input?.date || ctx.today).order('listing_name')
        else if (t === 'inhouse') q = q.lte('check_in', ctx.today).gt('check_out', ctx.today).order('listing_name')
        else {
          if (input?.from) q = q.gte('check_in', input.from)
          if (input?.to) q = q.lte('check_in', input.to)
          q = q.order('check_in')
        }
        if (input?.status) q = q.ilike('status', `%${input.status}%`)
        // A cancelled, declined or inquiry-only booking is not an arrival and not a guest in the unit
        // (Jon, 2026-09-23 review) — same exclusion unit_status uses. Only when no status was asked for.
        else if (t === 'checkin' || t === 'inhouse') q = q.or('status.is.null,and(status.not.ilike.*cancel*,status.not.ilike.*declin*,status.not.ilike.*inquir*)')
        return q.limit(lim + 1)
      }
      let res: any = await build(FULL)
      let hasBasis = true
      if (res?.error) { res = await build(SLIM); hasBasis = false }
      const all: any[] = (res?.data as any[]) || []
      const truncated = all.length > lim
      const totalRows: number | null = typeof res?.count === 'number' ? res.count : null
      const isLive = (st: any) => LIVE_STAY_STATUSES.indexOf(lc(st)) >= 0
      let guestStays = 0, guestNights = 0, netSum = 0, ownerStays = 0
      const rows = all.slice(0, lim).map((r: any) => {
        const tagBlob = Array.isArray(r.tags) ? r.tags.map((x: any) => String(x)).join(' ') : ''
        const ownerish = isOwnerOrFriendsFamily(String(r.source || ''), tagBlob, String(r.guest_name || ''))
        const live = isLive(r.status)
        const net = hasBasis && r.fare != null && r.fare !== '' ? round2(Math.max(0, num(r.fare) - channelFeeOf(num(r.fee_inc), num(r.fee)))) : null
        if (live && ownerish) ownerStays++
        if (live && !ownerish) { guestStays++; guestNights += num(r.nights); netSum += net || 0 }
        return {
          guest_name: r.guest_name, listing_id: r.listing_id, listing_name: r.listing_name, nights: r.nights,
          money_total: r.money_total, net_accommodation: net, status: r.status, source: r.source,
          check_in: r.check_in, check_out: r.check_out,
          counts_as_stay: live, stay_kind: ownerish ? 'owner_or_friends_family' : 'guest',
        }
      })
      return {
        count: rows.length, total_rows: totalRows, truncated, scopedToListing: input?.id || input?.name || null,
        matched_units: matchedUnits && matchedUnits.length > 1 && matchedUnits.length <= 12 ? matchedUnits : (matchedUnits && matchedUnits.length > 12 ? `${matchedUnits.length} units` : undefined),
        note: input?.name && !input?.building && matchedBuildings.length > 1 ? `"${input.name}" matched units in ${matchedBuildings.length} buildings (${matchedBuildings.slice(0, 6).join(', ')}) and these rows mix them. If one unit was meant, ask which building, or call again with its id.` : undefined,
        reservations: rows,
        totals: {
          covers: truncated ? `ONLY the ${rows.length} rows returned of ${totalRows ?? 'more'} — not the period` : 'every matching row',
          guest_stays: guestStays, guest_nights: guestNights, net_accommodation_usd: hasBasis ? Math.round(netSum) : null,
          owner_or_friends_family_stays: ownerStays,
        },
        basis: `${NET_BASIS_NOTE}. Real stays = ${LIVE_STAY_STATUSES.join(' / ')}; owner and friends-and-family stays are inventory, not guest demand, and are left out of the guest totals. money_total is the guest's whole bill (cleaning and taxes in), not revenue.`,
        _meta: toolMeta({ source: 'guesty_reservations', window: t === 'range' || !t ? `${input?.from || 'any'} → ${input?.to || 'any'} (check-in)` : `${t} ${input?.date || ctx.today}`, n: rows.length, truncated, basis: 'net accommodation after channel fee' }),
      }
    },
  },

  {
    name: 'review_summary',
    description: 'THE review score, the way a guest sees it: for a BUILDING, one unit (name/id), or the whole portfolio (no args). Counts ACTIVE units only and, per channel, only reviews left on the channel listing that is live NOW (recreated Airbnb listings start over) — `older_listing_reviews_left_out` says how many were set aside. Returns by_channel ONLY — Airbnb / Vrbo / Booking.com… each with its own average ON THAT CHANNEL\'S OWN SCALE (Airbnb /5, Vrbo /5, Booking.com /10) and its review count; there is deliberately no blended cross-channel average — NEVER blend channels or average the channel figures together. Also sub_scores when the channel sent them (cleanliness, check-in, accuracy, communication, location, value), star distribution, unanswered count and the lowest-rated units. Pass days (e.g. 30, 90) or from (YYYY-MM-DD, e.g. the first day of this quarter) for a window — it then also returns the window before it, per channel, for comparison; neither = all time. ALWAYS use this for any "average review score/rating" question — never average raw ratings yourself.',
    input_schema: obj({ building: S.str, name: S.str, id: S.str, days: S.num, from: S.str }),
    run: async (input, ctx) => {
      let ids: string[] | null = null
      let scope = 'whole portfolio (active units)'
      if (input?.id || input?.name) {
        let unit: { id: string; meta: any } | null = null
        try { unit = resolveListing(ctx, { id: input?.id, name: input?.name, building: input?.building }) }
        catch (e: any) {
          // A name that fits many units AND names a building ("Eden") is a building question, as before.
          const asBuilding = input?.name ? ctx.idsForBuilding(String(input.name)) : []
          if (!asBuilding.length) throw e
          ids = asBuilding; scope = `building: ${input.name}`
        }
        if (!ids) {
          if (!unit) return { error: `No unit matches "${input?.name || input?.id}".`, note: 'That is not the same as "no reviews" — check the unit name, or use resolve.' }
          ids = [unit.id]; scope = `unit: ${unit.meta.name}`
        }
      } else if (input?.building) {
        ids = ctx.idsForBuilding(String(input.building))
        if (!ids.length) return { error: `No building matches "${input.building}".`, note: 'That is not the same as "no reviews" — check the building name, or use resolve.' }
        scope = `building: ${input.building}`
      }
      // A window can be named by its first day ("this quarter" = from the 1st of Oct): reviewStats counts
      // back `days` from today, so the start day is turned into that count.
      const fromDay = /^\d{4}-\d{2}-\d{2}$/.test(String(input?.from || '')) ? String(input.from) : ''
      const fromDays = fromDay && fromDay <= ctx.today ? Math.round((Date.parse(ctx.today + 'T00:00:00Z') - Date.parse(fromDay + 'T00:00:00Z')) / 86400_000) : 0
      const days = fromDays > 0 ? Math.min(fromDays, 1500) : input?.days ? clampDays(input.days, 90, 1500) : null
      const st = await reviewStats(ctx, { ids, days, withPrior: !!days })
      return {
        scope,
        window: st.window,
        as_of: ctx.today,
        rule: NEVER_BLEND,
        truncated: st.truncated || undefined,
        review_count: st.review_count, rated_count: st.rated_count,
        by_channel: st.by_channel.map(channelLine),
        prior_window: st.prior ? { window: st.prior.window, by_channel: st.prior.by_channel.map(channelLine) } : undefined,
        sub_scores: st.sub_scores.length ? st.sub_scores : undefined,
        distribution_by_star: st.distribution_by_star,
        unanswered: st.unanswered,
        older_listing_reviews_left_out: st.older_listing_left_out,
        current_listing_check: st.current_listing_check === 'checked' ? undefined : 'UNAVAILABLE — the channel listing ids could not be read, so reviews from replaced listings may be included. Say so.',
        units_covered: st.units.length,
        lowest_units: st.units.slice(0, 8).map(u => ({ name: u.name, reviews: u.reviews, avg_5_star_basis_all_channels: u.avg })),
        lowest_units_note: 'For ranking units only (5-star basis, the unit\'s channels together). Never quote these as a channel score — ask for one unit to get its per-channel figures.',
        basis: 'Active units only (live, not Waves). Reviews marked excluded-from-score are left out. Each channel counts only reviews on the channel listing that is live now; a review whose listing cannot be identified is kept.',
        _meta: toolMeta({ source: 'guesty_reviews', window: st.window, n: st.rated_count, truncated: st.truncated, basis: 'active units · current channel listing' }),
      }
    },
  },

  {
    name: 'ops_today',
    description: 'THE DAY SHEET — the single best starting point for any operational question about today (or any date). Returns arrivals, departures, owner stays, cleans and their status, vacants, open glitches, and the EXCEPTIONS list (no clean booked, nobody assigned, clean not started, same-day turn running late, nobody has been in this unit, sync stopped, and ~10 more) plus sync freshness. Optional date (YYYY-MM-DD) and market (Miami|Broward|North|Vendor). Call this BEFORE guessing about today.',
    input_schema: obj({ date: S.str, market: S.str }),
    run: async (input, ctx) => {
      const d = String(input?.date || '').match(/^\d{4}-\d{2}-\d{2}$/) ? String(input.date) : ctx.today
      const sheet: any = await safe(buildDaySheet(d, input?.market ? String(input.market) : undefined), null as any)
      if (!sheet) return { error: 'Day sheet could not be built right now.' }
      // A VENDOR ROOM SEES ITS OWN UNITS (2026-09-28 audit, F2). Its listing registry was narrowed to
      // its buildings in buildCtx; the sheet is built for a whole market, so its rows are narrowed to
      // the same units here, and the portfolio counts give way to counts of what is shown.
      const own: Record<string, true> | null = ctx.scopedBuildings ? {} : null
      if (own) for (const id of Object.keys(ctx.listingMeta)) own[lc(ctx.listingMeta[id].name)] = true
      const scoped = (rows: any[]) => (own ? (rows || []).filter((r: any) => !!own[lc(r?.unit)]) : (rows || []))
      // Trim to what a language model can actually reason over — the raw sheet is very large.
      // WORST FIRST, TWENTY-FIVE AT MOST (2026-09-28 audit, F3). On a 40-departure day the departures
      // alone ran past the result budget and everything after them — arrivals, vacants, glitches, the
      // note — silently fell off. Each list is now ordered by what needs a person first and capped at
      // 25, and `more` says how many were left out of each.
      const CAP = 25
      const more: Record<string, number> = {}
      const slim = (key: string, rows: any[], rank: ((r: any) => number) | null, pick: (r: any) => any) => {
        const all = scoped(rows)
        const ordered = rank ? all.map((r: any, i: number) => ({ r, i, k: rank(r) })).sort((a: any, b: any) => a.k - b.k || a.i - b.i).map((x: any) => x.r) : all
        if (ordered.length > CAP) more[key] = ordered.length - CAP
        return ordered.slice(0, CAP).map(pick)
      }
      // A same-day turn not ready, then no clean booked, then a clean nobody has, then the rest.
      const depRank = (r: any) => r.status === 'TURNING' ? 0 : (!r.clean && r.status === 'CHECKING OUT') ? 1
        : (r.clean && r.clean.status !== 'done' && !(r.clean.assignees || []).length) ? 2 : r.status === 'CHECKING OUT' ? 3 : r.status === 'READY' ? 4 : 5
      // A clean still running on an arrival day, then an arrival nobody has been into, then the rest.
      const arrRank = (r: any) => (r.cleanToday && r.cleanToday.status !== 'done') ? 0 : (!r.lastTouch && r.status === 'ARRIVING') ? 1 : r.status === 'ARRIVING' ? 2 : 3
      const counts = own
        ? { departures: scoped(sheet.departures).length, arrivals: scoped(sheet.arrivals).length, vacants: scoped(sheet.vacants).length, exceptions: scoped(sheet.exceptions).length, glitches: scoped(sheet.glitches).length, scope: 'this room\'s buildings only' }
        : sheet.counts
      return {
        date: sheet.date, market: sheet.market, markets: own ? undefined : sheet.markets, counts,
        sync: sheet.sync, lastSync: sheet.lastSync,
        // Exceptions arrive high-severity first and vacants soonest-arrival first: their order is kept.
        exceptions: slim('exceptions', sheet.exceptions, null, (e: any) => ({ kind: e.kind, unit: e.unit, detail: e.detail, action: e.action, severity: e.severity })),
        departures: slim('departures', sheet.departures, depRank, (r: any) => ({ unit: r.unit, building: r.building, guest: r.guest, checkOutTime: r.checkOutTime, status: r.status, sameDayTurn: r.sameDayTurn, nextGuest: r.nextGuest, clean: r.clean ? { status: r.clean.status, assignees: r.clean.assignees, label: r.clean.label } : null })),
        arrivals: slim('arrivals', sheet.arrivals, arrRank, (r: any) => ({ unit: r.unit, building: r.building, guest: r.guest, checkInTime: r.checkInTime, nights: r.nights, status: r.status, cleanToday: r.cleanToday, lastTouch: r.lastTouch, lastTouchReason: r.lastTouchReason })),
        vacants: slim('vacants', sheet.vacants, null, (r: any) => ({ unit: r.unit, market: r.market, idleDays: r.idleDays, nextArrival: r.nextArrival, daysUntilArrival: r.daysUntilArrival })),
        glitches: slim('glitches', sheet.glitches, null, (g: any) => ({ unit: g.unit, overview: g.overview || g.issue, status: g.status })),
        inspections: slim('inspections', sheet.inspections, null, (i: any) => ({ unit: i.unit, cleaner: i.cleaner, rating: i.rating, follow_up: i.follow_up })),
        more: Object.keys(more).length ? more : undefined,
        audit: sheet.audit,
        note: 'Counts come from the same builder the /plan board renders, so these numbers match what the team sees.'
          + (Object.keys(more).length ? ' Each list shows at most 25, worst first; `more` says how many were left out — say the list is partial, and filter by market or ask about one unit for the rest.' : ''),
      }
    },
  },

  {
    name: 'memory_search',
    description: 'YOUR OWN NOTEBOOK — the standing rules, preferences, decisions, known issues, people mappings and past corrections you have accumulated. The highest-weight ones are already in your prompt; use this to dig for something older or scoped to a specific building or unit. Filter by kind (rule|preference|insight|decision|person|issue|correction), scope, or a free-text query.',
    input_schema: obj({ kind: S.str, scope: S.str, query: S.str, limit: S.num }),
    // A memory can carry a dollar figure ("refunds over $300 need Jon"); for someone not cleared for
    // money it is masked like any other money tool's output (2026-09-28 audit, F9).
    money: true,
    run: async (input, ctx) => {
      const lim = clampLimit(input?.limit, 30, 80)
      // SEARCH, THEN LIMIT (2026-11-10). The query text used to be applied in JS to the top `lim`
      // rows by weight, so a memory that was not among the heaviest thirty could not be found by
      // searching for it. The text now goes into the query two ways and the results are merged:
      // full-text on the memory itself (word forms: "cleans" finds "cleaning") and a plain
      // contains-match on text / why / scope (fragments: "Botan", "1205") — the old reach, kept.
      const cols = 'id,kind,text,why,scope,weight,source,use_count,created_at,expires_on,evidence'
      // EXPIRED AND REJECTED ROWS ARE NOT KNOWLEDGE (2026-11-30 audit): the search filtered only on
      // superseded_by, so a line a person had rejected still came back, with nothing saying so. They are
      // left out, and every row now says whether a person stands behind it.
      const today = new Date().toISOString().slice(0, 10)
      const tidy = (rows: any[]) => rows
        .filter(r => !(r.expires_on && String(r.expires_on) < today) && String(r?.evidence?.status || '') !== 'rejected')
        .map(({ evidence, expires_on, ...r }: any) => ({ ...r, status: isPendingMemory({ source: r.source, evidence }) ? 'unconfirmed: nobody has checked this' : 'confirmed', ...(expires_on ? { expires_on } : {}) }))
      const base = () => {
        let q = ctx.db.from('eve_memory').select(cols).is('superseded_by', null)
        if (input?.kind) q = q.eq('kind', normKind(input.kind))
        if (input?.scope) q = q.eq('scope', String(input.scope))
        return q
      }
      const ordered = (q: any) => q.order('weight', { ascending: false }).order('updated_at', { ascending: false }).limit(lim + 1)
      const query = String(input?.query || '').trim()
      if (!query) {
        const { data, error } = await ordered(base())
        if (error) return { error: 'Memory not set up yet — migration 045 has not been run.' }
        const rows = tidy((data as any[]) || [])
        return { count: Math.min(rows.length, lim), truncated: rows.length > lim, memories: rows.slice(0, lim) }
      }
      const like = query.replace(/[%_,()*"\\]/g, ' ').replace(/\s+/g, ' ').trim()
      const [fts, sub] = await Promise.all([
        safe(ordered(base().textSearch('text', query, { type: 'websearch', config: 'english' })) as any, { data: null, error: { message: 'full-text search failed' } } as any),
        like
          ? safe(ordered(base().or(`text.ilike.%${like}%,why.ilike.%${like}%,scope.ilike.%${like}%`)) as any, { data: null, error: { message: 'contains search failed' } } as any)
          : Promise.resolve({ data: [], error: null } as any),
      ])
      if (fts?.error && sub?.error) return { error: 'Memory search is not available right now (or migration 045 has not been run).' }
      const seen: Record<string, true> = {}
      const merged: any[] = []
      for (const r of ((sub?.data as any[]) || []).concat((fts?.data as any[]) || [])) {
        const k = String(r?.id || '')
        if (!k || seen[k]) continue
        seen[k] = true
        merged.push(r)
      }
      merged.sort((a, b) => (Number(b.weight) || 0) - (Number(a.weight) || 0))
      const found = tidy(merged)
      return {
        count: Math.min(found.length, lim), truncated: found.length > lim, memories: found.slice(0, lim),
        searched: fts?.error ? 'contains-match only (full-text was unavailable)' : sub?.error ? 'full-text only' : 'full-text + contains-match, before the limit',
      }
    },
  },

  {
    name: 'remember',
    description: 'WRITE something to your own memory so you still know it next week. Use this when Jon teaches you a rule or a preference, when a decision is made, when you work out a mapping (a person, a name alias, a quirk of a building), or when you are corrected — a correction is the most valuable kind. Set scope to "portfolio" (default), "building:<Name>" or "unit:<listingId>" so it loads when it is relevant. weight 1-10, default 5; use 8-10 only for things Jon told you directly. ANYTHING TIME-BOUND GETS expires_on (YYYY-MM-DD, the last day it holds): "Maria is out this week", a temporary rule, a one-off arrangement — otherwise it stays in your head forever. Do NOT use this to store facts you could just look up with a tool, and never a door code.',
    input_schema: obj({
      text: S.str, kind: S.str, why: S.str, scope: S.str, weight: S.num, supersedes: S.str, expires_on: S.str,
    }, ['text']),
    run: async (input, ctx) => {
      const kinds = (MEMORY_KINDS as readonly string[]).join('|')
      // Agent mode: memory_rule at rung 0 = she does not write to her own notebook unprompted.
      const gate = await agentAllowed('memory_rule')
      if (gate.mode === 'observe') {
        await recordAgentAction('memory_rule', { rung: gate.rung, allowed: false, mode: 'observe', reason: gate.reason, summary: String(input?.text || '').slice(0, 200), by: 'chat', actor: ctx.email, countAs: 'none' })
        return { saved: false, note: 'Not stored — memory writes are switched off in Agent mode (Settings → Eve → Agent mode). Say it to Jon; he can teach you directly.' }
      }
      // WHO TAUGHT HER (Jon, 2026-09-23 review). Every `remember` used to be filed as source 'eve' —
      // "learned by Eve, not from Jon" — even when Jon had just told her, so his own rules ranked
      // like her guesses; and a colleague's teaching looked like her inference. The source is now
      // the ASKER, read from the signed-in identity on ctx, never from anything the model passes:
      // the owner is 'jon', any other signed-in person 'staff', nobody identifiable stays 'eve'.
      // (`staff` is being added to lib/eve/memory.ts SOURCES; until it lands, normSource files it
      // as 'eve', which is the old behaviour.) Jon is 'jon' on every surface, Slack included.
      const who = isSuperadmin(ctx.email) ? 'jon' : input?._source === 'slack' ? 'slack' : ctx.email ? 'staff' : 'eve'
      // TIME-BOUND FACTS EXPIRE (2026-09-28 audit, F13). saveMemory always supported expires_on; the
      // tool never asked for it, so "Maria is out this week" from a colleague stayed forever. A date
      // today or later is kept; anything else is ignored and said so.
      const exp = String(input?.expires_on || '').trim()
      const expiresOn = /^\d{4}-\d{2}-\d{2}$/.test(exp) && exp >= ctx.today ? exp : null
      const res = await saveMemory({
        text: input?.text, kind: input?.kind, why: input?.why, scope: input?.scope,
        // `_source` / `_maxWeight` are stamped by run.ts for a Slack turn (never by the model in a
        // way that widens anything: they only lower trust and cap weight).
        weight: input?.weight, source: who, created_by: ctx.email,
        maxWeight: Number.isFinite(Number(input?._maxWeight)) ? Number(input._maxWeight) : undefined,
        supersedes: input?.supersedes || null,
        expires_on: expiresOn,
        /* WHO TAUGHT IT, ON THE ROW (Jon, 2026-11-05: "She can learn from Roberto, Karla &
           Bernadette"). run.ts stamps `_teacher` (lib/eve/teachers.ts) and `_evidence` (the chat it
           came from) so the Learned panel can group by teacher and by conversation. */
        evidence: (input?._teacher || input?._evidence) ? { ...(input?._evidence && typeof input._evidence === 'object' ? input._evidence : {}), ...(input?._teacher ? { teacher: String(input._teacher).slice(0, 80) } : {}), taught: true } : undefined,
      })
      if (!res.ok) return { saved: false, error: res.error, hint: `kind must be one of ${kinds}` }
      const expNote = exp && !expiresOn ? ` expires_on "${exp}" was ignored — it must be YYYY-MM-DD, today or later.` : expiresOn ? ` It expires after ${expiresOn}.` : ''
      return { saved: true, id: res.id, note: 'Stored. Jon can see and delete this on /eve.' + expNote }
    },
  },

  {
    name: 'propose_action',
    description: 'DO SOMETHING IN THE BUSINESS — this is your hands, and the ONLY way you act. Pass the action, its full payload, a one-line summary in plain words (this is what Jon reads on Telegram after "Eve wants to:") and why. Agent mode then decides, per the rungs Jon set: it ACTS now (and you say what you did and that it can be undone), PROPOSES and waits for a yes (you say it is waiting on Jon), DRAFTS for a person to pick up, or only OBSERVES (you say you noted it). Read `outcome` and report exactly that — never say you did a thing that was only proposed. Actions and payloads: task_create {listingId or unit, title, department (housekeeping|inspection|maintenance|safety), priority (urgent|high|normal|low), date YYYY-MM-DD, description, assignees:[names]} · task_assign {taskId, person} · task_note {taskId, text} · task_cancel {taskId, reason} (never a departure clean) · guest_reply_draft {conversationId, draft, guest, unit} (saved on the thread with a Send button; nothing reaches the guest) · guest_reply_send {conversationId, body} (ALWAYS needs a yes) · email_draft {to:[emails], subject, text} (a Gmail draft, nobody receives it) · guesty_write {reservationId, note} (ALWAYS needs a yes) · slack_post {channel, text}. You NEVER block or unblock a calendar: that is a job for a person on the Schedule page (Jon, 2026-09-23), so say what you would block and who should. Read the thread / task / unit FIRST with the other tools so the payload is right; one call per action. For slack_post from a conversation, include in the payload the id or link of what the post is about (taskId, glitchId, reservationId, or the Slack permalink); without one it is only proposed, never posted.',
    input_schema: obj({ action: { type: 'string', enum: ['task_create', 'task_assign', 'task_note', 'task_cancel', 'guest_reply_draft', 'guest_reply_send', 'email_draft', 'guesty_write', 'slack_post'] }, payload: { type: 'object' }, summary: S.str, why: S.str, usd: S.num }, ['action', 'payload', 'summary']),
    run: async (input, ctx) => {
      const { stepDown, ACTION_KEYS, applyPersonLimit, mayApprove, personRuleOf } = await import('./agent-mode')
      // NOBODY BEHIND IT, NO ACTION (Jon, 2026-09-23 review). An unmapped Slack asker runs with an
      // empty Access; the Slack tier now removes this tool for them, and this is the second lock:
      // an action with no identity has no actor to log, nobody to undo it and nobody to ask.
      if (!String(ctx.email || '').trim()) {
        return { ok: false, error: 'I can only act for someone I can identify, and I could not match this person to a Lighthouse account. Tell them what you would do and that a Stay Hospitality admin has to ask for it.' }
      }
      const action = String(input?.action || '').trim() as any
      if (ACTION_KEYS.indexOf(action) < 0) return { ok: false, error: `Unknown action "${action}". One of: ${ACTION_KEYS.join(', ')}.` }
      if (action === 'door_code_release') return { ok: false, error: 'Door codes go through door_code_check, never through propose_action.' }
      // NO CALENDAR BLOCKS FROM EVE, NOT EVEN WITH A YES (Jon, 2026-09-23: "make sure calendar blocks are
      // not possible"). A block takes a night off sale and moves a clean; a person does that on the
      // Schedule page. She can say which day she would block and why.
      if (action === 'calendar_block') return { ok: false, error: 'You do not block or unblock calendars, not even with approval. Tell them which unit and day you would block and why, and that a person does it on the Schedule page.' }
      if (action === 'memory_rule' || action === 'recommendation') return { ok: false, error: `Use the "${action === 'memory_rule' ? 'remember' : 'recommend'}" tool for that.` }
      // THIS ROOM, THIS PERSON: ONLY THESE ACTIONS (lib/eve/task-askers.ts, Jon 2026-12-07). A supervisor
      // or manager asking in an ordinary channel may have a Breezeway task made; anything else that
      // changes something is asked for in her own room, where the team directs her.
      if (!actionAllowedHere(action, ctx.actions?.only)) {
        return { ok: false, error: `From this room you can create a Breezeway task for this person (task_create) and nothing else. Say that in one line: for a ${action === 'slack_post' ? 'post' : action.replace(/_/g, ' ')}, they ask in #vr-eve or an admin asks.` }
      }
      const payload: any = input?.payload && typeof input.payload === 'object' ? { ...input.payload } : {}
      // The human yes is a property of the CALLER (executeProposal, the Send button), never of the
      // payload — the executor reads ctx.human, not this, but nothing she writes should even look like one.
      delete payload.human
      const summary = String(input?.summary || '').trim().slice(0, 300)
      if (!summary) return { ok: false, error: 'summary is required — one line, plain words, what you want to do.' }
      const need = PAYLOAD_NEEDS[action as string]
      const missing = need ? need.filter(keys => !keys.some(k => String(payload[k] ?? '').trim())) : []
      if (missing.length) return { ok: false, error: `${action} needs ${missing.map(keys => keys.join(' or ')).join(', ')} in the payload — read the thread / task / unit first.` }
      const proposal = { action, summary, exec: payload, why: String(input?.why || '').slice(0, 300), by: 'chat', actor: ctx.email, usd: Number.isFinite(Number(input?.usd)) ? Number(input.usd) : null, snippet: ctx.question || null, slackOrigin: ctx.slack && ctx.slack.thread ? { channel: ctx.slack.channel, thread: String(ctx.slack.thread) } : null, subject: String(payload.unit || payload.conversationId || payload.conversation_id || payload.taskId || payload.task_id || payload.listingId || payload.listing_id || payload.reservationId || payload.reservation_id || '') || null, thoughtCooldownHours: 0 }
      // Same decision attemptAction makes — then, if the rung would let it run (now, or after quiet
      // hours) but the latest message did not ask for it, step down to a proposal instead.
      // TEAM LIMITS (Jon, 2026-12-12). The person asking may be limited in what they may ask her for, or in
      // how many requests a day (Settings → Eve → Agent mode → Team limits): then it steps down to a draft
      // for Jon, whatever the rung says, and their own ask is not the yes below.
      const verdict0 = await applyPersonLimit(await agentAllowed(action, { usd: proposal.usd || undefined }), action, ctx.email)
      // THEIR ASK IS THE YES (Jon, 2026-12-07: "I should be able to request Breezway tax creation from
      // Slack same for our supervisors and field coordinator Karla, operations manager, Roberto, etc.").
      // The "propose" rung on task_create is for a task SHE thinks of; a person who runs the field asking
      // for one in so many words — or saying a plain yes to her offer — has already approved it. Only a
      // propose is lifted, and only for the people and the action the Slack tier named (ctx.actions.ownYes);
      // draft, observe and Agent mode off are Jon's switch and stay shut. The rule is ownYesApplies.
      // Someone with Team limits is their own yes only for what their own approve list lets them say yes to.
      const limitedYes = !!personRuleOf(verdict0.settings, ctx.email) && !mayApprove(verdict0.settings, action, payload, ctx.email, isSuperadmin(ctx.email))
      const ownYes = !verdict0.personLimit && !limitedYes && ownYesApplies({ action, ownYes: ctx.actions?.ownYes, mode: verdict0.mode, rung: verdict0.rung, asked: askedFor(action, ctx.question), question: ctx.question, prevAnswer: ctx.prevAnswer })
      const verdict = ownYes
        ? { ...verdict0, ok: true, mode: 'act' as const, needsApproval: false, urgent: true, reason: `${verdict0.reason}; asked for by ${ctx.email}, whose ask is the yes for a task` }
        : verdict0
      // Who asked, on the task itself, so the field can see it was a person and which one.
      if (ownYes && ctx.slack?.name && !String(payload.requestedBy || '').trim()) payload.requestedBy = String(ctx.slack.name).slice(0, 80)
      const unasked = !ownYes && (verdict.mode === 'act' || verdict.mode === 'deferred') && !askedFor(action, ctx.question)
      // A CHANNEL POST FROM A CONVERSATION NEEDS SOMETHING REAL BEHIND IT (2026-09-30 audit). On
      // Sept 23 a test question in the web chat became a 🚨 "AC not working — 17WEST 402" alert in
      // #vr-eve, naming a guest and ordering an HVAC dispatch; nothing in Breezeway, Guesty or Slack
      // said so, and when asked she invented a source. A slack_post that starts in chat now carries
      // the thing it is about — a task, a glitch, a booking, or the Slack message it answers — or it
      // is filed for a person to approve, whatever the rung says. Her watches and crons are not
      // affected: they post from records by construction.
      const EVIDENCE = ['taskId', 'task_id', 'glitchId', 'glitch_id', 'reservationId', 'reservation_id', 'conversationId', 'conversation_id', 'permalink', 'sourceLink', 'source_link', 'thread_ts']
      const unsourced = action === 'slack_post' && !EVIDENCE.some(k => String(payload[k] ?? '').trim()) && (verdict.mode === 'act' || verdict.mode === 'deferred')
      const used = unasked
        ? { ...verdict, ok: false, mode: 'propose' as const, needsApproval: true, reason: `${verdict.reason}; not asked for in the conversation, so proposed instead` }
        : unsourced
          ? { ...verdict, ok: false, mode: 'propose' as const, needsApproval: true, reason: `${verdict.reason}; a channel post from a conversation needs a task, glitch, booking or Slack message behind it (put its id or link in the payload), so proposed instead` }
          : verdict
      const r = { ...(await stepDown(used, proposal)), verdict: used }
      const [verb, done] = VERB_PAST[action as string] || ['do', 'done']
      // THE TASK IS LINKED (Jon, 2026-12-07: "it should link the taks once created"). A task that now
      // exists — made, or found already open — goes back with its Breezeway link, and is noted on the
      // turn so the room that posts her reply can add the link if she leaves it out.
      const madeLink = action === 'task_create' && r.mode === 'act' && r.ok && r.ref ? taskLink(r.ref) : ''
      if (madeLink) { (ctx.made = ctx.made || []).push({ ref: String(r.ref), link: madeLink }) }
      const outcome =
        unsourced && !unasked ? (r.ok ? `PROPOSED, NOT POSTED — a channel post that starts in a conversation must name what it is about (a Breezeway task id, a glitch id, a reservation id, or the Slack message link). Nothing in the records backs this one, so it is waiting for a person. Say so plainly; never say it was posted, and never invent a source.` : `Could not file the proposal: ${r.error}. Nothing was posted.`)
        : unasked ? (r.ok ? `PROPOSED, NOT ${done.toUpperCase()} — the person did not ask you to ${verb} anything, so it was filed for approval instead. Say it in these words: "Proposed, not ${done} — you didn't ask me to ${verb}; say '${verb} it' to ${action === 'slack_post' ? 'send' : 'go ahead'}." Do not claim it happened.` : `Could not file the proposal: ${r.error}. Nothing was ${done}.`)
        : r.mode === 'act' ? (r.ok ? `DONE: ${r.done || summary}.${madeLink ? ` The task: ${madeLink} — give this link in your reply, exactly as written.` : ''}${r.undo ? ' It can be undone for 24h (say "undo" or use the Agent panel).' : ''}` : `TRIED AND FAILED: ${r.error || 'unknown error'}. Say so plainly and suggest the person does it by hand.`)
        : r.mode === 'propose' ? (r.ok ? `PROPOSED, NOT DONE. It is waiting for a yes (Telegram / Settings → Eve → Agent mode). Say it is waiting on Jon.` : `Could not file the proposal: ${r.error}`)
        : r.mode === 'deferred' ? `HELD for quiet hours — it goes out on its own at ${r.verdict.settings.quietHours.end} ET. Say so.`
        : verdict0.personLimit && (r.mode === 'draft' || r.mode === 'observe') ? `NOT DONE — PERSON LIMIT (${verdict0.personLimit}). Jon set limits on what this person may ask you for, so it was ${r.mode === 'draft' ? 'drafted for Jon to decide (Agent panel queue)' : 'only noted'}. Say that plainly and kindly: you have passed it to Jon; never say it happened, and never suggest another way round the limit.`
        : r.mode === 'draft' ? `DRAFTED ONLY (${r.verdict.reason}). A person picks it up in the Agent panel queue. Nothing happened in Breezeway, Guesty, Slack or a mailbox.`
        : `OBSERVED ONLY (${r.verdict.reason}). Nothing happened. It is written up on Settings → Eve → Thinking with a "Do it" button. Say what you would have done and who should do it.`
      return { ok: r.ok, mode: r.mode, rung: r.verdict.rung, reason: r.verdict.reason, ref: r.ref || null, link: madeLink || undefined, log_id: r.logId || null, outcome }
    },
  },

  {
    name: 'trend',
    description: 'IS THIS NUMBER ACTUALLY UNUSUAL? Compares a metric over a recent window against the SAME scope\'s own history and returns a z-score, so you can say "2.1 sigma below its own 90-day norm" instead of "looks lower". Params: metric (required), scope ("portfolio" or "building:<Name>"), days (window, default 7), baselineDays (default 90). ALWAYS use this before calling something a problem or a win — a number without a baseline is not evidence. If it reports a caveat about thin history, SAY SO rather than quoting the z-score as fact. FOR MONEY use the measures on the one revenue basis — net_revenue, net_adr, net_revpar, guest_nights, occupancy_dated, guest_bookings_made, guest_cancel_rate; the older revenue / adr / revpar / occupancy keys are LEGACY (gross with cleaning, today\'s unit count) and exist only so history stays comparable. Every result carries `basis` (what is counted) and `windows` (the dates) — say both.',
    input_schema: obj({ metric: S.str, scope: S.str, days: S.num, baselineDays: S.num }, ['metric']),
    money: true,
    run: async (input) => {
      const t: any = await computeTrend({ metric: String(input?.metric || ''), scope: input?.scope ? String(input.scope) : 'portfolio', days: input?.days, baselineDays: input?.baselineDays })
      if (t?.error) return { error: t.error, available_metrics: METRICS.map((m: any) => ({ key: m.key, label: m.label, backfillable: m.backfillable, legacy: m.legacy ? `use ${m.useInstead}` : undefined })) }
      return { ...t, _meta: toolMeta({ source: 'eve_metrics (nightly snapshots)', window: t?.windows?.current || null, n: t?.currentDays ?? null, truncated: false, basis: t?.basis || null }) }
    },
  },

  {
    name: 'ask_jon',
    description: 'ASK WHEN YOU DO NOT KNOW, instead of guessing. Records a question for a person to answer; their answer becomes a memory written by them, which outranks anything you worked out yourself. Only three kinds are accepted (2026-11-10): how we schedule (a practice the records cannot show), a guest / FAQ answer you could not find in faq_search, house_rules, the guidebook or the documents, and a direct contradiction in what you were taught. Anything else — and anything the app already tracks on its own page — is refused; at most five wait at a time. TWO RULES. You must say what you would DO differently if you knew: a question that changes nothing is curiosity, and curiosity does not get to interrupt anyone. And never ask something you could look up — asking about a number you can query is how you get ignored. Asking the same thing twice is fine; it is deduped and counted, not re-asked.',
    input_schema: obj({ question: S.str, why: S.str, scope: S.str }),
    run: async (input: any, ctx: any) => {
      const r = await askQuestion({
        question: String(input?.question || ''), why: String(input?.why || ''),
        scope: String(input?.scope || 'portfolio'), kind: 'gap', source: 'eve',
      })
      if (!r.ok) return { ok: false, error: r.error }
      return {
        ok: true, repeated: !!r.repeated,
        note: r.repeated
          ? 'You have asked this before and it is still unanswered — the count went up rather than a second copy being made. Tell the person you have asked before, and carry on without the answer.'
          : 'Recorded. It shows up in Settings, Eve, Memory. Say you have noted the question, then answer as best you can WITHOUT it and be explicit about what you are assuming.',
      }
    },
  },

  {
    name: 'audit_status',
    description: 'WHAT IS BROKEN RIGHT NOW. The standing audit tab: stale or dead data feeds, missing scheduled jobs, guests waiting on a reply, negative reviews unanswered past three days, past-dated tasks still open, arrivals with no clean scheduled, units with no door code, and Eve\'s own loops that nobody answered. Each item has a stable id, so it carries how many DAYS it has been open — an item open for six days is a different conversation from one found this morning. Use this for "what should I worry about", "is everything running", "anything broken", and ALWAYS before you make a confident claim about live data: if the pipeline area has anything open, your numbers are stale and you must say so. Optional area filter (pipeline, guests, reviews, ops, listings, eve) and status (open, all). Set run=true to re-run the checks first rather than reading the last result.',
    input_schema: obj({ area: S.str, status: S.str, run: S.bool }),
    run: async (input: any, ctx: any) => {
      // A re-run is a full pass over every feed (audit 2026-10-05): admins in the app or Slack may ask
      // for it; a staff room reads the last result, which is at most a day old.
      if (input?.run && (ctx?.source !== 'slack' || ctx?.tier === 'admin')) await runAudit()
      const items = await listAudits({ status: String(input?.status || 'open'), limit: 120 })
      const filtered = input?.area ? items.filter((i: any) => i.area === String(input.area)) : items
      const bySeverity: Record<string, number> = {}
      for (const i of filtered) bySeverity[i.severity] = (bySeverity[i.severity] || 0) + 1
      return {
        open_count: filtered.length,
        by_severity: bySeverity,
        data_is_trustworthy: !filtered.some((i: any) => i.area === 'pipeline' && i.severity === 'critical'),
        items: filtered.slice(0, 40).map((i: any) => ({
          id: i.id, area: i.area, severity: i.severity, title: i.title,
          detail: i.detail, fix: i.fix, open_for_days: i.ageDays, count: i.count, status: i.status,
        })),
        note: filtered.length ? 'Say how long each has been open. A problem open for days is a process failure, not a blip.' : 'Nothing is on the tab. That is a real answer — say it plainly rather than hunting for something to report.',
      }
    },
  },

  {
    name: 'anomaly_scan',
    description: 'Sweep EVERY metric across every building and return only what is genuinely off its own normal range. Use this for "what should I be worried about", "anything unusual", or to open a morning brief. Params: days (window, default 7), sigma (threshold, default 2), scope (optional, to scan one building). Returning nothing is a real answer — say "nothing is out of range" rather than hunting for something to report.',
    input_schema: obj({ days: S.num, sigma: S.num, scope: S.str }),
    money: true,
    run: async (input) => {
      const r = await anomalyScan({ days: input?.days, sigma: input?.sigma, scope: input?.scope ? String(input.scope) : undefined })
      return { ...r, _meta: toolMeta({ source: 'eve_metrics (nightly snapshots)', window: r.window ? `${r.window.current} vs baseline ${r.window.baseline}` : null, n: r.scanned, truncated: /partial/.test(String(r.note || '')) }) }
    },
  },

  {
    name: 'recommend',
    description: 'LOG A RECOMMENDATION so it can be graded later. This is how you get better: you must commit to which METRIC you expect to move, for which SCOPE, in which DIRECTION, roughly how much, and by when. A nightly job then measures it against the baseline captured right now and tells you whether you were right. Use this whenever you advise a real change — a pricing move, a staffing change, a maintenance push. Do NOT use it for trivia or for things nobody will act on. metric must be one of the measurable metrics (call trend with a bad metric to see the list). Jon accepts or rejects on /eve, and only ACCEPTED items get graded.',
    input_schema: obj({
      title: S.str, detail: S.str, scope: S.str, metric: S.str,
      expect_direction: S.str, expect_pct: S.num, measure_in_days: S.num,
    }, ['title', 'metric']),
    run: async (input, ctx) => {
      const gate = await agentAllowed('recommendation')
      if (gate.mode === 'observe') {
        await recordAgentAction('recommendation', { rung: gate.rung, allowed: false, mode: 'observe', reason: gate.reason, summary: String(input?.title || '').slice(0, 200), by: 'chat', actor: ctx.email, countAs: 'none' })
        return { logged: false, note: 'Not logged — the recommendation ledger is switched off in Agent mode. Give the advice in words.' }
      }
      const res = await createRecommendation({
        title: input?.title, detail: input?.detail, scope: input?.scope, metric: input?.metric,
        expect_direction: input?.expect_direction, expect_pct: input?.expect_pct,
        measure_in_days: input?.measure_in_days, created_by: ctx.email, source: 'chat',
      })
      if (!res.ok) return { logged: false, error: res.error }
      return { logged: true, id: res.id, note: 'Logged. It shows on /eve under Direction for Jon to accept or reject, and it will be graded automatically.' }
    },
  },

  {
    name: 'operator_review',
    description: 'WRITE A PLAN. Runs the operator\'s review — the same weekly pass Jon reads on Monday — over one deterministic evidence pack (this week\'s KPI tiles vs the same weekdays last week, anomalies, sweep findings, open audits, Slack items, glitches, low reviews, dissatisfied threads, checklist ticks, app usage, your own track record and standing beliefs) and returns a ONE-PAGE PLAN: the headline, this week\'s three priorities (each with the first step, the measure that tells us it worked and an owner), what went well and one risk — the evidence stays on the Review tab. Use it when somebody asks for a PLAN, a REVIEW of the week, how to cut a cost, how to fix a recurring problem, or what to change about a checklist, a page or an automation — "give me a plan to cut labor per clean in Broward" is exactly this. Pass their words as focus. It is one large model call and it persists: the plans land in the recommendation ledger for Jon to accept, and the questions on /command. Do not call it for a lookup; call it when the answer is a plan.',
    input_schema: obj({ focus: S.str }),
    money: true,
    run: async (input, ctx) => {
      const r = await runReview({ trigger: 'manual', focus: input?.focus ? String(input.focus) : undefined, by: ctx.email })
      if (!r.ok) return { ok: false, error: r.error, pack: r.pack }
      return {
        ok: true, review_id: r.id, model: r.model, pack: r.pack, persisted: r.persisted,
        review: r.review,
        note: 'Present review.onepager as it is (headline, three priorities with measure and owner, what went well, one risk) and stop — offer the detail only if asked. The priorities are logged for Jon to accept or reject (the Review tab and the Decide band on /command); only accepted ones get graded. Do not restate the pack.',
      }
    },
  },

  {
    name: 'my_track_record',
    description: 'Your own scorecard: how many recommendations you have made, how many were accepted, and of the graded ones how many actually WORKED. Use this when asked how reliable you are, and be honest about it — including when the sample is too small to mean anything.',
    input_schema: obj({}),
    run: async () => scorecard(),
  },

  {
    name: 'events_and_weather',
    description: 'External signals: the South Florida event calendar (Art Basel, F1, Ultra, Miami Open, both boat shows, spring break) and any live tropical-storm threat from the National Hurricane Center plus NWS alerts for our three counties. Use this for demand questions, pricing windows, and — importantly — whenever a storm might be coming, because a cancellation wave is the biggest short-notice revenue event this business has.',
    input_schema: obj({ days: S.num, weather_only: S.bool, events_only: S.bool }),
    run: async (input) => {
      const wantEvents = !input?.weather_only
      const wantWx = !input?.events_only
      const [ev, wx] = await Promise.all([
        wantEvents ? upcomingEvents(input?.days ? Number(input.days) : 120) : Promise.resolve(null),
        wantWx ? stormRisk() : Promise.resolve(null),
      ])
      return { events: ev, weather: wx }
    },
  },

  {
    name: 'door_code_check',
    description: 'SOMEONE WANTS A DOOR CODE. Run this before anything else. It checks three things in order: is there a code on file, is anyone IN the unit right now (it reads the LIVE Guesty calendar for today, not just our cached reservations, so an extension or an owner block that has not synced yet still blocks the request), and — if there is — did the guest actually give permission to enter. When the calendar says VACANT it still reads the message threads for the last checkout and the next arrival as a double-check, and a message that contradicts vacancy (still here, asked to extend, arriving early) BLOCKS the request even though the reservations look clear. Pass the unit name (or listing id) and, if you know it, why they want it. IMPORTANT: this NEVER returns the code itself and neither do you — you are not able to see it. It returns a verdict plus the evidence, including "confidence" — whether this code has ever actually opened the door, whether the field disagrees with the check-in instructions, and whether the same code is on other units. If confidence says suspect or reported_wrong, SAY SO BEFORE anyone travels: a wasted trip is the thing that warning prevents. IMPORTANT ABOUT HOW CODES CHANGE HERE: a new code is entered in Guesty at turnover, but housekeeping physically changes the keypad only at the END of the clean — so until that clean is finished the OLD code is the one that opens the door. Both codes are handed over on release, in the right order; "confidence.transition" says which we expect to work and why. Never tell anyone there is only one code. And if "arrivalWarning" is set, repeat it verbatim: after check-in time on an arrival day the unit belongs to that guest whether or not our records show them in it. If the verdict starts with blocked_ (blocked_occupied, blocked_inconclusive, blocked_contradicted), say NO plainly and say why; do not soften it and do not look for another route to the code. What happens if it clears depends on the PERSON asking and WHERE they asked, and the tool decides that, not you: someone set to No access is told to get access; someone set to Ask has the request parked and posted to the Slack approvals channel for an approver to release; someone set to Direct gets the code back in `code` and you may give it to them. IN A SLACK CHANNEL a code NEVER comes back to you and never goes in your reply: a code may be asked for in the Customer Service room (#vr-customercareteam), where anyone in the room may ask, and in any of our channels by someone on Jon\'s code-sharing list — either way it is parked for an approver, or for someone set to Direct it is sent to them by direct message, and the channel only hears "Sent you a DM". Anyone else in any other channel does not get this tool at all. (Only in an admin\'s one-to-one DM with you, which nobody else reads, does a Direct code come back in `code`.) Read `release` and say exactly what it says. Never imply you can speed up an approval, never suggest another route to a code, and if `code` is absent you do not have it and cannot get it. When permission_found comes back, QUOTE the guest message verbatim so a human can judge whether it really means yes — it is a pattern match, not a decision.',
    input_schema: obj({ unit: S.str, listingId: S.str, reason: S.str }),
    run: async (input, ctx) => {
      // WHERE IT WAS ASKED DECIDES FIRST (Jon, 2026-09-29 — lib/eve/door-code-rooms.ts): in Slack a code
      // may be asked for only in the Customer Service room, by anyone in it, or in an admin's
      // one-to-one DM. Checked before the check runs, so a room where codes are never asked for does
      // not even get the occupancy evidence. The Slack tier already took the tool away there; this is
      // the belt to that pair of braces.
      const sl = ctx.slack || null
      const rawSurface = sl ? doorCodeSurface(sl.channel) : null
      // THE SHARE LIST ASKS ANYWHERE (Jon, 2026-12-09): someone on the code-sharing list asking in any of our
      // channels is handled exactly like the Customer Service room: every check runs, nobody is below Ask, and
      // the code goes to them by DM, never into the channel. Re-checked here by the Slack id Slack signed.
      const shared = rawSurface === 'elsewhere' && !!sl && await shareListedAnywhere({ email: ctx.email || null, slackId: sl.user, how: sl.how || null }).catch(() => false)
      if (rawSurface === 'elsewhere' && !shared) {
        return { verdict: 'not_here', canRelease: false, code_visible_to_you: false, release: NOT_HERE_LINE }
      }
      const surface: typeof rawSurface = shared ? 'room' : rawSurface
      const room = shared ? `<#${sl!.channel}> (share list, sent by DM)` : surface === 'room' ? doorCodeRoomName(sl!.channel) : null
      let c: any = await doorCodeCheck({ unit: input?.unit, listingId: input?.listingId, requestedBy: ctx.email || sl?.name || undefined, reason: input?.reason })
      // Belt and braces: strip anything code-shaped before it can reach the model.
      const { codeHint, ...rest } = c
      const out: any = { ...rest, code_visible_to_you: false, code_on_file: c.hasCode ? codeHint : 'none' }
      // Whether the code is RIGHT is a separate question from whether it may be released, and the
      // person asking deserves the warning before they drive there rather than after.
      if (c.confidence?.suspect) out.warn_code_may_be_wrong = c.confidence.label
      if (c.confidence?.conflicts?.length) out.warn_code_conflict = `Guesty states a different code in ${c.confidence.conflicts.join(' and ')}.`
      // A guest in the unit is a wall for most people and a WARNING for the ones Jon set to Direct
      // (2026-12-07), so an occupancy block is not final until this person's setting is known, below.
      if (!c.canRelease && !(c.listingId && c.hasCode && OCCUPANCY_VERDICTS.indexOf(String(c.verdict)) >= 0)) {
        out.release = 'Blocked. There is nothing to approve and no route around this.'
        return out
      }

      // WHAT HAPPENS NOW IS THE PERSON'S SETTING, NOT EVE'S CHOICE (Jon, 2026-08-26). requestDoorCode
      // owns that decision for every entry point; this tool only reports what it did.
      //
      // AGENT MODE (door_code_release, welded at rung 2). A person set to Direct is their own
      // approver — that entitlement is Jon's standing yes, so it still releases and is logged. OFF,
      // or the rung set below 2, and Direct is downgraded to Ask: parked, admin releases in Settings.
      const gate = await agentAllowed('door_code_release')
      let policy = doorCodePolicy(ctx.access)
      // IN SLACK THE ROOM SETS THE FLOOR (Jon, 2026-09-29): in a Customer Service room anyone may ask,
      // so nobody is below Ask there — an approver still releases — and Direct stays Direct. A one-to-one
      // DM keeps the person's own setting. A shared room with no Slack context never hands the model a code.
      if (surface) {
        const s = slackDoorCodeSetting(policy, surface)
        policy = s === 'refused' ? 'off' : s
        // A Slack name is not proof of who someone is (anyone can rename themselves): a person matched to
        // a Lighthouse account by NAME alone never gets a code without an approver.
        if (policy === 'direct' && sl?.how === 'name') policy = 'ask'
      } else if (ctx.sharedRoom && policy === 'direct') {
        policy = 'ask'
      }
      if (policy === 'direct' && gate.mode !== 'propose') {
        policy = 'ask'
        out.agent_mode_note = `Direct release is suspended (${gate.reason}); the request is parked for an admin instead.`
      }
      // A DIRECT RELEASE IN A ROOM GOES BY DM, so the DM is opened FIRST: if it cannot be, nothing is
      // released into the void — the request is parked for an approver instead.
      let dmChannel: string | undefined
      if (policy === 'direct' && surface === 'room') {
        const opened = await openDm(sl!.user)
        if (opened.ok && opened.channel) dmChannel = opened.channel
        else {
          policy = 'ask'
          out.dm_note = `I could not open a direct message to them (${opened.error || 'unknown'}), so it is parked for an approver instead.`
        }
      }
      if (!c.canRelease) {
        c = forPolicy(c, policy)
        if (!c.canRelease) {
          out.release = 'Blocked: a guest is or may be in the unit, and this person is not set to get a code without an approver. There is nothing to approve and no route around this.'
          return out
        }
        out.headline = c.headline
        out.canRelease = true
        out.guest_in_unit_warning = c.guestWarning
      }
      // WHO IT GOES TO. From Slack, the person who asked — by the Slack id Slack signed — with or without a
      // Lighthouse login (a CCS agent in a Customer Service room has none): an approver's release is sent
      // to that id by DM (app/doorcode/[token]), and so is a Direct release here.
      const askerName = sl?.name ? String(sl.name) : ''
      const why = [room ? `asked in ${room}` : '', String(input?.reason || '').trim()].filter(Boolean).join(' — ')
      const outcome = await requestDoorCode(c, { email: ctx.email || undefined, slackUserId: sl?.user || undefined, name: askerName || undefined, reason: why || undefined, policy })
      await recordAgentAction('door_code_release', {
        rung: gate.rung, allowed: outcome.kind === 'released', mode: outcome.kind === 'released' ? 'act' : outcome.kind === 'parked' ? 'propose' : 'observe',
        reason: outcome.kind === 'released' ? `policy: direct (standing entitlement); ${gate.reason}` : outcome.kind === 'parked' ? `parked for approval; ${gate.reason}` : `${outcome.kind}: ${(outcome as any).message || ''}`.slice(0, 200),
        summary: `door code for ${c.unit || input?.unit || 'unit'} — ${c.verdict}${room ? ` (${room})` : ''}`, ref: (outcome as any).requestId || null, by: 'chat', actor: ctx.email || askerName || sl?.user || '', countAs: outcome.kind === 'released' ? 'action' : 'none',
      })

      if (outcome.kind === 'denied') { out.release = outcome.message; return out }
      if (outcome.kind === 'error') { out.release = 'The check passed, but: ' + outcome.message; return out }
      if (outcome.kind === 'released' && surface === 'room') {
        // NEVER INTO THE ROOM, NOT EVEN JON'S (Jon, 2026-09-29). Someone set to Direct asking in a
        // Customer Service room gets the code by DM, and it never comes back here: the reply is posted
        // in the channel, and the model that writes it does not hold the code at all.
        const unit = c.unit || String(input?.unit || 'unit')
        const dm = await dmReleasedCode({
          slackUserId: sl!.user, channel: dmChannel, unit, code: outcome.code, previousCode: outcome.previousCode ?? null,
          expect: outcome.expect ?? null, transitionNote: outcome.transitionNote ?? null, arrivalWarning: c.arrivalWarning ?? null,
          confirmToken: outcome.confirmToken ?? null, releasedBy: 'Eve — you are set to Direct, so no approval was needed',
        })
        out.code_visible_to_you = false
        out.sent_by_dm = dm.ok
        out.release = dm.ok
          ? (c.guestWarning ? `Tell them in the room: ${c.guestWarning} ` : '') + 'Released and sent to them by direct message — they are set to Direct, so there was no approval to wait for. Say only "Sent you a DM" (plus any warning above). The code is never posted in this room, and you do not have it.'
          : `Released, but the direct message did not go through (${dm.error}). Tell them to run /doorcode ${unit} in this room — only they see that reply. You do not have the code.`
        return out
      }
      if (outcome.kind === 'released') {
        out.code = outcome.code
        if (outcome.previousCode) out.previous_code = outcome.previousCode
        if (outcome.transitionNote) out.which_code_to_try = outcome.transitionNote
        out.code_visible_to_you = true
        out.release = (c.guestWarning ? `SAY THIS FIRST, BEFORE THE CODE, IN THESE WORDS: ${c.guestWarning} THEN: ` : '') + 'This person is set to Direct, so there is no approval to wait for. Give them the code. '
          + (outcome.previousCode ? 'Give them BOTH codes in the order above and say which to try first — housekeeping changes the keypad at the END of the clean. ' : '')
          + 'It is on the audit trail either way.'
        return out
      }

      const parked = { ok: true, token: outcome.token, requestId: outcome.requestId }
      const base = (process.env.NEXT_PUBLIC_APP_URL || 'https://lighthouse-stay.vercel.app').replace(/\/+$/, '')
      const link = base + '/doorcode/' + parked.token
      const posted = await postDoorCodeApproval({
        unit: c.unit || String(input?.unit || 'unit'), building: c.building, address: c.address,
        verdict: c.verdict, headline: c.headline, occupancy: c.occupancy, note: c.note,
        quote: c.permissionQuotes?.[0] || null, taskToday: c.taskToday, vacancyScan: c.vacancyScan, calendar: c.calendar, confidence: c.confidence, arrivalWarning: c.arrivalWarning,
        // Someone with no Lighthouse login is shown by their Slack mention (which Slack draws from the id,
        // not from a name they can edit) and marked, so the approver knows what they are approving.
        requestedBy: ctx.email || (sl ? `<@${sl.user}>${askerName ? ` (${askerName})` : ''} — no Lighthouse login` : 'unknown'), reason: why || null, link,
      })
      if (posted.ok && posted.channelId && posted.ts && parked.requestId) {
        await attachSlackPost(parked.requestId, posted.channelId, posted.ts)
      }
      out.sent_for_approval = true
      const toThem = !sl ? ''
        : out.dm_note ? ' A direct message to them could not be opened, so whoever releases it passes it on privately — never into a channel.'
        : ' When it is released the code goes to them by direct message — never into a channel.'
      out.release = posted.ok
        ? 'Parked for approval and posted in ' + posted.channel + ' with a Release button. It expires in 4 hours. Tell the person it is now waiting on an approver, and name the channel.' + toThem + ' Do not offer any other route to the code.'
        : 'Parked for approval, but it did NOT post to Slack (' + posted.error + '). Say so plainly: an admin has to open Settings -> Eve -> Approvals to release it.'
      return out
    },
  },

  {
    name: 'guesty_fields',
    description: 'HOW TO FIND ANYTHING IN GUESTY. Returns the custom-field map — every field defined on the account by name and id, plus which fields are ACTUALLY populated across the portfolio and how often. Use this when you are not sure where a piece of information lives ("where is the parking info?", "do we track the salto code?"), before telling anyone a field does not exist, and to spot fields that exist but are empty on most units — an unfilled field is usually why the team says "the app does not have it". Optional query to filter by name, and listingId to see one unit\'s populated values.',
    input_schema: obj({ query: S.str, listingId: S.str, populated_only: S.bool }),
    run: async (input, ctx) => {
      const { data: defs } = await ctx.db.from('guesty_custom_fields').select('id, name').order('name').limit(500)
      const byId: Record<string, string> = {}
      for (const d of (defs || [])) byId[String((d as any).id)] = String((d as any).name || '')

      // How often is each field actually filled in? A defined-but-empty field is the usual reason
      // somebody says "we don't track that" when in fact we do, badly.
      const fill: Record<string, { name: string; filled: number; sample: string | null }> = {}
      // One JSON path, not the whole raw row (2026-09-28 audit, F4): 400 listings' descriptions and
      // pictures were read to count custom fields.
      const { data: ls } = await ctx.db.from('guesty_listings').select('id,nickname,title,cf:raw->customFields').order('id').limit(400)
      let scanned = 0
      let oneUnit: any = null
      for (const l of (ls || [])) {
        const row: any = l
        const cf = Array.isArray(row.cf) ? row.cf : []
        scanned++
        const isTarget = input?.listingId && String(row.id) === String(input.listingId)
        if (isTarget) oneUnit = { unit: row.nickname || row.title, fields: [] as any[] }
        for (const c of cf) {
          const id = String(c?.fieldId?._id || c?.fieldId?.id || c?.fieldId || '')
          const nm = String(c?.fieldId?.name || c?.name || byId[id] || id)  // byId is populated once syncCustomFields works
          const v = c?.value
          const has = v != null && String(v).trim() !== ''
          const key = id || nm
          if (!fill[key]) fill[key] = { name: nm, filled: 0, sample: null }
          if (has) {
            fill[key].filled++
            if (!fill[key].sample) fill[key].sample = String(v).slice(0, 40)
          }
          // {name, value} — the shape the redactor recognises as a custom field (it was {field, value},
          // which it did not, so a code field on one unit went out whole).
          if (isTarget && has) oneUnit.fields.push({ name: nm, field_id: id || undefined, value: String(v).slice(0, 120) })
        }
      }
      let rows = Object.keys(fill).map(k => ({
        field: fill[k].name, field_id: k,
        filled_on_units: fill[k].filled,
        coverage_pct: scanned ? Math.round((fill[k].filled / scanned) * 100) : 0,
        example: SAFE_EXAMPLE_FIELD.test(fill[k].name.trim()) ? fill[k].sample : undefined,
      })).sort((a, b) => b.filled_on_units - a.filled_on_units)
      if (input?.query) rows = rows.filter(r => has(r.field, input.query))
      if (input?.populated_only) rows = rows.filter(r => r.filled_on_units > 0)

      const defined = (defs || []).map((d: any) => d.name).filter(Boolean)
      const neverFilled = defined.filter((n: string) => !rows.some(r => lc(r.field) === lc(n)))
      return {
        units_scanned: scanned,
        fields_defined_on_account: defined.length,
        fields: rows.slice(0, 60),
        defined_but_never_populated: neverFilled.slice(0, 30),
        unit: oneUnit,
        how_to_go_deeper: 'guesty_config gives one unit\'s full setup; guesty_live with kind="path" hits the raw Guesty API when the mirror does not have something.',
        note: 'coverage_pct is out of the units scanned. A field with low coverage exists but is mostly empty — that is usually the real answer when someone says we do not track something.',
      }
    },
  },

  {
    name: 'knowledge_search',
    description: 'Eve LEARNED-KNOWLEDGE base, auto-mined nightly from guest messages, reviews and complaints: top FAQs guests ask (with the fix to pre-empt them) and recurring complaint categories (portfolio + per building). Filter by type ("faq"|"complaint"|"insight"|"fact"), query, building. Use it for "what do guests ask most", "biggest complaint drivers", or to ground any recommendation in real patterns.',
    input_schema: obj({ type: S.str, query: S.str, building: S.str, limit: S.num }),
    // Mined from guest messages and complaints, which quote amounts; masked for non-money viewers (F9).
    money: true,
    run: async (input, ctx) => {
      const lim = clampLimit(input?.limit, 40, 80)
      // Dossiers, journals and predictions live in this table too (lib/eve/brain.ts); they have their own tools.
      let q = ctx.db.from('eve_knowledge').select('type, scope, title, content, evidence_count, updated_at').not('type', 'in', '(dossier,journal,prediction)').order('evidence_count', { ascending: false }).limit(lim)
      if (input?.type) q = q.eq('type', String(input.type))
      const { data, error } = await q
      if (error) return { error: 'Knowledge base not set up yet - run migration 008 and POST /api/eve/learn.' }
      let rows = (data || [])
      if (input?.query) rows = rows.filter((r: any) => has(String(r.title) + ' ' + String(r.content || '') + ' ' + String(r.scope), input.query))
      if (input?.building) rows = rows.filter((r: any) => has(r.scope, input.building) || r.scope === 'portfolio')
      return { count: rows.length, knowledge: rows }
    },
  },

  {
    name: 'guesty_live',
    description: 'Go DIRECTLY to the live Guesty API when the synced data is missing or you need the freshest record. kind: "reservation"|"listing" with id, OR "path" with a raw Guesty GET path (e.g. path="reservations?limit=5&sort=-createdAt"). Read-only, and only under these paths: reservations, listings, calendar, availability-pricing, reviews, guests-crud (guests), custom-fields, tasks-open-api, owners. Use this to be resourceful when the cached tools do not have what you need.',
    input_schema: obj({ kind: S.str, id: S.str, path: S.str }),
    // A live reservation carries money and (in its custom fields) codes; the registry redacts both.
    money: true,
    run: async (input) => {
      let token: string | null = null
      try { token = await getToken() } catch { token = null }
      if (!token) return { error: 'Guesty token unavailable right now.' }
      const kind = lc(input?.kind)
      const id = String(input?.id || '').trim()
      let url = ''
      if (kind === 'reservation' && id) url = `${GBASE}/reservations/${encodeURIComponent(id)}`
      else if (kind === 'listing' && id) url = `${GBASE}/listings/${encodeURIComponent(id)}`
      else if (kind === 'path' && input?.path) {
        // ALLOW-LISTED PREFIXES (2026-09-18, P0-7). A raw path was the whole Guesty API: users,
        // integrations, webhooks, payment methods… Read paths on the objects Eve already reasons
        // about, nothing else, and never a path that climbs out of the base.
        const p = String(input.path).replace(/^\/+/, '')
        if (/\.\.|\/\/|[?#].*\.\.|^https?:/i.test(p)) return { error: 'That path is not allowed.' }
        const head = p.split(/[/?#]/)[0].toLowerCase()
        if (GUESTY_LIVE_PREFIXES.indexOf(head) < 0) return { error: `guesty_live only reads these Guesty paths: ${GUESTY_LIVE_PREFIXES.join(', ')}.` }
        url = `${GBASE}/${p}`
      }
      else return { error: 'Provide kind=reservation|listing|path with id (reservation/listing) or path (raw Guesty GET path).' }
      const r = await fetch(url, { headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' }, cache: 'no-store' })
      const txt = await r.text().catch(() => '')
      if (!r.ok) return { error: `Guesty ${r.status}: ${txt.slice(0, 200)}` }
      try { return { kind, id, source: 'live Guesty', data: JSON.parse(txt) } } catch { return { kind, id, source: 'live Guesty', raw: txt.slice(0, 4000) } }
    },
  },
]

/** Tools that were core before and now live in a domain, re-exported so the registry can place them. */
export const RELOCATED = {
  search_reviews: {
    name: 'search_reviews',
    description: 'Search individual guest reviews. Filter by answered ("answered"|"unanswered"|"all"), days (lookback), min_rating, max_rating, building. Returns property, rating (/5), channel, guest, text, answered. For an AVERAGE use review_summary instead.',
    input_schema: obj({ answered: S.str, days: S.num, min_rating: S.num, max_rating: S.num, building: S.str, limit: S.num }),
    run: async (input: any, ctx: any) => {
      const lim = clampLimit(input?.limit, 25, 60)
      // FILTER, THEN LIMIT (2026-11-10). The building used to be filtered in JS on the newest `lim`
      // reviews of the whole portfolio — "low reviews at Eden" returned whichever Eden reviews
      // happened to be among the last 25 anywhere. The building now goes into the query as listing
      // ids, and `total_rows` is how many match in all.
      let ids: string[] | null = null
      if (input?.building) {
        ids = (ctx.idsForBuilding(String(input.building)) as string[]).filter((id: string) => ctx.reviewable(id))
        if (!ids.length) return { count: 0, total_rows: 0, truncated: false, reviews: [], note: `No active units match the building "${input.building}". That is not the same as no reviews — check the name.` }
      }
      let q = ctx.db.from('guesty_reviews').select('listing_id,rating,content,channel,guest_name,created_at,has_reply', { count: 'exact' }).eq('excluded_from_score', false)
      if (ids) q = q.in('listing_id', ids)
      if (input?.answered === 'unanswered') q = q.eq('has_reply', false)
      if (input?.answered === 'answered') q = q.eq('has_reply', true)
      if (input?.days) q = q.gte('created_at', daysAgoISO(Number(input.days)))
      if (input?.min_rating != null) q = q.gte('rating', Number(input.min_rating))
      if (input?.max_rating != null) q = q.lte('rating', Number(input.max_rating))
      // Without a building, rows from retired or Waves units are dropped after the read, so a few
      // spare rows are fetched to keep the page full.
      const { data, count } = await q.order('created_at', { ascending: false }).limit(ids ? lim : lim + 15)
      const fetched = ((data as any[]) || [])
      const rows = fetched.filter((r: any) => ctx.reviewable(r.listing_id)).slice(0, lim).map((r: any) => ({
        property: ctx.nameOf(r.listing_id), building: ctx.buildingOf(r.listing_id),
        rating: normStar(r.rating), rating_scale: '/5', channel: r.channel, guest: r.guest_name,
        answered: !!r.has_reply, date: String(r.created_at).slice(0, 10), text: String(r.content || '').slice(0, 280),
      }))
      const total = typeof count === 'number' ? count : null
      const truncated = total != null ? total > rows.length : fetched.length >= lim
      return {
        count: rows.length, total_rows: total, truncated, reviews: rows,
        note: truncated ? `Showing the newest ${rows.length} of ${total ?? 'more'} matching reviews — say the list is partial. min_rating / max_rating are on the stored rating (Booking is stored halved, so /5 everywhere).` : undefined,
        _meta: toolMeta({ source: 'guesty_reviews', window: input?.days ? `last ${Number(input.days)} days` : 'all time, newest first', n: rows.length, truncated }),
      }
    },
  } as EveTool,

  search_listings: {
    name: 'search_listings',
    description: 'List/search listings (units). Filter by building, status, query (name match). Returns id, name, building, status, beds/baths/sleeps, STREET ADDRESS and city. Use this when anyone asks where a unit is.',
    input_schema: obj({ building: S.str, status: S.str, query: S.str, limit: S.num }),
    run: async (input: any, ctx: any) => {
      const lim = clampLimit(input?.limit, 50, 100)
      const { data } = await ctx.db.from('guesty_listings').select('id,nickname,title,status,building,bedrooms,bathrooms,max_occupancy,address_full,address_city,address_state').order('id')
      let rows = (data || []).map((l: any) => ({ id: l.id, name: l.nickname || l.title, building: rollupBuilding(l.building, l.nickname || l.title), status: l.status, beds: l.bedrooms, baths: l.bathrooms, sleeps: l.max_occupancy, address: l.address_full || null, city: l.address_city, state: l.address_state }))
      if (input?.building) rows = rows.filter((x: any) => has(x.building, input.building))
      if (input?.status) rows = rows.filter((x: any) => has(x.status, input.status))
      if (input?.query) rows = rows.filter((x: any) => has(x.name, input.query))
      return { count: rows.length, listings: rows.slice(0, lim), truncated: rows.length > lim }
    },
  } as EveTool,

  listing_detail: {
    name: 'listing_detail',
    description: 'Full detail for ONE listing by name or id: STREET ADDRESS, amenities count, photo count, description sections filled, review count + avg rating (/5), last optimized.',
    input_schema: obj({ name: S.str, id: S.str }),
    run: async (input: any, ctx: any) => {
      let q = ctx.db.from('guesty_listings').select('id,nickname,title,status,building,bedrooms,bathrooms,max_occupancy,address_full,address_city,address_state,amenities,pictures,raw,last_optimized')
      // The scored resolver first (a tie comes back as "which one?"); a name only a TITLE carries
      // still falls through to the old contains-match.
      const picked = pickListingId(ctx, input)
      if (picked) q = q.eq('id', picked)
      else if (input?.id) q = q.eq('id', input.id)
      else if (input?.name) q = q.or(`nickname.ilike.%${likeSafe(input.name)}%,title.ilike.%${likeSafe(input.name)}%`)
      const { data } = await q.order('id').limit(1)
      const l: any = (data || [])[0]
      if (!l) return { error: 'listing not found' }
      const raw = l.raw || {}; const pub = raw.publicDescription || {}
      const { data: revs } = await ctx.db.from('guesty_reviews').select('rating').eq('listing_id', l.id).eq('excluded_from_score', false).order('id').limit(1000) // deliberate cap: one unit's reviews (the whole table is ~4,000 across ~290 units)
      const rr = (revs || []).map((x: any) => normStar(x.rating)).filter((v: any): v is number => v != null)
      return {
        name: l.nickname || l.title, building: rollupBuilding(l.building, l.nickname || l.title), status: l.status,
        beds: l.bedrooms, baths: l.bathrooms, sleeps: l.max_occupancy,
        address: l.address_full || raw?.address?.full || null, city: l.address_city, state: l.address_state,
        amenities_count: Array.isArray(l.amenities) ? l.amenities.length : (Array.isArray(raw.amenities) ? raw.amenities.length : 0),
        photo_count: Array.isArray(l.pictures) ? l.pictures.length : (Array.isArray(raw.pictures) ? raw.pictures.length : 0),
        has_title: !!l.title, description_sections_filled: Object.keys(pub).filter(k => pub[k]),
        review_count: rr.length, avg_rating: rr.length ? Math.round((rr.reduce((a: number, b: number) => a + b, 0) / rr.length) * 100) / 100 : null,
        rating_scale: '/5', last_optimized: l.last_optimized || raw._lastOptimized || null,
      }
    },
  } as EveTool,

  guesty_config: {
    name: 'guesty_config',
    description: 'Deep Guesty operational config for ONE listing (by name or id): check-in/out times, min/max nights, instant book, cancellation policy, property/room type, tags, address, house rules, whether check-in instructions exist, and CUSTOM FIELDS (door/access codes often live here). Use this to answer anything about how a unit is set up in Guesty.',
    input_schema: obj({ name: S.str, id: S.str }),
    run: async (input: any, ctx: any) => {
      let q = ctx.db.from('guesty_listings').select('id,nickname,title,building,address_full,address_city,raw')
      const picked = pickListingId(ctx, input)
      if (picked) q = q.eq('id', picked)
      else if (input?.id) q = q.eq('id', input.id)
      else if (input?.name) q = q.or(`nickname.ilike.%${likeSafe(input.name)}%,title.ilike.%${likeSafe(input.name)}%`)
      const { data } = await q.order('id').limit(1)
      const l: any = (data || [])[0]
      if (!l) return { error: 'listing not found' }
      const raw = l.raw || {}; const terms = raw.terms || {}
      // FIELD NAMES FROM THE DEFINITIONS (2026-09-28 audit, F1). A listing's customFields are
      // {fieldId, value} with no name, so this used to emit {name: undefined, value} — a row the
      // redactor could neither name nor place. Each entry now carries its field id and its name.
      const cfNames: Record<string, string> = {}
      try {
        const { data: defs } = await ctx.db.from('guesty_custom_fields').select('id,name').order('id').limit(500)
        for (const d of ((defs as any[]) || [])) cfNames[String(d.id)] = String(d.name || '')
      } catch { /* names stay blank; the ids still redact */ }
      const ints = Array.isArray(raw.integrations) ? raw.integrations : []
      const intField = (k: string) => {
        for (const it of ints) {
          const keys = Object.keys(it || {})
          for (const key of keys) { const v: any = (it as any)[key]; if (v && typeof v === 'object' && v[k] != null) return v[k] }
        }
        return null
      }
      return {
        name: l.nickname || l.title, building: rollupBuilding(l.building, l.nickname || l.title),
        check_in_time: raw.defaultCheckInTime || raw.checkInTime || null,
        check_out_time: raw.defaultCheckOutTime || raw.checkOutTime || null,
        min_nights: terms.minNights ?? raw.defaultListingMinNights ?? null,
        max_nights: terms.maxNights ?? null,
        instant_book: raw.instantBookable ?? raw.instantBook ?? intField('instantBookingAllowedCategory') ?? null,
        cancellation: terms.cancellation ?? intField('cancellationPolicy') ?? raw?.prices?.guestyCancellationPolicy ?? null,
        property_type: raw.propertyType || null, room_type: raw.roomType || null,
        tags: Array.isArray(raw.tags) ? raw.tags : [],
        address: l.address_full || raw?.address?.full || l.address_city || null,
        has_checkin_instructions: !!(raw.checkInInstructions || raw?.publicDescription?.access),
        house_rules: String(raw?.publicDescription?.houseRules || '').slice(0, 400),
        custom_fields: Array.isArray(raw.customFields) ? raw.customFields.map((c: any) => {
          const fid = String(c?.fieldId?._id || c?.fieldId?.id || (typeof c?.fieldId === 'string' ? c.fieldId : '') || '')
          return { name: c?.fieldId?.name || c?.name || cfNames[fid] || null, field_id: fid || undefined, value: typeof c?.value === 'string' ? c.value.slice(0, 160) : c?.value }
        }).slice(0, 40) : [],
      }
    },
  } as EveTool,

  unread_conversations: {
    name: 'unread_conversations',
    description: 'Guest message threads with unread messages. Counts and previews only — use guest_thread to actually read one.',
    input_schema: obj({ limit: S.num }),
    run: async (input: any, ctx: any) => {
      const lim = clampLimit(input?.limit, 40, 80)
      const { data } = await ctx.db.from('guesty_conversations').select('id,guest_name,channel,unread_count,last_message_preview,last_message_at,reservation_id').gt('unread_count', 0).order('last_message_at', { ascending: false }).limit(lim)
      return { count: (data || []).length, truncated: cap(data || [], lim).truncated, threads: data || [] }
    },
  } as EveTool,

  welcome_calls: {
    name: 'welcome_calls',
    description: 'Pre-arrival WELCOME CALL tracker. Lists upcoming check-ins (default next 7 days; set days up to 30) and whether each guest\'s welcome call is done (from the welcome_call custom field), plus a sensitive-guest flag. welcome_call_not_needed = a building where we make no welcome calls (Botanica by default) — never pending, never chase it. status: "pending"|"done"|"all" (default all). Optional building.',
    input_schema: obj({ days: S.num, status: S.str, building: S.str }),
    run: async (input: any, ctx: any) => {
      const win = Math.min(Math.max(Number(input?.days) || 7, 1), 30)
      const toDate = new Date(Date.now() + win * 86400000).toISOString().slice(0, 10)
      const { data } = await ctx.db.from('guesty_reservations').select('guest_name,listing_id,listing_name,check_in,status,custom_fields').gte('check_in', ctx.today).lte('check_in', toDate).order('check_in').limit(300)
      let rows = (data || []).filter((r: any) => !/cancel|declin/i.test(lc(r.status)))
      if (input?.building) rows = rows.filter((r: any) => has(r.listing_name, input.building) || has(ctx.buildingOf(r.listing_id), input.building))
      const fieldVal = (cf: any, kw: string) => {
        if (!Array.isArray(cf)) return undefined
        const ff = cf.find((c: any) => lc(c?.fieldName || c?.name || c?.fieldId?.name).includes(kw))
        return ff ? ff.value : undefined
      }
      const truthy = (v: any) => v === true || v === 1 || (typeof v === 'string' && /^(y|yes|true|done|complete|1|x)/i.test(v.trim()))
      // NO WELCOME CALLS THERE (Jon, 2026-11-06: "We do not need to do any inspections or welcome
      // calls for any Botanica units. So don't draft them or auto create them.") — listed, never pending.
      const { getNoService, skipsWelcomeCallsIn } = await import('@/lib/no-service')
      const noSvc = await getNoService().catch(() => null)
      const list = rows.map((r: any) => ({
        guest: r.guest_name, listing: r.listing_name, building: ctx.buildingOf(r.listing_id),
        check_in: String(r.check_in).slice(0, 10),
        welcome_call_done: truthy(fieldVal(r.custom_fields, 'welcome')),
        welcome_call_not_needed: !!noSvc && skipsWelcomeCallsIn(noSvc, ctx.buildingOf(r.listing_id), r.listing_name),
        sensitive_guest: truthy(fieldVal(r.custom_fields, 'sensitive')),
      }))
      const pending = list.filter((x: any) => !x.welcome_call_done && !x.welcome_call_not_needed)
      const mode = input?.status
      const out = mode === 'pending' ? pending : mode === 'done' ? list.filter((x: any) => x.welcome_call_done) : list
      return { window_days: win, total: list.length, welcome_done: list.filter((x: any) => x.welcome_call_done).length, welcome_pending: pending.length, welcome_not_needed: list.filter((x: any) => x.welcome_call_not_needed && !x.welcome_call_done).length, sensitive_upcoming: list.filter((x: any) => x.sensitive_guest).length, reservations: out.slice(0, 100) }
    },
  } as EveTool,

  field_work: {
    name: 'field_work',
    description: 'Field work / maintenance requests. Filter by status (default open+in_progress), building, approval_only. Returns title, type, priority, due date, vendor, amount, approval state.',
    input_schema: obj({ status: S.str, building: S.str, approval_only: S.bool, limit: S.num }),
    money: true,
    run: async (input: any, ctx: any) => {
      const lim = clampLimit(input?.limit, 50, 100)
      let q = ctx.db.from('field_requests').select('title,type,priority,building,unit,status,due_at,vendor,amount_usd,assignee_email,approval_required,approval_status,created_at', { count: 'exact' })
      if (input?.status) q = q.eq('status', input.status); else q = q.in('status', ['open', 'in_progress'])
      if (input?.approval_only) q = q.eq('approval_required', true)
      // The building goes into the query (2026-11-10) — it used to be applied to the first `lim`
      // rows of every building, which hid a building's requests behind everyone else's.
      if (input?.building) q = q.ilike('building', `%${likeSafe(input.building)}%`)
      const { data, count } = await q.order('due_at', { ascending: true, nullsFirst: false }).limit(lim)
      const rows = ((data as any[]) || [])
      const total = typeof count === 'number' ? count : null
      const truncated = total != null ? total > rows.length : rows.length >= lim
      return {
        count: rows.length, total_rows: total, truncated, field_work: rows,
        note: 'These are Lighthouse field requests (the approval queue), NOT Breezeway tasks — for cleans, inspections and maintenance jobs use search_tasks / task_stats.',
        _meta: toolMeta({ source: 'field_requests', window: input?.status ? `status ${input.status}` : 'open + in progress, soonest due first', n: rows.length, truncated }),
      }
    },
  } as EveTool,
}

export { loadMemories }
