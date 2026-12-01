import { getPool } from "./db";
import { countsAgainstCapacitySql } from "./sql";

export interface EventSummary {
  id: string;
  name: string;
  venue: string | null;
  startsAt: string;
  capacity: number;
  held: number;
  confirmed: number;
  available: number;
}

export async function fetchEventsWithAvailability(): Promise<EventSummary[]> {
  const result = await getPool().query<EventSummary>(
    `SELECT
       e.id,
       e.name,
       e.venue,
       e.starts_at::text AS "startsAt",
       e.capacity,
       COALESCE(SUM(r.seats) FILTER (WHERE r.status = 'held' AND r.expires_at > now()), 0)::int AS held,
       COALESCE(SUM(r.seats) FILTER (WHERE r.status = 'confirmed'), 0)::int AS confirmed,
       (e.capacity - COALESCE(SUM(r.seats) FILTER (WHERE ${countsAgainstCapacitySql("r")}), 0))::int AS available
     FROM events e
     LEFT JOIN reservations r ON r.event_id = e.id
     GROUP BY e.id
     ORDER BY e.starts_at ASC, e.created_at ASC`
  );

  return result.rows;
}
