import { NextResponse } from "next/server";
import { z } from "zod";
import { getPool } from "@/lib/db";
import { setSessionCookie, signSessionToken, verifyPassword } from "@/lib/auth";
import { apiError, handleUnexpectedError, parseBody } from "@/lib/errors";
import { checkAuthRateLimit } from "@/lib/rate-limit";

const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email("Valid email is required").max(255),
  password: z.string().min(1, "Password is required").max(128),
});

export async function POST(req: Request) {
  try {
    const rateLimited = checkAuthRateLimit(req, "login");
    if (rateLimited) return rateLimited;

    const parsed = await parseBody(req, loginSchema);
    if (!parsed.ok) return parsed.response;

    const { email, password } = parsed.data;
    const result = await getPool().query<{
      id: string;
      email: string;
      name: string;
      password_hash: string;
    }>(
      `SELECT id, email, name, password_hash
       FROM users
       WHERE email = $1
       LIMIT 1`,
      [email]
    );

    const user = result.rows[0];
    if (!user || !(await verifyPassword(password, user.password_hash))) {
      return apiError(401, "INVALID_CREDENTIALS", "Invalid credentials");
    }

    const token = await signSessionToken({
      userId: user.id,
      email: user.email,
      name: user.name,
    });

    const res = NextResponse.json(
      { user: { id: user.id, email: user.email, name: user.name } },
      { status: 200 }
    );
    setSessionCookie(res, token);
    return res;
  } catch (err) {
    return handleUnexpectedError(err);
  }
}
