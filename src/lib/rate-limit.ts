import { NextResponse } from "next/server";
import { apiError } from "./errors";

interface WindowEntry {
  count: number;
  resetAt: number;
}

/**
 * Simple in-memory fixed-window rate limiter for auth endpoints.
 *
 * Serverless tradeoff: state lives in a single Node process memory Map, so on
 * serverless/multi-instance deployments (e.g. Vercel) each warm instance tracks
 * its own counter and cold starts reset it. For strict distributed rate limiting,
 * replace this with a shared store such as Redis/Upstash.
 */
const buckets = new Map<string, WindowEntry>();

const WINDOW_MS = 60_000;
const MAX_REQUESTS = 20;

export function getClientIp(req: Request): string {
  const forwarded = req.headers.get("x-forwarded-for");
  if (forwarded) {
    return forwarded.split(",")[0].trim();
  }
  return req.headers.get("x-real-ip") ?? "unknown";
}

export function checkAuthRateLimit(req: Request, action: "login" | "signup"): NextResponse | null {
  if (process.env.DISABLE_RATE_LIMIT === "1") {
    return null;
  }

  const key = `${action}:${getClientIp(req)}`;
  const now = Date.now();
  const current = buckets.get(key);

  if (!current || current.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + WINDOW_MS });
    return null;
  }

  if (current.count >= MAX_REQUESTS) {
    const retryAfterSec = Math.max(1, Math.ceil((current.resetAt - now) / 1000));
    return apiError(
      429,
      "RATE_LIMITED",
      "Too many authentication attempts. Please try again shortly.",
      { "Retry-After": String(retryAfterSec) }
    );
  }

  current.count += 1;
  return null;
}
