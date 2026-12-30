// Onboarding to-dos are now To-dos on the one onboarding page (Jon, 2026-12-30). Old links still land there.
import { redirect } from 'next/navigation'
export default function OnboardingTodosPage() { redirect('/owner-onboarding?view=todos') }
