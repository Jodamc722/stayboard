// ONE PLACE TO CALL THE MESSAGES API WITH A MODEL FALLBACK (2026-09-09).
//
// The cost pass moved the wording utilities from Opus to Sonnet 5 by alias. An alias the account
// cannot see comes back 404 (or 400 "model: …"), and a Polish button that fails is a worse outcome
// than a Polish button that costs 2.5x. So: try the model asked for; if the API says it does not
// know it, try the fallback once, and say which one answered.
import 'server-only'
import { aiFetch } from '@/lib/ai-usage'
export { textOf } from './anthropic-text'

export type AnthropicCall = { ok: boolean; status: number; data: any; model: string }

/** `task` is the AI_TASKS key the call is billed to in the usage ledger (lib/ai-usage). */
/** Models that answered a forced tool_choice with a 400 in this server instance. */
const NO_FORCED_TOOL = new Set<string>()

export async function anthropicMessages(key: string, body: Record<string, any>, fallbackModel = 'claude-sonnet-5', task = 'unknown'): Promise<AnthropicCall> {
  const post = async (model: string, b: Record<string, any>) => {
    const send = () => aiFetch(task, {
      method: 'POST',
      headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({ ...b, model }),
    })
    // A DROPPED CONNECTION IS NOT AN ANSWER (2026-12-07). The Monday expectations run died on "fetch
    // failed" two weeks running: the request never reached the API, so nothing was spent and nothing
    // was wrong with the ask. A thrown network error is tried once more after a short wait; an answer
    // from the API, good or bad, is never retried here.
    let r: Response
    try { r = await send() } catch { await new Promise(res => setTimeout(res, 2000)); r = await send() }
    const data: any = await r.json().catch(() => ({}))
    return { ok: r.ok, status: r.status, data, model }
  }
  // A MODEL THAT WILL NOT TAKE A FORCED TOOL CALL (2026-11-30). The weekly operator review and the Monday
  // quality audit had not run since Nov 2: the current top-tier ids answer a forced tool_choice with a 400
  // ("tool_choice ... not supported for this model"), and because that message contains the word "model"
  // it was read as an unknown model and retried on a fallback that refuses it the same way. The same call
  // is now retried once on the same model with the tool offered and the instruction to use it; every
  // caller already reads the tool call first and the text second.
  // REMEMBERED (Tess 12-12): eve-investigate-auto logged half its calls as failed, every one a 400 refusal followed
  // by a good auto retry. A model that refused a forced tool once is sent the auto form straight away for the life
  // of this server instance, so the refusal costs one call per cold start, not one per ask.
  const forced = body.tool_choice && body.tool_choice.type === 'tool' && body.tool_choice.name
  const autoForm = () => { const ask = `\n\nDeliver your whole answer by calling the ${body.tool_choice.name} tool exactly once. Do not answer in prose.`; return { ...body, tool_choice: { type: 'auto' }, system: typeof body.system === 'string' ? body.system + ask : body.system } }
  const call = async (model: string) => {
    if (forced && NO_FORCED_TOOL.has(model)) return post(model, autoForm())
    const r = await post(model, body)
    if (!r.ok && r.status === 400 && forced && /tool_choice|tool choice/i.test(String(r.data?.error?.message || ''))) {
      NO_FORCED_TOOL.add(model)
      return post(model, autoForm())
    }
    return r
  }
  const first = await call(String(body.model))
  const unknownModel = first.status === 404 || (first.status === 400 && /model/i.test(String(first.data?.error?.message || '')) && !/tool_choice|tool choice/i.test(String(first.data?.error?.message || '')))
  if (!first.ok && unknownModel && fallbackModel && fallbackModel !== body.model) return call(fallbackModel)
  return first
}
