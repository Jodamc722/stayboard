// node --experimental-strip-types --no-warnings lib/__tests__/gm-board-rules.test.mjs
// Fake names and ids only (the repo is public).
import { register } from 'node:module'
register('data:text/javascript,' + encodeURIComponent("export async function resolve(s, c, n) { try { return await n(s, c) } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return n(s + '.ts', c); throw e } }"))
const R = await import('../gm-board-rules.ts')
let pass = 0, fail = 0
const ok = (n, c) => { if (c) pass++; else { fail++; console.log('  FAIL ', n) } }
const eq = (n, a, b) => ok(n + ` (got ${JSON.stringify(a)})`, JSON.stringify(a) === JSON.stringify(b))

const now = new Date('2026-12-26T15:00:00Z'), today = '2026-12-26', mb = 'boss@stay.test'
const U = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0')
const desk = (n, o = {}) => ({ id: U(n), kind: 'email', source_key: 'gmail:1a2b3c4d5e6f70' + String(n).padStart(2, '0'), bucket: 'needs_you', title: 'Reply to Pat about the lamp', sender: 'Pat Lee <pat@owner.test>', what: 'Pat asks about a lamp.', todo: 'Reply to Pat.', plan: '', draft: null, contacts: [], owner: null, due: today, amount: null, status: 'open', reason: '', private: false, audit: null, receipt: [], link: 'https://mail.google.com/mail/u/0/#all/1a2b3c4d5e6f70' + String(n).padStart(2, '0'), last_msg_at: now.toISOString(), created_at: now.toISOString(), updated_at: now.toISOString(), questions: [], follow_every: 3, workdays: true, ...o })
const card = (n, o = {}) => ({ id: U(100 + n), title: 'Check the pool pump', summary: null, notes: null, due_on: today, done: false, priority: null, area: null, assignees: [], links: [], thread_id: null, agent_task: null, src: null, updated_at: now.toISOString(), created_at: now.toISOString(), ...o })
const task = (n, o = {}) => ({ id: U(200 + n), title: 'Approve the new rates', detail: 'Ray needs a yes.', agent: 'revenue', state: 'needs', area: 'revenue', priority: 'week', due: today, link: null, source: 'eve', updated_at: now.toISOString(), created_at: now.toISOString(), ...o })
const B = (x) => R.buildBoard({ desk: [], cards: [], tasks: [], merges: [], mailbox: mb, agentName: k => ({ revenue: 'Ray', builder: 'Max' })[k] || k, now, ...x })

{
  const b = B({ cards: [card(1, { thread_id: 'agent:' + U(201) })], tasks: [task(1)] })
  eq('card + its agent task = one item', b.items.length, 1)
  eq('the card is primary, the task is also on', [b.items[0].source, b.items[0].also.map(m => m.source)], ['card', ['task']])
  eq('card waiting on Jon\'s answer: reply is main', b.items[0].main.id, 'task_reply')
  ok('card done says the ask closes too', b.items[0].more.some(a => a.id === 'card_done' && /agent's ask closes/.test(a.will)))
}
{
  const b = B({ cards: [card(1, { agent_task: U(201) })], tasks: [task(1)] })
  eq('agent_task column joins too', b.items.length, 1)
}
{
  const d = desk(1)
  const b = B({ desk: [d], cards: [card(1, { links: [{ url: d.link }] })], tasks: [task(1, { link: d.link })] })
  eq('same Gmail thread on a card and a task = one item', b.items.length, 1)
  eq('desk is primary', b.items[0].source, 'desk')
  eq('email with a link and no draft: Open in Gmail is main', b.items[0].main.id, 'open_gmail')
  ok('open in gmail says nothing is sent', /Nothing is sent/.test(b.items[0].main.will))
  ok('desk done mentions linked items', b.items[0].more.some(a => a.id === 'desk_done' && /linked cards and asks/.test(a.will)))
}
{
  const b = B({ cards: [card(1, { title: 'Reply to Pat about the lamp' })], desk: [desk(1)] })
  eq('same title alone never merges', b.items.length, 2)
  const m = B({ cards: [card(1)], desk: [desk(1)], merges: [['desk:' + U(1), 'card:' + U(101)]] })
  eq('a Same as pair merges', m.items.length, 1)
}
{
  eq('clean merges drops junk', R.cleanMerges([['desk:' + U(1), 'card:' + U(2)], ['x', 'y'], ['desk:' + U(1), 'desk:' + U(1)], 'nope']).length, 1)
}
{
  const dr = desk(1, { draft: { to: ['pat@owner.test'], cc: [], subject: 'Re: lamp', body: 'Hi Pat', at: now.toISOString() } })
  const b = B({ desk: [dr] })
  eq('drafted email: main button copies and opens Gmail', b.items[0].main.id, 'copy_open')
  ok('copy says nothing is sent', /Nothing is sent from here/.test(b.items[0].main.will))
  const bill = B({ desk: [desk(2, { kind: 'bill', title: 'Pay Acme $40', amount: 40 })] })
  eq('bill: approve is never the main button', bill.items[0].main.id, 'desk_done')
  ok('bill approve says it saves only', bill.items[0].more.some(a => a.id === 'desk_ready' && /nothing is paid/.test(a.will) && /saves only/.test(a.label)))
}
{
  const b = B({ tasks: [task(1, { state: 'next', source: 'photo_import', agent: 'builder' })] })
  eq('queued agent job waits on the agent', [b.items[0].section, b.items[0].waitingOn], ['waiting', 'Max'])
  const n = B({ tasks: [task(1)] })
  eq('an agent ask for Jon: reply is the main button', [n.items[0].section, n.items[0].main.id], ['today', 'task_reply'])
}
{
  const old = card(1, { due_on: '2026-12-12', updated_at: '2026-12-13T10:00:00Z' })
  const touched = card(2, { due_on: '2026-12-12', updated_at: '2026-12-25T10:00:00Z' })
  const b = B({ cards: [old, touched] })
  eq('old untouched card folds into Old items', b.items.find(i => i.id === U(101)).section, 'old')
  eq('old card touched lately stays in Today', b.items.find(i => i.id === U(102)).section, 'today')
}
{
  eq('section: tomorrow is This week', R.sectionOf({ text: 'x', due: '2026-12-27', waiting: false, touched: today }, today), 'week')
  eq('section: in 20 days is Later', R.sectionOf({ text: 'x', due: '2027-01-15', waiting: false, touched: today }, today), 'later')
  eq('section: no date is This week', R.sectionOf({ text: 'x', due: null, waiting: false, touched: today }, today), 'week')
  eq('section: a leak today is Urgent', R.sectionOf({ text: 'Leak under the sink in Unit A', due: today, waiting: false, touched: today }, today), 'urgent')
  eq('section: a leak next week is not Urgent yet', R.sectionOf({ text: 'Leak check', due: '2027-01-02', waiting: false, touched: today }, today), 'week')
  eq('section: failed payment today is Urgent', R.sectionOf({ text: 'Your payment failed', due: today, waiting: false, touched: today }, today), 'urgent')
}
{
  const strip = B({ desk: [desk(1), desk(2, { what: 'Archived, no reply seen. An owner asks.' }), desk(3, { bucket: 'look_into', todo: '', what: 'FYI' })] }).strip
  eq('strip counts for-you, archived and worth', strip, { forYou: 1, archived: 1, worth: 1 })
  const b = B({ desk: [desk(1), desk(2, { what: 'Archived, no reply seen. An owner asks.' })] })
  eq('archived mail stays off the board', b.items.length, 1)
  const p = B({ desk: [desk(1, { status: 'done' }), desk(2, { status: 'snoozed' })] })
  eq('done and snoozed desk items stay off', p.items.length, 0)
}
{
  const jl = B({ desk: [desk(1, { sender: 'boss@stay.test', todo: 'Wait for Sam.' })] })
  eq('Jon wrote last, wait: Waiting on others', jl.items[0].section, 'waiting')
}
{
  eq('area from task word', R.areaOf('statements', ''), 'Money')
  eq('area from words: invoice', R.areaOf(null, 'Invoice 12 from Acme'), 'Money')
  eq('area: email default', R.areaOf(null, 'Lunch next week?', 'email'), 'Email')
  eq('gmail thread from link', R.gmailThreadOf('https://mail.google.com/mail/u/0/#inbox/1a2b3c4d5e6f7081'), '1a2b3c4d5e6f7081')
  eq('no gmail thread in other link', R.gmailThreadOf('https://example.test/#all/1a2b3c4d5e6f7081'), '')
  eq('card task id from thread', R.cardTaskId({ thread_id: 'agent:' + U(5), agent_task: null }), U(5))
  const dc = R.dueChoices('2026-12-26')
  eq('due choices: Friday after a Saturday is Jan 1', dc.map(c => c.day), ['2026-12-26', '2026-12-27', '2027-01-01', '2027-01-25'])
  eq('filter by owner', R.filterBoard([{ owner: 'jon', area: 'Money' }, { owner: 'revenue', area: 'Money' }], { owner: 'revenue' }).length, 1)
}

// ── GM thread 12-26 round 2 ──
{
  const old = new Date(now.getTime() - 12 * 86400000).toISOString()
  const b = B({ desk: [desk(1, { title: 'Handover notes, part 1' }), desk(2, { title: 'Handover notes, part 2' }), desk(3, { sender: 'Sam Sample <sam@other.test>', title: 'Unit A keys' })] })
  eq('two threads from one person = one group row + one single', b.items.length, 2)
  const g = b.items.find(i => i.kids)
  eq('group has both rows', g.kids.length, 2)
  eq('a person\'s group has no big close-all', [g.main, g.more.map(a => a.id)], [null, ['group_done']])
  ok('group title names the person', /^Pat Lee: 2 emails/.test(g.title))
  const tc = B({ desk: [desk(4, { title: 'Time card review Miami', sender: 'Homebase <no-reply@homebase.test>' }), desk(5, { title: 'Time card review Broward', sender: 'Homebase <no-reply@homebase.test>' })] })
  eq('time cards group', tc.items.length, 1)
  eq('routine fold keeps Mark all done as main', tc.items[0].main.id, 'group_done')
  const toff = B({ desk: [desk(6, { title: 'Ana requested time off', sender: 'HR tool <alerts@hr.test>' }), desk(7, { title: 'Ben requested time off', sender: 'HR tool <alerts@hr.test>' })] })
  eq('time-off requests fold into one row', toff.items.length, 1)

  const nd = B({ cards: [card(1, { due_on: null, created_at: old, updated_at: old })] })
  eq('no due, open 12 days, untouched = old', nd.items[0].section, 'old')
  const nd2 = B({ cards: [card(1, { due_on: null, created_at: new Date(now.getTime() - 4 * 86400000).toISOString(), updated_at: new Date(now.getTime() - 4 * 86400000).toISOString() })] })
  eq('no due, 4 days = not old', nd2.items[0].section, 'week')
  const ow = B({ tasks: [task(1, { state: 'doing', due: '2026-12-10', updated_at: old, created_at: old })] })
  eq('old check runs before waiting', ow.items[0].section, 'old')
  const w = B({ tasks: [task(1, { state: 'doing' })] })
  eq('agent task waiting is "agents"', [w.items[0].section, w.items[0].waitKind], ['waiting', 'agents'])
  const same = B({ tasks: [task(1, { state: 'next', title: 'Load 12 photos to Unit F' }), task(2, { state: 'next', title: 'Load 30 photos to Unit F' })] })
  eq('same waiting agent rows group', same.items.length, 1)

  const alert = (n, h) => desk(n, { title: 'Security alert: new sign-in', sender: 'Google <no-reply@accounts.google.com>', what: 'New sign-in on a device.', due: null, last_msg_at: new Date(now.getTime() - h * 3600000).toISOString() })
  const al = B({ desk: [alert(8, 72)] })
  eq('sign-in alert older than 48h leaves the board', [al.items.length, al.strip.worth], [0, 1])
  const al2 = B({ desk: [alert(9, 3)] })
  eq('fresh sign-in alert stays', al2.items.length, 1)

  eq('area: title first (go-live reply)', R.areaOf(null, 'Re: Unit H go-live date', 'email', 'Owner asks about the $200 setup fee'), 'Onboarding')
  eq('area: intro email', R.areaOf(null, 'Intro: Casey and Stay', 'email', 'Casey has guests every week'), 'Onboarding')
  eq('area: body breaks a tie', R.areaOf(null, 'Quick question', 'email', 'The guest in Unit C says the AC is out'), 'Guests')
}
{
  const rem = (n, to, title) => desk(n, { title, sender: 'Boss <boss@stay.test>', contacts: [to] })
  const b = B({ desk: [rem(11, 'Lee Owner <leeowner@gmail.test>', 'Owner onboarding reminder sent to Dr. Lee'), rem(12, 'leeowner@gmail.test', 'Onboarding reminder sent'), rem(13, 'Kim Host <kimhost@mail.test>', 'Owner onboarding reminder sent')] })
  eq('reminder rows group per person they went to', b.items.length, 2)
  ok('reminder group names the person', b.items.some(i => /^Reminders to Dr. Lee: 2/.test(i.title)))
  eq('name from a bare address', R.nameOf('noel.smith42@gmail.test'), 'Noel Smith')
  eq('name from a display name', R.nameOf('"Pat Lee" <pat@x.test>'), 'Pat Lee')
  const dr = { to: ['pat@owner.test'], cc: [], subject: 'Re: lamp', body: 'Hi Pat, the lamp is [Jon: amount] and arrives [Jon: date].', at: now.toISOString() }
  const fb = B({ desk: [desk(14, { draft: dr })] })
  eq('draft with blanks: Fill in 2 blanks is main', [fb.items[0].main.id, fb.items[0].main.label], ['fill_blanks', 'Fill in 2 blanks'])
  eq('blanks listed once each', R.draftBlanks(dr.body), ['[Jon: amount]', '[Jon: date]'])
  eq('copy stays off while a blank is empty', R.fillBlanks(dr.body, { '[Jon: amount]': '$40' }), null)
  eq('filled draft', R.fillBlanks(dr.body, { '[Jon: amount]': '$40', '[Jon: date]': 'Monday' }), 'Hi Pat, the lamp is $40 and arrives Monday.')
  eq('bill title says the amount once', R.boardDeskTitle('Approve $250: Photo Co invoice for Unit B photos ($250)'), 'Approve $250: Photo Co invoice for Unit B photos')
}

// GM thread 12-26 fixes: archived finished drafts show, a written reply leads its group, wait-only rows wait, Waiting news.
{
  const dr = { to: ['pat@owner.test'], cc: [], subject: 'Re: lamp', body: 'Hi Pat, the lamp is on its way and arrives Monday.' }
  const arch = desk(1, { what: 'Archived, no reply seen. Pat asks about a lamp.', draft: dr })
  const archNo = desk(2, { what: 'Archived, no reply seen. Kim asks about a fan.', sender: 'Kim Ray <kim@owner.test>', title: 'Reply to Kim about the fan' })
  const archBlank = desk(3, { what: 'Archived, no reply seen. Lou asks.', sender: 'Lou Fox <lou@owner.test>', draft: { ...dr, to: ['lou@owner.test'], body: 'Hi Lou, it is [Jon: amount].' } })
  const b = B({ desk: [arch, archNo, archBlank] })
  eq('archived row with a finished reply shows', b.items.map(i => i.id), [arch.id])
  eq('the rest are counted for the visible line', b.strip.archived, 2)
  ok('finishedDraft: blanks are not finished', !R.finishedDraft(archBlank) && R.finishedDraft(arch))
  ok('finishedDraft: private never', !R.finishedDraft({ ...arch, private: true }))
}
{
  const dr = { to: ['drq@clinic.test'], cc: [], subject: 'Re: visit', body: 'Hi Dr. Quill, Tuesday at 10 works for the walkthrough.' }
  const rows = [desk(1, { sender: 'Dr. Quill <drq@clinic.test>', title: 'Walkthrough time', draft: dr }),
    ...[2, 3, 4, 5].map(n => desk(n, { sender: 'Dr. Quill <drq@clinic.test>', title: 'Older note ' + n, todo: 'Covered by your reply on "Walkthrough time".' }))]
  const b = B({ desk: rows })
  const lead = b.items.find(i => i.id === U(1))
  ok('a written reply leads on its own row', !!lead && !lead.kids && lead.main.id === 'copy_open')
  ok('it says more are on the board', /4 more from them/.test(lead.why))
  const grp = b.items.find(i => i.kids)
  eq('the rest stay grouped', grp && grp.kids.length, 4)
  eq('their group has no main and a close-all', [grp.main, grp.more[0].label], [null, 'Mark all 4 done'])
}
{
  const dr = { to: ['ajay@vendor.test'], cc: [], subject: 'Re: quote', body: 'Hi Ajay, yes, please go ahead on Friday.' }
  const b = B({ desk: [desk(1, { sender: 'Ajay Tan <ajay@vendor.test>', draft: dr }), desk(2, { sender: 'Ajay Tan <ajay@vendor.test>', title: 'Second note', todo: 'Reply to Ajay.' })] })
  eq('lead + one other: two plain rows', b.items.map(i => !!i.kids).concat(b.items.length), [false, false, 2])
  ok('the written one keeps copy as main', b.items.find(i => i.id === U(1)).main.id === 'copy_open')
}
{
  const sender = 'Gil Ortega <gil@crew.test>'
  const rows = [
    desk(1, { sender, bucket: 'needs_you', todo: 'Nothing to do, wait for a reply.', title: 'Staffing for Monday' }),
    desk(2, { sender, bucket: 'look_into', todo: 'Nothing to do. Wait for Gil to confirm.', title: 'Staffing for Tuesday' }),
    desk(3, { sender, bucket: 'look_into', todo: 'Wait for the schedule.', title: 'Staffing for Wednesday' }),
  ]
  ok('waitOnly reads the wait to-dos', rows.every(r => R.waitOnly(r)))
  ok('waitOnly: a real ask is not waiting', !R.waitOnly(desk(9, { todo: 'Reply to Gil with the Monday crew.' })))
  ok('waitOnly: a row with a draft is not waiting', !R.waitOnly(desk(9, { todo: 'Wait for a reply.', draft: { to: [], cc: [], subject: 's', body: 'b' } })))
  const b = B({ desk: rows })
  eq('one Waiting row for the same person', b.items.map(i => [i.section, i.kids ? i.kids.length : 1]), [['waiting', 3]])
  eq('none went to worth a look', b.strip.worth, 0)
}
{
  const old = new Date(now.getTime() - 3 * 86400_000).toISOString()
  const b = B({ desk: [
    desk(1, { bucket: 'waiting', todo: 'Wait for Pat.', last_msg_at: now.toISOString(), sender: 'Pat Lee <pat@owner.test>' }),
    desk(2, { bucket: 'waiting', todo: 'Wait for Kim.', last_msg_at: old, updated_at: old, created_at: old, sender: 'Kim Ray <kim@owner.test>', due: null }),
    desk(3, { bucket: 'waiting', todo: 'Wait for Lou.', last_msg_at: old, updated_at: old, created_at: old, sender: 'Lou Fox <lou@owner.test>', due: '2026-12-24' }),
  ] })
  const by = Object.fromEntries(b.items.map(i => [i.id, [i.section, !!i.hot]]))
  eq('news today shows above the fold', by[U(1)], ['waiting', true])
  eq('quiet waiting stays folded', by[U(2)], ['waiting', false])
  eq('past its date shows above the fold', by[U(3)], ['waiting', true])
}
{ // Jon's draft written before their newest message: swapping to the new one is the main step
  const d = { to: ['pat@owner.test'], cc: [], subject: 'Re: lamp', body: 'Thanks Pat, the lamp is fixed.', before: now.toISOString(), fresh: { to: ['pat@owner.test'], cc: [], subject: 'Re: lamp', body: 'Thanks Pat, glad it works.' } }
  const acts = R.deskActs(desk(1, { draft: d }), 0)
  eq('main is Use the new draft', acts.main && acts.main.id, 'use_fresh')
  ok('copy my draft still offered', acts.more.some(m => m.id === 'copy_open'))
  const it = B({ desk: [desk(1, { draft: d })] }).items.find(x => x.id === U(1))
  ok('board carries before + fresh', !!(it && it.draft && it.draft.before && it.draft.fresh && it.draft.fresh.body === d.fresh.body))
}
{ // Legal mail: Urgent, neutral title, Open in Gmail + Done, never folded
  const lg = desk(2, { private: true, title: 'Legal email from Pat Smith', todo: 'Open it in Gmail. Nothing here has read it.', due: today, created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-01T00:00:00Z' })
  const it = B({ desk: [lg] }).items.find(x => x.id === U(2))
  eq('legal row is Urgent', it && it.section, 'urgent')
  eq('legal row keeps its neutral title', it && it.title, 'Legal email from Pat Smith')
  eq('legal main is Open in Gmail', it && it.main && it.main.id, 'open_gmail')
  ok('legal row offers Done', !!(it && it.more.some(m => m.id === 'desk_done')))
  ok('HR private stays off the board', !B({ desk: [desk(3, { private: true, title: 'Private email' })] }).items.some(x => x.id === U(3)))
}
console.log(`gm-board-rules: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
