import { NextResponse } from "next/server";
import { requireSession } from "@/lib/auth";
import { withTransaction } from "@/lib/db";
import { ApiHttpError, apiError, handleUnexpectedError, uuidSchema } from "@/lib/errors";

interface ReservationRow {
  id: string;
  event_id: string;
  user_id: string;
  seats: number;
  status: "held" | "confirmed" | "cancelled" | "expired";
  expires_at: string | null;
  idempotency_key: string | null;
  confirmed_at: string | null;
  is_expired: boolean;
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
      return apiError(400, "VALIDATION_ERROR", "Invalid hold id");
    }

    const idempotencyKey = req.headers.get("idempotency-key");
    if (!idempotencyKey) {
      return apiError(400, "MISSING_IDEMPOTENCY_KEY", "Idempotency-Key header is required");
    }
    if (idempotencyKey.length < 8 || idempotencyKey.length > 128) {
      return apiError(
        400,
        "INVALID_IDEMPOTENCY_KEY",
        "Idempotency-Key must be between 8 and 128 characters"
      );
    }

    const outcome = await withTransaction(async (client) => {
      // No event-level lock is needed at confirm time:
      // 1) Transitioning held -> confirmed does not change the active seat count under
      //    the counting rule, so event capacity cannot be violated here.
      // 2) Locking this single reservation row (FOR UPDATE) with AND user_id = $2
      //    enforces G4 ownership and serializes parallel confirm retries so N concurrent
      //    requests with the same key produce exactly one confirmed booking.
      const res = await client.query<ReservationRow>(
        `SELECT
           id,
           event_id,
           user_id,
           seats,
           status,
           expires_at,
           idempotency_key,
           confirmed_at,
           (expires_at <= now()) AS is_expired
         FROM reservations
         WHERE id = $1 AND user_id = $2
         FOR UPDATE`,
        [parsedId.data, session.userId]
      );

      const row = res.rows[0];
      if (!row) {
        // G4: Do not distinguish between missing and another user's reservation.
        throw new ApiHttpError(404, "RESERVATION_NOT_FOUND", "Reservation not found");
      }

      if (row.status === "confirmed") {
        if (row.idempotency_key === idempotencyKey) {
          return {
            kind: "replay" as const,
            booking: {
              bookingId: row.id,
              eventId: row.event_id,
              seats: row.seats,
              status: row.status,
              confirmedAt: row.confirmed_at,
              idempotencyKey: row.idempotency_key,
            },
          };
        }
        throw new ApiHttpError(
          409,
          "ALREADY_CONFIRMED",
          "Reservation is already confirmed with a different Idempotency-Key"
        );
      }

      if (row.status === "cancelled") {
        throw new ApiHttpError(409, "RESERVATION_CANCELLED", "Reservation was cancelled");
      }

      if (row.status === "expired") {
        return { kind: "expired" as const };
      }

      if (row.status === "held" && row.is_expired) {
        // Mark expired inside this transaction for tidiness; correctness still
        // holds without it because the counting rule checks expires_at > now().
        await client.query(`UPDATE reservations SET status = 'expired' WHERE id = $1`, [row.id]);
        return { kind: "expired" as const };
      }

      try {
        const updated = await client.query<{
          id: string;
          event_id: string;
          seats: number;
          status: string;
          confirmed_at: string;
          idempotency_key: string;
        }>(
          `UPDATE reservations
           SET status = 'confirmed',
               confirmed_at = now(),
               expires_at = NULL,
               idempotency_key = $1
           WHERE id = $2
           RETURNING id, event_id, seats, status, confirmed_at, idempotency_key`,
          [idempotencyKey, row.id]
        );

        const booking = updated.rows[0];
        return {
          kind: "confirmed" as const,
          booking: {
            bookingId: booking.id,
            eventId: booking.event_id,
            seats: booking.seats,
            status: booking.status,
            confirmedAt: booking.confirmed_at,
            idempotencyKey: booking.idempotency_key,
          },
        };
      } catch (err: unknown) {
        const pgCode = (err as { code?: string })?.code;
        if (pgCode === "23505") {
          throw new ApiHttpError(
            409,
            "IDEMPOTENCY_KEY_REUSED",
            "Idempotency-Key was already used for another reservation"
          );
        }
        throw err;
      }
    });

    if (outcome.kind === "expired") {
      return apiError(410, "HOLD_EXPIRED", "Hold has expired");
    }

    if (outcome.kind === "replay") {
      return NextResponse.json(outcome.booking, {
        status: 200,
        headers: { "Idempotent-Replay": "true" },
      });
    }

    return NextResponse.json(outcome.booking, { status: 201 });
  } catch (err) {
    return handleUnexpectedError(err);
  }
}
