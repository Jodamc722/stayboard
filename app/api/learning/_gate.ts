// The /learning API gate (Learning PR 2): a signed-in VR login who is Jon or a named teacher.
import 'server-only'
import { NextResponse } from 'next/server'
import { getAccess } from '@/lib/access'
import { isVrLogin, hotelOnlyRes } from '@/lib/vr-gate'
import { viewerOf, type Viewer } from '@/lib/learning/board'

export async function learningGate(opts: { write?: boolean } = {}): Promise<{ ok: true; viewer: Viewer } | { ok: false; res: NextResponse }> {
  const access = await getAccess()
  if (!access.user) return { ok: false, res: NextResponse.json({ error: 'unauthorized' }, { status: 401 }) }
  if (!access.allowed) return { ok: false, res: NextResponse.json({ error: 'no-access' }, { status: 403 }) }
  if (!isVrLogin(access)) return { ok: false, res: hotelOnlyRes() }
  const viewer = await viewerOf(access)
  if (!viewer) return { ok: false, res: NextResponse.json({ error: 'forbidden', message: 'The Learning page is for Jon and the named teachers.' }, { status: 403 }) }
  // read_all sees the board but never decides, retires or snoozes anything
  if (opts.write && viewer.tier === 'reader') return { ok: false, res: NextResponse.json({ error: 'forbidden', message: 'View only.' }, { status: 403 }) }
  return { ok: true, viewer }
}
