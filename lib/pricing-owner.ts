// WHO OWNS PRICING (Jon, 2026-12-19: "Kyle from Pacer is responsible for pricing. Please add this note into lighthouse
// so that we're setting up the listing that this is built-in."). Pacer Revenue runs our rates in PriceLabs, and Kyle is
// the person there who sets each new listing's pricing. Every listing-setup screen names him from here, so a change of
// owner is one edit. Team-facing only: owner pages keep saying "our revenue team".
// Pure (no imports), so node tests and client components can load it.

export const PRICING_OWNER = { name: 'Kyle', company: 'Pacer', email: 'kyle@pacerrev.com' } as const
/** "Kyle at Pacer" */
export const PRICING_OWNER_LABEL = `${PRICING_OWNER.name} at ${PRICING_OWNER.company}`
/** The one line the setup screens show. */
export const PRICING_OWNER_NOTE = `Pricing is owned by ${PRICING_OWNER_LABEL}: he sets the rates in PriceLabs.`
