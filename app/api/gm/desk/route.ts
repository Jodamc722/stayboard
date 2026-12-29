// /api/gm/desk — the GM desk (lib/gm-desk.ts). JON ONLY: requireAdmin('owner') is the owner's own login (session
// cookie). No admin, no read-everything person and no API key reads it.
//   GET                         the open items, the desk's state
//   GET ?id=<uuid>              one item and its versions
//   GET ?id=<uuid>&thread=1     "the email it answers": read from Gmail now, masked, not stored
//   POST {action:'patch', id, patch, expect?}  Jon's own edit (any field, including approve, pile and amount); expect =
//                                        the updated_at it was made on, refused if the item moved (two devices)
//   POST {action:'ask', id, text}        "change it to ...": the model edits under the model's rules
//   POST {action:'new', text}           New ask: Jon's words become a draft item (nothing happens until his Yes)
//   POST {action:'undo', version}        put a change back
//   GET ?view=completed&q=      the Completed log (the desk's own, agent jobs that ran live, board tasks done)
//   POST {action:'chat', text}           the chat box: saved first as a reminder, then made a reminder, tracker or draft
//   POST {action:'chase', id}            a tracker's "Draft follow-up": one draft per person (sending stays off)
//   POST {action:'sort', days?}          read received mail now (read-only Gmail; inbox and archived) and sort what changed
//                                        (then urgent items not looked up yet are looked up, read-only)
//   POST {action:'chat', text, openId?}  openId = the item Jon has open, so "send a note about this" knows what this is
//   POST {action:'slack_send', id}       Jon's press on a Slack note: queues ONE agent_ops slack_post from the Eve bot
//   POST {action:'slack_delete', id}     the bot's own post of that note, deleted through agent_ops slack_delete
//   POST {action:'slack_es', id}         the Spanish half again, from the English as Jon edited it
//   POST {action:'look', id}             look it up now (read-only)
// Nothing here sends, archives or labels mail. The one post is a Slack note, and only on Jon's Send to Slack.
import { NextRequest, NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/access'
import { logAdmin } from '@/lib/activity'
import { askEdit, chatAsk, chaseTracker, completedList, newAsk, threadFor, deskState, itemById, listDesk, patchItem, sortMail, undoVersion, versionsFor, slackSend, slackDelete, slackSpanish, slackRefresh, lookNow, DeskNotReady } from '@/lib/gm-desk'
import { lookUrgent } from '@/lib/gm-desk-lookup'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const fail = (e: any) => e instanceof DeskNotReady
  ? NextResponse.json({ ok: false, notReady: true, error: e.message }, { status: 503 })
  : NextResponse.json({ ok: false, error: 'The desk could not be read just now.' }, { status: 500 })

export async function GET(req: NextRequest) {
  const g = await requireAdmin('owner')
  if (!g.ok) return g.res
  try {
    if (req.nextUrl.searchParams.get('view') === 'completed') {
      return NextResponse.json({ ok: true, lines: await completedList(req.nextUrl.searchParams.get('q') || '') })
    }
    const id = req.nextUrl.searchParams.get('id')
    if (id) {
      if (!UUID.test(id)) return NextResponse.json({ ok: false, error: 'Bad id.' }, { status: 400 })
      if (req.nextUrl.searchParams.get('thread') === '1') {
        const t = await threadFor(id)
        return t.ok ? NextResponse.json({ ok: true, mails: t.mails }) : NextResponse.json({ ok: false, error: t.why }, { status: 409 })
      }
      const got = await itemById(id)
      if (!got) return NextResponse.json({ ok: false, error: 'That item is gone.' }, { status: 404 })
      const item = await slackRefresh(got).catch(() => got)
      return NextResponse.json({ ok: true, item, versions: await versionsFor(id) })
    }
    const [items, state] = await Promise.all([listDesk({ done: req.nextUrl.searchParams.get('done') === '1' }), deskState()])
    return NextResponse.json({ ok: true, items, state })
  } catch (e) { return fail(e) }
}

export async function POST(req: NextRequest) {
  const g = await requireAdmin('owner')
  if (!g.ok) return g.res
  const who = g.access.email || 'owner'
  let b: any
  try { b = await req.json() } catch { return NextResponse.json({ ok: false, error: 'Bad request.' }, { status: 400 }) }
  try {
    const act = String(b?.action || '')
    if (act === 'sort') {
      const days = Number(b?.days) > 0 ? Number(b.days) : undefined
      const r: any = await sortMail({ by: who, days })
      if (r.ok) r.lookedUp = (await lookUrgent().catch(() => ({ looked: 0 }))).looked
      await logAdmin({ email: who, area: 'gm-desk', action: 'sort', detail: r.ok ? { looked: r.looked, made: r.made, updated: r.updated, failed: r.failed, rechecked: r.rechecked, left: r.left, days: days || null } : { why: r.why } }).catch(() => {})
      return NextResponse.json(r, { status: r.ok ? 200 : 409 })
    }
    if (act === 'preview') {
      // Sorts up to 10 named rows again and returns the drafts it would write. Saves nothing to the desk.
      const ids = (Array.isArray(b?.ids) ? b.ids : []).map((x: unknown) => String(x)).filter((x: string) => /^[0-9a-f-]{36}$/i.test(x)).slice(0, 10)
      if (!ids.length) return NextResponse.json({ ok: false, error: 'Name up to 10 desk rows.' }, { status: 400 })
      const r = await sortMail({ by: who, preview: ids })
      await logAdmin({ email: who, area: 'gm-desk', action: 'preview', detail: r.ok ? { asked: ids.length, shown: r.preview.length, drafted: r.drafted, held: r.held } : { why: r.why } }).catch(() => {})
      return NextResponse.json(r, { status: r.ok ? 200 : 409 })
    }
    if (act === 'new') {
      const r = await newAsk(String(b?.text || ''), 'Jon')
      return r.ok ? NextResponse.json({ ok: true, item: r.item }) : NextResponse.json({ ok: false, error: r.why }, { status: 409 })
    }
    if (act === 'chat') {
      const openId = UUID.test(String(b?.openId || '')) ? String(b.openId) : undefined
      const r = await chatAsk(String(b?.text || ''), 'Jon', openId)
      return r.ok ? NextResponse.json({ ok: true, item: r.item, line: r.line }) : NextResponse.json({ ok: false, error: r.why }, { status: 409 })
    }
    if (act === 'undo') {
      const v = Number(b?.version)
      if (!Number.isInteger(v) || v <= 0) return NextResponse.json({ ok: false, error: 'Bad change id.' }, { status: 400 })
      const r = await undoVersion(v, 'Jon')
      return r.ok ? NextResponse.json({ ok: true, item: r.item }) : NextResponse.json({ ok: false, error: r.why }, { status: 409 })
    }
    const id = String(b?.id || '')
    if (!UUID.test(id)) return NextResponse.json({ ok: false, error: 'Bad id.' }, { status: 400 })
    if (act === 'patch') {
      if (!b?.patch || typeof b.patch !== 'object' || Array.isArray(b.patch)) return NextResponse.json({ ok: false, error: 'Nothing to change.' }, { status: 400 })
      const r = await patchItem(id, b.patch, 'jon', 'Jon', typeof b?.expect === 'string' ? b.expect : undefined)
      return r.ok ? NextResponse.json({ ok: true, item: r.item }) : NextResponse.json({ ok: false, error: r.why, item: (r as any).item }, { status: 409 })
    }
    if (act === 'chase') {
      const r = await chaseTracker(id, 'Jon')
      return r.ok ? NextResponse.json({ ok: true, item: r.item, drafts: r.drafts }) : NextResponse.json({ ok: false, error: r.why, item: r.item }, { status: 409 })
    }
    if (act === 'slack_send' || act === 'slack_delete' || act === 'slack_es') {
      const r = act === 'slack_send' ? await slackSend(id, 'Jon') : act === 'slack_delete' ? await slackDelete(id, 'Jon') : await slackSpanish(id, 'Jon')
      await logAdmin({ email: who, area: 'gm-desk', action: act, detail: { id, ok: r.ok } }).catch(() => {})
      return r.ok ? NextResponse.json({ ok: true, item: r.item }) : NextResponse.json({ ok: false, error: r.why, item: (r as any).item }, { status: 409 })
    }
    if (act === 'look') {
      const r = await lookNow(id)
      return r.ok ? NextResponse.json({ ok: true, item: r.item }) : NextResponse.json({ ok: false, error: r.why }, { status: 409 })
    }
    if (act === 'ask') {
      const r = await askEdit(id, String(b?.text || ''), 'Jon')
      return r.ok ? NextResponse.json({ ok: true, item: r.item }) : NextResponse.json({ ok: false, error: r.why }, { status: 409 })
    }
    return NextResponse.json({ ok: false, error: 'Unknown action.' }, { status: 400 })
  } catch (e) { return fail(e) }
}
