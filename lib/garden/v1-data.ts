// The reads behind /api/v1/garden/* (lib/garden/v1-feed has the pure shaping and the column allowlist).
import 'server-only'
import { supabaseAdmin } from '../supabase-admin'
import { segmentRooms } from './segments'
import { sideOf, type RoomInfo } from './v1-feed'

/** Every Cloudbeds room (physical and virtual) with its type and side, by id; plus Botanica's unit numbers. */
export async function gardenRoomIndex(): Promise<{ rooms: Map<string, RoomInfo>; botanica: Set<string> }> {
  const [{ botanica }, { data }] = await Promise.all([
    segmentRooms(),
    supabaseAdmin().from('garden_rooms').select('id,name,room_type,rt:raw->>roomTypeName,virtual:raw->>isVirtual').order('name').limit(2000),
  ])
  const rooms = new Map<string, RoomInfo>()
  for (const r of ((data || []) as any[])) {
    const name = String(r.name || '')
    rooms.set(String(r.id), { id: String(r.id), name, type: String(r.rt || r.room_type || ''), virtual: r.virtual === true || r.virtual === 'true', side: sideOf(name, botanica) })
  }
  return { rooms, botanica }
}
