// PROPERTY FAQ — building, reading and filling the unit facts (Jon, 2026-12-09; spec by Paige, Properties).
//
//   buildFaq()          reads every active Guesty listing (lib/unit-facts-rules extractUnit) into unit_faq and
//                       property_faq, keeps codes and Wi-Fi passwords apart in unit_secrets, records each new
//                       door / programming / building / backup code in unit_code_history (so the page can show
//                       the last five from now on), and works out each unit's open questions. dryRun reports
//                       counts and writes nothing. People's own words (quirks, contacts) are never overwritten.
//   faqIndex / faqUnit  what /faq shows: buildings, then a building's units, then one unit. No secrets, only
//                       which ones exist.
//   revealSecret        one secret, for a person whose door-code setting is Direct, after the vault PIN (or an
//                       open vault window). Logged to vault_access_log and code_share_log before it answers.
//   draftFactsChecks    the "Unit facts check" inspections that WOULD be created: unit, questions. Nothing sent.
//   createFactsChecks   creates them in Breezeway for the units Jon picked (owner only, explicit confirm).
//   syncFactsChecks     reads the team's answers on finished checks back into unit_faq / unit_secrets.
//                       Never writes to Guesty (that is a live write Jon has not asked for).
import 'server-only'
import { supabaseAdmin } from './supabase-admin'
import { pageRows } from './db-page'
import { scrubStoredText } from './eve/redact'
import { createBreezewayTask, retrieveBreezewayTask, listBreezewayComments, normalizeTaskStatus } from './breezeway'
import { vaultAccessFor, unlockValid, checkVaultEntry, logAccess, codeEntered } from './vault'
import { logCodeShare, mayShareCode } from './code-share'
import {
  extractUnit, missingQuestions, checkDescription, parseAnswers, splitWifi, isNone, accessType, toDay, CHECK_NAME,
  type UnitFacts, type SecretKind, type Question,
} from './unit-facts-rules'

const str = (v: any) => (v == null ? '' : String(v)).trim()
const notReady = (e: any) => /unit_faq|property_faq|unit_secrets|unit_code_history|unit_facts_checks|does not exist|schema cache/i.test(String(e?.message || e || ''))
export const FAQ_MIGRATION = 'Run migration 192_property_faq.sql'
const HISTORY_KINDS: SecretKind[] = ['door_code', 'program_code', 'building_code', 'backup_code']
const scrub = (s: string) => scrubStoredText(s)
const majority = (xs: string[]) => { const c: Record<string, number> = {}; for (const x of xs) if (x) c[x] = (c[x] || 0) + 1; const top = Object.entries(c).sort((a, b) => b[1] - a[1]); return top[0]?.[0] || '' }

async function listings(): Promise<UnitFacts[]> {
  const db = supabaseAdmin()
  const r = await pageRows((a, b) => db.from('guesty_listings').select('id,nickname,title,building,unit,address_full,bedrooms,bathrooms,max_occupancy,status,raw').order('id').range(a, b), 3)
  return (r.rows as any[]).filter(l => !/inactive/i.test(str(l.status)) && String(l.raw?.active) !== 'false').map(l => extractUnit(l, scrub))
}
/** Last inspection: the newest of Guesty's custom field, inspection_results and unit_health_daily. */
async function inspections(): Promise<Record<string, { day: string; source: string }>> {
  const db = supabaseAdmin()
  const out: Record<string, { day: string; source: string }> = {}
  const take = (id: string, day: string | null, source: string) => { if (id && day && (!out[id] || day > out[id].day)) out[id] = { day, source } }
  const [ir, uh] = await Promise.all([
    pageRows((a, b) => db.from('inspection_results').select('listing_id,finished_at,task_id').not('finished_at', 'is', null).order('finished_at', { ascending: false }).range(a, b), 5).then(r => r.rows as any[], () => []),
    db.from('unit_health_daily').select('listing_id,last_inspection_at,day').order('day', { ascending: false }).limit(2000).then(r => (r.data || []) as any[], () => []),
  ])
  for (const r of ir) take(str(r.listing_id), toDay(r.finished_at), 'breezeway:' + str(r.task_id))
  for (const r of uh) take(str(r.listing_id), toDay(r.last_inspection_at), 'unit_health')
  return out
}

export async function buildFaq(opts: { dryRun?: boolean; by?: string | null } = {}): Promise<{ ok: boolean; ready: boolean; units: number; buildings: number; secrets: number; codeChanges: number; withQuestions: number; error?: string }> {
  const db = supabaseAdmin()
  const now = new Date().toISOString()
  const [units, insp, du] = await Promise.all([
    listings(), inspections(),
    db.from('dim_unit').select('listing_id,market,vendor_cleaned').then(r => (r.data || []) as any[], () => []),
  ])
  const dimOf: Record<string, any> = {}
  for (const d of du) dimOf[str(d.listing_id)] = d
  // What people already wrote stays: quirks on units, quirks/contacts/owners on buildings.
  const [haveU, haveP] = await Promise.all([
    db.from('unit_faq').select('listing_id,quirks,sources').then(r => r, e => ({ data: null, error: e })),
    db.from('property_faq').select('building,quirks,contacts,owners').then(r => r, e => ({ data: null, error: e })),
  ]) as any[]
  if (haveU.error && notReady(haveU.error)) return { ok: false, ready: false, units: units.length, buildings: 0, secrets: 0, codeChanges: 0, withQuestions: 0, error: FAQ_MIGRATION }
  const quirksOf: Record<string, any[]> = {}
  for (const r of (haveU.data || []) as any[]) quirksOf[str(r.listing_id)] = Array.isArray(r.quirks) ? r.quirks : []

  const unitRows: any[] = [], secretRows: any[] = []
  let withQuestions = 0
  for (const u of units) {
    const quirks = quirksOf[u.listingId] || []
    const qs = missingQuestions(u, quirks.length)
    if (qs.length) withQuestions++
    const ins = u.lastInspection && (!insp[u.listingId] || u.lastInspection > insp[u.listingId].day) ? { day: u.lastInspection, source: 'guesty:custom' } : insp[u.listingId] || null
    unitRows.push({
      listing_id: u.listingId, building: u.building || null, unit: u.unit || null, nickname: u.nickname || null,
      bedrooms: u.bedrooms, bathrooms: u.bathrooms, max_guests: u.maxGuests, address: u.address || null, parking: u.parking || null,
      check_in_steps: u.checkInSteps || null, house_manual: u.houseManual || null, quirks, wifi_name: u.wifiName || null,
      has_wifi_password: !!u.secrets.wifi_password, has_door_code: !!u.secrets.door_code, has_program_code: !!u.secrets.program_code,
      last_inspection_at: ins?.day || null, last_inspection_source: ins?.source || null, last_ac_filter_at: u.lastAcFilter,
      open_questions: qs.map(q => ({ key: q.key, question: q.question })), sources: u.sources, updated_at: now,
    })
    for (const [kind, value] of Object.entries(u.secrets)) if (value) secretRows.push({ listing_id: u.listingId, kind, value, source: u.sources[kind] || 'guesty', updated_at: now })
  }
  // Buildings.
  const byB: Record<string, UnitFacts[]> = {}
  for (const u of units) if (u.building) (byB[u.building] = byB[u.building] || []).push(u)
  const keepP: Record<string, any> = {}
  for (const r of (haveP.data || []) as any[]) keepP[str(r.building)] = r
  const propRows = Object.entries(byB).map(([b, us]) => {
    const access = majority(us.map(u => accessType(u.checkInSteps + ' ' + (u.secrets.door_code ? 'door code' : '')) || ''))
    const vend = us.map(u => dimOf[u.listingId]?.vendor_cleaned).filter(v => v != null)
    const k = keepP[b] || {}
    return {
      building: b, address: majority(us.map(u => u.address.replace(/\b(apt|unit|#|suite|ste)\.?\s*[\w-]+,?/i, '').replace(/\s+,/g, ',').trim())) || null,
      market: majority(us.map(u => str(dimOf[u.listingId]?.market))) || null,
      cleaner: !vend.length ? null : vend.every(Boolean) ? 'Vendor' : vend.some(Boolean) ? 'Mixed' : 'In house',
      parking: majority(us.map(u => u.parking.slice(0, 400))) || null, access_type: access || null,
      quirks: k.quirks ?? null, contacts: k.contacts ?? null, owners: k.owners ?? null, units: us.length,
      sources: { address: 'guesty', parking: 'guesty (most common across units)', access_type: 'read from check-in steps', cleaner: 'dim_unit' }, updated_at: now, updated_by: opts.by || 'lighthouse',
    }
  })

  // Code history: a new row when a code differs from the newest one on record (and the old one is marked replaced).
  let codeChanges = 0
  const { data: hist, error: he } = await db.from('unit_code_history').select('id,listing_id,kind,value,first_seen_at').is('replaced_at', null)
  if (he && notReady(he)) return { ok: false, ready: false, units: units.length, buildings: propRows.length, secrets: secretRows.length, codeChanges: 0, withQuestions, error: FAQ_MIGRATION }
  const cur: Record<string, any> = {}
  for (const h of (hist || []) as any[]) cur[str(h.listing_id) + '|' + str(h.kind)] = h
  const histNew: any[] = [], histReplaced: string[] = []
  for (const u of units) {
    // Guesty's "Old code" seeds the history once, as the code before the current one.
    if (u.oldDoorCode && u.secrets.door_code && u.oldDoorCode !== u.secrets.door_code && !cur[u.listingId + '|door_code'])
      histNew.push({ listing_id: u.listingId, kind: 'door_code', value: u.oldDoorCode, source: 'guesty:custom Old code', first_seen_at: new Date(Date.now() - 1000).toISOString(), replaced_at: now })
    for (const kind of HISTORY_KINDS) {
      const v = u.secrets[kind]
      if (!v) continue
      const h = cur[u.listingId + '|' + kind]
      if (h && str(h.value) === v) continue
      if (h) histReplaced.push(str(h.id))
      histNew.push({ listing_id: u.listingId, kind, value: v, source: u.sources[kind] || 'guesty', first_seen_at: now })
      codeChanges++
    }
  }
  if (opts.dryRun) return { ok: true, ready: true, units: unitRows.length, buildings: propRows.length, secrets: secretRows.length, codeChanges, withQuestions }

  for (let i = 0; i < unitRows.length; i += 200) { const { error } = await db.from('unit_faq').upsert(unitRows.slice(i, i + 200)); if (error) return { ok: false, ready: true, units: 0, buildings: 0, secrets: 0, codeChanges: 0, withQuestions, error: 'unit_faq: ' + error.message } }
  if (propRows.length) { const { error } = await db.from('property_faq').upsert(propRows); if (error) return { ok: false, ready: true, units: unitRows.length, buildings: 0, secrets: 0, codeChanges: 0, withQuestions, error: 'property_faq: ' + error.message } }
  for (let i = 0; i < secretRows.length; i += 300) { const { error } = await db.from('unit_secrets').upsert(secretRows.slice(i, i + 300)); if (error) return { ok: false, ready: true, units: unitRows.length, buildings: propRows.length, secrets: 0, codeChanges: 0, withQuestions, error: 'unit_secrets: ' + error.message } }
  if (histReplaced.length) await db.from('unit_code_history').update({ replaced_at: now }).in('id', histReplaced)
  for (let i = 0; i < histNew.length; i += 300) await db.from('unit_code_history').insert(histNew.slice(i, i + 300))
  return { ok: true, ready: true, units: unitRows.length, buildings: propRows.length, secrets: secretRows.length, codeChanges, withQuestions }
}

// ── reading ─────────────────────────────────────────────────────────────────────────────────────
export async function faqIndex(): Promise<{ ready: boolean; buildings: any[]; units: any[]; error?: string }> {
  const db = supabaseAdmin()
  const [p, u] = await Promise.all([
    db.from('property_faq').select('*').order('building'),
    pageRows((a, b) => db.from('unit_faq').select('listing_id,building,unit,nickname,bedrooms,bathrooms,max_guests,wifi_name,has_wifi_password,has_door_code,has_program_code,last_inspection_at,open_questions,parking,check_in_steps,quirks,updated_at').order('listing_id').range(a, b), 3).then(r => ({ data: r.rows, error: null }), e => ({ data: null, error: e })),
  ]) as any[]
  if ((p.error && notReady(p.error)) || (u.error && notReady(u.error))) return { ready: false, buildings: [], units: [], error: FAQ_MIGRATION }
  return { ready: true, buildings: (p.data || []) as any[], units: (u.data || []) as any[] }
}
export async function faqUnit(listingId: string): Promise<{ ready: boolean; unit: any | null; secrets: { kind: string; updated_at: string }[]; history: { kind: string; first_seen_at: string; replaced_at: string | null }[]; checks: any[] }> {
  const db = supabaseAdmin()
  const [u, s, h, c] = await Promise.all([
    db.from('unit_faq').select('*').eq('listing_id', listingId).maybeSingle(),
    db.from('unit_secrets').select('kind,updated_at').eq('listing_id', listingId),
    db.from('unit_code_history').select('id,kind,first_seen_at,replaced_at').eq('listing_id', listingId).order('first_seen_at', { ascending: false }).limit(40),
    db.from('unit_facts_checks').select('id,task_id,status,created_at,synced_at,questions').eq('listing_id', listingId).order('created_at', { ascending: false }).limit(10),
  ])
  if (u.error && notReady(u.error)) return { ready: false, unit: null, secrets: [], history: [], checks: [] }
  // The last five of each kind, values never included (a reveal is its own call).
  const seen: Record<string, number> = {}
  const history = ((h.data || []) as any[]).filter(r => (seen[r.kind] = (seen[r.kind] || 0) + 1) <= 5)
  return { ready: true, unit: u.data || null, secrets: (s.data || []) as any[], history, checks: (c.data || []) as any[] }
}

/** One secret, or one past code (historyId), for a Direct person behind the vault PIN. Logged twice before it answers. */
export async function revealSecret(opts: { listingId: string; kind?: string; historyId?: string; email: string; isSuperadmin: boolean; policy: string; code: string; unlockCookie?: string | null; ip?: string | null; reason?: string }): Promise<{ ok: boolean; status: number; secret?: string; error?: string; wrongCode?: boolean }> {
  const me = str(opts.email).toLowerCase()
  const what = opts.historyId ? 'past code' : str(opts.kind)
  if (opts.policy !== 'direct') {
    await logCodeShare({ agent: 'lighthouse', asker: me, listingId: opts.listingId, kind: what, channel: 'lighthouse /faq', allowed: false, reason: 'door-code setting is not Direct' })
    return { ok: false, status: 403, error: 'Codes on this page are for people set to Direct. Customer Service can request one the usual way.' }
  }
  // Jon's code-sharing list applies here as it does to Eve (Security, 2026-12-09): Direct alone is not enough.
  const db0 = supabaseAdmin()
  const { data: bu } = await db0.from('unit_faq').select('building').eq('listing_id', opts.listingId).maybeSingle()
  const share = await mayShareCode({ email: me }, str((bu as any)?.building) || null, { strict: true })
  if (!share.allowed) {
    await logCodeShare({ agent: 'lighthouse', asker: me, listingId: opts.listingId, kind: what, channel: 'lighthouse /faq', allowed: false, reason: share.reason })
    return { ok: false, status: 403, error: 'You are not on the list of people a door code can be given to. Ask your manager.' }
  }
  const va = await vaultAccessFor(me, opts.isSuperadmin)
  const open = !!va && va.enabled && unlockValid(opts.unlockCookie, me, va.version)
  if (!open) {
    const gate = await checkVaultEntry({ code: opts.code, email: me, ip: opts.ip, itemId: null, purpose: `faq reveal ${opts.listingId} ${what}`, isSuperadmin: opts.isSuperadmin, access: va })
    if (!gate.ok) return { ok: false, status: gate.status, error: gate.error, wrongCode: !!gate.wrongCode }
  }
  const db = supabaseAdmin()
  const { data } = opts.historyId
    ? await db.from('unit_code_history').select('value,kind').eq('id', opts.historyId).eq('listing_id', opts.listingId).maybeSingle()
    : await db.from('unit_secrets').select('value,kind').eq('listing_id', opts.listingId).eq('kind', str(opts.kind)).maybeSingle()
  if (!data) return { ok: false, status: 404, error: 'Nothing on file for that.' }
  const detail = `faq ${opts.listingId} ${(data as any).kind}${opts.historyId ? ' (past)' : ''}`
  await logAccess({ itemId: null, email: me, action: 'reveal', detail: open ? 'in unlock window · ' + detail : codeEntered(detail + (opts.reason ? ' · ' + opts.reason : '')), ip: opts.ip })
  await logCodeShare({ agent: 'lighthouse', asker: me, listingId: opts.listingId, kind: (data as any).kind, channel: 'lighthouse /faq', allowed: true, reason: opts.reason || 'revealed on /faq' })
  return { ok: true, status: 200, secret: str((data as any).value) }
}

// ── "Unit facts check" inspections ─────────────────────────────────────────────────────────────
export async function draftFactsChecks(): Promise<{ ready: boolean; drafts: { listingId: string; building: string; unit: string; nickname: string; questions: Question[]; open: boolean }[] }> {
  const db = supabaseAdmin()
  const [u, c] = await Promise.all([
    pageRows((a, b) => db.from('unit_faq').select('listing_id,building,unit,nickname,open_questions').order('listing_id').range(a, b), 3).then(r => ({ data: r.rows, error: null }), e => ({ data: null, error: e })),
    db.from('unit_facts_checks').select('listing_id').eq('status', 'open'),
  ]) as any[]
  if (u.error && notReady(u.error)) return { ready: false, drafts: [] }
  const openIds = new Set(((c.data || []) as any[]).map(r => str(r.listing_id)))
  return {
    ready: true,
    drafts: ((u.data || []) as any[]).filter(r => Array.isArray(r.open_questions) && r.open_questions.length)
      .map(r => ({ listingId: str(r.listing_id), building: str(r.building), unit: str(r.unit), nickname: str(r.nickname), questions: r.open_questions as Question[], open: openIds.has(str(r.listing_id)) }))
      .sort((a, b) => a.building.localeCompare(b.building) || a.unit.localeCompare(b.unit)),
  }
}

/** Creates one Breezeway inspection per listing picked (skipping units with one already open). Owner only, confirmed in the UI. */
export async function createFactsChecks(listingIds: string[], by: string): Promise<{ ok: boolean; created: number; skipped: string[]; errors: string[] }> {
  const db = supabaseAdmin()
  const { drafts } = await draftFactsChecks()
  const want = new Set(listingIds.map(str))
  const skipped: string[] = [], errors: string[] = []
  let created = 0
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' })
  for (const d of drafts) {
    if (!want.has(d.listingId)) continue
    if (d.open) { skipped.push(d.listingId); continue }
    const r = await createBreezewayTask({
      name: CHECK_NAME, type_department: 'inspection', type_priority: 'normal', scheduled_date: today,
      description: checkDescription(d.questions), reference_property_id: d.listingId, source: 'unit-facts-check', by,
    })
    if (!r.ok || !r.data?.id) { errors.push(`${d.nickname || d.listingId}: Breezeway ${r.status}`); continue }
    await db.from('unit_facts_checks').insert({ listing_id: d.listingId, task_id: str(r.data.id), questions: d.questions, created_by: by })
    created++
  }
  return { ok: !errors.length, created, skipped, errors }
}

/** Finished checks → answers into the FAQ. Secrets into unit_secrets (and the code history), never into plain columns. */
export async function syncFactsChecks(by: string): Promise<{ ok: boolean; read: number; answered: number; errors: string[] }> {
  const db = supabaseAdmin()
  const { data: open, error } = await db.from('unit_facts_checks').select('*').eq('status', 'open').not('task_id', 'is', null).limit(100)
  if (error) return { ok: false, read: 0, answered: 0, errors: [notReady(error) ? FAQ_MIGRATION : error.message] }
  const errors: string[] = []
  let answered = 0
  const now = new Date().toISOString()
  for (const c of (open || []) as any[]) {
    const t = await retrieveBreezewayTask(c.task_id)
    if (!t.ok) { errors.push(`task ${c.task_id}: Breezeway ${t.status}`); continue }
    const st = normalizeTaskStatus(t.data)
    if (st !== 'completed' && st !== 'approved') continue
    const cm = await listBreezewayComments(c.task_id)
    const qs = (Array.isArray(c.questions) ? c.questions : []) as Question[]
    const text = [str(t.data?.report_summary || t.data?.notes || ''), ...cm.comments.map(x => x.body)].join('\n')
    const ans = parseAnswers(text, qs)
    const src = 'breezeway:' + c.task_id
    const { data: u } = await db.from('unit_faq').select('*').eq('listing_id', c.listing_id).maybeSingle()
    if (!u) { errors.push(`${c.listing_id}: not in unit_faq`); continue }
    const patch: any = { updated_at: now, sources: { ...((u as any).sources || {}) } }
    const secrets: { kind: SecretKind; value: string }[] = []
    if (ans.wifi) { const w = splitWifi(ans.wifi); if (w.name) { patch.wifi_name = w.name; patch.sources.wifi_name = src } if (w.password) { secrets.push({ kind: 'wifi_password', value: w.password }); patch.has_wifi_password = true } }
    if (ans.entry) { patch.check_in_steps = scrub(ans.entry); patch.sources.check_in_steps = src }
    if (ans.program && !isNone(ans.program)) { secrets.push({ kind: 'program_code', value: ans.program.split(/\s+/)[0] }); patch.has_program_code = true }
    if (ans.parking) { patch.parking = isNone(ans.parking) ? 'No parking' : scrub(ans.parking); patch.sources.parking = src }
    const quirks = Array.isArray((u as any).quirks) ? (u as any).quirks.slice() : []
    for (const k of ['quirks', 'other']) if (ans[k] && !isNone(ans[k])) quirks.push({ text: scrub(ans[k]), source: src, at: now })
    patch.quirks = quirks
    const left = qs.filter(q => !ans[q.key] && q.key !== 'other')
    patch.open_questions = left.map(q => ({ key: q.key, question: q.question }))
    const up = await db.from('unit_faq').update(patch).eq('listing_id', c.listing_id)
    if (up.error) { errors.push(`${c.listing_id}: ${up.error.message}`); continue }
    for (const s of secrets) {
      await db.from('unit_secrets').upsert({ listing_id: c.listing_id, kind: s.kind, value: s.value, source: src, updated_at: now })
      if (s.kind === 'program_code') {
        await db.from('unit_code_history').update({ replaced_at: now }).eq('listing_id', c.listing_id).eq('kind', s.kind).is('replaced_at', null)
        await db.from('unit_code_history').insert({ listing_id: c.listing_id, kind: s.kind, value: s.value, source: src })
      }
    }
    // The stored answers keep only the plain parts: a password or code never lands in this column.
    const plain: Record<string, string> = {}
    for (const [k, v] of Object.entries(ans)) plain[k] = k === 'wifi' ? `network: ${splitWifi(v).name || '(not given)'}` : k === 'program' ? (isNone(v) ? 'none' : '(code saved)') : scrub(v)
    await db.from('unit_facts_checks').update({ status: 'answered', synced_at: now, answers: plain }).eq('id', c.id)
    answered++
  }
  void by
  return { ok: !errors.length, read: (open || []).length, answered, errors }
}
