// WALK REPORTS for the team (lib/walk-reports). GET: the latest reports of a program (?program=<id>,
// ?limit=), or its list of open items as the owners see it (?issues=<id>). POST { op }:
//   look    { taskId, write? } the walk as Breezeway has it now and the letter it would make; nothing is
//                             filed, drafted or sent (write asks the writer for the plain words)
//   issue-save  { programId, issue }  add an item to the list, or change one (words, status line,
//                             Breezeway task, done, hidden)
//   issue-raise { programId, id }     raise the maintenance task for an item that has none
//   fixed   { code, fixed? }  what the walker said was fixed on that walk: read it, or reword it
//   letter-save  { code, doc, draft? } save the letter as typed on the editor page; draft also writes it into Gmail Drafts
//   letter-reset { code }     forget what was typed and draft the letter again from the walk
//   redraft { code }          write the letter again, into the same waiting draft
//   rewrite { code, noFix? }  put the walk into plain words again, then redraft
//   file    { taskId }        build (or rebuild with force) the report for a finished Breezeway task;
//                             asIs files a walk nobody finished, noFix raises no maintenance tasks
//   resend  { code, to? }     send a filed report again — to its owners, or to the addresses given
//   weekly  { program?, dry? } the Monday roll-up now, for one program or all
// Reading needs Upkeep view; anything that sends or files needs Upkeep edit.
import { NextRequest, NextResponse } from 'next/server'
import { requireLevel } from '@/lib/access'
import { retrieveBreezewayTask, breezewayConfigured } from '@/lib/breezeway'
import { listReports, getReport, walkReportForTask, resendReport, sendWeeklyDigests, sampleReportForTask, lookAtWalk, redraftReport, rewriteReport, saveProgramIssue, raiseTaskForIssue, saveReportFixed, letterView, saveLetter, resetLetter } from '@/lib/walk-reports'
import { issuesView } from '@/lib/walk-issues'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

const str = (v: any) => (typeof v === 'string' ? v : v == null ? '' : String(v))

export async function GET(req: NextRequest) {
  const gate = await requireLevel('upkeep', 'view')
  if (!gate.ok) return gate.res
  const sp = req.nextUrl.searchParams
  // The letter of one report, as the editor page opens it (/upkeep/letter/<code>).
  const letterOf = str(sp.get('letter')).trim()
  if (letterOf) { const v = await letterView(letterOf); return NextResponse.json(v, { status: v.ok ? 200 : 404 }) }
  const issuesOf = str(sp.get('issues')).trim()
  if (issuesOf) {
    const v = await issuesView(issuesOf)
    return NextResponse.json({ ok: true, link: v.link, open: v.view.open, done: v.view.done, hidden: v.list.items.filter(i => i.state === 'hidden').length })
  }
  const rows = await listReports({ programId: str(sp.get('program')) || undefined, since: str(sp.get('since')) || undefined, limit: Number(sp.get('limit')) || 30 })
  return NextResponse.json({ ok: true, reports: rows })
}

export async function POST(req: NextRequest) {
  const gate = await requireLevel('upkeep', 'edit')
  if (!gate.ok) return gate.res
  const body = await req.json().catch(() => ({} as any))
  const op = str(body?.op)
  if (op === 'look') {
    const r = await lookAtWalk(str(body?.taskId), { write: body?.write === true })
    return NextResponse.json(r, { status: r.ok ? 200 : 400 })
  }
  if (op === 'issue-save') {
    const r = await saveProgramIssue(str(body?.programId), body?.issue, str(gate.access.email) || 'upkeep')
    return NextResponse.json(r, { status: r.ok ? 200 : 400 })
  }
  if (op === 'issue-raise') {
    const r = await raiseTaskForIssue(str(body?.programId), str(body?.id), str(gate.access.email) || 'upkeep')
    return NextResponse.json(r, { status: r.ok ? 200 : 400 })
  }
  // What the walker said was fixed on one walk: read it (no `fixed`), or reword it.
  if (op === 'fixed') {
    if (body?.fixed === undefined) { const r = await getReport(str(body?.code)); return NextResponse.json({ ok: !!r, fixed: r?.plain?.fixed || [] }, { status: r ? 200 : 404 }) }
    const r = await saveReportFixed(str(body?.code), body.fixed)
    return NextResponse.json(r, { status: r.ok ? 200 : 400 })
  }
  if (op === 'letter-save') {
    const r = await saveLetter(str(body?.code), body?.doc, str(gate.access.email) || 'upkeep', { draft: body?.draft === true })
    return NextResponse.json(r, { status: r.ok ? 200 : 400 })
  }
  if (op === 'letter-reset') {
    const r = await resetLetter(str(body?.code))
    return NextResponse.json(r, { status: r.ok ? 200 : 400 })
  }
  if (op === 'redraft') {
    const r = await redraftReport(str(body?.code))
    return NextResponse.json(r, { status: r.ok ? 200 : 400 })
  }
  if (op === 'rewrite') {
    const r = await rewriteReport(str(body?.code), { noFix: body?.noFix === true })
    return NextResponse.json(r, { status: r.ok ? 200 : 400 })
  }
  if (op === 'file') {
    const id = str(body?.taskId).trim()
    if (!/^\d+$/.test(id)) return NextResponse.json({ error: 'taskId must be a Breezeway task id' }, { status: 400 })
    if (!breezewayConfigured()) return NextResponse.json({ error: 'Breezeway not configured' }, { status: 503 })
    const cur = await retrieveBreezewayTask(id)
    const task = cur.ok ? (cur.data && (cur.data.task || cur.data)) : null
    if (!task || task.id == null) return NextResponse.json({ error: 'Breezeway did not return task ' + id + ' (' + cur.status + ')' }, { status: 404 })
    const r = await walkReportForTask(task, { force: body?.force === true, asIs: body?.asIs === true, noFix: body?.noFix === true })
    return NextResponse.json(r, { status: r.ok ? 200 : 400 })
  }
  // A sample of the owner email from a real task, to the signed-in person (or the addresses given).
  if (op === 'preview') {
    const to = (Array.isArray(body?.to) ? body.to : []).map((x: any) => str(x).trim()).filter(Boolean)
    const r = await sampleReportForTask(str(body?.taskId), to.length ? to : [str(gate.access.email)])
    return NextResponse.json(r, { status: r.ok ? 200 : 400 })
  }
  if (op === 'resend') {
    const to = (Array.isArray(body?.to) ? body.to : []).map((x: any) => str(x).trim()).filter(Boolean)
    const r = await resendReport(str(body?.code), to.length ? to : undefined)
    return NextResponse.json(r, { status: r.ok ? 200 : 400 })
  }
  if (op === 'weekly') {
    const r = await sendWeeklyDigests({ force: true, dryRun: body?.dry === true, onlyProgram: str(body?.program) || undefined })
    return NextResponse.json(r, { status: r.ok ? 200 : 400 })
  }
  return NextResponse.json({ error: 'unknown op' }, { status: 400 })
}
