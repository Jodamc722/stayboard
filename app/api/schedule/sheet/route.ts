// THE HOUSEKEEPING DAY SHEET, AS A PICTURE (Jon, 2026-09-14).
//
//   GET  — hands back the JPEG. This is the Download button on the Turnover Schedule.
//   POST — renders the same JPEG and posts it into a Slack channel. This is the Post button.
//
// ONE RENDERER FOR BOTH (lib/schedule-sheet), so what the team sees in Slack and what you
// downloaded to check it are the same picture. Two code paths would drift, and the one that
// drifted would be the one nobody looks at before it reaches forty cleaners.
import { NextRequest, NextResponse } from 'next/server'
import { requireLevel } from '@/lib/access'
import { buildScheduleSheet } from '@/lib/schedule-sheet'
import { uploadFileToChannel } from '@/lib/slack'
import { getSlackRules, channelFor } from '@/lib/slack-rules'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const todayET = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())

function params(req: NextRequest) {
  const sp = req.nextUrl.searchParams
  const d = String(sp.get('date') || '')
  return { date: DATE_RE.test(d) ? d : todayET(), market: String(sp.get('market') || 'all').toLowerCase() }
}

export async function GET(req: NextRequest) {
  // Viewing the sheet is viewing the schedule — same gate, no lower.
  const gate = await requireLevel('schedule', 'view')
  if (!gate.ok) return gate.res
  const { date, market } = params(req)
  try {
    const sheet = await buildScheduleSheet({ date, market })
    return new NextResponse(new Uint8Array(sheet.jpeg), {
      headers: {
        'Content-Type': 'image/jpeg',
        // `inline` so clicking it previews in a tab; the button sets download= itself when it
        // wants a file on disk. Never cached: the schedule changes all morning.
        'Content-Disposition': 'inline; filename="' + sheet.filename + '"',
        'Cache-Control': 'no-store',
        'x-sheet-cleans': String(sheet.counts.cleans),
      },
    })
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: String(e?.message || e).slice(0, 200) }, { status: 500 })
  }
}

const BY_MARKET = ['miami', 'broward', 'north']
// Slack's word for a missing permission, in words the person pressing the button can act on.
function plainError(e: string): string {
  if (e === 'missing_scope') return 'Slack is missing the file-upload permission. Reconnect Slack in Users & admin → Integrations'
  if (e === 'not_in_channel' || e === 'channel_not_found') return 'the Slack bot is not in that channel. Invite it there'
  return e
}
function commentOf(sheet: { title: string; counts: any }): string {
  const c = sheet.counts || {}
  return sheet.title + ' — ' + c.cleans + ' ' + (c.cleans === 1 ? 'clean' : 'cleans')
    + (c.cleaners ? ' across ' + c.cleaners + ' ' + (c.cleaners === 1 ? 'cleaner' : 'cleaners') : '')
    + (c.sameDay ? ' · ' + c.sameDay + ' same-day ' + (c.sameDay === 1 ? 'turn' : 'turns') : '')
    + (c.unassigned ? ' · ' + c.unassigned + ' still unassigned' : '')
}

export async function POST(req: NextRequest) {
  // POSTING IS A WRITE. It puts a picture in front of the whole field crew, so it takes the same
  // level as changing the schedule rather than the level that can look at it.
  const gate = await requireLevel('schedule', 'edit')
  if (!gate.ok) return gate.res
  const { date, market } = params(req)
  const body = await req.json().catch(() => ({} as any))

  try {
    const rules = await getSlackRules()
    // An explicit channel wins; otherwise the housekeeping default. NOT routed through the alert
    // allow-list (lib/slack-rules' master mute): that list exists to stop AUTOMATIC broadcasts,
    // and this is a person pressing a button about their own schedule. Muting it there would make
    // the button silently do nothing, which is the worst of both.
    // PUSH TO SLACK BY MARKET (Jon, 2026-12-17: "a push to Slack button that will send the Miami to the Miami and the
    // Broward to the Broward chat and send the North team to North chat"). One sheet per market, each to its routing
    // group's housekeeping channel (Users & admin → Slack, editable); a market with no cleans that day posts nothing.
    if (body?.byMarket === true) {
      // WHICH SCHEDULES (Jon, 2026-12-18: "You should also be able to select which schedule you're sending").
      // `markets` names the ones to send; leaving it out sends all three, as before.
      const asked = Array.isArray(body?.markets) ? body.markets.map((m: any) => String(m).toLowerCase()).filter((m: string) => BY_MARKET.includes(m)) : BY_MARKET
      if (!asked.length) return NextResponse.json({ ok: false, error: 'Pick at least one schedule to send.' }, { status: 400 })
      const out: { market: string; channel: string | null; ok: boolean; cleans: number; unassigned: number; error?: string }[] = []
      for (const m of asked) {
        const group = (rules.groups || []).find(g => g.id === m) || null
        const ch = group ? channelFor(rules, group, 'housekeeping') : null
        try {
          const sheet = await buildScheduleSheet({ date, market: m })
          const c = sheet.counts
          if (!c.cleans) { out.push({ market: m, channel: ch, ok: true, cleans: 0, unassigned: 0 }); continue }
          if (!ch) { out.push({ market: m, channel: null, ok: false, cleans: c.cleans, unassigned: c.unassigned || 0, error: 'no channel set for ' + m }); continue }
          const res = await uploadFileToChannel({ channel: ch, filename: sheet.filename, bytes: sheet.jpeg, title: sheet.title, comment: commentOf(sheet) })
          out.push({ market: m, channel: ch, ok: !!res.ok, cleans: c.cleans, unassigned: c.unassigned || 0, ...(res.ok ? {} : { error: plainError(res.error || 'Slack refused the upload') }) })
        } catch (e: any) { out.push({ market: m, channel: ch, ok: false, cleans: 0, unassigned: 0, error: String(e?.message || e).slice(0, 160) }) }
      }
      const failed = out.filter(o => !o.ok)
      return NextResponse.json({ ok: !failed.length, byMarket: out, error: failed.length ? failed.map(f => f.market + ': ' + f.error).join(' · ') : undefined }, { status: failed.length === out.length ? 502 : 200 })
    }
    const channel = String(body?.channel || '').trim()
      || channelFor(rules, null, 'housekeeping') || rules.opsChannel || ''
    if (!channel) {
      return NextResponse.json({ ok: false, error: 'No Slack channel is set. Pick one in Users & admin → Slack.' }, { status: 400 })
    }

    const sheet = await buildScheduleSheet({ date, market })
    const c = sheet.counts
    const comment = commentOf(sheet)

    const res = await uploadFileToChannel({
      channel, filename: sheet.filename, bytes: sheet.jpeg, title: sheet.title, comment,
    })
    if (!res.ok) {
      // Slack's own word for what went wrong, not ours. `missing_scope` means the bot needs
      // files:write; `channel_not_found` usually means the bot was never invited to the room.
      return NextResponse.json({ ok: false, error: plainError(res.error || 'Slack refused the upload') }, { status: 502 })
    }
    return NextResponse.json({ ok: true, channel, counts: c, filename: sheet.filename })
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: String(e?.message || e).slice(0, 200) }, { status: 500 })
  }
}
