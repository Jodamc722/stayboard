// The tool registry and the progressive-disclosure mechanism that makes all of Eve's tools workable.
//
// WHY NOT JUST HAND HER ALL OF THEM. Two reasons, both measured rather than theoretical: the schemas
// alone would add ~12k tokens to EVERY request in the loop, and tool-selection accuracy falls off
// once a model is choosing from more than about twenty options — it starts reaching for the
// plausible-sounding tool instead of the right one.
//
// SO: a core set (CORE_TOOLS, the doc tools, my_actions_today, BRAIN_TOOLS, open_domain) is always
// present; everything else is appended per domain by open_domain() for the REST OF THE CONVERSATION.
// Cost is one extra turn on the first deep question of a thread.
import 'server-only'
import { redactMoney } from '@/lib/money'
import { redactSensitive, codeFieldNameKind, redactGuestPII, maskMoneyStrings, scrubStoredStrings } from './redact'
import { fitResult } from './fit'
import { ambiguousUnitResult } from './ctx'
import { ENTITY_TOOLS } from './entity'
import { UNIT360_TOOLS } from './unit360'
import { REACH_OPS_TOOLS, REACH_GUEST_TOOLS, REACH_SYSTEM_TOOLS } from './reach'
import { BRAIN_MONEY_TOOLS } from './brain-tools'
import { BRAIN_OPS_TOOLS, BRAIN_OWNER_TOOLS } from './upkeep'
import type { EveTool, EveDomain } from './types'
import { wireShape, obj, S } from './types'
import type { EveCtx } from './ctx'
import { CORE_TOOLS, RELOCATED } from './core'
import { OPS_DOMAIN } from './ops'
import { MONEY_DOMAIN } from './money'
import { QUALITY_DOMAIN } from './quality'
import { LABOR_DOMAIN } from './labor'
import { GUESTS_DOMAIN } from './guests'
import { SLACK_DOMAIN } from './slack'
import { PROPERTY_DOMAIN } from './property'
import { SYSTEM_DOMAIN, SYSTEM_TOOLS } from './system'
import { BRAIN_TOOLS } from './brain'
import { CS_TOOLS } from './cs'
import { DOC_TOOLS } from './docs'
import { SCHEDULE_PLAN_TOOLS } from './schedule-plan-tool'
import { PLACE_TOOLS } from './places'

// The five tools that were core before and now live alongside their siblings. Built as NEW objects
// rather than by mutating the imported domain — a module-level `.tools = .tools.concat(...)` runs
// again on every hot reload in dev, which would register duplicate tool names and make the
// Anthropic call fail with a confusing "duplicate tool" error that only reproduces after an edit.
const QUALITY: EveDomain = {
  ...QUALITY_DOMAIN,
  tools: QUALITY_DOMAIN.tools.concat([
    RELOCATED.search_reviews, RELOCATED.search_listings, RELOCATED.listing_detail, RELOCATED.guesty_config,
  ]),
}
// REACH (Eve reorganisation, 2026-11-10): the upkeep ledger, the Breezeway inspection results, blocked
// units and vendor work join the ops drawer; calls join guests; AI spend joins system. Same pattern as
// the relocated tools — new objects, never a mutation of an imported domain.
const OPS: EveDomain = {
  ...OPS_DOMAIN,
  blurb: OPS_DOMAIN.blurb + ' Also: what upkeep is due or late per unit (upkeep_due), the Breezeway inspection checklists and what failed on them (inspection_results), units blocked from sale and why (blocked_units), what an outside vendor has done for us (vendor_work), and who to call with their phone number (vendor_directory: the vendor list, by trade, area or name). From the nightly business brain: today\'s apartment health ranking (unit_health), what broke again (repeat_failures), upkeep cost against earnings (upkeep_rank), repair vs replace on one unit (upkeep_advise), a vendor by month (vendor_360).',
  tools: OPS_DOMAIN.tools.concat([RELOCATED.field_work]).concat(REACH_OPS_TOOLS).concat(BRAIN_OPS_TOOLS),
}
// THE BUSINESS BRAIN (2026-11-10): one definition of revenue / occupancy / upkeep numbers (measure),
// a guarded look into its tables (query) and the owner 360 join the money drawer.
const MONEY: EveDomain = {
  ...MONEY_DOMAIN,
  blurb: MONEY_DOMAIN.blurb + ' From the nightly business brain: any revenue / occupancy / ADR / RevPAR / upkeep measure at any grain and window (measure), a guarded table query (query), and one owner\'s months and units (owner_360).',
  tools: MONEY_DOMAIN.tools.concat(BRAIN_MONEY_TOOLS).concat(BRAIN_OWNER_TOOLS),
}

// The customer-service half of the guests domain, added 2026-08-26. Built as a separate module and
// concatenated here for the same reason as the relocated tools above: mutating an imported domain
// at module scope re-runs on every hot reload and registers duplicate tool names.
const GUESTS: EveDomain = { ...GUESTS_DOMAIN, blurb: GUESTS_DOMAIN.blurb + ' Also the phone: welcome and post-checkout calls logged, and the Talkroute call log (calls).', tools: GUESTS_DOMAIN.tools.concat(CS_TOOLS).concat(REACH_GUEST_TOOLS) }
const SYSTEM: EveDomain = { ...SYSTEM_DOMAIN, blurb: SYSTEM_DOMAIN.blurb + ', and what the AI itself has cost by task and day (ai_spend)', tools: SYSTEM_DOMAIN.tools.concat(REACH_SYSTEM_TOOLS) }

// GUEST ANSWERS COME FAST (owner, 2026-11-10: "We need to learn FAQ and guest related questions. If the
// team asks you can answer it quickly"). The three guest-answer tools — the FAQ bank, the house rules
// and the published guidebook — are core, beside the documents, so a "can they / does it have / what
// is the wifi" question never spends a turn opening the property drawer. Same new-object pattern as
// above; the rest of the drawer (property_look, look_at_unit, channel_health) stays behind it.
const FAST_GUEST = ['faq_search', 'house_rules', 'building_rules', 'guest_guidebook']
const GUEST_ANSWER_TOOLS: EveTool[] = PROPERTY_DOMAIN.tools.filter(t => FAST_GUEST.indexOf(t.name) >= 0)
const PROPERTY: EveDomain = { ...PROPERTY_DOMAIN, blurb: 'What each unit physically contains — she can LOOK AT the photos directly, plus amenities and the room-by-room FF&E inventory (property_look, look_at_unit) — and which channels each listing is actually connected to (channel_health). The FAQ bank, house rules, guidebook, property_card, access_info and area_guide are already in your core tools: no need to open this for a policy, a unit fact, a way in or "what does the guest see" question.', tools: PROPERTY_DOMAIN.tools.filter(t => FAST_GUEST.indexOf(t.name) < 0) }

export const DOMAINS: EveDomain[] = [OPS, MONEY, QUALITY, LABOR_DOMAIN, GUESTS, SLACK_DOMAIN, PROPERTY, SYSTEM]
export const DOMAIN_KEYS = DOMAINS.map(d => d.key)

const OPEN_DOMAIN: EveTool = {
  name: 'open_domain',
  description: `Load a whole family of tools you do not have yet. Domains: ${DOMAINS.map(d => `"${d.key}" (${d.label}) — ${d.blurb}`).join(' | ')}. Call this the moment a question touches one of those areas; the tools stay available for the rest of the conversation. You can open more than one. This costs you one turn, so open what you need and then go.`,
  input_schema: obj({ domain: S.str }, ['domain']),
  run: async () => ({ note: 'handled by the route' }),
}

export function coreTools(): EveTool[] {
  // The written documents sit in CORE rather than behind open_domain. A policy question arrives
  // constantly ("what is our rule on…", "how do we handle…") and spending a turn opening a domain
  // to answer one is the wrong trade — two small schemas beat a wasted round trip.
  // What she did today is core too (2026-09-23 review): she was answering "what did you do?" with
  // "nothing" after ten posts, and a question about herself must never cost a domain-opening turn.
  // The entity resolver and the 360s are core (2026-11-10): "which 1205?" and "tell me everything
  // about this unit" are the two questions every other answer starts from, and neither should cost
  // a domain-opening turn.
  // The guest answers and the next-week plan are core too (2026-11-10): the two kinds of question the
  // team asks most — what do we tell the guest, and are we staffed — answered without opening a drawer.
  // The place tools are core too (owner, 2026-11-10: "Eve needs to know everything about our properties"):
  // property_card, access_info and area_guide answer the questions the team asks about a door in one call.
  return CORE_TOOLS.concat(ENTITY_TOOLS).concat(UNIT360_TOOLS).concat(DOC_TOOLS).concat(GUEST_ANSWER_TOOLS).concat(PLACE_TOOLS).concat(SCHEDULE_PLAN_TOOLS).concat(SYSTEM_TOOLS.filter(t => t.name === 'my_actions_today')).concat(BRAIN_TOOLS).concat([OPEN_DOMAIN])
}

export function domainByKey(key: string): EveDomain | null {
  const k = String(key || '').toLowerCase().trim()
  return DOMAINS.find(d => d.key === k) || null
}

/** Every tool currently visible: core + whatever domains are open. */
export function activeTools(open: string[]): EveTool[] {
  let list = coreTools()
  // ONE ORDER FOR ONE SET (cache pass 2026-10-29). Tools sit at the very front of the cached prefix,
  // ahead of the stable system block, so the same open domains concatenated in a different order
  // were a different prefix: a conversation that opened ops then reviews missed the cache written by
  // one that opened reviews then ops, and re-wrote ~15k tokens. Registry order, whatever the open order.
  const order = (k: string) => { const i = DOMAIN_KEYS.indexOf(String(k || '').toLowerCase().trim()); return i < 0 ? 999 : i }
  for (const k of open.slice().sort((a, b) => order(a) - order(b))) {
    const d = domainByKey(k)
    if (d) list = list.concat(d.tools)
  }
  return list
}

export function wireTools(open: string[]) {
  return activeTools(open).map(wireShape)
}

export function findTool(name: string, open: string[]): EveTool | null {
  return activeTools(open).find(t => t.name === name) || null
}

/** Where does a tool live? Used to tell Eve which domain to open when she guesses a name. */
export function domainOfTool(name: string): string | null {
  for (const d of DOMAINS) if (d.tools.some(t => t.name === name)) return d.key
  return null
}

export type ToolRunResult = { output: any; opened?: string }

// THE CODE FIELDS BY ID (2026-09-28 audit, F1). A raw Guesty entry is {fieldId, value} with no name
// beside it, so a field called "Salto code" or "Lockbox" was invisible to the redactor unless its id
// was one of the two it already knew. The ids of every field whose NAME marks it as a code are read
// from the definitions mirror (a few dozen rows) once every ten minutes and handed to redactSensitive.
// Since 2026-09-29 (N12) the ids come back in two lists: fields whose name says they hold a code
// (every value hidden) and fields named for a lock or keypad (a value hidden only when code-shaped).
type CodeIds = { codeFieldIds: string[]; deviceFieldIds: string[] }
let _codeIds: { at: number; ids: CodeIds } | null = null
async function codeFieldIds(ctx: EveCtx): Promise<CodeIds> {
  if (_codeIds && Date.now() - _codeIds.at < 10 * 60_000) return _codeIds.ids
  try {
    const { data, error } = await ctx.db.from('guesty_custom_fields').select('id,name,slug').order('id').limit(500)
    if (error) throw error
    const ids: CodeIds = { codeFieldIds: [], deviceFieldIds: [] }
    for (const d of ((data as any[]) || [])) {
      const kinds = [codeFieldNameKind(d?.name), codeFieldNameKind(d?.slug)]
      if (kinds.indexOf('code') >= 0) ids.codeFieldIds.push(String(d.id))
      else if (kinds.indexOf('device') >= 0) ids.deviceFieldIds.push(String(d.id))
    }
    _codeIds = { at: Date.now(), ids }
    return ids
  } catch { return _codeIds ? _codeIds.ids : { codeFieldIds: [], deviceFieldIds: [] } }
}

// The portfolio's own unit names with a number in them ("Arya 1705", "17 West 1704"), as one pattern,
// built once per request: a room scrub never takes a unit's number out of its name.
const _unitNames = new WeakMap<object, RegExp | null>()
function unitNamesRe(ctx: EveCtx): RegExp | null {
  if (_unitNames.has(ctx)) return _unitNames.get(ctx) || null
  let re: RegExp | null = null
  try {
    const names = Array.from(new Set(Object.values(ctx.listingMeta || {}).map(m => String(m?.name || '').trim())))
      .filter(n => /\d{4}/.test(n) && /[A-Za-z]{2}/.test(n) && n.length <= 60)   // a bare number is not a name
      .sort((a, b) => b.length - a.length)
      .map(n => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+'))
    if (names.length) re = new RegExp('(?<![A-Za-z0-9])(?:' + names.join('|') + ')(?![A-Za-z0-9])', 'gi')
  } catch { re = null }
  _unitNames.set(ctx, re)
  return re
}

/**
 * Run a tool with the money gate applied. Rule 4: redaction happens HERE, before the output is
 * serialized into the conversation — not in the UI, where the model has already seen the number.
 */
// ONE BUDGET, AND IT IS THE ONE run.ts SENDS (2026-11-10). The result used to be fitted to 9,000
// characters here and then cut at 7,000 with a string slice in run.ts — so anything between the two
// reached the model as torn JSON. It is fitted to what is actually sent, once, as whole JSON.
export const TOOL_SEND_CHARS = 7000
// The 360s answer in one call what used to take six, each of which could send 7,000 characters; they
// get room for all their sections rather than having the upkeep rows halved to fit.
const WIDE_TOOLS: Record<string, number> = { unit_360: 10000, building_360: 10000, upkeep_rank: 9000, upkeep_advise: 9000, measure: 8000, property_card: 8000, area_guide: 8000,
  // Whole lists, one compact line per row (eval 2026-11-11): every block, and every overdue upkeep item.
  blocked_units: 20000, upkeep_due: 16000 }
/** How many characters of JSON a tool's result may send (lib/eve/fit.ts fits to it, whole). */
export function toolBudget(name: string): number { return WIDE_TOOLS[String(name)] || TOOL_SEND_CHARS }

export async function runTool(name: string, input: any, ctx: EveCtx, open: string[]): Promise<ToolRunResult> {
  if (name === 'open_domain') {
    const d = domainByKey(input?.domain)
    if (!d) return { output: { error: `Unknown domain. Choose one of: ${DOMAIN_KEYS.join(', ')}.` } }
    if (open.indexOf(d.key) >= 0) {
      return { output: { already_open: true, domain: d.key, tools: d.tools.map(t => t.name) } }
    }
    return {
      opened: d.key,
      output: {
        opened: d.key, label: d.label, blurb: d.blurb,
        tools_now_available: d.tools.map(t => ({ name: t.name, what: t.description.slice(0, 140) })),
        note: 'These are live for the rest of this conversation. Go ahead and call one.',
      },
    }
  }
  const tool = findTool(name, open)
  if (!tool) {
    const home = domainOfTool(name)
    if (home) return { output: { error: `The tool "${name}" lives in the "${home}" domain, which is not open yet. Call open_domain with domain="${home}" first.` } }
    return { output: { error: `Unknown tool "${name}".` } }
  }
  try {
    // DOOR CODES NEVER LEAVE THROUGH A SIDE DOOR (2026-09-18, P0-6). Every tool result is scrubbed
    // of door / access codes except the door-code tool's own, which returns a code only when the
    // per-person policy in lib/eve/door-code.ts says it may.
    const raw = await tool.run(input || {}, ctx)
    const coded0 = tool.name === 'door_code_check' ? raw : redactSensitive(raw, await codeFieldIds(ctx))
    // IN A ROOM, NO CODE IN ANY FORM (Jon, 2026-09-29: door codes are "never in team channels with field
    // team"). In Slack or a Telegram group every string also gets the stored-text treatment — a lock word
    // next to a 4-8 digit number is masked — because a guest thread's check-in message or a line read
    // from #vr-customercareteam can carry a code the patterns above miss. Not the door-code tool: its quoted
    // lines are scrubbed at the source, and in an admin's own DM its `code` is the answer.
    const coded = ctx.sharedRoom && tool.name !== 'door_code_check' ? scrubStoredStrings(coded0, { room: true, keep: unitNamesRe(ctx) }) : coded0
    // A VENDOR ROOM GETS THE JOB, NOT THE GUEST (2026-09-28 audit, F2 / B-10). ops_today, unit_status,
    // the sentiment and glitch boards all carry guest names or a guest's own words; in a room with an
    // outside company in it every result loses them here, whatever tool produced it — and since the
    // 2026-09-29 review (N3/N4) whoever is asking: an admin in a vendor room is still in that room.
    const out = ctx.tier === 'vendor' || ctx.guestSafe ? redactGuestPII(coded) : coded
    if (tool.money && !ctx.canMoney) {
      // redactMoney nulls amounts under money KEYS; a dollar figure written into a sentence ("refund
      // $300", a memory, a knowledge row) sits under `text` and passed. maskMoneyStrings takes those
      // out too (2026-09-28 audit, F9).
      return { output: fitResult({ ...maskMoneyStrings(redactMoney(out)), _money_redacted: 'Dollar amounts are hidden for this user. Occupancy, counts, minutes and percentages are still accurate; ADR and RevPAR are dollar figures and are hidden too. Do not guess at the hidden numbers.' }, toolBudget(tool.name)) }
    }
    // FITS THE BUDGET WITHOUT TEARING THE JSON (2026-09-28 audit, F3): the longest lists are halved
    // until it fits, and `_cut` names each one ("departures": "60→15") so she says it is partial.
    return { output: fitResult(out, toolBudget(tool.name)) }
  } catch (e: any) {
    // A unit name that fits more than one unit is a question back, not a failure (lib/eve/ctx.ts).
    if (e && e.name === 'AmbiguousUnit' && Array.isArray(e.candidates)) return { output: ambiguousUnitResult(e) }
    return { output: { error: String(e?.message || e).slice(0, 200) } }
  }
}

export function toolCatalogue(): string {
  return DOMAINS.map(d => `- ${d.key}: ${d.tools.map(t => t.name).join(', ')}`).join('\n')
}

// Build-time safety net: two tools sharing a name makes the Anthropic call fail with an error that
// points at the API rather than at us. Fail loudly here instead.
{
  const seen: Record<string, string> = {}
  const all = coreTools().concat(DOMAINS.reduce((acc, d) => acc.concat(d.tools), [] as EveTool[]))
  for (const t of all) {
    if (seen[t.name]) throw new Error(`Eve tool registry: "${t.name}" is registered twice (${seen[t.name]} and again)`)
    seen[t.name] = 'first'
  }
}
