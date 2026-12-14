// EVERY GUEST ISSUE BECOMES A GLITCH (Jon, 2026-10-07).
//
// The case that prompted this. Jenna Marcello, Eden 1104, Airbnb, 6 Oct. Nine minutes on the
// phone: somebody tried her door handle, and then the lock would not lock at all — "if someone
// tried to open my door, I'd rather not stay". Hassan moved her to 1203 that night.
//
// Lighthouse HAD all of it. lib/call-intel had already read the transcript and written, into
// talkroute_calls.intel:
//     issues: ["Door lock malfunction—will not lock from inside or outside",
//              "Attempted unauthorized entry from neighboring unit", "Guest security concern"]
// …and then stopped. The note went on the booking and nothing else happened: no glitch, no
// message to customer care, nothing in Slack, no maintenance task on the lock. The only trace in
// the app the next morning was a block note on 1203 — the consequence, not the incident.
//
// So this module is the missing wire. It reads the two places a guest's own words already land —
// recorded calls (call intel) and the guest message threads (the sentiment scan) — and for each
// issue it files the glitch, flags customer care with an alert they have to acknowledge, and
// posts to Slack. Nothing here re-reads a transcript with the model: the reading is done, this
// is the acting on it.
//
// Deliberately conservative about what counts, because a board full of noise is a board nobody
// reads: a routine "what time is check-in" call has an empty issues[] and never reaches here.
import 'server-only'
import { supabaseAdmin } from './supabase-admin'
import { marketOf } from './segments'
import { dropRepeatedNotes, dropRepeatedHistory, judgeIssue, categoryFor, noSafetyCall, alertTier, guestWaitingNow, type IssueSeverity, type AlertTier } from './guest-issue-judge'
import { SAFETY_PROMPT, SAFETY_LABEL, isSafetyIncident, parseSafetyVerdict, safetyInput, safetyPrefilter, safetyTitle, type SafetyKind } from './safety-incident'
export { judgeIssue, categoryFor, severityFor } from './guest-issue-judge'

const APP_URL = (process.env.NEXT_PUBLIC_APP_URL || 'https://lighthouse-stay.vercel.app').replace(/\/+$/, '')
const str = (v: any): string => (typeof v === 'string' ? v : v == null ? '' : String(v))
const clean = (s: any, n = 300) => str(s).replace(/\s+/g, ' ').trim().slice(0, n)

/** How loudly this has to land. */
export type { IssueSeverity }

export type Detection = {
  sourceKey: string                 // 'call:<id>' | 'thread:<conversation id>'
  kind: 'call' | 'message'
  occurredAt: string
  reservationId: string | null
  conversationId: string | null
  listingId: string | null
  unit: string
  guestName: string
  channel: string
  severity: IssueSeverity
  category: string
  headline: string                  // one line a manager reads and understands
  issues: string[]                  // the specific things that are wrong
  evidence: string                  // the guest's own words, or the call summary
  link: string                      // where to read the whole thing
  /** Settled on the call: file the glitch for the record, tell nobody (judgeIssue). */
  quiet?: boolean
  /** The guest is waiting on us now (guestWaitingNow) — with a concrete issue, that reaches Slack. */
  waiting?: boolean
  judged?: string                   // why it was judged the way it was — on the Detected tab
  /** A welcome or post-checkout call: never a safety matter (noSafetyCall). */
  noSafety?: boolean
  /** Which of Jon's six it is, when the safety check confirmed one happening now (lib/safety-incident.ts). */
  safetyKind?: SafetyKind | null
}

export const SEV_LABEL: Record<IssueSeverity, string> = {
  security: 'Safety / security', issue: 'Guest issue', watch: 'Worth a look', none: '—',
}

// ── READING WHAT WE ALREADY HEARD ───────────────────────────────────────────────────────────────

/** Calls whose intel names something wrong, in the window, that we have not judged yet. */
/** Wordings the trainers marked "not a safety matter" on Today (app_settings guest_issue_not_safety). Never throws. */
export const NOT_SAFETY_KEY = 'guest_issue_not_safety'
async function taughtNotSafety(): Promise<string[]> {
  try { const { getSetting } = await import('./app-settings'); const v = await getSetting<any>(NOT_SAFETY_KEY, []); return Array.isArray(v) ? v.map(String).filter(Boolean).slice(0, 400) : [] } catch { return [] }
}

async function fromCalls(sinceISO: string, seen: Set<string>): Promise<Detection[]> {
  const taught = await taughtNotSafety()
  const db = supabaseAdmin()
  const { data } = await db.from('talkroute_calls')
    .select('id, call_at, direction, duration, reservation_id, summary, intel, external_number, match_kind')
    .gte('call_at', sinceISO).not('intel', 'is', null)
    .order('call_at', { ascending: false }).limit(300)
  const rows = (data || []) as any[]
  const wanted = rows.filter(r => !seen.has('call:' + r.id))
  if (!wanted.length) return []

  // One read for every booking these calls belong to.
  const resIds = Array.from(new Set(wanted.map(r => str(r.reservation_id)).filter(Boolean)))
  const resById: Record<string, any> = {}
  if (resIds.length) {
    const { data: res } = await db.from('guesty_reservations')
      .select('id, listing_id, guest_name, listing_name, check_in, check_out, status, source, money_total')
      .in('id', resIds.slice(0, 300))
    for (const r of (res || []) as any[]) resById[str(r.id)] = r
  }

  const out: Detection[] = []
  for (const c of wanted) {
    const intel = c.intel && typeof c.intel === 'object' ? c.intel : {}
    const issues: string[] = Array.isArray(intel.issues) ? intel.issues.map((x: any) => clean(x, 160)).filter(Boolean) : []
    const sentiment = str(intel.sentiment)
    // THE BAR. Something the model named as wrong, or a guest who came off the call unhappy.
    // A call with no issues and a fine tone is a normal call and never reaches the board.
    if (!issues.length && sentiment !== 'unhappy') continue
    const r = resById[str(c.reservation_id)] || null
    const blob = [issues.join(' · '), str(intel.summary)].join(' ')
    // THE NAMED ISSUES DECIDE, NOT THE SUMMARY (Eve audit 2026-10-10). The summary of a routine call
    // mentions "the code" and "cancel" often enough that it made ordinary calls into Guest issues.
    // A welcome or post-checkout call is never a safety matter (Jon, 2026-11-05) — see noSafetyCall.
    const callKind = str(c.match_kind)
    const j = judgeIssue(issues, str(intel.summary), sentiment, { followUp: intel.followUp === true, callKind, taught })
    out.push({
      sourceKey: 'call:' + c.id,
      kind: 'call',
      occurredAt: str(c.call_at),
      reservationId: str(c.reservation_id) || null,
      conversationId: null,
      listingId: r ? str(r.listing_id) : null,
      unit: r ? str(r.listing_name) : '',
      guestName: r ? str(r.guest_name) : '',
      channel: r ? str(r.source) : '',
      severity: j.severity,
      quiet: j.quiet,
      judged: j.why,
      waiting: guestWaitingNow({ kind: 'call', callAt: str(c.call_at), followUp: intel.followUp === true, callKind }),
      noSafety: noSafetyCall(callKind),
      category: categoryFor(issues.length ? issues.join(' · ') : blob, { noSafety: noSafetyCall(callKind), taught }),
      headline: clean(intel.summary || issues[0], 400),
      issues,
      evidence: clean(intel.summary, 600),
      link: APP_URL + '/welcome-calls/call/' + c.id,
    })
  }
  return out
}

/** Guest threads the sentiment scan has already judged unhappy, that we have not acted on. */
async function fromThreads(sinceISO: string, seen: Set<string>): Promise<Detection[]> {
  const taught = await taughtNotSafety()
  const db = supabaseAdmin()
  const { data } = await db.from('guesty_conversation_sentiment')
    .select('conversation_id, guest_name, channel, reservation_id, listing_id, score, band, dissatisfied, triggers, top_issue, reason, guest_excerpt, last_guest_at, last_message_at, scanned_at, status, complaint, mood')
    .gte('scanned_at', sinceISO)
    .order('scanned_at', { ascending: false }).limit(300)
  const rows = (data || []) as any[]
  const wanted = rows.filter(r => !seen.has('thread:' + r.conversation_id))
  if (!wanted.length) return []

  const listingIds = Array.from(new Set(wanted.map(r => str(r.listing_id)).filter(Boolean)))
  const nameOf: Record<string, string> = {}
  if (listingIds.length) {
    const { data: ls } = await db.from('guesty_listings').select('id, nickname, title').in('id', listingIds.slice(0, 300))
    for (const l of (ls || []) as any[]) nameOf[str(l.id)] = str(l.nickname || l.title || '')
  }

  const out: Detection[] = []
  for (const s of wanted) {
    const triggers: string[] = Array.isArray(s.triggers) ? s.triggers.map(String) : []
    const bad = s.dissatisfied === true || /neg|bad|angry|upset|unhappy/i.test(str(s.band)) || str(s.complaint) === 'yes'
    // THE BAR, on this side: the scan says the guest is dissatisfied, or it is a complaint. A low
    // score with a neutral read is left to the Sentiment tab — this board is for things to DO.
    if (!bad) continue
    const blob = [str(s.top_issue), str(s.reason), str(s.guest_excerpt), triggers.join(' ')].join(' ')
    // The scan's top issue and triggers are the "named" side; the guest's own words are the context.
    const named = [clean(s.top_issue, 160), ...triggers.map(x => clean(x, 120))].filter(Boolean)
    const j = judgeIssue(named, [str(s.reason), str(s.guest_excerpt)].join(' '), s.dissatisfied ? 'unhappy' : null, { followUp: true, sentimentAlone: true, taught })
    out.push({
      sourceKey: 'thread:' + s.conversation_id,
      kind: 'message',
      occurredAt: str(s.last_guest_at || s.last_message_at || s.scanned_at),
      reservationId: str(s.reservation_id) || null,
      conversationId: str(s.conversation_id),
      listingId: str(s.listing_id) || null,
      unit: nameOf[str(s.listing_id)] || '',
      guestName: str(s.guest_name),
      channel: str(s.channel),
      severity: j.severity,
      quiet: j.quiet,
      judged: j.why,
      waiting: guestWaitingNow({ kind: 'message', lastGuestAt: str(s.last_guest_at) || null, lastMessageAt: str(s.last_message_at) || null }),
      category: categoryFor(blob, { taught }),
      headline: clean(s.top_issue || s.reason, 400),
      issues: [clean(s.top_issue, 160)].filter(Boolean),
      evidence: clean(s.guest_excerpt || s.reason, 600),
      link: APP_URL + '/inbox?c=' + encodeURIComponent(str(s.conversation_id)),
    })
  }
  return out
}

// ── FILING ──────────────────────────────────────────────────────────────────────────────────────

/** The glitch this detection becomes. Returns its id, or null when the insert was refused. */
async function fileGlitch(d: Detection): Promise<string | null> {
  const db = supabaseAdmin()
  let res: any = null
  if (d.reservationId) {
    const { data } = await db.from('guesty_reservations')
      .select('id, listing_id, guest_name, listing_name, check_in, check_out, source, money_total, raw')
      .eq('id', d.reservationId).maybeSingle()
    res = data || null
  }
  const unit = d.unit || (res ? str(res.listing_name) : '')
  const phone = res && res.raw && res.raw.guest ? str(res.raw.guest.phone) : ''
  const email = res && res.raw && res.raw.guest ? str(res.raw.guest.email) : ''
  const row: Record<string, any> = {
    status: 'pool',
    // A safety matter is filed AS a safety matter — the board draws it differently and it is the
    // word an insurer or an owner will read a year from now.
    glitch_type: d.severity === 'security' ? 'Security Incident' : 'Glitch (Quality Issue)',
    category: d.category,
    categories: Array.from(new Set([d.category])),
    listing_id: d.listingId || (res ? str(res.listing_id) : null),
    unit: unit || null,
    market: marketOf(unit) || null,
    reservation_id: d.reservationId,
    conversation_id: d.conversationId,
    guest_name: d.guestName || (res ? str(res.guest_name) : null),
    guest_phone: phone || null,
    guest_email: email || null,
    channel: d.channel || (res ? str(res.source) : null),
    check_in: res ? str(res.check_in).slice(0, 10) || null : null,
    check_out: res ? str(res.check_out).slice(0, 10) || null : null,
    reservation_total: res && res.money_total != null ? Number(res.money_total) : null,
    incident_date: (d.occurredAt || new Date().toISOString()).slice(0, 10),
    overview: [d.headline, d.issues.length > 1 ? 'Reported: ' + d.issues.join('; ') : ''].filter(Boolean).join('\n\n').slice(0, 4000),
    reported_via: d.kind === 'call' ? 'call' : 'message',
    reported_by: 'Lighthouse (heard it in the ' + (d.kind === 'call' ? 'call' : 'messages') + ')',
    guest_tone: d.severity === 'security' ? 'frustrated' : null,
    refund_approved: 0,
    assignee: 'Support',
    // Auto-filed cards are Normal unless it is a safety matter — the team raises it if it needs to
    // (Jon, 2026-11-05: glitches were all landing as urgent).
    priority: d.severity === 'security' ? 'urgent' : 'normal',
    detected_from: d.sourceKey,
    details: 'Filed automatically from the ' + (d.kind === 'call' ? 'recorded call' : 'guest message thread') + '. Read it: ' + d.link,
    history: [{ at: new Date().toISOString(), by: 'lighthouse', action: 'created', detail: 'auto-filed from ' + d.sourceKey }],
  }
  let ins = await db.from('glitches').insert(row).select('id').single()
  if (ins.error && /column|schema/i.test(str(ins.error.message))) {
    // Same defence the manual route uses: save the core record rather than lose the issue.
    delete row.guest_tone; delete row.reported_via; delete row.categories; delete row.details
    ins = await db.from('glitches').insert(row).select('id').single()
  }
  if (ins.error) {
    // The unique index on detected_from means a racing second run loses politely.
    if (/duplicate|unique/i.test(str(ins.error.message))) return null
    throw new Error('glitch insert: ' + ins.error.message)
  }
  const newId = ins.data ? str((ins.data as any).id) : null
  // A guest with a glitch is a sensitive guest (Jon, 2026-11-05): tick Sensitive on the Guesty
  // reservation, same safe write as the manual form. Never fails the filing.
  if (newId && row.reservation_id) {
    try { const { markReservationSensitive } = await import('./sensitive'); await markReservationSensitive(str(row.reservation_id), 'Glitch auto-filed: ' + str(d.headline).slice(0, 140)) } catch { /* the sentiment pass also marks complaints */ }
  }
  return newId
}

/**
 * The open glitch this detection belongs on: same reservation (or same conversation), not closed,
 * opened in the last 72 hours. When there is one, the new report is appended to its overview and
 * history and its id is returned; `security` says whether that glitch was already a safety matter.
 */
async function mergeIntoOpenGlitch(d: Detection): Promise<{ id: string; security: boolean } | null> {
  if (!d.reservationId && !d.conversationId) return null
  const db = supabaseAdmin()
  const since = new Date(Date.now() - 72 * 3600_000).toISOString()
  let q = db.from('glitches').select('id,status,glitch_type,overview,history').gte('created_at', since).order('created_at', { ascending: false }).limit(5)
  q = d.reservationId ? q.eq('reservation_id', d.reservationId) : q.eq('conversation_id', d.conversationId as string)
  const { data } = await q
  const g = ((data || []) as any[]).find(r => !/closed|resolved|done|cancel/i.test(str(r.status)))
  if (!g) return null
  const when = new Date(d.occurredAt || Date.now()).toLocaleString('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
  // Said once is enough: the same report (same source, or the same line and link) is never added twice.
  const again = (Array.isArray(g.history) ? g.history : []).some((h: any) => str(h?.detail).endsWith('merged from ' + d.sourceKey))
  if (again) return { id: str(g.id), security: /security/i.test(str(g.glitch_type)) }
  const add = `\n\nAlso heard (${d.kind === 'call' ? 'call' : 'message'}, ${when}): ${d.headline}${d.issues.length > 1 ? ' — ' + d.issues.join('; ') : ''}\n${d.link}`
  const history = Array.isArray(g.history) ? g.history.slice(-40) : []
  history.push({ at: new Date().toISOString(), by: 'lighthouse', action: 'note', detail: 'another report on this stay merged from ' + d.sourceKey })
  if (str(g.overview).includes(add.trim())) return { id: str(g.id), security: /security/i.test(str(g.glitch_type)) }
  await db.from('glitches').update({ overview: (str(g.overview) + add).slice(0, 6000), history }).eq('id', g.id)
  return { id: str(g.id), security: /security/i.test(str(g.glitch_type)) }
}

/** Clean the glitches the repeat left behind (2026-11-20). Runs with the watch; a glitch already clean is not written. */
async function healRepeatedNotes(): Promise<number> {
  const db = supabaseAdmin()
  const { data } = await db.from('glitches').select('id,overview,history').like('overview', '%Also heard%Also heard%').gte('created_at', new Date(Date.now() - 90 * 86400_000).toISOString()).limit(300)
  let n = 0
  for (const g of (data || []) as any[]) {
    const overview = dropRepeatedNotes(str(g.overview)), history = dropRepeatedHistory(g.history)
    if (overview === str(g.overview) && history.length === (Array.isArray(g.history) ? g.history.length : 0)) continue
    const { error } = await db.from('glitches').update({ overview, history }).eq('id', g.id)
    if (!error) n++
  }
  return n
}

// ── THE SAFETY CHECK (Jon, 2026-12-14: "your flag is too sensitive") ─────────────────────────────────────────────
// Words alone no longer page anyone. A detection whose text passes the wide prefilter (or that the word rule already
// called security) is read by a short model check against Jon's six: injury, lockout, leak, fire, walk-in, security,
// happening NOW. Confirmed: security, with the kind in the title. Not confirmed: an ordinary guest issue. When the
// check cannot run (no key, AI budget, error), the word rule's answer stands, so a real one is never dropped.

const SAFETY_TASK = 'safety-check'
const SAFETY_MAX_PER_RUN = 15

async function askSafety(text: string): Promise<string> {
  const key = process.env.ANTHROPIC_API_KEY
  if (!key) return ''
  try { const { budgetBlock } = await import('./ai-budget'); if (await budgetBlock(SAFETY_TASK)) return '' } catch { /* budget unknown: go on */ }
  const { anthropicMessages, textOf } = await import('./anthropic-call')
  const { modelPairFor } = await import('./ai-models')
  const { maskCodeNearDigits } = await import('./eve/redact')
  const { model, fallback } = await modelPairFor(SAFETY_TASK)
  const r = await anthropicMessages(key, { model, max_tokens: 120, system: SAFETY_PROMPT, messages: [{ role: 'user', content: '<<<\n' + maskCodeNearDigits(text) + '\n>>>' }] }, fallback, SAFETY_TASK)
  return r.ok ? str(textOf(r.data)).trim() : ''
}

/** Run the safety check on every detection that might be one. Exported for the dry replay (?safetyReplay=1). */
export async function confirmSafety(found: Detection[], ask: (text: string) => Promise<string> = askSafety): Promise<Detection[]> {
  let calls = 0
  const out: Detection[] = []
  for (const d of found) {
    const text = safetyInput(d.issues, d.evidence, d.headline)
    const maybe = !d.noSafety && (d.severity === 'security' || safetyPrefilter(text))
    if (!maybe || calls >= SAFETY_MAX_PER_RUN) { out.push(d); continue }
    calls++
    const v = parseSafetyVerdict(await ask(text).catch(() => ''))
    if (!v.ok) { out.push({ ...d, judged: (d.judged ? d.judged + '; ' : '') + 'safety check unavailable, word rule kept' }); continue }
    if (isSafetyIncident(v)) {
      out.push({ ...d, severity: 'security', quiet: false, safetyKind: v.kind, category: 'Safety / security', judged: `safety: ${SAFETY_LABEL[v.kind as SafetyKind]}, happening now${v.why ? ' (' + v.why + ')' : ''}` })
    } else if (d.severity === 'security') {
      out.push({ ...d, severity: 'issue', safetyKind: null, judged: `not a safety incident now${v.why ? ': ' + v.why : ''}` })
    } else out.push(d)
  }
  return out
}

/** The line customer care sees — in the pop-up they must acknowledge, and in Slack. */
export function alertText(d: Detection, glitchId: string | null): { title: string; body: string } {
  const who = [d.guestName || 'A guest', d.unit ? 'at ' + d.unit : ''].filter(Boolean).join(' ')
  // The incident type in the title (Jon, 2026-12-14): "🚨 Lockout, Eden 2201".
  const title = d.severity === 'security' ? safetyTitle(d.safetyKind, d.unit || d.guestName || 'a stay') : 'Guest issue — ' + (d.unit || d.guestName || 'a stay')
  const body = [
    who + (d.channel ? ' (' + d.channel + ')' : '') + ' — ' + (d.kind === 'call' ? 'said this on the phone' : 'wrote this to us') + ':',
    d.headline,
    d.issues.length > 1 ? 'What is wrong: ' + d.issues.join('; ') : '',
    d.severity === 'security'
      ? 'This is a safety matter. Confirm the guest is safe and the unit is secure now, then tell operations and management.'
      : 'Customer care owns this: answer the guest, get the fix moving, and keep the glitch updated.',
    glitchId ? 'Glitch filed: ' + APP_URL + '/glitches?id=' + glitchId : 'No glitch filed: it is a suggestion on the Glitches board (Detected). File it there if it should be tracked.',
    'Read it in full: ' + d.link,
  ].filter(Boolean).join('\n')
  return { title, body }
}

// ── THE WATCH ───────────────────────────────────────────────────────────────────────────────────

export type WatchResult = {
  ok: boolean
  looked: { calls: number; threads: number }
  found: number
  filed: number
  alerted: number
  skipped: number
  dryRun: boolean
  detections: (Detection & { verdict: string; glitchId: string | null; alerted: boolean })[]
  error?: string
}

/**
 * Run the watch. `hours` is how far back to read (the cron passes a small window; a person
 * catching up can ask for more). `dryRun` reads and judges and writes nothing — the Detected tab
 * uses it to preview.
 */
export async function runGuestIssueWatch(opts: { hours?: number; dryRun?: boolean; by?: string } = {}): Promise<WatchResult> {
  const hours = Math.max(1, Math.min(24 * 14, Number(opts.hours) || 24))
  const dryRun = !!opts.dryRun
  const since = new Date(Date.now() - hours * 3600_000).toISOString()
  const db = supabaseAdmin()
  const out: WatchResult = { ok: true, looked: { calls: 0, threads: 0 }, found: 0, filed: 0, alerted: 0, skipped: 0, dryRun, detections: [] }

  // What we have already judged — by source key, so nothing is filed twice.
  const seen = new Set<string>()
  try {
    // ALL OF THEM, A PAGE AT A TIME (2026-11-20). One select returns at most 1,000 rows whatever limit it asks for.
    // Once there were more than 1,000 detections in 60 days (Nov 13) the rest counted as never seen: every run read
    // those threads again, judged them again, and added the same "Also heard" line to the open glitch again, 40-odd
    // times on 100 glitches (Jon, 2026-11-20: "look at this long list on glitch").
    const from60 = new Date(Date.now() - 60 * 86400_000).toISOString()
    for (let page = 0; page < 30; page++) {
      const { data, error } = await db.from('guest_issue_detections').select('source_key').gte('detected_at', from60).order('source_key', { ascending: true }).range(page * 1000, page * 1000 + 999)
      if (error) throw error
      for (const r of (data || []) as any[]) seen.add(str(r.source_key))
      if ((data || []).length < 1000) break
    }
  } catch (e: any) {
    if (/relation|does not exist|schema cache/i.test(str(e?.message))) return { ...out, ok: false, error: 'Run migration 148 (guest_issue_detections) in Supabase first.' }
    // Without the full list of what was already judged, a run would judge and file it all again: stop instead.
    return { ...out, ok: false, error: 'Could not read what was already judged: ' + str(e?.message).slice(0, 160) }
  }
  // A dry run wants to SHOW what is already handled too, so it does not hide the recent history.
  const skipSeen = dryRun ? new Set<string>() : seen

  let found: Detection[] = []
  try {
    const [calls, threads] = await Promise.all([fromCalls(since, skipSeen), fromThreads(since, skipSeen)])
    out.looked = { calls: calls.length, threads: threads.length }
    found = [...calls, ...threads].sort((a, b) => (b.occurredAt || '').localeCompare(a.occurredAt || ''))
  } catch (e: any) {
    return { ...out, ok: false, error: String(e?.message || e).slice(0, 300) }
  }
  out.found = found.length
  found = await confirmSafety(found)
  const autoFile = dryRun ? false : await guestIssueAutoFile()
  if (!dryRun) await healRepeatedNotes().catch(() => 0)

  for (const d of found) {
    const already = seen.has(d.sourceKey)
    if (dryRun) {
      // A PREVIEW THAT CAN BE ACTED ON. Reading without recording left the Detected tab with
      // nothing to put a File it button on, so a person could see an issue and not file it — the
      // exact gap this whole module exists to close. A preview writes the row as `pending`: no
      // glitch, no alert, nothing said to anyone, but it is now something a person can file or
      // dismiss in one click. An entry we have already judged is never overwritten.
      if (!already) await recordDetection(d, { verdict: 'pending', glitchId: null, alerted: false, note: 'seen by a preview — not filed, waiting on a person' })
      out.detections.push({ ...d, verdict: already ? 'handled' : 'pending', glitchId: null, alerted: false })
      continue
    }
    // A grumble with nothing concrete behind it — or a routine ask — is recorded and left alone: the
    // Detected tab shows it, and a person can file it in one click if they disagree.
    if (d.severity === 'watch') {
      out.skipped++
      await recordDetection(d, { verdict: 'skipped', glitchId: null, alerted: false, note: (d.judged === 'routine ask' ? 'routine ask' : 'nothing concrete named') + ' — left for a person' })
      continue
    }
    // ONE GUEST, ONE GLITCH, ONE HANDOFF (Eve audit 2026-10-07). Two calls about the same stay — or a
    // call and a message — filed two glitches and posted two handoffs in the same minute, each tagging
    // three people (Kamala Birch, Yoicel Hernandez). An open glitch on the same reservation from the
    // last three days now takes the new report as a note instead; customer care already has the alert,
    // so no second one is raised — unless the new report is a safety matter and the first was not.
    const merged = await mergeIntoOpenGlitch(d).catch(() => null)
    if (merged && !(d.severity === 'security' && !merged.security)) {
      out.skipped++
      await recordDetection(d, { verdict: 'merged', glitchId: merged.id, alerted: false, note: 'added to the open glitch on this stay' })
      out.detections.push({ ...d, verdict: 'merged', glitchId: merged.id, alerted: false })
      continue
    }
    // SUGGESTED, NOT FILED (Jon, 2026-11-18: "the auto created glitches, let's turn that off. I am ok with the
    // suggested"). The watch no longer files a glitch on its own. What it finds waits on the Detected tab as a
    // suggestion a person files or dismisses in one click. Customer care is still flagged, by the same rules as
    // before, so a safety matter is never silent. app_settings guest_issue_alerts.autoFile = true puts filing back.
    let glitchId: string | null = merged ? merged.id : null
    if (!glitchId && autoFile) { try { glitchId = await fileGlitch(d) } catch (e: any) { out.error = String(e?.message || e).slice(0, 200) } }
    if (glitchId && !merged) out.filed++
    const none = autoFile ? 'skipped' : 'pending'
    // SETTLED ON THE CALL (Eve audit 2026-10-10): the glitch is the record; nobody is paged for it.
    if (d.quiet && d.severity !== 'security') {
      await recordDetection(d, { verdict: glitchId ? 'filed' : none, glitchId, alerted: false, note: glitchId ? 'settled on the call — filed quietly, nobody alerted' : autoFile ? 'glitch not filed' : 'suggested — settled on the call; file it for the record or dismiss it' })
      out.detections.push({ ...d, verdict: glitchId ? 'filed' : none, glitchId, alerted: false })
      continue
    }
    // ONE ALERT PER UNIT PER DAY (Eve audit 2026-10-10). Two different guests, or a stay the mirror
    // has not matched yet, could still page the room twice about the same door in a morning. The
    // second report is filed and noted; the room already knows about the unit. A safety matter
    // always goes out.
    let alreadyToday = false
    if (d.severity !== 'security' && d.unit) {
      try {
        const { data: prior } = await db.from('guest_issue_detections').select('source_key')
          .eq('unit', d.unit).eq('alerted', true).or('note.is.null,note.not.ilike.FYI —%').gte('detected_at', new Date(Date.now() - 24 * 3600_000).toISOString()).limit(1)
        alreadyToday = !!(prior && prior.length)
      } catch { alreadyToday = false }
    }
    // FLAG CUSTOMER CARE (Jon: "we need to flag the customer service team immediately"). raiseEveAlert
    // is the bell entry for everyone AND the one Slack post to #vr-customercareteam. A safety matter
    // tags Jon and Roberto there too — the same post, not a second one.
    // ONLY SAFETY AND A GUEST WAITING NOW REACH SLACK (Jon, 2026-11-05: "more effective, more clear and
    // useful"). Everything else — FYI, no reply needed — is the bell in Lighthouse and the glitch, no
    // post. app_settings `guest_issue_alerts` { slackTiers: ['safety','waiting'] } (the default).
    let alerted = false
    const tier: AlertTier = alertTier(d)
    let toSlack = false
    if (!alreadyToday) {
      try {
        const { raiseEveAlert } = await import('./handoff-store')
        const { JON_SLACK_ID, ROBERTO_SLACK_ID } = await import('./slack-rules')
        toSlack = (await guestIssueSlackTiers()).includes(tier)
        const { title, body } = alertText(d, glitchId)
        alerted = await raiseEveAlert({
          title, body, unit: d.unit || null, dedupe: 'guest-issue:' + d.sourceKey, glitchId,
          severity: d.severity === 'security' ? 'urgent' : 'warn',
          mentions: d.severity === 'security' ? [JON_SLACK_ID, ROBERTO_SLACK_ID].filter(Boolean) : [],
          // null = Lighthouse only; undefined = the customer care room (raiseEveAlert's default).
          ...(toSlack ? {} : { channel: null }),
        })
        if (alerted) out.alerted++
      } catch { /* the glitch is filed; the alert is best effort and the Detected tab still shows it */ }
    }
    // ONE ROOM (independent audit 2026-10-10): the customer-care post already tags Jon and Roberto, and
    // #leadership is the same people. The second copy — even one line — was the same alarm twice.
    // Leadership sees safety matters in the Ops Command brief and on the glitch board.
    // An FYI alert (bell only) is noted as such, so it never counts as "customer care already alerted"
    // for a later report on the same unit that does belong in the room.
    await recordDetection(d, { verdict: glitchId ? 'filed' : none, glitchId, alerted, note: alerted && !toSlack ? `FYI — in Lighthouse only (${tier}), not posted to Slack` : glitchId ? (alreadyToday ? 'customer care already alerted about this unit today' : null) : autoFile ? 'glitch not filed' : 'suggested — file it or dismiss it' })
    out.detections.push({ ...d, verdict: glitchId ? 'filed' : none, glitchId, alerted })
  }
  return out
}

export const GUEST_ISSUE_ALERTS_KEY = 'guest_issue_alerts'
const DEFAULT_SLACK_TIERS: AlertTier[] = ['safety', 'waiting']
/** Which tiers post to Slack (app_settings guest_issue_alerts.slackTiers). Default: safety and guest waiting now. */
export async function guestIssueSlackTiers(): Promise<AlertTier[]> {
  try {
    const { getSetting } = await import('./app-settings')
    const v = await getSetting<any>(GUEST_ISSUE_ALERTS_KEY, null)
    const t = v && Array.isArray(v.slackTiers) ? v.slackTiers.map(String).filter((x: string) => x === 'safety' || x === 'waiting' || x === 'fyi') : null
    if (t) return t as AlertTier[]
    // Quiet by default (2026-11-19): only a safety matter posts unless eve_quiet.guestIssueFyi is false.
    const { isQuiet } = await import('./eve/quiet')
    return (await isQuiet('guestIssueFyi')) ? ['safety'] : DEFAULT_SLACK_TIERS
  } catch { return DEFAULT_SLACK_TIERS }
}

/** Whether the watch files glitches on its own (app_settings guest_issue_alerts.autoFile). Off by default: it suggests. */
export async function guestIssueAutoFile(): Promise<boolean> {
  try { const { getSetting } = await import('./app-settings'); const v = await getSetting<any>(GUEST_ISSUE_ALERTS_KEY, null); return !!(v && v.autoFile === true) } catch { return false }
}

async function recordDetection(d: Detection, r: { verdict: string; glitchId: string | null; alerted: boolean; note?: string | null }) {
  try {
    await supabaseAdmin().from('guest_issue_detections').upsert({
      source_key: d.sourceKey, kind: d.kind, occurred_at: d.occurredAt || null,
      reservation_id: d.reservationId, conversation_id: d.conversationId, listing_id: d.listingId,
      unit: d.unit || null, guest_name: d.guestName || null, channel: d.channel || null,
      severity: d.severity, category: d.category, headline: d.headline, issues: d.issues,
      evidence: d.evidence, link: d.link,
      verdict: r.verdict, glitch_id: r.glitchId, alerted: r.alerted, note: r.note || null,
    }, { onConflict: 'source_key' })
  } catch { /* the glitch and the alert are what matter */ }
}

/** The Detected tab's list: what the watch found lately and what became of each one. */
export async function recentDetections(days = 14): Promise<any[]> {
  const since = new Date(Date.now() - Math.max(1, Math.min(90, days)) * 86400_000).toISOString()
  const { data } = await supabaseAdmin().from('guest_issue_detections')
    .select('*').gte('detected_at', since).order('detected_at', { ascending: false }).limit(300)
  return (data || []) as any[]
}

/** A person disagreeing with the watch: file one it skipped, or dismiss one it raised. */
export async function decideDetection(sourceKey: string, decision: 'file' | 'dismiss', by: string): Promise<{ ok: boolean; glitchId?: string | null; error?: string }> {
  const db = supabaseAdmin()
  const { data } = await db.from('guest_issue_detections').select('*').eq('source_key', sourceKey).maybeSingle()
  if (!data) return { ok: false, error: 'Not found.' }
  const row: any = data
  if (decision === 'dismiss') {
    await db.from('guest_issue_detections').update({ verdict: 'dismissed', note: 'dismissed by ' + by }).eq('source_key', sourceKey)
    return { ok: true }
  }
  if (row.glitch_id) return { ok: true, glitchId: str(row.glitch_id) }
  const d: Detection = {
    sourceKey: str(row.source_key), kind: row.kind === 'call' ? 'call' : 'message',
    occurredAt: str(row.occurred_at), reservationId: row.reservation_id || null, conversationId: row.conversation_id || null,
    listingId: row.listing_id || null, unit: str(row.unit), guestName: str(row.guest_name), channel: str(row.channel),
    severity: (str(row.severity) || 'issue') as IssueSeverity, category: str(row.category) || 'Other',
    headline: str(row.headline), issues: Array.isArray(row.issues) ? row.issues.map(String) : [],
    evidence: str(row.evidence), link: str(row.link),
  }
  let glitchId: string | null = null
  try { glitchId = await fileGlitch(d) } catch (e: any) { return { ok: false, error: String(e?.message || e).slice(0, 200) } }
  await db.from('guest_issue_detections').update({ verdict: 'manual', glitch_id: glitchId, note: 'filed by ' + by }).eq('source_key', sourceKey)
  return { ok: true, glitchId }
}
