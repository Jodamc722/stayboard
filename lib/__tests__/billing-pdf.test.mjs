// node --experimental-strip-types lib/__tests__/billing-pdf.test.mjs
import assert from 'node:assert/strict'
import { jsPDF } from 'jspdf'
const { pdfText, usd, buildBillingPdf } = await import('../billing-pdf.ts')
let n = 0
const t = (name, fn) => { fn(); n++ }
t('smart quotes and dashes become plain', () => assert.equal(pdfText('Pat’s unit — “ok” – 2×'), "Pat's unit - \"ok\" - 2x"))
t('characters the PDF font lacks are dropped', () => assert.equal(pdfText('3★ review 🙂'), '3 review'))
t('null is empty', () => assert.equal(pdfText(null), ''))
t('usd formats with cents and commas', () => { assert.equal(usd(1234.5), '$1,234.50'); assert.equal(usd(0), '$0.00') })
t('builds a PDF with a summary page and one page per owner', () => {
  const L = (a) => ({ cells: ['Dec 1', 'Test 1', 'Fix sink', 'Maintenance', 'Alex Sample', 'Dec 2', 1.5, 40, a] })
  const ab = buildBillingPdf(jsPDF, { period: 'December 2026', owners: [{ name: 'Pat Example', total: 60, lines: [L(60)] }, { name: 'Sam Test', total: 0, lines: [] }],
    summary: { body: [{ o: 'Pat Example', n: 1, mins: 90, billed: 60, laborIn: 60, laborVen: 0 }], grand: 60, grandIn: 60, grandVen: 0 } })
  const s = Buffer.from(ab).toString('latin1')
  assert.ok(s.startsWith('%PDF-'))
  assert.equal((s.match(/\/Type \/Page\b/g) || []).length, 3)
})
t('an empty run still makes one page', () => {
  const s = Buffer.from(buildBillingPdf(jsPDF, { period: 'December 2026', owners: [] })).toString('latin1')
  assert.equal((s.match(/\/Type \/Page\b/g) || []).length, 1)
})
console.log('billing-pdf: ' + n + '/' + n)
