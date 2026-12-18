// The one model call behind lib/brief-free-text-rules (Bree 2026-12-18: the Spanish Field Run's free text).
// One Haiku call per Spanish brief; no key, over budget, an error or a bad reply → the English stays.
import { anthropicMessages, textOf } from '@/lib/anthropic-call'
import { modelPairFor } from '@/lib/ai-models'
import { parseTranslations, sameShape, TRANSLATE_SYSTEM } from '@/lib/brief-free-text-rules'

const TASK = 'brief-translate'

export async function translateFreeText(list: string[]): Promise<(string | null)[] | null> {
  if (!list.length) return null
  const key = process.env.ANTHROPIC_API_KEY
  if (!key) return null
  try {
    const { budgetBlock } = await import('@/lib/ai-budget')
    if (await budgetBlock(TASK)) return null
  } catch { /* budget unreadable: carry on, the call is small */ }
  try {
    const items = list.slice(0, 80)
    const { model, fallback } = await modelPairFor(TASK)
    const r = await anthropicMessages(key, { model, max_tokens: 4000, system: TRANSLATE_SYSTEM, messages: [{ role: 'user', content: JSON.stringify(items) }] }, fallback, TASK)
    if (!r.ok) return null
    const out = parseTranslations(textOf(r.data), items.length)
    if (!out) return null
    return list.map((s, i) => (i < out.length && out[i] && sameShape(s, out[i]) ? out[i] : null))
  } catch { return null }
}
