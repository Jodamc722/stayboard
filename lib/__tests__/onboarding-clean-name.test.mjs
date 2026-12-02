// node lib/__tests__/onboarding-clean-name.test.mjs
// Which task names are onboarding cleans (lib/labor-econ isOnboardingCleanName). The rule is restated here because
// labor-econ is server-only and cannot be imported by a plain node test; keep the two in step.
const isOnboardingCleanName = (name) => { const n = String(name || ''); return /onboarding[\s\-_]*clean/i.test(n) && !/post[\s\-_]*onboarding|ready check/i.test(n) }
let pass = 0, fail = 0
const ok = (n, c) => { if (c) pass++; else { fail++; console.error('FAIL', n) } }
for (const n of ['Onboarding Clean — Arya 1615 - Studio', 'Onboarding Clean Boynton 8', '17west - Onboarding Clean', 'Onboarding Cleaning services', ' Onboarding Clean / Inspection', 'onboarding-clean'])
  ok('is one: ' + n, isOnboardingCleanName(n))
for (const n of ['Post-Onboarding Ready Check — Boynton - 1: after the onboarding clean, confirm the unit is guest-ready', 'Departure Clean Checklist', 'Deep Clean — West 204', 'Owner Stay Clean', 'Onboarding walkthrough', ''])
  ok('is not: ' + n, !isOnboardingCleanName(n))
console.log(`onboarding-clean-name: ${pass} passed, ${fail} failed`); if (fail) process.exit(1)
