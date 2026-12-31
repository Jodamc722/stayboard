import assert from 'node:assert/strict'
import { register } from 'node:module'
// mail-inbox-rules imports other rules files without an extension (Next style); this resolves them to .ts for node.
register('data:text/javascript,' + encodeURIComponent("export async function resolve(s, c, n) { try { return await n(s, c) } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return n(s + '.ts', c); throw e } }"))
const { folderQuery, mailboxAllowed, listItem, readMessage, walkParts, safeFilename, isGmailId, isPartId, displayName, frameCsp, decodeEntities, notDrafts } = await import('../mail-inbox-rules.ts')
let n = 0; const ok = (f) => { f(); n++ }
const b64 = (s) => Buffer.from(s, 'utf8').toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
// Folders and search
ok(() => assert.equal(folderQuery('inbox', ''), 'in:inbox -category:promotions -category:social -category:forums'))
ok(() => assert.equal(folderQuery('search', 'from:ana invoice'), 'from:ana invoice'))
ok(() => assert.equal(folderQuery('starred', 'lease'), 'is:starred lease'))
ok(() => assert.equal(folderQuery('nonsense', ''), folderQuery('inbox', '')))
ok(() => assert.equal(folderQuery('__proto__', ''), folderQuery('inbox', '')))
ok(() => assert.ok(!/category:updates/.test(folderQuery('quiet', ''))))   // security alerts live in Updates: never quiet
ok(() => assert.equal(folderQuery('inbox', 'a\nb').includes('\n'), false))
// Who may open a mailbox: only your own, and step 1 is owner only
ok(() => assert.equal(mailboxAllowed('owner@x.com', 'OWNER@x.com', true), true))
ok(() => assert.equal(mailboxAllowed('owner@x.com', 'support@x.com', true), false))
ok(() => assert.equal(mailboxAllowed('ana@x.com', 'ana@x.com', false), false))
ok(() => assert.equal(mailboxAllowed('', '', true), false))
// List rows
const t = { id: 'abc123', messages: [
  { internalDate: '1767000000000', labelIds: ['INBOX'], snippet: 'hi', payload: { headers: [{ name: 'From', value: 'Ana Ruiz <ana@x.com>' }, { name: 'Subject', value: 'Lease' }] } },
  { internalDate: '1767003600000', labelIds: ['INBOX', 'UNREAD', 'STARRED'], snippet: 'It&#39;s signed', payload: { headers: [{ name: 'From', value: 'bo@y.com' }], parts: [{ partId: '1', filename: 'a.pdf', body: { attachmentId: 'AAA', size: 10 } }] } },
] }
const li = listItem(t)
ok(() => assert.equal(li.subject, 'Lease'))
ok(() => assert.equal(li.from, 'Ana Ruiz, bo@y.com'))
ok(() => assert.equal(li.unread && li.starred && li.attachments, true))
ok(() => assert.equal(li.snippet, "It's signed"))
ok(() => assert.equal(li.count, 2))
// MIME walk
const msg = { id: 'm1', internalDate: '1767003600000', labelIds: [], payload: { mimeType: 'multipart/mixed', headers: [{ name: 'From', value: 'Ana <a@x.com>' }, { name: 'Subject', value: 'S' }], parts: [
  { partId: '0', mimeType: 'multipart/alternative', parts: [{ partId: '0.0', mimeType: 'text/plain', body: { data: b64('Hola ñ') } }, { partId: '0.1', mimeType: 'text/html', body: { data: b64('<p>Hola ñ</p>') } }] },
  { partId: '1', mimeType: 'application/pdf', filename: '../../etc/"x".pdf', body: { attachmentId: 'ID1', size: 2048 } },
] } }
const rm = readMessage(msg)
ok(() => assert.equal(rm.text, 'Hola ñ'))
ok(() => assert.equal(rm.html, '<p>Hola ñ</p>'))
ok(() => assert.equal(rm.attachments.length, 1))
ok(() => assert.equal(rm.attachments[0].partId, '1'))
ok(() => assert.equal(rm.attachments[0].filename.includes('/'), false))
ok(() => assert.equal(walkParts(null).attachments.length, 0))
ok(() => assert.equal(safeFilename(''), 'attachment'))
// Ids
ok(() => assert.equal(isGmailId('18c9a0b2f3e4d5c6'), true))
ok(() => assert.equal(isGmailId('../x'), false))
ok(() => assert.equal(isPartId('2.1'), true))
ok(() => assert.equal(isPartId('1/../2'), false))
ok(() => assert.equal(displayName('"Ana Ruiz" <a@x.com>'), 'Ana Ruiz'))
ok(() => assert.equal(decodeEntities('a &amp; b'), 'a & b'))
// The frame: no script, nothing remote until images are on
ok(() => assert.ok(/default-src 'none'/.test(frameCsp(false)) && !/https:/.test(frameCsp(false))))
ok(() => assert.ok(/img-src data: https:/.test(frameCsp(true)) && !/script-src/.test(frameCsp(true))))
// Unsent drafts never count as a message (GM desk 12-31)
{
  const H = (from) => ({ headers: [{ name: 'From', value: from }, { name: 'Subject', value: 'Re: Unit 4' }] })
  const inMsg = { id: 'a', labelIds: ['INBOX'], internalDate: '1000', snippet: 'Can you check?', payload: H('Pat Fakename <pat@example.test>') }
  const draft = { id: 'b', labelIds: ['DRAFT'], internalDate: '2000', snippet: 'draft text', payload: H('Jon Fake <jon@example.test>') }
  const sent = { id: 'c', labelIds: ['SENT'], internalDate: '3000', snippet: 'Done.', payload: H('Jon Fake <jon@example.test>') }
  ok(() => assert.deepEqual(notDrafts([inMsg, draft]).map(m => m.id), ['a']))
  ok(() => assert.equal(notDrafts([draft]).length, 0))
  ok(() => assert.deepEqual(notDrafts([inMsg, draft, sent]).map(m => m.id), ['a', 'c']))
  ok(() => assert.equal(notDrafts(null).length, 0))
  const li = listItem({ id: 't1', messages: [inMsg, draft] })
  ok(() => assert.ok(li.snippet === 'Can you check?' && !/Jon/.test(li.from) && li.date === new Date(1000).toISOString()))
}
console.log(`mail-inbox: ${n} pass`)
