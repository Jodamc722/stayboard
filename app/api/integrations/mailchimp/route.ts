// MAILCHIMP — connect, and push the audience (Jon, 2026-09-14).
//
// The API key never comes back out of this route. GET returns publicMailchimp() and nothing else;
// the only way the key leaves the server is in the Authorization header of a call to Mailchimp.
//
// GET                                  connection status (no secret)
// POST { op:'probe', apiKey }          verify a key, list its audiences — stores nothing
// POST { op:'connect', apiKey, audienceId, audienceName, consentConfirmed }
// POST { op:'consent', on }            legacy alias of subscribeNew
// POST { op:'subscribeNew', on }       new guests go in as Subscribed (after the all-audience opt-out check)
// POST { op:'auto', on }               switch the daily OTA push on or off (app/api/cron/mailchimp-sync)
// POST { op:'sync', seg?, dryRun? }    push contacts into the audience
// POST { op:'disconnect' }
import { NextRequest, NextResponse } from 'next/server'
import { requireLevel } from '@/lib/access'
import { getMailchimp, setMailchimp, publicMailchimp, probe, syncContacts, dcFromKey } from '@/lib/mailchimp'
import { AUTO_SYNC_WINDOW_DAYS, pickAutoSync, ymdMinus } from '@/lib/mailchimp-guard'
import { loadContacts } from '@/lib/contacts-load'
import type { Contact } from '@/lib/guest-contacts'

export const dynamic = 'force-dynamic'
// 300, not 120 (2026-12-18): the first push to a fresh audience reads two years of stays and the whole
// audience before it writes, and timed out at 120s, which the browser saw as a non-JSON error page.
export const maxDuration = 300

const str = (v: any) => typeof v === 'string' ? v : (v == null ? '' : String(v))

export async function GET() {
  const gate = await requireLevel('contacts', 'view')
  if (!gate.ok) return gate.res
  const conn = await getMailchimp()
  return NextResponse.json({ ok: true, mailchimp: publicMailchimp(conn) })
}

export async function POST(req: NextRequest) {
  // Connecting an outside service and exporting the guest list are both full-access acts.
  const gate = await requireLevel('contacts', 'full')
  if (!gate.ok) return gate.res
  const actor = gate.access.email || ''
  const body = await req.json().catch(() => ({} as any))
  const op = str(body.op)

  try {
    if (op === 'probe') {
      const apiKey = str(body.apiKey).trim()
      if (!apiKey) return NextResponse.json({ ok: false, error: 'Paste your Mailchimp API key first.' }, { status: 400 })
      const info = await probe(apiKey)
      return NextResponse.json({ ok: true, ...info })
    }

    if (op === 'connect') {
      const apiKey = str(body.apiKey).trim()
      const audienceId = str(body.audienceId).trim()
      if (!apiKey || !audienceId) return NextResponse.json({ ok: false, error: 'An API key and an audience are both required.' }, { status: 400 })
      // Verified before it is stored, so a bad key can never be saved and discovered at 2am.
      const info = await probe(apiKey)
      const picked = info.audiences.find(a => a.id === audienceId)
      if (!picked) return NextResponse.json({ ok: false, error: 'That audience does not exist on this account.' }, { status: 400 })
      // Guest contacts never go into an owners' audience (lib/mailchimp-guard.ts).
      if (picked.blocked) return NextResponse.json({ ok: false, error: picked.blocked }, { status: 400 })
      await setMailchimp({
        apiKey, dc: dcFromKey(apiKey), audienceId, audienceName: picked.name,
        accountName: info.accountName, connectedBy: actor, connectedAt: new Date().toISOString(),
        subscribeNew: body.subscribeNew === true || body.consentConfirmed === true, lastSyncAt: null, lastSyncCount: null,
        // The daily OTA push is on from connect (Eric, 2026-12-18): the audience should fill on its own.
        autoSync: body.autoSync !== false, lastAutoAt: null, lastAutoCount: null,
      }, actor)
      return NextResponse.json({ ok: true, mailchimp: publicMailchimp(await getMailchimp()) })
    }

    if (op === 'subscribeNew' || op === 'consent') {
      const conn = await getMailchimp()
      if (!conn) return NextResponse.json({ ok: false, error: 'Mailchimp is not connected.' }, { status: 400 })
      // One switch from now on (Eric, 2026-12-19). The old consent box is folded into it and cleared.
      await setMailchimp({ ...conn, subscribeNew: body.on === true, consentConfirmed: false }, actor)
      return NextResponse.json({ ok: true, mailchimp: publicMailchimp(await getMailchimp()) })
    }

    if (op === 'auto') {
      const conn = await getMailchimp()
      if (!conn) return NextResponse.json({ ok: false, error: 'Mailchimp is not connected.' }, { status: 400 })
      await setMailchimp({ ...conn, autoSync: body.on === true }, actor)
      return NextResponse.json({ ok: true, mailchimp: publicMailchimp(await getMailchimp()) })
    }

    if (op === 'disconnect') {
      await setMailchimp(null, actor)
      return NextResponse.json({ ok: true, mailchimp: { connected: false } })
    }

    if (op === 'sync') {
      const conn = await getMailchimp()
      if (!conn) return NextResponse.json({ ok: false, error: 'Connect Mailchimp first.' }, { status: 400 })
      const { contacts, today } = await loadContacts()
      const seg = str(body.seg)
      // 'ota-recent' is exactly what the daily push sends (OTA guests, last 60 days), for "send it now".
      if (seg === 'ota-recent') {
        const picked = pickAutoSync(contacts, ymdMinus(today, AUTO_SYNC_WINDOW_DAYS))
        const result = await syncContacts(conn, picked, { dryRun: body.dryRun === true })
        if (body.dryRun !== true) {
          await setMailchimp({ ...conn, lastSyncAt: new Date().toISOString(), lastSyncCount: result.created + result.updated }, actor)
        }
        return NextResponse.json({ ok: true, result, mailchimp: publicMailchimp(await getMailchimp()) })
      }
      const pick = (c: Contact) =>
        seg === 'direct' ? c.everDirect
        : seg === 'repeat' ? c.stays >= 2
        : seg === 'vip' ? c.vip
        : true
      const result = await syncContacts(conn, contacts.filter(pick), { dryRun: body.dryRun === true })
      if (body.dryRun !== true) {
        await setMailchimp({
          ...conn, lastSyncAt: new Date().toISOString(),
          lastSyncCount: result.created + result.updated,
        }, actor)
      }
      return NextResponse.json({ ok: true, result, mailchimp: publicMailchimp(await getMailchimp()) })
    }

    return NextResponse.json({ ok: false, error: 'Unknown operation.' }, { status: 400 })
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: str(e?.message || e).slice(0, 300) }, { status: 500 })
  }
}
