import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSession } from "@/lib/auth";
import { getPool } from "@/lib/db";
import { handleUnexpectedError, parseBody } from "@/lib/errors";
import { countsAgainstCapacitySql } from "@/lib/sql";

const createEventSchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(200),
  venue: z.string().trim().max(200).nullable().optional(),
  startsAt: z.string().datetime({ offset: true, message: "startsAt must be an ISO-8601 datetime" }),
  capacity: z.number().int().min(1).max(100_000),
});

export async function GET() {
  try {
    await requireSession();

    const result = await getPool().query<{
      id: string;
      name: string;
      venue: string | null;
      startsAt: string;
      capacity: number;
      held: number;
      confirmed: number;
      available: number;
    }>(
      `SELECT
         e.id,
         e.name,
         e.venue,
         e.starts_at AS "startsAt",
         e.capacity,
         COALESCE(SUM(r.seats) FILTER (WHERE r.status = 'held' AND r.expires_at > now()), 0)::int AS held,
         COALESCE(SUM(r.seats) FILTER (WHERE r.status = 'confirmed'), 0)::int AS confirmed,
         (e.capacity - COALESCE(SUM(r.seats) FILTER (WHERE ${countsAgainstCapacitySql("r")}), 0))::int AS available
       FROM events e
       LEFT JOIN reservations r ON r.event_id = e.id
       GROUP BY e.id
       ORDER BY e.starts_at ASC, e.created_at ASC`
    );

    return NextResponse.json({ events: result.rows }, { status: 200 });
  } catch (err) {
    return handleUnexpectedError(err);
  }
}

export async function POST(req: Request) {
  try {
    const session = await requireSession();

    const parsed = await parseBody(req, createEventSchema);
    if (!parsed.ok) return parsed.response;

    const { name, venue, startsAt, capacity } = parsed.data;
    const result = await getPool().query<{
      id: string;
      name: string;
      venue: string | null;
      startsAt: string;
      capacity: number;
    }>(
      `INSERT INTO events (name, venue, starts_at, capacity, organiser_id)
       VALUES ($1, $2, $3::timestamptz, $4, $5)
       RETURNING id, name, venue, starts_at AS "startsAt", capacity`,
      [name, venue ?? null, startsAt, capacity, session.userId]
    );

    const event = result.rows[0];
    return NextResponse.json(
      {
        ...event,
        held: 0,
        confirmed: 0,
        available: event.capacity,
      },
      { status: 201 }
    );
  } catch (err) {
    return handleUnexpectedError(err);
  }
}
