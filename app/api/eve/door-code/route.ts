// Door-code check + park-for-approval. The release itself lives on /doorcode/[token].
//
// Every parked request lands in the Slack approvals channel. That is the whole point: an approval
// that only the requester can see is not an approval, it is a phone call waiting to happen.
import { NextRequest, NextResponse } from 'next/server'
import { runCheck, forPolicy, requestDoorCode, listPending, rejectByToken, attachSlackPost } from '@/lib/eve/door-code'
import { postDoorCodeApproval, postApprovalOutcome } from '@/lib/eve/approvals'
import { dmUser } from '@/lib/slack'
import { eveGate } from '../../agent/route'
import { doorCodePolicy } from '@/lib/access'
import { isVrLogin, hotelOnlyRes } from '@/lib/vr-gate'
import { isSlackUserId } from '@/lib/eve/door-code-rooms'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

/** What is waiting on a human. Never carries a code. */
export async function GET() {
  const gate = await eveGate()
  if (!gate.ok) return gate.res
  if (!isVrLogin(gate.access)) return hotelOnlyRes()
  return NextResponse.json({ ok: true, pending: await listPending(20) })
}

export async function POST(req: NextRequest) {
  const gate = await eveGate()
  if (!gate.ok) return gate.res
  if (!isVrLogin(gate.access)) return hotelOnlyRes()
  const body = await req.json().catch(() => ({} as any))
  const email = String(gate.access.email || '')

  if (body?.op === 'reject') {
    const res = await rejectByToken(String(body?.token || ''), email)
    if (res.ok) {
      if (res.slackUserId) await dmUser(res.slackUserId, `🚫 Your door-code request for *${res.unit}* was turned down by ${email}.`)
      await postApprovalOutcome(res.slackChannel, res.slackTs, `🚫 Turned down by ${email}. This request is now closed.`)
    }
    return NextResponse.json(res, { status: res.ok ? 200 : 400 })
  }

  // The person's setting first: for someone set to Direct a guest in the unit is a warning, not a refusal.
  const check = forPolicy(await runCheck({
    unit: body?.unit, listingId: body?.listingId, requestedBy: email, reason: body?.reason,
  }), doorCodePolicy(gate.access))
  if (body?.op !== 'request' || !check.canRelease) return NextResponse.json({ ok: true, check })

  // The person's own setting decides what happens next — No access, Ask, or Direct. One function
  // owns that for every entry point so none of them can drift into being more generous.
  const policy = doorCodePolicy(gate.access)
  // No Slack id from the request body (2026-09-29): a released code goes to whoever ASKED, and here that
  // is this login — naming some other Slack user would send the code to them. The approver passes a web
  // request on privately (the release page says so).
  const outcome = await requestDoorCode(check, { email, reason: body?.reason, policy })

  if (outcome.kind === 'denied') return NextResponse.json({ ok: false, check, error: outcome.message }, { status: 403 })
  if (outcome.kind === 'error') return NextResponse.json({ ok: true, check, parkError: outcome.message })
  if (outcome.kind === 'released') {
    // Direct. No approval to post; the audit row is already written and fingerprinted.
    return NextResponse.json({
      ok: true, check, released: true, code: outcome.code,
      previousCode: outcome.previousCode ?? null, whichToTry: outcome.transitionNote ?? null,
      warning: check.guestWarning ?? null,
    })
  }
  const parked = outcome

  const origin = process.env.NEXT_PUBLIC_APP_URL || new URL(req.url).origin
  const link = `${origin}/doorcode/${parked.token}`

  const posted = await postDoorCodeApproval({
    unit: check.unit || 'unit', building: check.building, address: check.address,
    verdict: check.verdict, headline: check.headline, occupancy: check.occupancy, note: check.note,
    quote: check.permissionQuotes?.[0] || null, taskToday: check.taskToday, vacancyScan: check.vacancyScan, calendar: check.calendar, confidence: check.confidence, arrivalWarning: check.arrivalWarning,
    requestedBy: email, reason: body?.reason || null, link,
  })

  if (posted.ok && posted.channelId && posted.ts && parked.requestId) {
    await attachSlackPost(parked.requestId, posted.channelId, posted.ts)
  }

  // Optional belt-and-braces DM, for when a specific person is the one waiting on it.
  let notified = 'skipped'
  // One Slack person or nobody: "U1,U2" would open a group DM (lib/eve/door-code-rooms.ts isSlackUserId).
  if (body?.notifySlackUserId && isSlackUserId(body.notifySlackUserId)) {
    const r = await dmUser(String(body.notifySlackUserId),
      `Door code requested for *${check.unit}* by ${email}.\n${check.headline}\nRelease it (one tap, link works once): ${link}`)
    notified = r.ok ? 'sent' : `failed: ${r.error}`
  }
  return NextResponse.json({
    ok: true, check, requestId: parked.requestId, releaseLink: link,
    postedTo: posted.ok ? posted.channel : null, postError: posted.ok ? null : posted.error,
    approverNotified: notified,
  })
}
