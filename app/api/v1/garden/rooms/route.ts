// GARDEN HOTEL ROOMS for the read API (Jon 12-11, Eric's DRR app). Feature scope 'garden'.
// Every Cloudbeds room: name, type, virtual (a Guesty/Airbnb stay's twin of a physical room) and side (garden|botanica).
import { NextRequest } from 'next/server'
import { v1Gate } from '@/lib/api-v1'
import { cleanText } from '@/lib/api-v1-text'
import { gardenRoomIndex } from '@/lib/garden/v1-data'
export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const g = await v1Gate(req, 'garden'); if (!g.ok) return g.res
  const { rooms } = await gardenRoomIndex()
  const rows = Array.from(rooms.values()).map(x => ({ id: x.id, name: cleanText(x.name) || '', type: cleanText(x.type) || '', virtual: x.virtual, side: x.side }))
  return g.send(rows, { count: rows.length })
}
