// Eve's auto-learning pass. Mines recent GUEST MESSAGES + REVIEWS into structured knowledge
// (top FAQs guests ask, recurring complaint categories per building) and upserts them into
// eve_knowledge so Eve can recall + act on them. Rate-limit aware; safe to run on a schedule.
// Logged-in users only.
import { NextRequest, NextResponse } from 'next/server'
import { runSweep } from '@/lib/eve/sweep'
import { pruneStaleMemories } from '@/lib/eve/memory'
import { nightlyVision } from '@/lib/eve/vision'
import { generateQuestions } from '@/lib/eve/questions'
import { studyPending } from '@/lib/eve/study'
import { learnLingo } from '@/lib/eve/voice'
import { askCalibrationQuestions } from '@/lib/eve/operating-model'
import { runLearningAudit } from '@/lib/eve/learning-audit'
import { runEvalsIfDue } from '@/lib/eve/evals'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { recordRun } from '@/lib/automation-runs'
import { requireCron, tooSoon } from '@/lib/cron-auth'
import { modelFor } from '@/lib/ai-models'
import { aiFetch } from '@/lib/ai-usage'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

function rollupBuilding(raw: any): string {
  const s = String(raw || '').toLowerCase()
  if (!s) return 'Unknown'
  if (s.includes('botanica')) return 'Botanica'
  if (s.includes('arya')) return 'Arya'
  if (s.includes('oasis') || /mahogany|royal\s*palm|bougainvillea|bamboo|sapodilla|jasmine/.test(s)) return 'Oasis'
  return String(raw)
}
function str(v: any): string { return typeof v === 'string' ? v : (v == null ? '' : String(v)) }
function djb2(x: string) { let h = 5381; for (let i = 0; i < x.length; i++) h = ((h * 33) + x.charCodeAt(i)) >>> 0; return h }
function parseJson(raw: string): any | null {
  if (!raw) return null
  const t = (s: string) => { try { return JSON.parse(s) } catch { return null } }
  let o = t(raw) || t(raw.replace(/```(?:json)?/gi, '').trim())
  if (!o) { const a = raw.indexOf('{'), b = raw.lastIndexOf('}'); if (a !== -1 && b > a) o = t(raw.slice(a, b + 1)) }
  return o && typeof o === 'object' ? o : null
}

// v2 (2026-08-19): the AI FAQ/complaint pass below is now only ONE PART of the nightly learning.
// runSweep() adds seven more deterministic miners across ops, quality, guest comms, money, people,
// portfolio shape and Eve's own failures — see lib/eve/sweep.ts for why those count records rather
// than asking a model what is true.
type LearnReceipt = { ok: boolean; itemCount?: number; detail?: any; error?: string | null }

export async function POST(req: NextRequest) {
  // AUTH: the scheduler's bearer, or a signed-in admin pressing "Learn now" in Users & admin → Eve
  // (lib/cron-auth requireCron). It spends real money (the FAQ/complaint phase calls Anthropic),
  // so nothing anonymous — and local dev without a secret still gets the three-hour ceiling.
  const allowed = await requireCron(req)
  if (!allowed.ok) return allowed.res
  if (!allowed.viaSecret && !allowed.access) {
    const skip = await tooSoon('eve-learn', 170)
    if (skip) return NextResponse.json({ ok: true, ...skip })
  }
  // THE RECEIPT IS WRITTEN IN A FINALLY (2026-09-28 audit #9). It used to be the last line, so the
  // three early returns (no model key, nothing to read, the knowledge upsert failing) and any throw
  // left no run at all — the nights the learning went wrong were exactly the nights with no record.
  const t0 = Date.now()
  const receipt: LearnReceipt = { ok: false, error: 'the learning pass stopped before it finished' }
  try {
    return await learn(req, receipt)
  } catch (e: any) {
    receipt.ok = false
    receipt.error = String(e?.message || e).slice(0, 300)
    throw e
  } finally {
    await recordRun({ name: 'eve-learn', ms: Date.now() - t0, ...receipt })
  }
}

async function learn(req: NextRequest, receipt: LearnReceipt): Promise<NextResponse> {
  const started = Date.now()
  const days = Math.min(120, Math.max(7, Number(new URL(req.url).searchParams.get('days')) || 60))

  // THE SWEEP RUNS FIRST, and deliberately does not need the model. It counts real records across
  // ops, quality, guest comms, money, people, portfolio and Eve's own failures. If Anthropic is
  // rate-limited or the key is missing, we still learn everything that matters most — only the
  // FAQ/complaint phrasing pass below is lost.
  let sweep: any = null
  try { sweep = await runSweep(Math.min(days, 90)) }
  catch (e: any) { sweep = { ok: false, error: String(e?.message || e).slice(0, 200) } }

  // Forget on the same clock as learning: stale self-learned trivia (never used, low weight,
  // 60+ days untouched) is expired so the prompt budget stays spent on what actually earns it.
  let pruned = 0
  try { pruned = await pruneStaleMemories() } catch { /* hygiene must never block learning */ }
  if (sweep && typeof sweep === 'object') sweep.pruned = pruned

  // ANY DOCUMENT SHE HAS NOT READ YET. Uploading studies the document there and then, so on a good
  // day this finds nothing. It exists for the bad days: an upload that timed out mid-study, a
  // document loaded before the study pass existed, one edited straight in the database. Three a
  // night is a deliberate ceiling — each one is a model call over a whole playbook, and a library
  // that has gone unread for a month should come into focus over a week rather than in one
  // expensive burst. It runs BEFORE the questions pass so anything a new document raised — a
  // conflict with a standing rule, a term it never defines — is already in the pile when she works
  // out what to ask.
  // THE OTA PLAYBOOK (Jon, 2026-09-21: "have her learn everything about our OTA"). Idempotent: an
  // unchanged cell costs nothing; an edited one supersedes its memory; an empty Stay half re-raises
  // its question (deduped). Runs before the documents so a playbook rule is already a belief when a
  // new SOP is compared against what she holds.
  let ota: any = null
  try { const { syncOtaPlaybook } = await import('@/lib/ota-playbook-server'); ota = await syncOtaPlaybook({ by: 'system', askGaps: true }) }
  catch (e: any) { ota = { ok: false, error: String(e?.message || e).slice(0, 160) } }

  let studied: any = null
  try { studied = await studyPending(3) }
  catch (e: any) { studied = { studied: 0, error: String(e?.message || e).slice(0, 160) } }

  // Look for what she cannot explain and ask about it. Runs after the sweep, because the gaps
  // worth asking about are the ones that survive everything she can work out for herself.
  let questions: any = null
  try { questions = await generateQuestions() }
  catch (e: any) { questions = { error: String(e?.message || e).slice(0, 160) } }
  // WHO DOES WHAT (Jon, 2026-09-11: "she needs to know that... Eve needs to learn, ask questions";
  // revised 2026-09-18: "think higher level"). Derived nightly from Breezeway closes, the Homebase
  // roster and the ops presets into an inferred memory per building; a question is raised only where
  // the data contradicts itself. Idempotent: memories supersede, questions dedupe.
  try { const c = await askCalibrationQuestions(); questions = { ...(questions || {}), calibration: c } }
  catch (e: any) { questions = { ...(questions || {}), calibration: { error: String(e?.message || e).slice(0, 160) } } }

  // A LITTLE MORE OF THE PORTFOLIO GETS LOOKED AT, EVERY NIGHT (Jon, 2026-08-24: "get smart slowly
  // but daily... what makes you better is you can see things too"). A fixed quota, worst-covered
  // units first. No big-bang scan: the estate comes into focus over weeks, new photos get picked up
  // without anyone remembering to re-run anything, and a bad night costs one night. Runs after the
  // sweep so a vision failure can never cost us the learning that does not need a model.
  let vision: any = null
  try { vision = await nightlyVision() }
  catch (e: any) { vision = { ok: false, error: String(e?.message || e).slice(0, 200) } }

  // HOW THE TEAM TALKS (Jon, 2026-09-10: "It can start to learn tone and the way we communicate our
  // lingo"). Reads a fortnight of our own channels — never the vendor rooms — and distils the
  // vocabulary and register into one settings row that Eve's prompt reads. Cheap, and a failure
  // costs nothing: no lingo row means she sounds the way she did yesterday.
  let lingo: any = null
  try { lingo = await learnLingo() }
  catch (e: any) { lingo = { ok: false, error: String(e?.message || e).slice(0, 200) } }

  // THE SCHEDULE, RE-READ EVERY NIGHT (2026-11-30). What she knows about the schedule was rebuilt only
  // when somebody asked — and nobody had since Oct 2, so it sat two months stale. Both reads are the
  // database only (no model): schedule-knowledge (cleans, minutes, who cleans what) and the study (who
  // works which days, what they do, the order a day runs in). A failure costs one night.
  let schedule: any = null
  try {
    const [{ scheduleKnowledge }, { scheduleStudy }] = await Promise.all([import('@/lib/eve/schedule-knowledge'), import('@/lib/eve/schedule-study')])
    const [k, st] = await Promise.all([scheduleKnowledge({ force: true }), scheduleStudy({ force: true })])
    schedule = { ok: true, knowledgeAsOf: k.asOf, cleansRead: k.cleansRead, studyPeople: st.people.length, studyTasks: st.tasks }
    // The other two sources for "who should work" (Homebase days clocked, Slack days off), so the
    // week draft opens from a warm read. A source that fails is named in the receipt, never fatal.
    try {
      const { clockedDays, slackDaysOff } = await import('@/lib/eve/schedule-signals')
      const hbc = await clockedDays({ force: true })
      const sl = await slackDaysOff(st.people.filter(p => p.active && p.role !== 'vendor').map(p => p.name), { force: true })
      Object.assign(schedule, { homebasePeople: Object.keys(hbc.people).length, homebaseNote: hbc.note, slackRooms: sl.rooms.length, slackDaysOff: sl.mentions.length, slackNote: sl.note })
    } catch (e: any) { Object.assign(schedule, { signalsError: String(e?.message || e).slice(0, 160) }) }
  } catch (e: any) { schedule = { ok: false, error: String(e?.message || e).slice(0, 200) } }

  // DID ANY OF THAT TAKE? (2026-09-21, Jon: "audit and ensure Eve is really learning"). After the
  // learning, the test: up to ten due probes asked through the real loop with tools off and judged,
  // then the four learning numbers and the score, stored as tonight's run (lib/eve/learning-audit).
  // Runs after everything above so a probe never competes with the learning for the request budget,
  // and its spend is a few cents: the system prompt caches across the probes.
  let audit: any = null
  try { const r = await runLearningAudit({ kind: 'nightly', limit: 10 }); audit = r.ok ? { ok: true, score: r.run?.score, probes: r.run?.probes, failed: r.run?.failed, usd: r.run?.usage?.usd } : { ok: false, error: r.error } }
  catch (e: any) { audit = { ok: false, error: String(e?.message || e).slice(0, 200) } }

  // DOES SHE ANSWER CORRECTLY? (2026-11-10, lib/eve/evals.ts). Every night the thumbs-up and corrected
  // chats are pulled into the review queue (database only); once a week, up to twenty APPROVED questions
  // are asked through her real loop with read-only tools and judged. It only starts with time in hand and
  // stops by 230 s so the FAQ pass below keeps its minute; a night without time tries again the next.
  try { const ev = await runEvalsIfDue({ deadline: started + 230_000 }); audit = { ...(audit || {}), evals: ev.run ? { ok: ev.ok, accuracy: ev.run.accuracy, asked: ev.run.asked, graded: ev.run.graded, stopped: ev.stopped || null, usd: ev.run.usd } : { ok: ev.ok, skipped: ev.skipped || null, error: ev.error || null, harvest: ev.harvest || null } } }
  catch (e: any) { audit = { ...(audit || {}), evals: { ok: false, error: String(e?.message || e).slice(0, 200) } } }

  const key = process.env.ANTHROPIC_API_KEY
  if (!key) {
    Object.assign(receipt, { ok: true, error: null, itemCount: 0, detail: { sweep, studied, vision, questions, schedule, audit, note: 'AI FAQ pass skipped: no ANTHROPIC_API_KEY' } })
    return NextResponse.json({ ok: true, sweep, ota, studied, vision, questions, lingo, schedule, audit, note: 'Deterministic sweep ran; the AI FAQ pass was skipped (no ANTHROPIC_API_KEY).' })
  }

  const cutoff = new Date(Date.now() - days * 86400000).toISOString()
  const sb = supabaseAdmin()

  // Listing -> building for tagging.
  const meta: Record<string, string> = {}
  try {
    const { data } = await sb.from('guesty_listings').select('id, building')
    for (const l of (data || [])) meta[String((l as any).id)] = rollupBuilding((l as any).building)
  } catch { /* ignore */ }

  // Pull recent GUEST messages + low/negative reviews as the learning corpus.
  const [{ data: msgs }, { data: revs }, { data: sent }] = await Promise.all([
    sb.from('guesty_messages').select('body, sender').gte('sent_at', cutoff).order('sent_at', { ascending: false }).limit(1000), // deliberate cap: newest-first sample of the window — at most 400 guest messages are used below
    sb.from('guesty_reviews').select('content, rating, listing_id').eq('excluded_from_score', false).gte('created_at', cutoff).limit(800),
    sb.from('guesty_conversation_sentiment').select('top_issue, listing_id, dissatisfied').gte('last_message_at', cutoff).limit(800),
  ])
  const guestMsgs = (msgs || []).filter((m: any) => /guest|inbound/i.test(str(m.sender))).map((m: any) => str(m.body).replace(/\s+/g, ' ').trim()).filter(Boolean).slice(0, 400)
  const reviewText = (revs || []).map((r: any) => `(${r.rating}) ${str(r.content).replace(/\s+/g, ' ').trim()}`).filter((x: any) => x.length > 6).slice(0, 300)
  // Pre-tally complaint categories from the sentiment top_issue + building (cheap, deterministic).
  const issueByBuilding: Record<string, number> = {}
  for (const s of (sent || [])) {
    if (!(s as any).dissatisfied || !(s as any).top_issue) continue
    const b = meta[String((s as any).listing_id)] || 'Unknown'
    const k = `${str((s as any).top_issue).toLowerCase().slice(0, 40)}@@${b}`
    issueByBuilding[k] = (issueByBuilding[k] || 0) + 1
  }

  if (guestMsgs.length === 0 && reviewText.length === 0) {
    Object.assign(receipt, { ok: true, error: null, itemCount: 0, detail: { sweep, studied, vision, questions, schedule, audit, note: 'no recent guest messages or reviews for the AI FAQ pass' } })
    return NextResponse.json({ ok: true, sweep, ota, studied, vision, questions, lingo, schedule, audit, note: 'Sweep ran. No recent guest messages or reviews for the AI FAQ pass.', learned: 0 })
  }

  const SYSTEM = `You analyze a short-term-rental manager's recent GUEST MESSAGES and REVIEWS to extract reusable operational knowledge. Return STRICT minified JSON only:
{"faqs":[{"q":"the question guests repeatedly ask, generalized","count":<approx how many asked>,"fix":"what to add to listings/auto-messages to pre-empt it"}],
"complaints":[{"category":"short issue label e.g. 'cleanliness','AC/heat','check-in/access','noise','wifi','parking'","count":<approx>,"note":"1 sentence on the pattern"}]}
Generalize (don't repeat one guest's wording). Max 12 faqs, max 10 complaints. Base counts on what you actually see.`
  const USER = `GUEST MESSAGES (sample):\n${guestMsgs.slice(0, 220).map(m => '- ' + m.slice(0, 200)).join('\n')}\n\nREVIEWS (rating in parens):\n${reviewText.slice(0, 160).map(m => '- ' + m.slice(0, 220)).join('\n')}`.slice(0, 14000)

  let parsed: any = null
  try {
    const r = await aiFetch('learn', {
      method: 'POST',
      headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({ model: await modelFor('learn'), max_tokens: 1500, system: SYSTEM, messages: [{ role: 'user', content: USER }] }),
    })
    const d: any = await r.json().catch(() => ({}))
    if (r.ok) parsed = parseJson(Array.isArray(d?.content) ? d.content.map((x: any) => x?.text || '').join('') : '')
  } catch { /* fall through */ }

  const rows: any[] = []
  const nowIso = new Date().toISOString()
  for (const f of (parsed?.faqs || [])) {
    const q = str(f?.q).trim(); if (!q) continue
    rows.push({ id: `faq_${djb2(q.toLowerCase())}`, type: 'faq', scope: 'portfolio', title: q.slice(0, 200), content: str(f?.fix).slice(0, 600), evidence_count: Math.max(1, Number(f?.count) || 1), updated_at: nowIso })
  }
  for (const c of (parsed?.complaints || [])) {
    const cat = str(c?.category).trim(); if (!cat) continue
    rows.push({ id: `complaint_${djb2(cat.toLowerCase())}`, type: 'complaint', scope: 'portfolio', title: cat.slice(0, 120), content: str(c?.note).slice(0, 400), evidence_count: Math.max(1, Number(c?.count) || 1), updated_at: nowIso })
  }
  // Per-building complaint tallies from sentiment (deterministic, complements the AI pass).
  for (const [k, n] of Object.entries(issueByBuilding)) {
    const [issue, b] = k.split('@@')
    rows.push({ id: `complaint_${djb2(k)}`, type: 'complaint', scope: `building:${b}`, title: `${issue} (${b})`.slice(0, 120), content: `${n} dissatisfied guest thread(s) about "${issue}" in ${b} (last ${days}d).`, evidence_count: n, updated_at: nowIso })
  }

  let learned = 0
  if (rows.length) {
    const { error } = await sb.from('eve_knowledge').upsert(rows, { onConflict: 'id' })
    if (error) {
      // A failed write is a failed run — it used to answer HTTP 200 and write no receipt at all.
      Object.assign(receipt, { ok: false, error: 'eve_knowledge upsert: ' + error.message, detail: { sweep, studied, vision, questions, schedule, audit } })
      return NextResponse.json({ ok: false, error: `eve_knowledge upsert: ${error.message}. Run migration 008.` }, { status: 500 })
    }
    learned = rows.length
  }
  Object.assign(receipt, { ok: true, error: null, itemCount: learned, detail: { sweep, studied, vision, questions, schedule, learned, audit } })
  return NextResponse.json({ ok: true, sweep, ota, studied, vision, questions, lingo, schedule, audit, learned, faqs: (parsed?.faqs || []).length, complaints: rows.filter(r => r.type === 'complaint').length, windowDays: days })
}
export const GET = POST
