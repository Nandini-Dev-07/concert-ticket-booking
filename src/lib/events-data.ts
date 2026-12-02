import { getPool } from "./db";
import { uuidSchema } from "./errors";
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

export interface EventDetail extends EventSummary {
  serverTime: string;
}

export async function fetchEventsWithAvailability(): Promise<EventSummary[]> {
  const result = await getPool().query<EventSummary>(
    `SELECT
       e.id,
       e.name,
       e.venue,
       to_char(e.starts_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "startsAt",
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

export async function fetchEventById(id: string): Promise<EventDetail | null> {
  const parsed = uuidSchema.safeParse(id);
  if (!parsed.success) {
    return null;
  }

  const result = await getPool().query<EventDetail>(
    `SELECT
       e.id,
       e.name,
       e.venue,
       to_char(e.starts_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "startsAt",
       e.capacity,
       COALESCE(SUM(r.seats) FILTER (WHERE r.status = 'held' AND r.expires_at > now()), 0)::int AS held,
       COALESCE(SUM(r.seats) FILTER (WHERE r.status = 'confirmed'), 0)::int AS confirmed,
       (e.capacity - COALESCE(SUM(r.seats) FILTER (WHERE ${countsAgainstCapacitySql("r")}), 0))::int AS available,
       to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "serverTime"
     FROM events e
     LEFT JOIN reservations r ON r.event_id = e.id
     WHERE e.id = $1
     GROUP BY e.id`,
    [parsed.data]
  );

  return result.rows[0] ?? null;
}
