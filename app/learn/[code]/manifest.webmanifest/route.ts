// A PERSON'S PORTAL, SAVED TO THEIR HOME SCREEN (Jon, 2026-12-07: "how to save Lighthouse as a web app on your
// iPhone and Android since it is not a downloadable app"). The site's own manifest opens the sign-in page; the
// field team has no login. This one opens THEIR page: the icon on their phone goes straight to /learn/<code>.
import { NextResponse } from 'next/server'

export const dynamic = 'force-dynamic'

export async function GET(_req: Request, { params }: { params: { code: string } }) {
  const code = String(params.code || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64)
  const start = '/learn/' + code
  return NextResponse.json({
    name: 'Stay Team Portal', short_name: 'Stay', description: 'Your schedule, training, hours and reports at Stay Hospitality.',
    id: start, start_url: start, scope: start, display: 'standalone', background_color: '#000000', theme_color: '#000000',
    icons: [
      { src: '/icon-192.png?v=2', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icon-512.png?v=2', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icon-maskable-512.png?v=2', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  }, { headers: { 'Content-Type': 'application/manifest+json', 'Cache-Control': 'private, max-age=300' } })
}
