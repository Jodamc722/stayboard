// SYSTEM-WIDE comments with @mentions -> in-app notifications. A comment attaches to any
// entity via (type, id): glitches, Breezeway tasks (type 'task'), anything else later. Mentioned teammates (picked in the
// UI or typed as @name in the text) get a notification; on glitches the creator does too.
import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { tagAndNotify, roster, rosterForPicker } from '@/lib/mentions'
import { parseMentions } from '@/lib/mentions-parse'
import { buildingOf } from '@/lib/segments'
import { nameMatches } from '@/lib/person-name'
import { breezewayConfigured, retrieveBreezewayTask, updateBreezewayTask, listBreezewayComments, createBreezewayComment, matchBreezewayPerson, breezewayPeopleLite, breezewayPersonName, breezewayMention } from '@/lib/breezeway'
import { importTaskComments } from '@/lib/breezeway-comment-sync'
import { getSetting, setSetting } from '@/lib/app-settings'
import { getToken } from '@/lib/guesty'
import { writeCustomFields } from '@/lib/guesty-custom-fields'
import { requireAnyLevel } from '@/lib/access'
import { requireVrUser } from '@/lib/vr-gate'

export const dynamic = 'force-dynamic'
export const maxDuration = 30

function str(v: any): string { return typeof v === 'string' ? v : (v == null ? '' : String(v)) }

// Guesty "Reservation Notes" custom field - the same field the vendor board writes to, so notes
// entered anywhere in the app land in ONE place in Guesty.
const RES_NOTES_FIELD = '695f16830cb54c001400b3ff'
const fieldIdOf = (c: any): string | null => (c?.fieldId?._id) || (typeof c?.fieldId === 'string' ? c.fieldId : null) || c?._id || null
function isNotesField(c: any): boolean { return String(fieldIdOf(c) || '') === RES_NOTES_FIELD || /reservation[_ ]?notes/i.test(String(c?.fieldName || '')) }

// Append a stamped line to the reservation's notes custom field in Guesty, and mirror it locally
// so the app shows it immediately. Returns true when Guesty accepted the write.
async function appendGuestyNote(db: any, reservationId: string, line: string): Promise<boolean> {
  const { data: row } = await db.from('guesty_reservations').select('custom_fields, raw').eq('id', reservationId).maybeSingle()
  if (!row) return false
  const raw: any = (row.raw && typeof row.raw === 'object') ? row.raw : {}
  const cf: any[] = Array.isArray((row as any).custom_fields) ? (row as any).custom_fields : (Array.isArray(raw.customFields) ? raw.customFields : [])
  const existing = cf.find(x => isNotesField(x))
  const prior = existing && typeof existing.value === 'string' ? existing.value : ''
  const next = prior ? prior + '\n' + line : line
  const notesId = existing ? (fieldIdOf(existing) || RES_NOTES_FIELD) : RES_NOTES_FIELD
  let token = ''
  try { token = await getToken() } catch { token = '' }
  if (!token) return false
  // SAFE WRITE: Guesty's PUT customFields REPLACES the whole array (proven 2026-07-31 — a single-
  // field write wiped Elser 4604's confirmation number). writeCustomFields reads the booking back
  // from Guesty first, merges, and refuses to write when it cannot read.
  const w = await writeCustomFields(reservationId, token, [{ fieldId: notesId, value: next }])
  if (!w.ok) return false
  try {
    const arr = Array.isArray((row as any).custom_fields) ? (row as any).custom_fields.slice() : []
    const idx = arr.findIndex((x: any) => isNotesField(x))
    if (idx >= 0) arr[idx] = Object.assign({}, arr[idx], { value: next })
    else arr.push({ fieldId: notesId, fieldName: 'Reservation Notes', value: next })
    await db.from('guesty_reservations').update({ custom_fields: arr, raw: Object.assign({}, raw, { customFields: arr }) }).eq('id', reservationId)
  } catch { /* mirror best-effort */ }
  return true
}

// WHO AM I IN BREEZEWAY? A Breezeway comment belongs to a PERSON — without a person id the API
// rejects the post, and the old code then quietly stamped the task description instead, which is
// why Jon's comments "never really worked". So the answer is resolved once and then REMEMBERED:
//   1. the saved map (set here the first time it resolves, or by an admin)
//   2. the user's profile name, then their email prefix, matched against the Breezeway roster
//   3. the pinned shared person for staff with no Breezeway account
// and whatever the answer is, the UI is told, so nobody posts into a void again.
const BZ_MAP_KEY = 'breezeway_person_by_email'

async function resolveCommentPerson(db: any, me: string): Promise<{ id: number | null; name: string | null }> {
  const saved = await getSetting<Record<string, any>>(BZ_MAP_KEY, {})
  const fromMap = Number((saved || {})[me])
  if (Number.isFinite(fromMap) && fromMap > 0) return { id: fromMap, name: await breezewayPersonName(fromMap) }
  let id: number | null = null
  try {
    const { data: me2 } = await db.from('app_users').select('profile').eq('email', me).maybeSingle()
    const prof: any = (me2 && (me2 as any).profile) || {}
    id = await matchBreezewayPerson(str(prof.name) || str(prof.full_name) || me)
    if (!id) id = await matchBreezewayPerson(me)   // profile name may be a formal name Breezeway does not use
  } catch { /* fall through to the pinned person */ }
  if (!id) {
    try {
      const { data: st } = await db.from('app_settings').select('value').eq('key', 'breezeway_comment_person_id').maybeSingle()
      const pinned = Number(str(st && (st as any).value).replace(/"/g, ''))
      if (Number.isFinite(pinned) && pinned > 0) id = pinned
    } catch { /* none pinned */ }
  }
  if (id) { try { await setSetting(BZ_MAP_KEY, Object.assign({}, saved || {}, { [me]: id }), me) } catch { /* remembering is a bonus */ } }
  return { id, name: id ? await breezewayPersonName(id) : null }
}

/** Breezeway / glitch assignee names → Lighthouse emails, by the same fuzzy name match the staffing check uses. */
async function emailsForNames(names: string[]): Promise<string[]> {
  const want = names.map(n => str(n).trim()).filter(Boolean)
  if (!want.length) return []
  const people = await roster()
  const out: string[] = []
  for (const n of want) { const hit = people.find(p => nameMatches(p.name, n)); if (hit && !out.includes(hit.email)) out.push(hit.email) }
  return out
}
async function displayName(db: any, email: string): Promise<string | null> {
  try { const { data } = await db.from('app_users').select('profile').eq('email', email).maybeSingle(); return str(data?.profile?.name) || null } catch { return null }
}
async function teamEmails(db: any): Promise<string[]> {
  const { data } = await db.from('app_users').select('email,status')
  return ((data || []) as any[])
    .filter(u => str(u.status).toLowerCase() !== 'disabled')
    .map(u => str(u.email).toLowerCase()).filter(Boolean)
}

export async function GET(req: NextRequest) {
  const gate = await requireVrUser()
  if (!gate.ok) return gate.res
  const user = gate.access.user
  const type = str(req.nextUrl.searchParams.get('type'))
  const id = str(req.nextUrl.searchParams.get('id'))
  if (!type || !id) return NextResponse.json({ ok: false, error: 'type and id required.' }, { status: 400 })
  const db = supabaseAdmin()
  // FULL CLARITY on a Breezeway task: show what is actually written in Breezeway (task
  // description, what the field crew reads) AND in Guesty (the reservation_notes custom field),
  // next to the app thread - so all three surfaces are visible in one place.
  let breezeway: any = null
  let guesty: any = null
  let bzPeople: { id: number; name: string }[] = []
  let bzMe: { id: number | null; name: string | null } = { id: null, name: null }
  if (type === 'task') {
    try {
      if (breezewayConfigured()) {
        const cur = await retrieveBreezewayTask(id)
        const t: any = cur.ok && cur.data ? (cur.data.task || cur.data) : null
        if (t) breezeway = { taskId: id, name: str(t.name), description: str(t.description), url: 'https://app.breezeway.io/task/' + id, comments: [] as any[] }
        // The field crew's own thread on the task — what they write in the Breezeway app.
        try {
          const bc = await listBreezewayComments(id)
          if (breezeway && bc.ok) breezeway.comments = bc.comments
          // INSTANT INBOUND: store anything new as an app comment and notify the thread right now,
          // instead of leaving it to the 30-minute sync.
          if (bc.ok) { try { await importTaskComments(id, bc.comments) } catch { /* best effort */ } }
        } catch { /* best effort */ }
        // The full Breezeway roster, so a comment can tag anyone who works there — not just the
        // handful of people who happen to have a Lighthouse login.
        try { bzPeople = await breezewayPeopleLite() } catch { /* best effort */ }
        try { bzMe = await resolveCommentPerson(db, String(user.email || '').toLowerCase()) } catch { /* best effort */ }
      }
    } catch { /* best effort */ }
    try {
      const { data: mt } = await db.from('breezeway_tasks_sync').select('linked_reservation_id').eq('id', id).maybeSingle()
      const rid = str(mt && (mt as any).linked_reservation_id)
      if (rid) {
        const { data: res } = await db.from('guesty_reservations').select('id,guest_name,check_in,check_out,custom_fields').eq('id', rid).maybeSingle()
        if (res) {
          const cf: any[] = Array.isArray((res as any).custom_fields) ? (res as any).custom_fields : []
          const nf = cf.find(x => isNotesField(x))
          guesty = { reservationId: rid, guestName: str((res as any).guest_name), checkIn: str((res as any).check_in).slice(0, 10), checkOut: str((res as any).check_out).slice(0, 10), notes: str(nf && nf.value) }
        }
      }
    } catch { /* best effort */ }
  }
  // Read the app thread AFTER the import above, so a reply that just arrived is already in it.
  const { data, error } = await db.from('app_comments')
    .select('id,author_email,body,mentions,created_at')
    .eq('entity_type', type).eq('entity_id', id)
    .order('created_at', { ascending: true }).limit(100)
  if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 500 })
  return NextResponse.json({ ok: true, comments: data || [], team: await teamEmails(db), people: await rosterForPicker(), breezeway, guesty, bzPeople, bzMe })
}

// "That is me in Breezeway." Saved once per user and reused for every comment afterwards, so a
// name mismatch between the two systems can never silently swallow comments again.
export async function PATCH(req: NextRequest) {
  const gate = await requireVrUser()   // saving your OWN Breezeway identity needs no tab level
  if (!gate.ok) return gate.res
  const user = gate.access.user
  const me = user.email.toLowerCase()
  const b = await req.json().catch(() => ({} as any))
  const personId = Number(b.personId)
  const saved = await getSetting<Record<string, any>>(BZ_MAP_KEY, {})
  const next = Object.assign({}, saved || {})
  if (Number.isFinite(personId) && personId > 0) next[me] = personId
  else delete next[me]
  const w = await setSetting(BZ_MAP_KEY, next, me)
  if (!w.ok) return NextResponse.json({ ok: false, error: w.error || 'Could not save' }, { status: 500 })
  return NextResponse.json({ ok: true, bzMe: { id: next[me] || null, name: next[me] ? await breezewayPersonName(next[me]) : null } })
}

export async function POST(req: NextRequest) {
  // Comments are posted from Glitches, Today in Ops, Command and Maintenance — edit on any of them.
  const b = await req.json().catch(() => ({} as any))
  const type = str(b.type); const id = str(b.id); const body = str(b.body).trim()
  // A direct MESSAGE thread (type 'message', Messages page) is people talking to people — any
  // Lighthouse login can reply. Comments on work still need edit on one of the work tabs.
  const gate = type === 'message' ? await requireVrUser() : await requireAnyLevel(['plan', 'glitches', 'command', 'maintenance', 'leadership'], 'edit')
  if (!gate.ok) return gate.res
  const user = gate.access.user
  const me = user.email.toLowerCase()
  if (!type || !id || !body) return NextResponse.json({ ok: false, error: 'type, id and body are required.' }, { status: 400 })
  const db = supabaseAdmin()
  const team = await teamEmails(db)
  // ONE TAG RULE (lib/mentions, 2026-10-14): @first, @First Last, @email, @housekeeping, @everyone —
  // the same parser every note box uses. Tagged people get the bell + the pop-up + a Slack DM; with
  // toSlack the whole note also goes to the area's Slack room ("clean running late" reaches the crew).
  const parsedFirst = parseMentions(body, await roster(), (Array.isArray(b.mentions) ? b.mentions : []).map((x: any) => str(x).toLowerCase()))
  const mentions: string[] = parsedFirst.emails.filter(e => e !== me)
  const { data: row, error } = await db.from('app_comments')
    .insert({ entity_type: type, entity_id: id, author_email: me, body: body.slice(0, 2000), mentions })
    .select('id,author_email,body,mentions,created_at').single()
  if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 500 })
  const actorName = me.split('@')[0]
  const label = str(b.label) || type
  const link = type === 'glitch' ? '/glitches?id=' + encodeURIComponent(id) : type === 'message' ? '/messages' : type === 'board' ? '/tasks?classic=1&item=' + encodeURIComponent(id) : (str(b.link) || (type === 'task' ? '/plan' : null))
  // THREAD FOLLOWERS: anyone who already commented here hears about the reply; on glitches the
  // creator hears about every comment.
  const followers: string[] = []
  try {
    const { data: prior } = await db.from('app_comments').select('author_email').eq('entity_type', type).eq('entity_id', id).limit(200)
    for (const r of ((prior || []) as any[])) { const e = str(r.author_email).toLowerCase(); if (e && team.includes(e)) followers.push(e) }
    if (type === 'glitch') {
      const { data: g } = await db.from('glitches').select('created_by,assignee').eq('id', id).maybeSingle()
      const creator = str(g && g.created_by).toLowerCase()
      if (creator && team.includes(creator)) followers.push(creator)
      const asg = str(g && (g as any).assignee)
      if (asg) for (const e of await emailsForNames([asg])) followers.push(e)
    }
    // TASK COMMENTS ARE MESSAGES (Jon, 2026-10-16: "all task comments in Lighthouse are messages and
    // show in Messages and in the task"). The people ON the task — its Breezeway assignees, matched
    // to Lighthouse logins by name — hear every comment, tagged or not.
    // BOARD ROWS (Leadership, 2026-11-06): the people assigned to the row hear every comment on it.
    if (type === 'board') {
      const { data: it } = await db.from('board_items').select('assignees,created_by').eq('id', id).maybeSingle()
      for (const e of ((it as any)?.assignees || []).concat([str((it as any)?.created_by)])) { const k = str(e).toLowerCase(); if (k && team.includes(k)) followers.push(k) }
    }
    if (type === 'task') {
      const { data: t } = await db.from('breezeway_tasks_sync').select('assignees,assignee_name').eq('id', id).maybeSingle()
      const names = (Array.isArray((t as any)?.assignees) ? (t as any).assignees : []).map((a: any) => str(a && typeof a === 'object' ? a.name : a)).concat([str((t as any)?.assignee_name)]).filter(Boolean)
      for (const e of await emailsForNames(names)) followers.push(e)
    }
  } catch { /* best effort */ }
  const tagged = await tagAndNotify({
    text: body, by: me, byName: await displayName(db, me), title: label, link, picked: mentions,
    // The Slack room: the building named by the caller, else the one the label's unit rolls up to.
    building: str(b.building) || buildingOf(null, label) || null,
    dept: /maint|inspect/i.test(str(b.dept)) || type === 'glitch' ? 'maintenance' : 'housekeeping',
    toSlack: b.toSlack === true || b.toSlack === 'channel' ? 'channel' : b.toSlack === false ? false : 'dm',
    followers, followerTitle: actorName + ' replied: ' + label,
    entity: { type, id },
  })
  // Optional: mirror the comment onto the BREEZEWAY task so the field crew sees it in their app.
  // Best effort - never fails the comment itself.
  let breezeway: boolean | undefined = undefined
  let breezewayNote: boolean | undefined = undefined   // the description fallback, reported separately
  let bzError: string | null = null
  let bzWho: { id: number | null; name: string | null } | null = null
  let bzTagged: string[] = []
  let bzDebug: any = null
  const bzTaskId = str(b.taskId)
  if (b.toBreezeway === true && bzTaskId && breezewayConfigured()) {
    breezeway = false
    try {
      // A real Breezeway COMMENT is what the crew sees and can reply to. Only if that endpoint
      // fails do we fall back to stamping the description (the old behaviour) — and that fallback
      // is reported as what it is, NOT as a successful comment.
      const who = await resolveCommentPerson(db, me)
      bzWho = who
      // TAG ANYONE IN BREEZEWAY. Their add-comment API takes only { comment, company_people_id } —
      // there is no mentions field — so a tag is carried in the text using Breezeway's own
      // {{personId,Name}} encoding (the same shape their read endpoint hands back). It goes on its
      // own "cc" line at the END so the message reads normally whether Breezeway renders the token
      // as a live mention or just prints the person's name.
      const roster = await breezewayPeopleLite().catch(() => [] as { id: number; name: string }[])
      const wanted = (Array.isArray(b.bzMentions) ? b.bzMentions : []).slice(0, 10)
      const tokens: string[] = []
      for (const m of wanted) {
        const wid = Number((m && (m.id ?? m)) as any)
        const hit = roster.find(p => p.id === wid)
        if (!hit) continue
        tokens.push(breezewayMention(hit.id, hit.name))
        bzTagged.push(hit.name)
      }
      const text = actorName + ': ' + body + (tokens.length ? '\ncc ' + tokens.join(' ') : '')
      const cr = await createBreezewayComment(bzTaskId, text, who.id)
      // Breezeway has answered 200 with an empty body before while silently not creating the
      // comment, so success means "it is actually in the thread now", not "the call returned 200".
      bzDebug = { status: cr.status, path: cr.path, personId: who.id, text: str(cr.text).slice(0, 200) }
      if (cr.ok) {
        try {
          const back = await listBreezewayComments(bzTaskId)
          const needle = body.slice(0, 40)
          breezeway = back.ok && back.comments.some(x => x.body.includes(needle))
          bzDebug.readBack = back.comments.length
          if (!breezeway) bzError = 'Breezeway accepted the comment but it is not in the thread.'
        } catch { breezeway = cr.ok }
      } else {
        bzError = who.id
          ? 'Breezeway rejected the comment (' + cr.status + ').'
          : 'We could not tell who you are in Breezeway, so the comment was refused. Pick your Breezeway name once and it will be remembered.'
      }
      if (!breezeway) {
        // Last resort so the message still reaches the crew: stamp the task description.
        const cur = await retrieveBreezewayTask(bzTaskId)
        const t: any = cur.ok && cur.data ? (cur.data.task || cur.data) : null
        if (t) {
          const stamp = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(new Date())
          const existing = str(t.description)
          const description = ('NOTE (' + actorName + ', ' + stamp + '): ' + body + (existing ? '\n' + existing : '')).slice(0, 4000)
          const r = await updateBreezewayTask(bzTaskId, { name: str(t.name) || 'Task', description })
          breezewayNote = !!r.ok
        }
      }
    } catch (e: any) { breezeway = false; bzError = str(e?.message || e).slice(0, 160) }
  }
  // Optional: append to the GUESTY reservation notes (same custom field the vendor board uses),
  // so guest-facing context lives with the reservation. Reservation is resolved from the task
  // when the client does not pass one.
  let guesty: boolean | undefined = undefined
  if (b.toGuesty === true) {
    guesty = false
    try {
      let rid = str(b.reservationId)
      if (!rid && bzTaskId) {
        const { data: mt } = await db.from('breezeway_tasks_sync').select('linked_reservation_id').eq('id', bzTaskId).maybeSingle()
        rid = str(mt && (mt as any).linked_reservation_id)
      }
      if (!rid && type === 'task') {
        const { data: mt2 } = await db.from('breezeway_tasks_sync').select('linked_reservation_id').eq('id', id).maybeSingle()
        rid = str(mt2 && (mt2 as any).linked_reservation_id)
      }
      if (rid) {
        const stamp2 = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())
        guesty = await appendGuestyNote(db, rid, '[' + stamp2 + '] ' + actorName + ': ' + body)
      }
    } catch { guesty = false }
  }
  return NextResponse.json({ ok: true, comment: row, notified: mentions, tagged: { names: tagged.names, summary: tagged.summary, unknown: tagged.mentions.unknown, slack: tagged.slack }, breezeway, breezewayNote, bzError, bzWho, bzTagged, guesty, bzDebug })
}
