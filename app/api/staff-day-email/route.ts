// THE DAILY STAFF REPORT — dry run (lib/staff-day). Admins only. GET → the email as it would go now (subject, text,
// HTML, masked recipients). Never sends. ?format=html returns the email itself to look at.
import { NextRequest, NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/access'
import { staffDayDryRun } from '@/lib/staff-day'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

export async function GET(req: NextRequest) {
  const g = await requireAdmin(); if (!g.ok) return g.res
  const r = await staffDayDryRun(Date.now())
  if (req.nextUrl.searchParams.get('format') === 'html') return new NextResponse(r.html, { headers: { 'Content-Type': 'text/html; charset=utf-8' } })
  return NextResponse.json(r)
}
