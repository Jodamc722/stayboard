// THE LIVE INBOX (Jon, 2026-10-06: "more live and more real raw data"). The open /inbox page
// polls this every 30 seconds while it is visible: pull from Guesty (lib/inbox-live — at most once per
// 20s across every viewer), then hand back the same inbox the page renders (lib/inbox-data).
//   GET /api/messages/live            pull if due, then the inbox
//   GET /api/messages/live?pull=0     the inbox from our copy only
//   GET /api/messages/live?pull=0&v=<v>&stamp=<s>  nothing bumped the inbox stamp since: one line, no rebuild (2026-12-09)
//   GET /api/messages/live?count=1    the badge: two numbers, no rebuild, no pull (2026-12-09)
//   GET /api/messages/live?v=<v>      …and if the list is the one the page already holds (same `v`),
//                                     only the header and the clock come back (2026-11-10: every poll
//                                     used to resend ~116 KB and redraw the list to say "nothing new")
import { NextRequest, NextResponse } from 'next/server'
import { requireLevel } from '@/lib/access'
import { loadInbox, inboxVersion, inboxCount } from '@/lib/inbox-data'
import { readInboxStamp } from '@/lib/inbox-stamp'
import { pullInboxLive } from '@/lib/inbox-live'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

export async function GET(req: NextRequest) {
  const g = await requireLevel('messages', 'view')
  if (!g.ok) return g.res
  const sp = req.nextUrl.searchParams
  // ?count=1 — the floating inbox's badge: two numbers from four small reads (lib/inbox-data inboxCount), no Guesty pull.
  if (sp.get('count') === '1') {
    try { return NextResponse.json({ ok: true, ...(await inboxCount()) }) }
    catch (e: any) { return NextResponse.json({ ok: false, error: String(e?.message || e).slice(0, 300) }, { status: 500 }) }
  }
  // ?pull=0&v=…&stamp=… — the 10-second check of an open page. Nothing that changes the inbox has bumped the stamp
  // since the page's last full read: one row read, no rebuild (lib/inbox-stamp).
  const stamp = await readInboxStamp()
  if (sp.get('pull') === '0' && sp.get('v') && stamp && sp.get('stamp') === stamp) return NextResponse.json({ ok: true, unchanged: true, same: true, stamp })
  const pull = sp.get('pull') === '0' ? null : await pullInboxLive({ budgetMs: 15_000 }).catch((e: any) => ({ pulledAt: null, fresh: false, changed: [], threads: 0, error: String(e?.message || e) }))
  // A pull that moved a thread bumped the stamp: read it again so the page holds the one that matches this list.
  const stampNow = pull && (pull as any).changed?.length ? await readInboxStamp() : stamp
  try {
    const data = await loadInbox()
    // A fingerprint of everything the list draws (lib/inbox-data inboxVersion — the page computes the same one).
    const v = inboxVersion(data)
    if (sp.get('v') === v) return NextResponse.json({ ok: true, unchanged: true, v, stamp: stampNow, pull, now: data.now, header: data.header })
    return NextResponse.json({ ok: true, v, stamp: stampNow, pull, ...data })
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: String(e?.message || e).slice(0, 300), pull }, { status: 500 })
  }
}
