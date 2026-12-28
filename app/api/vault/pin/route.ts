// YOUR OWN VAULT PIN (2026-12-22). Each person chooses their own, signed in as themselves, so nobody has
// to be told one and a line in the log is really that person.
//
// POST { pin, current? }
//   - no vault access → refused; the PIN is not a way in, sharing is
//   - no PIN yet      → it is set. The owner, who could already open the vault with the vault code, gives it first
//   - a PIN already   → the current one first (the owner may give the vault code instead)
// The PIN is stored hashed (scrypt) and is never in a log line or a response. Setting it ends every open window.
import { NextRequest, NextResponse } from 'next/server'
import { getAccess, isSuperadmin } from '@/lib/access'
import { isVrLogin, hotelOnlyRes } from '@/lib/vr-gate'
import { checkVaultEntry, logAccess, setVaultPin, vaultAccessFor } from '@/lib/vault'
import { currentVaultCode } from '@/lib/shareAuth'
import { pinProblem } from '@/lib/vault-rules'

export const dynamic = 'force-dynamic'
export const maxDuration = 20

export async function POST(req: NextRequest) {
  const access = await getAccess()
  if (!access.allowed) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  if (!isVrLogin(access)) return hotelOnlyRes()
  const me = String(access.email || '')
  const owner = isSuperadmin(access.email)
  const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || null
  const b = await req.json().catch(() => ({} as any))
  const pin = typeof b.pin === 'string' ? b.pin.trim() : ''

  try {
    const a = await vaultAccessFor(me, owner)
    if (!a || !a.enabled) {
      await logAccess({ email: me, action: 'denied', detail: 'no vault access (set PIN)', ip })
      return NextResponse.json({ ok: false, error: 'You do not have vault access.' }, { status: 403 })
    }
    const problem = pinProblem(pin)
    if (problem) return NextResponse.json({ ok: false, error: problem }, { status: 400 })
    if (a.hasPin || (owner && !!(await currentVaultCode()))) {
      const gate = await checkVaultEntry({ code: String(b.current || '').trim().slice(0, 200), email: me, ip, purpose: 'change PIN', isSuperadmin: owner, access: a })
      if (!gate.ok) return NextResponse.json({ ok: false, error: gate.error, wrongCode: !!gate.wrongCode }, { status: gate.status })
    }
    await setVaultPin(me, pin)
    await logAccess({ email: me, action: 'access_pin', detail: me + ' · own PIN ' + (a.hasPin ? 'changed' : 'chosen'), ip })
    return NextResponse.json({ ok: true })
  } catch {
    return NextResponse.json({ ok: false, error: 'Could not save the password. Try again.' }, { status: 500 })
  }
}
