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

    // G5: Compute live inventory invariants directly from raw reservation rows
    // in a single query, independent of the events list query.
    const result = await getPool().query<{
      eventId: string;
      capacity: number;
      activeHolds: number;
      confirmed: number;
      available: number;
      expiredUnswept: number;
    }>(
      `SELECT
         e.id AS "eventId",
         e.capacity,
         COALESCE(SUM(r.seats) FILTER (WHERE r.status = 'held' AND r.expires_at > now()), 0)::int AS "activeHolds",
         COALESCE(SUM(r.seats) FILTER (WHERE r.status = 'confirmed'), 0)::int AS confirmed,
         (e.capacity - COALESCE(SUM(r.seats) FILTER (WHERE ${countsAgainstCapacitySql("r")}), 0))::int AS available,
         COALESCE(SUM(r.seats) FILTER (WHERE r.status = 'held' AND r.expires_at <= now()), 0)::int AS "expiredUnswept"
       FROM events e
       LEFT JOIN reservations r ON r.event_id = e.id
       WHERE e.id = $1
       GROUP BY e.id`,
      [parsedId.data]
    );

    const row = result.rows[0];
    if (!row) {
      return apiError(404, "EVENT_NOT_FOUND", "Event not found");
    }

    const ok = row.available >= 0 && row.activeHolds + row.confirmed <= row.capacity;

    return NextResponse.json(
      {
        eventId: row.eventId,
        capacity: row.capacity,
        activeHolds: row.activeHolds,
        confirmed: row.confirmed,
        available: row.available,
        expiredUnswept: row.expiredUnswept,
        ok,
      },
      { status: 200 }
    );
  } catch (err) {
    return handleUnexpectedError(err);
  }
}
