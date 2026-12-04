// LEARNING FROM WORKED EXAMPLES — the loader. How the team answered the same question at the same
// building, for one guest draft (lib/eve/similar-rules.ts says why and picks them).
import 'server-only'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { plainText } from '@/lib/message-text'
import { rollupBuilding } from '@/lib/optimize-score'
import { canonBuilding } from './memory'
import { scrubStoredText } from './redact'
import { casesIn, type PMsg, type PracticeCase } from './practice-rules'
import { rankSimilar, examplesBlock, type Example } from './similar-rules'

const str = (v: any) => (v == null ? '' : String(v))
const DAYS = 120, CONVS = 240, TTL = 15 * 60_000
const cache = new Map<string, { at: number; cases: PracticeCase[] }>()
let listingCache: { at: number; byId: Record<string, string> } | null = null

async function buildingOf(listingId: string): Promise<{ name: string; ids: string[] } | null> {
  if (!listingCache || Date.now() - listingCache.at > TTL) {
    const { data } = await supabaseAdmin().from('guesty_listings').select('id,nickname,title,building').order('id').limit(1000)
    const byId: Record<string, string> = {}
    for (const l of ((data as any[]) || [])) { const n = rollupBuilding(l.building, str(l.nickname || l.title)); if (n && n !== 'Unassigned') byId[str(l.id)] = canonBuilding(n) || n }
    listingCache = { at: Date.now(), byId }
  }
  const name = listingCache.byId[listingId]
  if (!name) return null
  return { name, ids: Object.keys(listingCache.byId).filter(id => listingCache!.byId[id] === name) }
}

async function casesAt(b: { name: string; ids: string[] }): Promise<PracticeCase[]> {
  const hit = cache.get(b.name)
  if (hit && Date.now() - hit.at < TTL) return hit.cases
  const db = supabaseAdmin()
  const since = new Date(Date.now() - DAYS * 86400_000).toISOString()
  const { data: cs } = await db.from('guesty_conversations').select('id').in('listing_id', b.ids.slice(0, 200)).gte('last_message_at', since).order('last_message_at', { ascending: false }).limit(CONVS)
  const ids = ((cs as any[]) || []).map(c => str(c.id))
  let all: PracticeCase[] = []
  for (let i = 0; i < ids.length; i += 40) {
    const { data } = await db.from('guesty_messages').select('id,conversation_id,sender,sender_name,module,is_automated,body,sent_at').in('conversation_id', ids.slice(i, i + 40)).gte('sent_at', since).order('sent_at', { ascending: true }).limit(3000)
    const byConv = new Map<string, PMsg[]>()
    for (const m of ((data as any[]) || [])) { const k = str(m.conversation_id); const a = byConv.get(k) || []; a.push(m as PMsg); byConv.set(k, a) }
    byConv.forEach(msgs => { all = all.concat(casesIn(msgs, plainText)) })
  }
  cache.set(b.name, { at: Date.now(), cases: all })
  return all
}

/** Never throws: a draft without examples is the draft she wrote before. */
export async function similarRepliesFor(a: { listingId: string; guestMsg: string; conversationId: string; before?: string }): Promise<{ block: string; n: number }> {
  try {
    if (!a.listingId || str(a.guestMsg).trim().length < 8) return { block: '', n: 0 }
    const b = await buildingOf(a.listingId)
    if (!b) return { block: '', n: 0 }
    const ex: Example[] = rankSimilar(await casesAt(b), a.guestMsg, { n: 3, before: a.before, excludeConv: a.conversationId })
      // A reply the scrubber changes held a code or a password: it is left out, not shown masked.
      .filter(e => scrubStoredText(e.reply) === e.reply)
    return { block: examplesBlock(ex, b.name), n: ex.length }
  } catch { return { block: '', n: 0 } }
}
