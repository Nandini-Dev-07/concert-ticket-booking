import { NextResponse } from "next/server";
import { requireSession } from "@/lib/auth";
import { withTransaction } from "@/lib/db";
import { ApiHttpError, apiError, handleUnexpectedError, uuidSchema } from "@/lib/errors";

interface CancelLookupRow {
  id: string;
  status: "held" | "confirmed" | "cancelled" | "expired";
  cancelled_at: string | null;
  is_expired: boolean;
}

export async function POST(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const session = await requireSession();

    const { id } = await context.params;
    const parsedId = uuidSchema.safeParse(id);
    if (!parsedId.success) {
      return apiError(400, "VALIDATION_ERROR", "Invalid reservation id");
    }

    const cancelled = await withTransaction(async (client) => {
      // No event lock is needed on cancel: cancelling only decreases the active
      // seat count, so it can never oversell capacity. Locking the reservation row
      // with AND user_id = $2 enforces G4 ownership and serializes double-cancels.
      const res = await client.query<CancelLookupRow>(
        `SELECT
           id,
           status,
           cancelled_at,
           (expires_at <= now()) AS is_expired
         FROM reservations
         WHERE id = $1 AND user_id = $2
         FOR UPDATE`,
        [parsedId.data, session.userId]
      );

      const row = res.rows[0];
      if (!row) {
        throw new ApiHttpError(404, "RESERVATION_NOT_FOUND", "Reservation not found");
      }

      if (row.status === "cancelled") {
        // Double-cancel is an idempotent 200 no-op.
        return {
          reservationId: row.id,
          status: row.status,
          cancelledAt: row.cancelled_at,
        };
      }

      if (row.status === "expired" || (row.status === "held" && row.is_expired)) {
        throw new ApiHttpError(409, "HOLD_EXPIRED", "Hold has already expired");
      }

      // Preserve expires_at for auditability; cancelled rows are excluded by the counting rule.
      const updated = await client.query<{
        id: string;
        status: string;
        cancelled_at: string;
      }>(
        `UPDATE reservations
         SET status = 'cancelled',
             cancelled_at = now()
         WHERE id = $1
         RETURNING id, status, cancelled_at`,
        [row.id]
      );

      const saved = updated.rows[0];
      return {
        reservationId: saved.id,
        status: saved.status,
        cancelledAt: saved.cancelled_at,
      };
    });

    return NextResponse.json(cancelled, { status: 200 });
  } catch (err) {
    return handleUnexpectedError(err);
  }
}
