import { NextResponse } from "next/server";
import { requireSession } from "@/lib/auth";
import { getPool } from "@/lib/db";
import { apiError, handleUnexpectedError, uuidSchema } from "@/lib/errors";
import { countsAgainstCapacitySql } from "@/lib/sql";

export async function GET(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    await requireSession();

    const { id } = await context.params;
    const parsedId = uuidSchema.safeParse(id);
    if (!parsedId.success) {
      return apiError(400, "VALIDATION_ERROR", "Invalid event id");
    }

    const result = await getPool().query<{
      id: string;
      name: string;
      venue: string | null;
      startsAt: string;
      capacity: number;
      held: number;
      confirmed: number;
      available: number;
      serverTime: string;
    }>(
      `SELECT
         e.id,
         e.name,
         e.venue,
         e.starts_at AS "startsAt",
         e.capacity,
         COALESCE(SUM(r.seats) FILTER (WHERE r.status = 'held' AND r.expires_at > now()), 0)::int AS held,
         COALESCE(SUM(r.seats) FILTER (WHERE r.status = 'confirmed'), 0)::int AS confirmed,
         (e.capacity - COALESCE(SUM(r.seats) FILTER (WHERE ${countsAgainstCapacitySql("r")}), 0))::int AS available,
         now() AS "serverTime"
       FROM events e
       LEFT JOIN reservations r ON r.event_id = e.id
       WHERE e.id = $1
       GROUP BY e.id`,
      [parsedId.data]
    );

    const event = result.rows[0];
    if (!event) {
      return apiError(404, "EVENT_NOT_FOUND", "Event not found");
    }

    return NextResponse.json(event, { status: 200 });
  } catch (err) {
    return handleUnexpectedError(err);
  }
}
