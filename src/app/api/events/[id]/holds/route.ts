import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSession } from "@/lib/auth";
import { withTransaction } from "@/lib/db";
import { ApiHttpError, apiError, handleUnexpectedError, parseBody, uuidSchema } from "@/lib/errors";
import { countsAgainstCapacitySql } from "@/lib/sql";

const createHoldSchema = z.object({
  seats: z.number().int().min(1).max(10),
});

function getHoldTtlSeconds(): number {
  const raw = process.env.HOLD_TTL_SECONDS;
  if (!raw) return 120;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed <= 0) return 120;
  return parsed;
}

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const session = await requireSession();

    const { id } = await context.params;
    const parsedId = uuidSchema.safeParse(id);
    if (!parsedId.success) {
      return apiError(400, "VALIDATION_ERROR", "Invalid event id");
    }

    const parsed = await parseBody(req, createHoldSchema);
    if (!parsed.ok) return parsed.response;

    const { seats } = parsed.data;
    const ttlSeconds = getHoldTtlSeconds();

    const hold = await withTransaction(async (client) => {
      // G1: Lock only this event's row (FOR UPDATE) so concurrent hold requests
      // for the same event serialize cleanly, while other events proceed in parallel.
      // We keep this locked section strictly to fast SQL queries (no hashing/network).
      const eventRes = await client.query<{
        capacity: number;
        already_started: boolean;
      }>(
        `SELECT capacity, (starts_at <= now()) AS already_started
         FROM events
         WHERE id = $1
         FOR UPDATE`,
        [parsedId.data]
      );

      const event = eventRes.rows[0];
      if (!event) {
        throw new ApiHttpError(404, "EVENT_NOT_FOUND", "Event not found");
      }

      if (event.already_started) {
        throw new ApiHttpError(409, "EVENT_STARTED", "Event has already started");
      }

      // Count active seats using the single shared counting rule + DB now().
      const usedRes = await client.query<{ used: number }>(
        `SELECT COALESCE(SUM(seats), 0)::int AS used
         FROM reservations
         WHERE event_id = $1 AND ${countsAgainstCapacitySql()}`,
        [parsedId.data]
      );

      const used = usedRes.rows[0].used;
      if (used + seats > event.capacity) {
        const remaining = Math.max(0, event.capacity - used);
        throw new ApiHttpError(
          409,
          "SOLD_OUT",
          `Not enough seats available (${remaining} remaining)`
        );
      }

      // Compute expires_at inside PostgreSQL so TTL never suffers from app clock skew.
      const insertRes = await client.query<{
        id: string;
        seats: number;
        expires_at: string;
        server_time: string;
      }>(
        `INSERT INTO reservations (event_id, user_id, seats, status, expires_at)
         VALUES ($1, $2, $3, 'held', now() + make_interval(secs => $4))
         RETURNING id, seats, expires_at, now() AS server_time`,
        [parsedId.data, session.userId, seats, ttlSeconds]
      );

      return insertRes.rows[0];
    });

    return NextResponse.json(
      {
        holdId: hold.id,
        seats: hold.seats,
        expiresAt: hold.expires_at,
        ttlSeconds,
        serverTime: hold.server_time,
      },
      { status: 201 }
    );
  } catch (err) {
    return handleUnexpectedError(err);
  }
}
