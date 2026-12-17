// THE NOTIFICATIONS HUB, MANAGER SIDE (Jon, 2026-12-17). Training → Notices.
//   GET                                   every notice with reached / emailed / read / done, and who is still open
//   POST { action: 'preview', notice }    who it would reach and what blocks it — nothing saved, nothing sent
//   POST { action: 'push', notice }       save, re-open the linked lessons, email each person (lib/team-notices)
//   POST { action: 'edit', id, ... }      fix the words in place; nobody is emailed again
//   POST { action: 'archive', id }        take it off everyone's portal
// Preview needs training: edit; send / edit / archive need training: full (Jon + managers).
import { NextRequest, NextResponse } from 'next/server'
import { requireLevel } from '@/lib/access'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { previewNotice, pushNotice, editNotice, noticeList } from '@/lib/team-notices'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

const who = (g: any) => String(g.access.profile?.name || g.access.profile?.full_name || g.access.email || 'someone')
const reply = (r: any) => NextResponse.json(r, { status: r && r.ok === false ? 400 : 200 })

export async function GET() {
  const gate = await requireLevel('training', 'edit')
  if (!gate.ok) return gate.res
  try { return NextResponse.json(await noticeList()) } catch (e: any) { return reply({ ok: false, error: String(e?.message || e) }) }
}

export async function POST(req: NextRequest) {
  const gate = await requireLevel('training', 'edit')
  if (!gate.ok) return gate.res
  const body = await req.json().catch(() => ({} as any))
  // Sending, fixing and archiving reach every person's phone and inbox: Jon and full-access managers only (Tess).
  if (String(body?.action || '') !== 'preview') { const full = await requireLevel('training', 'full'); if (!full.ok) return full.res }
  try {
    switch (String(body?.action || '')) {
      case 'preview': return reply(await previewNotice(body.notice || {}))
      case 'push': return reply(await pushNotice(body.notice || {}, who(gate)))
      case 'edit': return reply(await editNotice(String(body.id || ''), body.patch || {}))
      case 'archive': {
        const { error } = await supabaseAdmin().from('team_notices').update({ archived_at: new Date().toISOString() }).eq('id', String(body.id || ''))
        return reply({ ok: !error, error: error?.message })
      }
      default: return reply({ ok: false, error: 'Unknown action.' })
    }
  } catch (e: any) { return reply({ ok: false, error: String(e?.message || e) }) }
}
