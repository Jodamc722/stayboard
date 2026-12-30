// The onboarding board is now Homes on the one onboarding page (Jon, 2026-12-30). Old links still land there.
import { redirect } from 'next/navigation'
export default function OnboardingBoardPage() { redirect('/owner-onboarding') }
