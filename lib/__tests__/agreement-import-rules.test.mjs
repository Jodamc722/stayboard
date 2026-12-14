import * as R from '../agreement-import-rules.ts'
let pass = 0, fail = 0
const ok = (n, c) => { if (c) pass++; else { fail++; console.log('FAIL', n) } }
const eq = (n, g, w) => ok(n + ` (got ${JSON.stringify(g)})`, JSON.stringify(g) === JSON.stringify(w))
const ID = '1AbCdEfGhIjKlMnOpQrStUvWxYz012345'
eq('drive file link', R.driveIdOf(`https://drive.google.com/file/d/${ID}/view?usp=sharing`), ID)
eq('drive open?id', R.driveIdOf(`https://drive.google.com/open?id=${ID}`), ID)
eq('docs link', R.driveIdOf(`https://docs.google.com/document/d/${ID}/edit`), ID)
eq('bare id', R.driveIdOf(ID), ID)
eq('junk', R.driveIdOf('hello world'), null)
eq('injection-ish', R.driveIdOf("abc' or '1'='1"), null)
eq('gmail id', R.gmailIdOf('18C3F2A9B7D1E0F4'), '18c3f2a9b7d1e0f4')
eq('gmail web id refused', R.gmailIdOf('FMfcgzQXJWDsKmzzz'), null)
ok('pdf magic', R.isPdf(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d])))
ok('not pdf', !R.isPdf(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0])))
eq('pdf parts nested', R.pdfParts({ parts: [{ mimeType: 'text/plain', body: {} }, { parts: [{ filename: 'Signed.pdf', mimeType: 'application/pdf', body: { attachmentId: 'ATT1234567890', size: 99 } }, { filename: 'logo.png', body: { attachmentId: 'X' } }] }] }), [{ attachmentId: 'ATT1234567890', filename: 'Signed.pdf', size: 99 }])
eq('default query', R.defaultQuery({ property: 'Harbor', unitLabel: '101' }), 'Harbor 101')
eq('drive query escapes quotes', R.driveQuery("Harbor O'Neil 101"), "trashed = false and (mimeType = 'application/pdf' or mimeType = 'application/vnd.google-apps.document') and fullText contains 'Harbor' and fullText contains 'ONeil' and fullText contains '101'")
eq('gmail query', R.gmailQuery('Harbor "101"'), 'has:attachment filename:pdf -in:drafts Harbor 101')
eq('safe name adds .pdf', R.safeName('Agreement\nsigned'), 'Agreement signed.pdf')
console.log(`agreement-import-rules: ${pass}/${pass + fail}`)
if (fail) process.exit(1)
