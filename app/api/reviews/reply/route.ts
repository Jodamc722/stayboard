// Post a host reply to a Guesty review. PUT /reviews/{id}/reply { reviewReply }.
// The work — the inactive-listing close, the 20-second cap, the channel's "already answered", and
// saving the reply on our copy — lives in lib/review-reply.ts (2026-09-28), so Eve's review drafts
// in the Command Center can post through the same path. Edit access on Reviews; a person approves
// every post.
import { NextRequest, NextResponse } from 'next/server'
import { requireLevel } from '@/lib/access'
import { postReviewReply } from '@/lib/review-reply'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { logLearning } from '@/lib/learning/log'

export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest) {
  // Roles+levels write gate (2026-08-04): below-edit access on 'reviews' is rejected here,
  // whatever the UI shows. requireLevel also covers the signed-out 401.
  const __gate = await requireLevel('reviews', 'edit')
  if (!__gate.ok) return __gate.res

  const { reviewId, reviewReply, aiDraft, rulesUsed } = await req.json().catch(() => ({} as any))
  if (!reviewId || !reviewReply || !String(reviewReply).trim()) {
    return NextResponse.json({ error: 'reviewId and reviewReply are required' }, { status: 400 })
  }
  const out = await postReviewReply(String(reviewId), String(reviewReply))
  // THE LEDGER SEES WHAT A PERSON CHANGED (Learning PR 2, 2026-12-10). After a real post, the AI's draft (the one
  // written on arrival in review_drafts, else the one the page drafted and sent back as aiDraft) is compared with what
  // went out: approved when kept as is, edited otherwise. The rating is the score. Never blocks the post.
  if (out.ok && out.body?.ok && !out.body?.alreadyReplied) {
    try {
      const db = supabaseAdmin()
      const [{ data: d }, { data: rv }] = await Promise.all([
        db.from('review_drafts').select('draft').eq('review_id', String(reviewId)).maybeSingle(),
        db.from('guesty_reviews').select('rating,channel,listing_id').eq('id', String(reviewId)).maybeSingle(),
      ])
      const proposed = String((typeof aiDraft === 'string' && aiDraft.trim()) || (d as any)?.draft || '').trim()
      if (proposed) {
        const sent = String(reviewReply).trim()
        const norm = (t: string) => t.replace(/\s+/g, ' ').trim()
        logLearning({
          agent: 'review-drafts', feature: 'review_reply', ref: String(reviewId), proposed, final: sent,
          action: norm(proposed) === norm(sent) ? 'approved' : 'edited',
          score: (rv as any)?.rating == null ? null : Number((rv as any).rating), by: __gate.access?.email || null,
          meta: { channel: (rv as any)?.channel || null, listing: (rv as any)?.listing_id || null, rulesUsed: Array.isArray(rulesUsed) ? rulesUsed.slice(0, 12).map(String) : [] },
        })
      }
    } catch { /* telemetry only */ }
  }
  return NextResponse.json(out.body, { status: out.status })
}
