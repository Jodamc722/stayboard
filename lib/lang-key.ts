// Safe on the server and in the browser. The rest of the language choice is lib/lang.ts.
export type Lang = 'en' | 'es'
export const asLang = (v: unknown): Lang | null => (v === 'es' || v === 'en' ? v : null)
