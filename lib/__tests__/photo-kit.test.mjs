// node lib/__tests__/photo-kit.test.mjs — Photo kit rules (lib/photo-kit-rules.ts).
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
const R = await import('../photo-kit-rules.ts')
let pass = 0, fail = 0
const ok = (n, v) => { if (v) pass++; else { fail++; console.log('  FAIL  ' + n) } }
const eq = (n, g, w) => ok(n + ` (got ${JSON.stringify(g)})`, JSON.stringify(g) === JSON.stringify(w))

eq('order: listed first, rest after', R.orderOf('3,1', 4), [2, 0, 1, 3])
eq('order: junk, repeats and out-of-range ignored', R.orderOf('2, 2, x, 9, 0, -1', 3), [1, 0, 2])
eq('order: empty = Guesty order', R.orderOf('', 3), [0, 1, 2])
eq('order: capped at 60', R.orderOf('', 200).length, 60)

ok('guesty https ok', R.isAllowedPhotoUrl('https://assets.guesty.com/image/upload/a.jpg'))
ok('own supabase ok when passed', R.isAllowedPhotoUrl('https://abc.supabase.co/x.jpg', ['abc.supabase.co']))
ok('http refused', !R.isAllowedPhotoUrl('http://assets.guesty.com/a.jpg'))
ok('other host refused', !R.isAllowedPhotoUrl('https://evil.example/a.jpg'))
ok('lookalike host refused', !R.isAllowedPhotoUrl('https://assets.guesty.com.evil.example/a.jpg'))
ok('userinfo / port refused', !R.isAllowedPhotoUrl('https://x@assets.guesty.com/a.jpg') && !R.isAllowedPhotoUrl('https://assets.guesty.com:8443/a.jpg'))
ok('internal refused', !R.isAllowedPhotoUrl('https://169.254.169.254/latest') && !R.isAllowedPhotoUrl('not a url'))

eq('file names', [R.fileNameOf('Sea View 12B', 3), R.fileNameOf('', 10)], ['sea-view-12b-03.jpg', 'listing-10.jpg'])
eq('crc32 of "123456789"', R.crc32(new TextEncoder().encode('123456789')).toString(16), 'cbf43926')
ok('edit never mirrors', !('flip' in R.EDIT) && !('flop' in R.EDIT))

// The zip opens with the system unzip and holds the bytes we put in.
const files = [{ name: 'a-01.jpg', data: new Uint8Array([1, 2, 3, 4]) }, { name: 'a-02.jpg', data: new TextEncoder().encode('hello') }]
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pk-'))
fs.writeFileSync(path.join(dir, 'k.zip'), R.zipStore(files))
try {
  execFileSync('python3', ['-c', 'import zipfile,sys; z=zipfile.ZipFile(sys.argv[1]); assert z.testzip() is None; print(z.namelist()); assert z.read("a-02.jpg")==b"hello"', path.join(dir, 'k.zip')], { stdio: 'pipe' })
  ok('zip valid', true)
} catch (e) { ok('zip valid: ' + String(e.stderr || e), false) }

console.log(`photo-kit: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
