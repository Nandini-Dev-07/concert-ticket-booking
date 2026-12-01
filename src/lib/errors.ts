import { NextResponse } from "next/server";
import { z } from "zod";

export const uuidSchema = z.string().uuid("Invalid UUID format");

export class ApiHttpError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function apiError(
  status: number,
  code: string,
  message: string,
  headers?: HeadersInit
): NextResponse {
  return NextResponse.json({ error: { code, message } }, { status, headers });
}

export async function parseBody<T extends z.ZodTypeAny>(
  req: Request,
  schema: T
): Promise<{ ok: true; data: z.infer<T> } | { ok: false; response: NextResponse }> {
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return {
      ok: false,
      response: apiError(400, "INVALID_JSON", "Request body must be valid JSON"),
    };
  }

  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0];
    const path = firstIssue?.path.length ? `${firstIssue.path.join(".")}: ` : "";
    const message = firstIssue ? `${path}${firstIssue.message}` : "Validation error";
    return {
      ok: false,
      response: apiError(400, "VALIDATION_ERROR", message),
    };
  }

  return { ok: true, data: parsed.data };
}

export function handleUnexpectedError(err: unknown): NextResponse {
  if (err instanceof ApiHttpError) {
    return apiError(err.status, err.code, err.message);
  }
  console.error("Unhandled API error:", err);
  return apiError(500, "INTERNAL_ERROR", "An unexpected error occurred");
}
