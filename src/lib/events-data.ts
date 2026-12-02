import { getPool } from "./db";
import { uuidSchema } from "./errors";
import { countsAgainstCapacitySql, effectiveStatusSql } from "./sql";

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

export interface MyReservationItem {
  id: string;
  eventId: string;
  eventName: string;
  eventVenue: string | null;
  eventStartsAt: string;
  seats: number;
  status: "held" | "confirmed" | "cancelled" | "expired";
  secondsRemaining: number | null;
  expiresAt: string | null;
  confirmedAt: string | null;
  cancelledAt: string | null;
  createdAt: string;
}

export async function fetchUserReservations(userId: string): Promise<MyReservationItem[]> {
  const result = await getPool().query<MyReservationItem>(
    `SELECT
       r.id,
       r.event_id AS "eventId",
       e.name AS "eventName",
       e.venue AS "eventVenue",
       to_char(e.starts_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "eventStartsAt",
       r.seats,
       (${effectiveStatusSql("r")}) AS status,
       CASE
         WHEN r.status = 'held' AND r.expires_at > now()
           THEN GREATEST(0, CEIL(EXTRACT(EPOCH FROM (r.expires_at - now()))))::int
         ELSE NULL
       END AS "secondsRemaining",
       CASE
         WHEN r.expires_at IS NOT NULL
           THEN to_char(r.expires_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
         ELSE NULL
       END AS "expiresAt",
       CASE
         WHEN r.confirmed_at IS NOT NULL
           THEN to_char(r.confirmed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
         ELSE NULL
       END AS "confirmedAt",
       CASE
         WHEN r.cancelled_at IS NOT NULL
           THEN to_char(r.cancelled_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
         ELSE NULL
       END AS "cancelledAt",
       to_char(r.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "createdAt"
     FROM reservations r
     JOIN events e ON e.id = r.event_id
     WHERE r.user_id = $1
     ORDER BY r.created_at DESC`,
    [userId]
  );

  return result.rows;
}
