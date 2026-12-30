// OWNER ONBOARDING: every home being set up, what is in its way, one checklist and the to-dos (components/OnboardingHome).
// Gated by the `owner-onboarding` feature.
import { Shell } from '@/components/Shell'
import { OnboardingHome } from '@/components/OnboardingHome'
export const dynamic = 'force-dynamic'
export default function OwnerOnboardingPage() { return <Shell><OnboardingHome /></Shell> }
