// ONE TASK JON GAVE TO ONE TEAMMATE (2026-12-31), opened from the Slack message about it. Sign-in required (middleware), and
// lib/gm-give shows it only to the person it was given to: Jon's words, the due date and two buttons. Nothing about the
// email or Slack issue behind it. A plain server page with POST forms, so it works on a phone with a bad signal.
import { redirect } from 'next/navigation'
import { getAccess } from '@/lib/access'
import { answerGiven, givenPage } from '@/lib/gm-give'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'A task from Jon', robots: { index: false } }

async function answer(form: FormData) {
  'use server'
  const token = String(form.get('token') || '')
  const a = await getAccess()
  const ok = a.allowed && (await answerGiven(token, String(a.email || ''), form.get('state'), form.get('note')))
  redirect('/given/' + encodeURIComponent(token) + (ok ? '' : '?e=1'))
}
const day = (d: string) => new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' })
const at = (d: string) => new Date(d).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' })

export default async function Given({ params, searchParams }: { params: { token: string }; searchParams: { e?: string } }) {
  const a = await getAccess()
  const g = a.allowed ? await givenPage(params.token, String(a.email || '')) : null
  const btn = { minHeight: 48, borderRadius: 14, border: '1px solid #0A175F', padding: '0 20px', fontSize: 16, fontWeight: 600, cursor: 'pointer' } as const
  return (
    <main style={{ minHeight: '100vh', background: '#F6F1E7', padding: '32px 16px', color: '#1B1B1F' }}>
      <div style={{ maxWidth: 520, margin: '0 auto', background: '#fff', borderRadius: 16, padding: 24 }}>
        {!g ? <>
          <h1 style={{ fontSize: 22, margin: 0, color: '#0A175F' }}>This task is not open for you</h1>
          <p style={{ fontSize: 16, lineHeight: 1.5 }}>It may have been taken back, or you are signed in as someone else. Ask Jon if you think this is wrong.</p>
        </> : <>
          <h1 style={{ fontSize: 22, margin: 0, color: '#0A175F' }}>A task from Jon</h1>
          <p style={{ fontSize: 17, lineHeight: 1.5, whiteSpace: 'pre-wrap' }}>{g.words}</p>
          <p style={{ fontSize: 15, color: '#5B5B66' }}>{g.due ? 'Due ' + day(g.due) + '. ' : ''}Given {at(g.at)}.</p>
          {searchParams.e ? <p role="alert" style={{ color: '#A3271F', fontWeight: 600 }}>That did not save. Please try again.</p> : null}
          {g.reply ? <p style={{ background: '#F6F1E7', borderRadius: 12, padding: '12px 14px', fontSize: 15 }}><b>{g.reply.state === 'done' ? 'You marked this done' : 'You are working on this'}</b>, {at(g.reply.at)}.{g.reply.note ? ' "' + g.reply.note + '"' : ''} Jon can see it.</p> : null}
          {g.reply?.state === 'done' ? null : <form action={answer}>
            <input type="hidden" name="token" value={params.token} />
            <label style={{ display: 'block', fontSize: 15, fontWeight: 600, marginBottom: 6 }} htmlFor="note">Note for Jon (optional)</label>
            <textarea id="note" name="note" rows={3} maxLength={300} style={{ width: '100%', boxSizing: 'border-box', borderRadius: 12, border: '1px solid #8A8578', padding: 12, fontSize: 16, fontFamily: 'inherit' }} />
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 14 }}>
              <button name="state" value="done" style={{ ...btn, background: '#0A175F', color: '#fff' }}>It's done</button>
              <button name="state" value="working" style={{ ...btn, background: '#fff', color: '#0A175F' }}>Working on it</button>
            </div>
          </form>}
        </>}
      </div>
    </main>
  )
}
