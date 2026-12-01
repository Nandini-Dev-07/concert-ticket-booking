import { NextResponse } from "next/server";
import { requireSession } from "@/lib/auth";
import { handleUnexpectedError } from "@/lib/errors";

export async function GET() {
  try {
    const session = await requireSession();
    return NextResponse.json(
      { user: { id: session.userId, email: session.email, name: session.name } },
      { status: 200 }
    );
  } catch (err) {
    return handleUnexpectedError(err);
  }
}
