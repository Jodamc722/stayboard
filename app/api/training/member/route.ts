// TEAM MEMBER PROFILE + ONBOARDING — the manager's side (Jon, 2026-11-25). Feature key `training`.
//
//   GET  ?key=<person key>                       their full profile (inspections unsent too, issues, activity)
//   GET  ?pushes=<week start>                     which markets' weeks are pushed
//   GET  ?quiz=<item id>                          an item's quiz, answers included (edit)
//   POST { action, ... }  (edit)
//     onboard        { name, email, phone, track, market, lang, startDate, key?, invite? }  row + track + assigned; emails ONLY with invite: true
//     onboard.bulk   { people: [{ name, email, track, market, lang, apps }] }      add several, never emails
//     invite.bulk    { keys }                                                      invite everyone listed not yet invited
//     invite         { personKey }                                                 resend the invite email
//     app            { personKey, app, on }                                        tick an app for them
//     retrain        { personKey, kind, note, ref, itemIds, dueOn }                log the issue + send the retraining
//     quiz.save      { itemId, questions }                                         questions in EN + ES, 100% to pass
//     details.save   { personKey, details }                                       title, agency, hire date, birthday, phone, email, notes
//     details.fill                                                               fill what is empty from the roster + Homebase
//     doc.sign / doc.add / doc.share / doc.remove                                their files (private bucket)
//     about.save / photo.sign / photo.done                                        the questionnaire and their photo, filled in for them
//     schedule.push  { weekStart, market }                                         the week shows on their pages + emails
//     reset          { personKey, itemIds }                                        re-open lessons + quizzes, no issue, no email
//     access.add     { personKey, kind, place, label, givenOn, note }              a key / fob / garage / app they hold (never a code)
//     access.return  { id, undo? }                                                 handed back (or undo)
//     path.save      { track, apps, inspectFirst }                                 a role's apps + how many first cleans are inspected
//   GET ?log=1&days=&person=&kinds=   the team log · ?shirts=1 everyone's shirt size · ?paths=1 role paths · ?access=all every key/fob out
import { NextRequest, NextResponse } from 'next/server'
import { requireLevel } from '@/lib/access'
import { personByKey } from '@/lib/training'
import { profileFor, onboard, onboardMany, inviteMany, sendInvite, setApp, retrain, saveQuiz, quizzesFor, pushSchedule, pushesFor } from '@/lib/team-member'

import { resetLessons, addAccess, returnAccess, savePath, getPaths, teamLog, shirtList, accessFor } from '@/lib/team-admin'
import { saveDetails, fillDetails, signDocUpload, addDoc, setDocShared, removeDoc, teamOverview, saveAbout, signPhotoUpload, setPhoto, setPhotoHidden } from '@/lib/team-portal'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

const who = (g: any) => String(g.access.profile?.name || g.access.profile?.full_name || g.access.email || 'someone')
const bad = (error: string, status = 400) => NextResponse.json({ ok: false, error }, { status })
const reply = (r: any) => NextResponse.json(r, { status: r && r.ok === false ? 400 : 200 })

export async function GET(req: NextRequest) {
  const sp = new URL(req.url).searchParams
  const quiz = sp.get('quiz')
  const gate = await requireLevel('training', quiz ? 'edit' : 'view')
  if (!gate.ok) return gate.res
  try {
    if (quiz) return NextResponse.json({ ok: true, questions: (await quizzesFor([quiz]))[quiz] || [] })
    // THE MANAGER VIEW: the whole team's numbers and the last 30 days of inspection reports, in one read.
    if (sp.get('overview')) { const g2 = await requireLevel('training', 'edit'); if (!g2.ok) return g2.res; return NextResponse.json(await teamOverview()) }
    if (sp.get('log')) return NextResponse.json(await teamLog({ days: Number(sp.get('days')) || 30, person: sp.get('person') || null, kinds: (sp.get('kinds') || '').split(',').filter(Boolean) }))
    if (sp.get('shirts')) return NextResponse.json(await shirtList())
    if (sp.get('paths')) return NextResponse.json({ ok: true, paths: await getPaths(true) })
    if (sp.get('access') === 'all') return NextResponse.json(await accessFor(null))
    const pushes = sp.get('pushes')
    if (pushes) return NextResponse.json({ ok: true, pushes: await pushesFor(pushes) })
    const p = await personByKey(String(sp.get('key') || '').toLowerCase())
    if (!p) return bad('That person is not on file.', 404)
    return NextResponse.json(await profileFor(p, { manager: true }))
  } catch (e: any) { return bad(String(e?.message || e), 500) }
}

export async function POST(req: NextRequest) {
  const gate = await requireLevel('training', 'edit')
  if (!gate.ok) return gate.res
  const by = who(gate)
  const body = await req.json().catch(() => ({} as any))
  try {
    switch (String(body?.action || '')) {
      case 'onboard': return reply(await onboard({ ...body, invite: body.invite === true }, by))
      case 'onboard.bulk': return reply(await onboardMany(Array.isArray(body.people) ? body.people : [], by))
      case 'invite.bulk': return reply(await inviteMany(Array.isArray(body.keys) ? body.keys : [], by))
      case 'invite': {
        const p = await personByKey(String(body.personKey || ''))
        if (!p) return bad('That person is not on file.', 404)
        return reply(await sendInvite(p, by))
      }
      case 'app': {
        const p = await personByKey(String(body.personKey || ''))
        if (!p) return bad('That person is not on file.', 404)
        return reply(await setApp(p, String(body.app || ''), body.on !== false, by))
      }
      case 'retrain': return reply(await retrain({ personKey: String(body.personKey || ''), kind: String(body.kind || 'other'), note: body.note, ref: body.ref, itemIds: body.itemIds || [], dueOn: body.dueOn }, by))
      // THE PORTAL (lib/team-portal): their details and their files.
      case 'details.save': return reply(await saveDetails(String(body.personKey || ''), body.details || {}, by))
      case 'details.fill': return reply(await fillDetails(by))
      case 'doc.sign': return reply(await signDocUpload(String(body.personKey || ''), String(body.filename || '')))
      case 'doc.add': return reply(await addDoc(String(body.personKey || ''), body.doc || {}, by, false))
      case 'doc.share': return reply(await setDocShared(String(body.personKey || ''), String(body.id || ''), body.shared === true))
      case 'doc.remove': return reply(await removeDoc(String(body.personKey || ''), String(body.id || ''), by))
      case 'about.save': return reply(await saveAbout(String(body.personKey || ''), { answers: body.answers, birthday: body.birthday, hiredOn: body.hiredOn }, by, false))
      case 'photo.sign': return reply(await signPhotoUpload(String(body.personKey || '')))
      case 'photo.done': return reply(await setPhoto(String(body.personKey || ''), String(body.path || ''), by, false))
      case 'photo.hide': return reply(await setPhotoHidden(String(body.personKey || ''), body.hide === true, by, false))
      case 'reset': return reply(await resetLessons(String(body.personKey || ''), Array.isArray(body.itemIds) ? body.itemIds : [], by))
      case 'access.add': return reply(await addAccess({ personKey: String(body.personKey || ''), kind: String(body.kind || ''), place: String(body.place || ''), label: body.label, givenOn: body.givenOn, note: body.note }, by))
      case 'access.return': return reply(await returnAccess(String(body.id || ''), by, body.undo === true))
      case 'path.save': return reply(await savePath(String(body.track || ''), { apps: body.apps, inspectFirst: body.inspectFirst }, by))
      case 'quiz.save': return reply(await saveQuiz(String(body.itemId || ''), body.questions, by))
      case 'schedule.push': return reply(await pushSchedule(String(body.weekStart || ''), String(body.market || ''), by))
      default: return bad('Unknown action.')
    }
  } catch (e: any) { return bad(String(e?.message || e), 500) }
}
