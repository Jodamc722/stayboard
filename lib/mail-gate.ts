// Who may open which mailbox, checked on the server on every /api/mail call (GM desk spec, Vic's rules).
// Step 1: the owner's own mailbox only. A personal mailbox is only ever opened by the login that IS that account.
import 'server-only'
import { NextResponse } from 'next/server'
import { requireUser, isSuperadmin } from './access'
import { mailboxAllowed } from './mail-inbox-rules'

export async function mailGate(mailboxParam: string | null): Promise<{ ok: true; mailbox: string } | { ok: false; res: NextResponse }> {
  const g = await requireUser()
  if (!g.ok) return { ok: false, res: g.res }
  const me = String(g.access.email || '').toLowerCase()
  const mailbox = String(mailboxParam || me).trim().toLowerCase()
  if (!mailboxAllowed(me, mailbox, isSuperadmin(me))) return { ok: false, res: NextResponse.json({ ok: false, error: 'You can only open your own mailbox here.' }, { status: 403 }) }
  return { ok: true, mailbox }
}
