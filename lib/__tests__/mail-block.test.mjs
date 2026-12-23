import { stripBlocked, cleanBlocklist, DEFAULT_BLOCKED } from '../mail-block-rules.ts'
let pass = 0, fail = 0
const ok = (c, m) => { if (c) pass++; else { fail++; console.log('  FAIL ', m) } }
const bl = cleanBlocklist(null)
ok(bl[0] === DEFAULT_BLOCKED[0], 'default blocks Bethany')
let r = stripBlocked(bl, ['Bethany Damon <Bethany@stay-hospitality.com>'], ['bernadette@stay-hospitality.com', 'jon@stay-hospitality.com'])
ok(r.to.join() === 'bernadette@stay-hospitality.com,jon@stay-hospitality.com' && !r.cc.length && r.removed.length === 1, 'cc moves up when To empties')
r = stripBlocked(bl, ['jon@stay-hospitality.com'], ['bethany@stay-hospitality.com'])
ok(r.to.join() === 'jon@stay-hospitality.com' && !r.cc.length, 'cc stripped')
r = stripBlocked(bl, ['bethany@stay-hospitality.com'])
ok(!r.to.length, 'nobody left')
ok(cleanBlocklist({ emails: [] }).length === 0, 'stored empty list unblocks')
console.log('mail-block: ' + pass + ' passed, ' + fail + ' failed')
if (fail) process.exit(1)
