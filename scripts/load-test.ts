import "dotenv/config";
import { randomUUID } from "node:crypto";

const BASE_URL = (
  process.env.API_BASE_URL ||
  process.env.BASE_URL ||
  "http://localhost:3000"
).replace(/\/$/, "");

interface LoadUser {
  id: string;
  email: string;
  cookie: string;
}

function extractSessionCookie(headers: Headers): string {
  const setCookies =
    typeof headers.getSetCookie === "function"
      ? headers.getSetCookie()
      : [headers.get("set-cookie") ?? ""].filter(Boolean);

  for (const raw of setCookies) {
    const match = raw.match(/(?:^|,\s*)session=([^;]+)/);
    if (match) {
      return `session=${match[1]}`;
    }
  }
  throw new Error("Expected Set-Cookie header containing session token");
}

async function requestJson<T = Record<string, unknown>>(
  path: string,
  options: {
    method?: string;
    cookie?: string;
    body?: unknown;
  } = {}
): Promise<{ status: number; headers: Headers; data: T }> {
  const headers: Record<string, string> = {};
  if (options.cookie) headers["Cookie"] = options.cookie;
  if (options.body !== undefined) headers["Content-Type"] = "application/json";

  const res = await fetch(`${BASE_URL}${path}`, {
    method: options.method ?? "GET",
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  const text = await res.text();
  const data = (text ? JSON.parse(text) : {}) as T;
  return { status: res.status, headers: res.headers, data };
}

async function signupUsers(count: number): Promise<LoadUser[]> {
  const runId = `${Date.now()}-${randomUUID().slice(0, 6)}`;
  const password = "LoadTestPassword123!";

  return Promise.all(
    Array.from({ length: count }, async (_, idx) => {
      const email = `load-${runId}-${idx}@example.test`;
      const res = await requestJson<{
        user?: { id: string; email: string };
        error?: { code?: string; message?: string };
      }>("/api/auth/signup", {
        method: "POST",
        body: { email, password, name: `Load User ${idx}` },
      });

      if (res.status !== 201 || !res.data.user) {
        throw new Error(
          `Signup failed for user ${idx} (${res.status}): ${JSON.stringify(res.data)}`
        );
      }

      return {
        id: res.data.user.id,
        email: res.data.user.email,
        cookie: extractSessionCookie(res.headers),
      };
    })
  );
}

async function main() {
  console.log(`Target BASE_URL: ${BASE_URL}`);
  console.log("Signing up 20 load-test users...");
  const users = await signupUsers(20);

  const startsAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
  const eventRes = await requestJson<{ id?: string; error?: unknown }>("/api/events", {
    method: "POST",
    cookie: users[0].cookie,
    body: {
      name: `Load Test Concert (${randomUUID().slice(0, 8)})`,
      venue: "Concurrency Stress Arena",
      startsAt,
      capacity: 10,
    },
  });

  if (eventRes.status !== 201 || !eventRes.data.id) {
    throw new Error(
      `Failed to create capacity-10 event (${eventRes.status}): ${JSON.stringify(eventRes.data)}`
    );
  }
  const eventId = eventRes.data.id;
  console.log(`Created capacity-10 event: ${eventId}`);

  console.log("Firing 200 concurrent 1-seat hold requests across 20 users...");
  const startedAt = Date.now();
  const holdResponses = await Promise.all(
    Array.from({ length: 200 }, (_, i) =>
      requestJson(`/api/events/${eventId}/holds`, {
        method: "POST",
        cookie: users[i % users.length].cookie,
        body: { seats: 1 },
      })
    )
  );
  const elapsedMs = Date.now() - startedAt;

  let successes = 0;
  let conflicts409 = 0;
  let errors5xx = 0;
  const otherStatuses: Record<number, number> = {};

  for (const res of holdResponses) {
    if (res.status === 201) {
      successes += 1;
    } else if (res.status === 409) {
      conflicts409 += 1;
    } else if (res.status >= 500) {
      errors5xx += 1;
    } else {
      otherStatuses[res.status] = (otherStatuses[res.status] ?? 0) + 1;
    }
  }

  const reconcileRes = await requestJson<{
    eventId: string;
    capacity: number;
    activeHolds: number;
    confirmed: number;
    available: number;
    expiredUnswept: number;
    ok: boolean;
  }>(`/api/events/${eventId}/reconcile`, {
    cookie: users[0].cookie,
  });

  if (reconcileRes.status !== 200) {
    throw new Error(
      `Reconcile check failed (${reconcileRes.status}): ${JSON.stringify(reconcileRes.data)}`
    );
  }

  const rec = reconcileRes.data;
  const otherCount = Object.values(otherStatuses).reduce((a, b) => a + b, 0);
  const passed =
    successes === 10 &&
    conflicts409 === 190 &&
    errors5xx === 0 &&
    otherCount === 0 &&
    rec.ok === true &&
    rec.available === 0;

  console.log("\n--- Load Test Summary ---");
  console.log(`Elapsed:       ${elapsedMs} ms`);
  console.log(`201 Successes: ${successes}`);
  console.log(`409 Conflicts: ${conflicts409}`);
  console.log(`5xx Errors:    ${errors5xx}`);
  if (otherCount > 0) {
    console.log(`Other Status:  ${JSON.stringify(otherStatuses)}`);
  }
  console.log(`Reconcile:     ${JSON.stringify(rec)}`);
  console.log(`Result:        ${passed ? "PASS" : "FAIL"}`);

  if (!passed) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error("Load test aborted:", err);
  process.exit(1);
});
