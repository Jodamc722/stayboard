// THE ASK BOX ON THE GLITCHES BOARD (Lighthouse revamp PR 1b, 2026-12-10). The search box takes plain words:
// a term filters as it always did; a QUESTION ("AC issues at Eden this month?") is answered from the
// glitches and the matching cards are filtered. Read-only. Pure rules here; /api/glitches/ask reads and asks.

const QWORD = /^(what|which|how|any|are|is|were|was|show|list|did|do|does|who|when|where|why|count|tell)\b/i
/** A question, not a search term: three words or more, and a question mark or a question word first. */
export function isQuestion(q: string): boolean {
  const t = String(q || '').trim()
  if (t.length < 8 || t.split(/\s+/).length < 3) return false
  return /\?\s*$/.test(t) || QWORD.test(t)
}

const STOP = new Set(['what', 'which', 'how', 'many', 'any', 'are', 'is', 'were', 'was', 'show', 'list', 'did', 'does', 'who', 'when', 'where', 'why', 'count', 'tell', 'the', 'and', 'for', 'with', 'this', 'that', 'last', 'month', 'week', 'year', 'today', 'issues', 'issue', 'glitch', 'glitches', 'there', 'have', 'has', 'had', 'from', 'about', 'our', 'all', 'open', 'closed', 'still', 'guest', 'guests', 'me', 'at', 'in', 'on', 'of', 'to'])
const SYN: Record<string, string[]> = { ac: ['a/c', 'air', 'cool', 'thermostat', 'hvac'], wifi: ['wi-fi', 'internet', 'router'], tv: ['television', 'remote'], leak: ['water', 'plumb', 'drip'], pest: ['roach', 'bug', 'ant', 'mice'] }
export function keywords(q: string): string[] {
  const out: string[] = []
  for (const w of String(q || '').toLowerCase().match(/[a-z0-9/]+/g) || []) {
    const k = w === 'a/c' ? 'ac' : w
    if ((k.length < 3 && k !== 'ac' && k !== 'tv') || STOP.has(k)) continue
    if (!out.includes(k)) out.push(k)
    for (const s of SYN[k] || []) if (!out.includes(s)) out.push(s)
  }
  return out
}

/** "this month" / "last month" / "this week" / "last week" → a created_at window, or null. */
export function windowOf(q: string, today: string): { from: string; to: string } | null {
  const t = String(q || '').toLowerCase()
  const d = new Date(today + 'T12:00:00Z')
  const ymd = (x: Date) => x.toISOString().slice(0, 10)
  if (/\bthis month\b/.test(t)) return { from: today.slice(0, 8) + '01', to: today }
  if (/\blast month\b/.test(t)) { const a = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, 1)); const b = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 0)); return { from: ymd(a), to: ymd(b) } }
  if (/\bthis week\b|\blast 7 days\b/.test(t)) { const a = new Date(d); a.setUTCDate(a.getUTCDate() - 6); return { from: ymd(a), to: today } }
  if (/\blast week\b/.test(t)) { const a = new Date(d); a.setUTCDate(a.getUTCDate() - 13); const b = new Date(d); b.setUTCDate(b.getUTCDate() - 7); return { from: ymd(a), to: ymd(b) } }
  return null
}

export type AskRow = { id: string; unit?: string | null; category?: string | null; overview?: string | null; market?: string | null; status?: string | null; created_at: string }
/** The rows worth sending: inside the window, matching a keyword when there is one; newest first, capped. */
export function prefilter(rows: AskRow[], q: string, today: string, cap = 250): AskRow[] {
  const w = windowOf(q, today)
  const ks = keywords(q)
  let list = rows.filter(r => !w || (r.created_at.slice(0, 10) >= w.from && r.created_at.slice(0, 10) <= w.to))
  if (ks.length) {
    const hit = list.filter(r => { const h = [r.unit, r.category, r.overview, r.market].join(' ').toLowerCase(); return ks.some(k => h.includes(k)) })
    if (hit.length) list = hit
  }
  return list.sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, cap)
}

/** The model's ids, kept only when they are cards we sent. */
export function keepIds(ids: unknown, sent: AskRow[]): string[] {
  const ok = new Set(sent.map(r => r.id))
  return Array.isArray(ids) ? Array.from(new Set(ids.map(String).filter(i => ok.has(i)))).slice(0, 200) : []
}

/** Pull {"answer","ids"} out of a model reply that may wrap it in prose or a code fence. */
export function parseAsk(text: string): { answer: string; ids: string[] } | null {
  const m = String(text || '').match(/\{[\s\S]*\}/)
  if (!m) return null
  try { const j = JSON.parse(m[0]); const answer = String(j.answer || '').trim().slice(0, 600); return answer ? { answer, ids: Array.isArray(j.ids) ? j.ids.map(String) : [] } : null } catch { return null }
}
