// AD STUDIO — MIA INSIDE THE STUDIO, THE MODEL HALF (Jon 12-11; plan "Mia inside the studio", phase 1).
//   look   Mia reads the rendered frames with the brand guide and the free checks, and says Pass or lists fixes
//          (each MUST or NICE, some with a one-click fix as chat ops).                                  (adx-mia)
//   chat   a person types a change under the player; the model answers with one reply line and chat ops.  (adx-chat)
// Both go through compose.ts `ask` (the app's model routing, the usage ledger, Ad Studio's monthly cap). What comes
// back is DATA: parsed, cleaned to known shapes, and applied in the browser by chat-ops applyOps, which refuses any op
// that breaks a brand rule.
import 'server-only'
import { cleanText, type Composition } from './composition'
import { ask, type Fail, type Still } from './compose'
import { houseRules } from './brief'
import { cleanLookItems, type MiaItem } from './mia-rules'
import { parseOps, pieceOutline, OPS_HELP, type ChatOp } from './chat-ops'

const MIA = `You are Mia, Stay Hospitality's marketing lead, reviewing a short video ad before it is exported. You are strict about the brand and kind to the person. You judge only what is in the frames and the outline: never invent problems.
MUST = breaks a brand rule or would embarrass us (wrong colour, an unapproved number, a price in a guest piece, words unreadable or cut off, a photograph that does not show what the words say, a crowded or broken frame).
NICE = would make it better (rhythm, a stronger line, a calmer crop).
Answer ONLY with JSON: {"verdict":"pass"|"fix","summary":"one sentence","items":[{"scene":"<scene id or empty>","severity":"must"|"nice","issue":"what is wrong, plainly","fix":"what to do","autofix":[<ops>]}]}
At most 8 items, most important first. Give "autofix" only when the ops below fix it exactly; otherwise leave it out. "pass" means no MUST items.`

export async function runMiaLook(doc: Composition, stills: Still[], checks: MiaItem[]): Promise<{ ok: true; verdict: 'pass' | 'fix'; summary: string; items: MiaItem[]; usd: number } | Fail> {
  const content: any[] = []
  for (const st of stills) {
    const sc = doc.scenes.find(s => s.id === st.scene); if (!sc) continue
    content.push({ type: 'text', text: `SCENE ${sc.id} — "${sc.name}":` })
    content.push({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: st.data } })
  }
  if (!content.length) return { ok: false, status: 400, error: 'No frames came through to look at.' }
  const found = checks.length ? checks.map(c => `- [${c.severity}] ${c.scene ? c.scene + ': ' : ''}${c.issue}`).join('\n') : '(none)'
  content.push({ type: 'text', text: `THE PIECE\n${pieceOutline(doc)}\n\nTHE FREE CHECKS ALREADY FOUND (do not repeat them):\n${found}\n\n${OPS_HELP}` })
  const a = await ask('adx-mia', { system: MIA + '\n\n' + houseRules(doc.brief.audience, doc.brief.moment), content, maxTokens: 3000, temperature: 0.2 })
  if (!a.ok) return a
  const items = cleanLookItems(doc, a.json?.items, cleanText).map(i => (i.autofix ? { ...i, autofix: parseOps(i.autofix).ops } : i))
  const verdict = items.some(i => i.severity === 'must') ? 'fix' : a.json?.verdict === 'fix' && items.length ? 'fix' : 'pass'
  return { ok: true, verdict, summary: cleanText(a.json?.summary, 240), items, usd: a.usd }
}

const CHAT = `You are Mia, Stay Hospitality's marketing lead, editing a short video ad with the person who is making it. They type what they want; you change the piece with ops and say in one short, friendly sentence what you did. If a request would break a brand rule, do the nearest allowed thing and say so. If it is unclear, ask one short question and send no ops.
Answer ONLY with JSON: {"reply":"one or two sentences","ops":[<ops>]}`

export type ChatTurn = { role: 'person' | 'mia'; text: string }

export async function runMiaChat(doc: Composition, message: string, history: ChatTurn[], library: string, music: string): Promise<{ ok: true; reply: string; ops: ChatOp[]; dropped: number; usd: number } | Fail> {
  const past = history.slice(-6).map(t => `${t.role === 'person' ? 'PERSON' : 'MIA'}: ${t.text}`).join('\n')
  const text = `THE PIECE\n${pieceOutline(doc)}\n\nPHOTOGRAPHS IN THE LIBRARY (for "photo" ops)\n${library || '(none sent)'}\n\nMUSIC TRACKS (for "music" ops)\n${music}\n\n${OPS_HELP}\n\n${past ? 'EARLIER\n' + past + '\n\n' : ''}PERSON NOW: ${message}`
  const a = await ask('adx-chat', { system: CHAT + '\n\n' + houseRules(doc.brief.audience, doc.brief.moment), content: [{ type: 'text', text }], maxTokens: 2000, temperature: 0.3 })
  if (!a.ok) return a
  const { ops, dropped } = parseOps(a.json?.ops)
  return { ok: true, reply: cleanText(a.json?.reply, 400) || (ops.length ? 'Done.' : 'Could you say that another way?'), ops, dropped, usd: a.usd }
}
