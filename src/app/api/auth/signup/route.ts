import { NextResponse } from "next/server";
import { z } from "zod";
import { getPool } from "@/lib/db";
import { hashPassword, setSessionCookie, signSessionToken } from "@/lib/auth";
import { apiError, handleUnexpectedError, parseBody } from "@/lib/errors";
import { checkAuthRateLimit } from "@/lib/rate-limit";

const signupSchema = z.object({
  email: z.string().trim().toLowerCase().email("Valid email is required").max(255),
  password: z.string().min(8, "Password must be at least 8 characters").max(128),
  name: z.string().trim().min(1, "Name is required").max(100),
});

export async function POST(req: Request) {
  try {
    const rateLimited = checkAuthRateLimit(req, "signup");
    if (rateLimited) return rateLimited;

    const parsed = await parseBody(req, signupSchema);
    if (!parsed.ok) return parsed.response;

    const { email, password, name } = parsed.data;
    const passwordHash = await hashPassword(password);

    let user: { id: string; email: string; name: string };
    try {
      const result = await getPool().query<{ id: string; email: string; name: string }>(
        `INSERT INTO users (email, password_hash, name)
         VALUES ($1, $2, $3)
         RETURNING id, email, name`,
        [email, passwordHash, name]
      );
      user = result.rows[0];
    } catch (err: unknown) {
      const pgCode = (err as { code?: string })?.code;
      if (pgCode === "23505") {
        return apiError(409, "EMAIL_EXISTS", "An account with this email already exists");
      }
      throw err;
    }

    const token = await signSessionToken({
      userId: user.id,
      email: user.email,
      name: user.name,
    });

    const res = NextResponse.json({ user }, { status: 201 });
    setSessionCookie(res, token);
    return res;
  } catch (err) {
    return handleUnexpectedError(err);
  }
}
