import { NextResponse } from "next/server";
import { requireSession } from "@/lib/auth";
import { getPool } from "@/lib/db";
import { handleUnexpectedError } from "@/lib/errors";
import { effectiveStatusSql } from "@/lib/sql";

export async function GET() {
  try {
    const session = await requireSession();

    // G4: Scoped strictly to session.userId in SQL.
    // G2: Expired holds compute effective status = 'expired' via DB now().
    const result = await getPool().query<{
      id: string;
      eventId: string;
      eventName: string;
      eventVenue: string | null;
      eventStartsAt: string;
      seats: number;
      status: string;
      secondsRemaining: number | null;
      expiresAt: string | null;
      confirmedAt: string | null;
      cancelledAt: string | null;
      createdAt: string;
    }>(
      `SELECT
         r.id,
         r.event_id AS "eventId",
         e.name AS "eventName",
         e.venue AS "eventVenue",
         e.starts_at AS "eventStartsAt",
         r.seats,
         (${effectiveStatusSql("r")}) AS status,
         CASE
           WHEN r.status = 'held' AND r.expires_at > now()
             THEN GREATEST(0, CEIL(EXTRACT(EPOCH FROM (r.expires_at - now()))))::int
           ELSE NULL
         END AS "secondsRemaining",
         r.expires_at AS "expiresAt",
         r.confirmed_at AS "confirmedAt",
         r.cancelled_at AS "cancelledAt",
         r.created_at AS "createdAt"
       FROM reservations r
       JOIN events e ON e.id = r.event_id
       WHERE r.user_id = $1
       ORDER BY r.created_at DESC`,
      [session.userId]
    );

    return NextResponse.json({ reservations: result.rows }, { status: 200 });
  } catch (err) {
    return handleUnexpectedError(err);
  }
}
