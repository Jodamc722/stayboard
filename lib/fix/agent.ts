// THE FIX AGENT (Jon, 2026-12-19: "an agent that will go in and fix it, or you can then say fix and then
// prompt what you want to fix … built into Lighthouse").
//
// Someone taps Fix on a page, points at the wrong number and says what is off. The agent works the way
// the 2-vs-20 messages case was worked by hand (PR 531): see what the page was shown (replay the page's
// own API calls with the person's session), find the code that computes it, count the same thing
// straight from the database, and say which figure is right and why they differ. Then it PROPOSES:
//   a data fix — exact rows, exact new values, applied only when an admin taps Approve on /fixes;
//   a code fix — the cause, the files and a ready prompt for Claude, who builds it as a pull request.
// It changes nothing itself. Reads are one SELECT at a time through fix_read_sql (read only, no secrets
// tables); code is read from the files shipped with this function (lib/fix/code.ts).
import 'server-only'
import { anthropicMessages } from '@/lib/anthropic-call'
import { modelPairFor } from '@/lib/ai-models'
import { scrubStoredStrings, scrubStoredText, redactSensitive, UNIT_KEEP_RE } from '@/lib/eve/redact'
import { searchCode, readCode, filesForRoute } from './code'
import { readSql, tableColumns, checkData } from './apply'
import { sqlProblem, codeProposalProblem, replayable, newId, isMirror, type Proposal } from './rules'

export type FixContext = {
  message: string
  pagePath: string | null
  pageLabel: string | null
  picked: { text?: string; label?: string; context?: string } | null
  apis: string[]
  /** Earlier rounds on this report: what the person said and what the agent answered. */
  thread: { role: 'user' | 'agent'; text: string }[]
  reporter: string | null
  today: string
}

export type Finding = {
  verdict: 'wrong' | 'not_wrong' | 'unsure'
  summary: string
  cause: string
  where: 'data' | 'code' | 'sync' | 'setup' | 'unknown'
  confidence: number
  checked: string[]
}

export type AgentRun = { ok: true; finding: Finding; proposals: Proposal[]; meta: { turns: number; ms: number; tools: string[]; model: string } } | { ok: false; error: string }

const SYSTEM = `You are the fix agent inside Lighthouse, Stay Hospitality's own operations app (Next.js on Vercel, Supabase Postgres). Stay manages short-term rentals in South Florida; the data mirrors Guesty (reservations, listings, guest messages), Breezeway (cleaning and maintenance tasks), Talkroute (calls and texts) and Slack, plus Lighthouse's own tables.

Someone on the team pressed Fix on a page and told you what looks wrong. Jon (the GM) wants every number EXACT, and wants to know WHY it was wrong, not just a patched number.

HOW TO WORK
1. See what they saw. Replay the page's API calls (replay_api) and find the field behind the number they pointed at. Find the page and route code (page_files, search_code, read_code) and read how the number is computed: which table, which filters, which time window, which time zone.
2. Count it yourself, straight from the database (sql), with the definition the page claims to use. If two places on the page show the same idea, compare both definitions.
3. Decide, with evidence: is the number wrong, right but confusing (two definitions, a stale cache, a different window), or right? Quote the counts you got.
4. Propose the fix at the root:
   - The code computes it wrong or two places count differently → propose_code_fix: name the files and lines, the exact change, and write the prompt Claude will build the pull request from (self-contained: the page, the symptom, the cause, the change, how to check it).
   - A row in Lighthouse's own tables holds a wrong value → propose_data_fix: the table, the row by its id, the new values. Check the row first with sql.
   - The value comes from Guesty/Breezeway/Talkroute (tables starting guesty_, breezeway_, talkroute_ …) → a change here is overwritten at the next sync. Say the fix belongs in that system or in the sync code; propose a data fix there only as a stop-gap and say so.
   - Nothing is wrong → say so plainly and explain what the number means.
5. Call finish once, at the end.

RULES
- Never guess. If you could not confirm something, say what you could not check.
- You change nothing. Every proposal waits for an admin's Approve; code is built by Claude as a pull request.
- If the person asks for a specific change (for example "set the clean fee on Elser 1615 to $150"), check it is right and propose exactly that.
- Keep queries small: filter by date and unit, aggregate in SQL, never select whole tables. Times on screens are America/New_York.
- Never write out door codes, lock codes or passwords, even if a row contains one.
- Write the summary for Jon: plain words, two to four sentences, the answer first, the numbers you found, no jargon, no code names unless needed.`

const tools = [
  { name: 'page_files', description: 'The source file(s) behind a page path (/ops-today) or an API path (/api/ops-today?x=1).', input_schema: { type: 'object', properties: { route: { type: 'string' } }, required: ['route'] } },
  { name: 'search_code', description: 'Search Lighthouse source (app/, lib/, components/, supabase/migrations/) with a JavaScript regex, case-insensitive. Returns file, line, text. Narrow with `under` (e.g. "lib/eve").', input_schema: { type: 'object', properties: { pattern: { type: 'string' }, under: { type: 'string' } }, required: ['pattern'] } },
  { name: 'read_code', description: 'Read lines of a source file (numbered). Up to 400 lines per call.', input_schema: { type: 'object', properties: { file: { type: 'string' }, from: { type: 'number' }, to: { type: 'number' } }, required: ['file'] } },
  { name: 'replay_api', description: 'GET one of Lighthouse\'s own API paths as the person who reported it, to see exactly what the page was given. Prefer the paths the page actually called (listed in the report).', input_schema: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] } },
  { name: 'sql', description: 'Run ONE read-only SELECT (or WITH … SELECT) on the Lighthouse database. At most 200 rows come back. Secrets tables are off limits. Say in `why` what you are checking.', input_schema: { type: 'object', properties: { query: { type: 'string' }, why: { type: 'string' } }, required: ['query'] } },
  { name: 'table_columns', description: 'Columns, types and primary key of a public table.', input_schema: { type: 'object', properties: { table: { type: 'string' } }, required: ['table'] } },
  { name: 'propose_data_fix', description: 'Propose changing stored values. Pick the rows by equality (the row id is best) and give the new values. It is checked against the live table now and applied only when an admin approves it.', input_schema: { type: 'object', properties: {
    title: { type: 'string', description: 'Short, e.g. "Set Elser 1615 cleaning fee to $150"' },
    why: { type: 'string', description: 'One or two sentences: what is wrong in the row and how you know.' },
    table: { type: 'string' }, match: { type: 'object', description: '{column: value} picking the rows' }, set: { type: 'object', description: '{column: new value}' },
  }, required: ['title', 'why', 'table', 'match', 'set'] } },
  { name: 'propose_code_fix', description: 'Propose a change to Lighthouse\'s code. Claude builds it as a pull request once an admin approves.', input_schema: { type: 'object', properties: {
    title: { type: 'string' }, why: { type: 'string', description: 'The cause, in plain words.' },
    files: { type: 'array', items: { type: 'string' } },
    change: { type: 'string', description: 'Exactly what changes, file by file.' },
    prompt: { type: 'string', description: 'The whole instruction for Claude: page, symptom, cause with file:line, the change, how to verify. Self-contained.' },
  }, required: ['title', 'why', 'change', 'prompt'] } },
  { name: 'finish', description: 'Your answer. Call once, last.', input_schema: { type: 'object', properties: {
    verdict: { type: 'string', enum: ['wrong', 'not_wrong', 'unsure'] },
    summary: { type: 'string', description: 'For Jon: 2-4 plain sentences, answer first, with the numbers you found.' },
    cause: { type: 'string', description: 'Why, specifically (definition, filter, window, cache, sync, a bad row…).' },
    where: { type: 'string', enum: ['data', 'code', 'sync', 'setup', 'unknown'] },
    confidence: { type: 'number', description: '0 to 1' },
    checked: { type: 'array', items: { type: 'string' }, description: 'What you looked at, one short line each.' },
  }, required: ['verdict', 'summary', 'cause', 'where', 'confidence'] } },
]

/** Door codes out of anything the agent reads (code fields by id, then a lock word beside digits); unit names kept. */
const safe = (v: any) => scrubStoredStrings(redactSensitive(v), { room: true, keep: UNIT_KEEP_RE })
const clip = (v: any, n: number) => { const s = typeof v === 'string' ? v : JSON.stringify(v); return s.length > n ? s.slice(0, n) + `\n…[cut: ${s.length - n} more characters; narrow the query]` : s }

export async function runFixAgent(ctx: FixContext, io: { origin: string; cookie: string }): Promise<AgentRun> {
  const key = process.env.ANTHROPIC_API_KEY
  if (!key) return { ok: false, error: 'AI is not configured (ANTHROPIC_API_KEY).' }
  const { model, fallback } = await modelPairFor('fix-agent')
  const started = Date.now()
  const WALL = 230_000
  const MAX_TURNS = 22
  const proposals: Proposal[] = []
  const used: string[] = []
  const st: { finding: Finding | null } = { finding: null }

  const pagesFiles = ctx.pagePath ? await filesForRoute(ctx.pagePath).catch(() => []) : []
  const report = [
    `Today (ET): ${ctx.today}. Reported by: ${ctx.reporter || 'someone on the team'}.`,
    `Page: ${ctx.pageLabel || '?'} (${ctx.pagePath || 'unknown path'})${pagesFiles.length ? ' → ' + pagesFiles.join(', ') : ''}`,
    ctx.picked && (ctx.picked.text || ctx.picked.label) ? `They pointed at: "${clip(ctx.picked.text || '', 200)}"${ctx.picked.label ? ` (label nearby: "${clip(ctx.picked.label, 160)}")` : ''}${ctx.picked.context ? `\nAround it on the page: "${clip(ctx.picked.context, 600)}"` : ''}` : 'They did not point at a specific number.',
    ctx.apis.length ? `API calls the page made:\n${ctx.apis.map(a => '- ' + a).join('\n')}` : 'No API calls were captured from the page.',
    ctx.thread.length ? `Earlier on this report:\n${ctx.thread.map(t => (t.role === 'user' ? 'THEM: ' : 'YOU: ') + clip(t.text, 1200)).join('\n')}` : '',
    `What they say now: ${ctx.message}`,
  ].filter(Boolean).join('\n\n')

  const messages: any[] = [{ role: 'user', content: report }]

  const run = async (name: string, input: any): Promise<any> => {
    switch (name) {
      case 'page_files': return { files: await filesForRoute(String(input.route || '')) }
      case 'search_code': return await searchCode(String(input.pattern || ''), { under: input.under })
      case 'read_code': return await readCode(String(input.file || ''), input.from, input.to)
      case 'replay_api': {
        const p = String(input.path || '')
        if (!replayable(p)) return { error: 'Only GET paths under /api/ that do not refresh, send or run anything.' }
        const ac = new AbortController(); const t = setTimeout(() => ac.abort(), 25_000)
        try {
          const r = await fetch(io.origin + p, { headers: { cookie: io.cookie, accept: 'application/json' }, signal: ac.signal, cache: 'no-store' })
          const txt = await r.text()
          let body: any = txt
          try { body = JSON.parse(txt) } catch { /* not JSON */ }
          return { status: r.status, body: safe(body) }
        } catch (e: any) { return { error: 'Could not load it: ' + String(e?.message || e).slice(0, 200) } } finally { clearTimeout(t) }
      }
      case 'sql': {
        const bad = sqlProblem(input.query)
        if (bad) return { error: bad }
        const r = await readSql(String(input.query))
        if ('error' in r) return r
        return { n: r.rows.length, rows: safe(r.rows), capped: r.rows.length >= 200 }
      }
      case 'table_columns': {
        const t = String(input.table || '')
        if (!/^[a-z_][a-z0-9_]{0,62}$/.test(t)) return { error: 'Table name only, no schema.' }
        return await tableColumns(t)
      }
      case 'propose_data_fix': {
        const p = { table: String(input.table || ''), match: input.match || {}, set: input.set || {} }
        const chk = await checkData(p as any)
        if (!chk.ok) return { refused: chk.error }
        if (proposals.length >= 6) return { refused: 'Six proposals is the most for one report; combine or prioritise.' }
        proposals.push({ id: newId(), kind: 'data', title: String(input.title || '').slice(0, 160), why: String(input.why || '').slice(0, 1200), table: p.table, match: p.match, set: p.set, preview: safe(chk.rows.slice(0, 5)), mirror: chk.mirror, rows: chk.rows.length, state: 'proposed' })
        return { ok: true, rows: chk.rows.length, mirror: chk.mirror ? 'This table is a sync copy: the next sync may overwrite the change. Say so in your summary.' : undefined }
      }
      case 'propose_code_fix': {
        const bad = codeProposalProblem(input)
        if (bad) return { refused: bad }
        if (proposals.length >= 6) return { refused: 'Six proposals is the most for one report.' }
        proposals.push({ id: newId(), kind: 'code', title: String(input.title).slice(0, 160), why: String(input.why || '').slice(0, 1500), files: (Array.isArray(input.files) ? input.files : []).map(String).slice(0, 12), change: String(input.change).slice(0, 4000), prompt: String(input.prompt).slice(0, 8000), state: 'proposed' })
        return { ok: true }
      }
      case 'finish': {
        st.finding = {
          verdict: ['wrong', 'not_wrong', 'unsure'].includes(input.verdict) ? input.verdict : 'unsure',
          summary: scrubStoredText(String(input.summary || '')).slice(0, 2000),
          cause: scrubStoredText(String(input.cause || '')).slice(0, 2000),
          where: ['data', 'code', 'sync', 'setup', 'unknown'].includes(input.where) ? input.where : 'unknown',
          confidence: Math.max(0, Math.min(1, Number(input.confidence) || 0)),
          checked: (Array.isArray(input.checked) ? input.checked : []).map((x: any) => String(x).slice(0, 200)).slice(0, 12),
        }
        return { ok: true }
      }
    }
    return { error: 'Unknown tool' }
  }

  let turns = 0
  let usedModel = model
  while (turns < MAX_TURNS && !st.finding) {
    turns++
    const late = Date.now() - started > WALL
    const r = await anthropicMessages(key, {
      model, max_tokens: 4000, system: SYSTEM, tools,
      tool_choice: late || turns === MAX_TURNS ? { type: 'tool', name: 'finish' } : { type: 'auto' },
      messages,
    }, fallback, 'fix-agent')
    if (!r.ok) return { ok: false, error: 'The model call failed: ' + String(r.data?.error?.message || r.status).slice(0, 300) }
    usedModel = r.model
    const content = Array.isArray(r.data?.content) ? r.data.content : []
    messages.push({ role: 'assistant', content })
    const calls = content.filter((c: any) => c.type === 'tool_use')
    if (!calls.length) {
      messages.push({ role: 'user', content: 'Finish by calling the finish tool.' })
      continue
    }
    const results: any[] = []
    for (const c of calls) {
      used.push(c.name)
      let out: any
      try { out = await run(c.name, c.input || {}) } catch (e: any) { out = { error: String(e?.message || e).slice(0, 300) } }
      results.push({ type: 'tool_result', tool_use_id: c.id, content: clip(out, 14000) })
    }
    messages.push({ role: 'user', content: results })
  }
  const finding = st.finding
  if (!finding) return { ok: false, error: 'The agent ran out of steps before it finished.' }
  // A proposal on a sync copy says so on the card, whatever the agent wrote.
  for (const p of proposals) if (p.kind === 'data') p.mirror = isMirror(p.table)
  return { ok: true, finding, proposals, meta: { turns, ms: Date.now() - started, tools: used, model: usedModel } }
}
