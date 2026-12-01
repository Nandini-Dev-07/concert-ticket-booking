import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { getPool } from "@/lib/db";
import { apiError, handleUnexpectedError } from "@/lib/errors";

function isAuthorizedCron(req: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;

  const authHeader = req.headers.get("authorization");
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return false;
  }

  const token = authHeader.slice("Bearer ".length);
  const expectedBuf = Buffer.from(secret);
  const actualBuf = Buffer.from(token);
  if (expectedBuf.length !== actualBuf.length) {
    return false;
  }
  return timingSafeEqual(expectedBuf, actualBuf);
}

async function runSweep(req: Request): Promise<NextResponse> {
  try {
    if (!isAuthorizedCron(req)) {
      return apiError(401, "UNAUTHORIZED", "Invalid or missing cron secret");
    }

    // G2(b): This sweeper is ONLY for database tidiness (marking old held rows as
    // 'expired' so stale rows don't accumulate). Correctness NEVER depends on it:
    // every availability query and confirm/read check excludes held rows where
    // expires_at <= now() directly in SQL.
    const result = await getPool().query(
      `UPDATE reservations
       SET status = 'expired'
       WHERE status = 'held' AND expires_at <= now()`
    );

    return NextResponse.json({ swept: result.rowCount ?? 0 }, { status: 200 });
  } catch (err) {
    return handleUnexpectedError(err);
  }
}

export async function GET(req: Request) {
  return runSweep(req);
}

export async function POST(req: Request) {
  return runSweep(req);
}
