import 'server-only'
// THE COMPANY SOPs, READ (2026-11-30 audit: "25 published SOPs sit in the same database and no code reads
// them" · Jon: "a complete, deep audit of every single process and system that we use … It should know").
//
// The onboarding app keeps the written SOPs (Claims, Cancellations, Overstays, Pets, Lost and Found,
// Reservation Management, the Brand Standards …) in the `sops` table of this same database. Eve's library
// (`eve_docs`) held five documents from August and September and none of these. This brings every
// published SOP into her library:
//
//   1. SEARCHABLE AT ONCE. The text is filed and split on its own headings, so doc_search and doc_read
//      answer "what does the SOP say" from the SOP, by name.
//   2. READ, AND THE TEAM IS ASKED. lib/eve/study.ts reads each one against what she already believes.
//      What it says is filed UNCONFIRMED (never a standing rule on its own) and shown to the team that
//      works that way under "Teach Eve" on Today: still true / not true any more. A line that disagrees
//      with something she was told is one card with both sides. The SOPs were written in June; which
//      lines still hold is exactly what only the team knows.
//
// Re-running is safe: a document is keyed by its title, and one whose text has not changed is not read
// again (the study keeps a fingerprint). Nothing is deleted; an SOP unpublished there is retired here.
import { supabaseAdmin } from '@/lib/supabase-admin'
import { chunkDoc, countWords } from './docs'
import { studyDoc, getReceipt, type StudyResult } from './study'
import { sopText, isSopSource } from './sop-text'

const str = (v: any) => (typeof v === 'string' ? v : v == null ? '' : String(v))
export type SopImport = { ok: boolean; found: number; filed: number; unchanged: number; retired: number; empty: string[]; error?: string }

/** File every published SOP in her library (text and passages). No model call. */
export async function importSops(by: string): Promise<SopImport> {
  const db = supabaseAdmin()
  const out: SopImport = { ok: true, found: 0, filed: 0, unchanged: 0, retired: 0, empty: [] }
  try {
    const { data, error } = await db.from('sops').select('id,title,doc_type,tags,body_html,version,is_published,updated_at,deleted_at').limit(300) // deliberate cap: 25 today
    if (error) return { ...out, ok: false, error: error.message.slice(0, 200) }
    const { data: mine } = await db.from('eve_docs').select('id,title,source,body,active').like('source', 'sops:%').limit(300)
    const have = new Map<string, any>(((mine || []) as any[]).map(d => [str(d.source).split(' ')[0], d]))
    const live = new Set<string>()
    for (const s of ((data || []) as any[])) {
      if (!s.is_published || s.deleted_at) continue
      out.found++
      const title = str(s.title).trim().slice(0, 200)
      const text = sopText(str(s.body_html))
      // "Coming soon" stubs (Asana Usage, Expenses) say nothing to read.
      if (!title || text.length < 200) { out.empty.push(title || str(s.id)); continue }
      const key = `sops:${str(s.id)}`
      live.add(key)
      const source = `${key} · v${Number(s.version) || 1} · ${(Array.isArray(s.tags) ? s.tags : []).map(str).join(', ')}`.slice(0, 200)
      const row: any = { title, category: 'sop', source, body: text, words: countWords(text), active: true, added_by: by, updated_at: s.updated_at || new Date().toISOString() }
      const prior = have.get(key)
      let docId = prior ? str(prior.id) : ''
      if (prior && str(prior.body) === text && prior.active !== false) { out.unchanged++; continue }
      if (docId) {
        const up = await db.from('eve_docs').update(row).eq('id', docId)
        if (up.error) continue
        await db.from('eve_doc_chunks').delete().eq('doc_id', docId)
      } else {
        // A document somebody uploaded by hand under the same title is theirs; the SOP is filed beside it.
        const ins = await db.from('eve_docs').insert(row).select('id').maybeSingle()
        if (ins.error || !ins.data) continue
        docId = str((ins.data as any).id)
      }
      const chunks = chunkDoc(text).map((c, i) => ({ doc_id: docId, idx: i, heading: c.heading || null, text: c.text }))
      for (let i = 0; i < chunks.length; i += 100) await db.from('eve_doc_chunks').insert(chunks.slice(i, i + 100))
      out.filed++
    }
    // Unpublished or deleted in the onboarding app: retired here (kept, not read).
    for (const [key, d] of Array.from(have.entries())) {
      if (live.has(key) || d.active === false) continue
      const up = await db.from('eve_docs').update({ active: false, updated_at: new Date().toISOString() }).eq('id', d.id)
      if (!up.error) out.retired++
    }
    return out
  } catch (e: any) { return { ...out, ok: false, error: String(e?.message || e).slice(0, 200) } }
}

export type SopStudy = { ok: boolean; total: number; read: number; left: number; rules: number; disagreements: number; results: { title: string; rules: number; conflicts: number; error?: string }[]; error?: string }

/** Read up to `limit` SOPs she has not read yet (one model call each). Call again until `left` is 0. */
export async function studySops(by: string, limit = 5): Promise<SopStudy> {
  const db = supabaseAdmin()
  const out: SopStudy = { ok: true, total: 0, read: 0, left: 0, rules: 0, disagreements: 0, results: [] }
  try {
    const { data } = await db.from('eve_docs').select('id,title,source,updated_at').eq('active', true).like('source', 'sops:%').order('title').limit(300)
    const docs = ((data || []) as any[]).filter(d => isSopSource(d.source))
    out.total = docs.length
    const todo: any[] = []
    for (const d of docs) { if (!(await getReceipt(str(d.id)))) todo.push(d) }
    for (const d of todo.slice(0, Math.max(1, Math.min(limit, 8)))) {
      const r: StudyResult = await studyDoc(str(d.id), { by }).catch((e: any) => ({ ok: false, docId: str(d.id), title: str(d.title), rules: 0, conflicts: 0, questions: 0, learned: [], raised: [], error: String(e?.message || e).slice(0, 160) }))
      out.results.push({ title: str(d.title), rules: r.rules, conflicts: r.conflicts, ...(r.ok ? {} : { error: r.error || 'not read' }) })
      // A hard failure (no key, the model down, the month's budget spent) fails the same way for the next one.
      if (!r.ok) { out.ok = false; out.error = r.error || 'not read'; break }
      out.read++; out.rules += r.rules; out.disagreements += r.conflicts
    }
    out.left = Math.max(0, todo.length - out.read)
    return out
  } catch (e: any) { return { ...out, ok: false, error: String(e?.message || e).slice(0, 200) } }
}

/** Where the SOPs stand, for the button's line: how many are in the onboarding app, filed here, and read. */
export async function sopStatus(): Promise<{ published: number; filed: number; read: number; waiting: number }> {
  const db = supabaseAdmin()
  try {
    const [pub, docs] = await Promise.all([
      db.from('sops').select('id', { count: 'exact', head: true }).eq('is_published', true).is('deleted_at', null),
      db.from('eve_docs').select('id').eq('active', true).like('source', 'sops:%').limit(300),
    ])
    const ids = ((docs.data || []) as any[]).map(d => str(d.id))
    let read = 0
    for (const id of ids) if (await getReceipt(id)) read++
    let waiting = 0
    if (ids.length) {
      const { count } = await db.from('eve_memory').select('id', { count: 'exact', head: true }).eq('source', 'doc').is('superseded_by', null).eq('evidence->>status', 'pending')
      waiting = Number(count || 0)
    }
    return { published: Number(pub.count || 0), filed: ids.length, read, waiting }
  } catch { return { published: 0, filed: 0, read: 0, waiting: 0 } }
}
