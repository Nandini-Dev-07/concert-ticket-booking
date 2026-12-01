import "dotenv/config";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const rawBaseUrl = process.env["BASE_URL"];
const BASE_URL = (
  (rawBaseUrl && rawBaseUrl !== "/" ? rawBaseUrl : "") ||
  process.env["API_BASE_URL"] ||
  "http://localhost:3000"
).replace(/\/$/, "");
const CRON_SECRET = process.env.CRON_SECRET ?? "test-cron-secret";

const testDbPool = (() => {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error("DATABASE_URL environment variable is required to run tests");
  }
  return new Pool({ connectionString, max: 5 });
})();

async function forceExpireHold(holdId: string): Promise<void> {
  const result = await testDbPool.query(
    `UPDATE reservations SET expires_at = now() - interval '1 second' WHERE id = $1`,
    [holdId]
  );
  expect(result.rowCount).toBe(1);
}

interface TestUser {
  id: string;
  email: string;
  name: string;
  cookie: string;
}

interface ApiResult<T = unknown> {
  status: number;
  headers: Headers;
  data: T;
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
  throw new Error("Expected Set-Cookie header with session token");
}

async function api<T = Record<string, unknown>>(
  path: string,
  options: {
    method?: string;
    cookie?: string;
    headers?: Record<string, string>;
    body?: unknown;
  } = {}
): Promise<ApiResult<T>> {
  const headers: Record<string, string> = {
    ...(options.headers ?? {}),
  };
  if (options.cookie) {
    headers["Cookie"] = options.cookie;
  }
  if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
  }

  const res = await fetch(`${BASE_URL}${path}`, {
    method: options.method ?? "GET",
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  const text = await res.text();
  const data = (text ? JSON.parse(text) : {}) as T;
  return { status: res.status, headers: res.headers, data };
}

async function createAndLoginUsers(count: number): Promise<TestUser[]> {
  const runId = `${Date.now()}-${randomUUID().slice(0, 8)}`;
  const password = "TestPassword123!";

  const users = await Promise.all(
    Array.from({ length: count }, async (_, idx) => {
      const email = `loaduser-${runId}-${idx}@example.test`;
      const name = `Load User ${idx}`;

      const signup = await api<{ user: { id: string; email: string; name: string } }>(
        "/api/auth/signup",
        {
          method: "POST",
          body: { email, password, name },
        }
      );
      if (signup.status !== 201) {
        throw new Error(`Signup failed (${signup.status}): ${JSON.stringify(signup.data)}`);
      }

      const login = await api<{ user: { id: string; email: string; name: string } }>(
        "/api/auth/login",
        {
          method: "POST",
          body: { email: email.toUpperCase(), password }, // Also exercises case-insensitive login
        }
      );
      if (login.status !== 200) {
        throw new Error(`Login failed (${login.status}): ${JSON.stringify(login.data)}`);
      }

      return {
        id: login.data.user.id,
        email: login.data.user.email,
        name: login.data.user.name,
        cookie: extractSessionCookie(login.headers),
      };
    })
  );

  return users;
}

async function createEvent(
  organiser: TestUser,
  capacity: number,
  namePrefix = "Concert"
): Promise<string> {
  const startsAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
  const res = await api<{ id: string }>("/api/events", {
    method: "POST",
    cookie: organiser.cookie,
    body: {
      name: `${namePrefix}-${randomUUID().slice(0, 8)}`,
      venue: "Concurrency Arena",
      startsAt,
      capacity,
    },
  });
  expect(res.status).toBe(201);
  return res.data.id;
}

describe("Concert ticket booking concurrency & guarantees", () => {
  let users: TestUser[] = [];

  beforeAll(async () => {
    users = await createAndLoginUsers(20);
  });

  afterAll(async () => {
    await testDbPool.end();
  });

  it("1. 200 parallel 1-seat holds on capacity 10 -> 10 succeed (201), 190 fail (409), reconcile ok & available=0", async () => {
    const eventId = await createEvent(users[0], 10, "Spike200");

    const responses = await Promise.all(
      Array.from({ length: 200 }, (_, i) =>
        api(`/api/events/${eventId}/holds`, {
          method: "POST",
          cookie: users[i % users.length].cookie,
          body: { seats: 1 },
        })
      )
    );

    const created = responses.filter((r) => r.status === 201);
    const conflicts = responses.filter((r) => r.status === 409);

    expect(created.length).toBe(10);
    expect(conflicts.length).toBe(190);

    const reconcile = await api<{
      capacity: number;
      activeHolds: number;
      confirmed: number;
      available: number;
      ok: boolean;
    }>(`/api/events/${eventId}/reconcile`, { cookie: users[0].cookie });

    expect(reconcile.status).toBe(200);
    expect(reconcile.data.ok).toBe(true);
    expect(reconcile.data.capacity).toBe(10);
    expect(reconcile.data.activeHolds).toBe(10);
    expect(reconcile.data.confirmed).toBe(0);
    expect(reconcile.data.available).toBe(0);
  });

  it("2. Last seat race: capacity 1, 2 users hold simultaneously -> exactly one 201 and one 409", async () => {
    const eventId = await createEvent(users[0], 1, "LastSeat");

    const [r1, r2] = await Promise.all([
      api(`/api/events/${eventId}/holds`, {
        method: "POST",
        cookie: users[0].cookie,
        body: { seats: 1 },
      }),
      api(`/api/events/${eventId}/holds`, {
        method: "POST",
        cookie: users[1].cookie,
        body: { seats: 1 },
      }),
    ]);

    const statuses = [r1.status, r2.status].sort((a, b) => a - b);
    expect(statuses).toEqual([201, 409]);
  });

  it("3. Multi-seat: capacity 10, parallel holds of mixed sizes (1-4) -> total held never exceeds 10", async () => {
    const eventId = await createEvent(users[0], 10, "MultiSeat");
    const sizes = [4, 3, 4, 2, 1, 3, 2, 4, 1, 3, 2, 4, 1, 2, 3, 4];

    const responses = await Promise.all(
      sizes.map((seats, i) =>
        api<{ holdId: string; seats: number }>(`/api/events/${eventId}/holds`, {
          method: "POST",
          cookie: users[i % users.length].cookie,
          body: { seats },
        })
      )
    );

    const succeeded = responses.filter((r) => r.status === 201);
    const totalClaimed = succeeded.reduce((sum, r) => sum + r.data.seats, 0);

    expect(totalClaimed).toBeLessThanOrEqual(10);
    expect(totalClaimed).toBeGreaterThan(0);

    const reconcile = await api<{
      activeHolds: number;
      available: number;
      ok: boolean;
    }>(`/api/events/${eventId}/reconcile`, { cookie: users[0].cookie });

    expect(reconcile.status).toBe(200);
    expect(reconcile.data.ok).toBe(true);
    expect(reconcile.data.activeHolds).toBe(totalClaimed);
    expect(reconcile.data.available).toBe(10 - totalClaimed);
  });

  it("4. Expiry: expired holds self-release without sweeper, and sweeper leaves availability counts unchanged", async () => {
    const eventId = await createEvent(users[0], 5, "ExpiryTest");

    const holdRes = await api<{ holdId: string; ttlSeconds: number }>(
      `/api/events/${eventId}/holds`,
      {
        method: "POST",
        cookie: users[0].cookie,
        body: { seats: 5 },
      }
    );
    expect(holdRes.status).toBe(201);

    const blockedRes = await api(`/api/events/${eventId}/holds`, {
      method: "POST",
      cookie: users[1].cookie,
      body: { seats: 1 },
    });
    expect(blockedRes.status).toBe(409);

    // Force DB expiry directly so long-running concurrency tests can keep HOLD_TTL_SECONDS=120.
    await forceExpireHold(holdRes.data.holdId);

    // User 0's read should report the expired hold as 'expired' (G2).
    const myResBeforeSweep = await api<{
      reservations: Array<{ id: string; status: string }>;
    }>("/api/me/reservations", { cookie: users[0].cookie });
    expect(myResBeforeSweep.status).toBe(200);
    const expiredEntry = myResBeforeSweep.data.reservations.find(
      (r) => r.id === holdRes.data.holdId
    );
    expect(expiredEntry?.status).toBe("expired");

    // New hold succeeds immediately with zero sweeper involvement.
    const nextHold = await api<{ holdId: string }>(`/api/events/${eventId}/holds`, {
      method: "POST",
      cookie: users[1].cookie,
      body: { seats: 3 },
    });
    expect(nextHold.status).toBe(201);

    const beforeSweep = await api<{
      activeHolds: number;
      confirmed: number;
      available: number;
      expiredUnswept: number;
      ok: boolean;
    }>(`/api/events/${eventId}/reconcile`, { cookie: users[0].cookie });
    expect(beforeSweep.data.ok).toBe(true);
    expect(beforeSweep.data.activeHolds).toBe(3);
    expect(beforeSweep.data.available).toBe(2);
    expect(beforeSweep.data.expiredUnswept).toBeGreaterThanOrEqual(5);

    const sweepRes = await api<{ swept: number }>("/api/cron/sweep", {
      method: "POST",
      headers: { Authorization: `Bearer ${CRON_SECRET}` },
    });
    expect(sweepRes.status).toBe(200);
    expect(sweepRes.data.swept).toBeGreaterThanOrEqual(1);

    const afterSweep = await api<{
      activeHolds: number;
      confirmed: number;
      available: number;
      expiredUnswept: number;
      ok: boolean;
    }>(`/api/events/${eventId}/reconcile`, { cookie: users[0].cookie });
    expect(afterSweep.data.ok).toBe(true);
    expect(afterSweep.data.activeHolds).toBe(beforeSweep.data.activeHolds);
    expect(afterSweep.data.confirmed).toBe(beforeSweep.data.confirmed);
    expect(afterSweep.data.available).toBe(beforeSweep.data.available);
    expect(afterSweep.data.expiredUnswept).toBe(0);
  });

  it("5. Idempotency: 5 parallel confirms with same key -> 1x 201 + 4x 200 replay, same key on different hold -> 409", async () => {
    const eventId = await createEvent(users[0], 10, "Idempotency");

    const hold1 = await api<{ holdId: string }>(`/api/events/${eventId}/holds`, {
      method: "POST",
      cookie: users[0].cookie,
      body: { seats: 2 },
    });
    expect(hold1.status).toBe(201);

    const idemKey = `idem-${randomUUID()}`;
    const confirms = await Promise.all(
      Array.from({ length: 5 }, () =>
        api<{ bookingId: string }>(`/api/holds/${hold1.data.holdId}/confirm`, {
          method: "POST",
          cookie: users[0].cookie,
          headers: { "Idempotency-Key": idemKey },
        })
      )
    );

    const created = confirms.filter((r) => r.status === 201);
    const replays = confirms.filter((r) => r.status === 200);
    expect(created.length).toBe(1);
    expect(replays.length).toBe(4);
    for (const replay of replays) {
      expect(replay.headers.get("idempotent-replay")).toBe("true");
    }

    const bookingIds = new Set(confirms.map((r) => r.data.bookingId));
    expect(bookingIds.size).toBe(1);
    expect(bookingIds.has(hold1.data.holdId)).toBe(true);

    // Verify via My Bookings that exactly one row is confirmed for this hold.
    const myRes = await api<{
      reservations: Array<{ id: string; status: string }>;
    }>("/api/me/reservations", { cookie: users[0].cookie });
    const matching = myRes.data.reservations.filter((r) => r.id === hold1.data.holdId);
    expect(matching.length).toBe(1);
    expect(matching[0].status).toBe("confirmed");

    // Reusing the same Idempotency-Key on a different hold must return 409.
    const hold2 = await api<{ holdId: string }>(`/api/events/${eventId}/holds`, {
      method: "POST",
      cookie: users[0].cookie,
      body: { seats: 1 },
    });
    expect(hold2.status).toBe(201);

    const reuseRes = await api(`/api/holds/${hold2.data.holdId}/confirm`, {
      method: "POST",
      cookie: users[0].cookie,
      headers: { "Idempotency-Key": idemKey },
    });
    expect(reuseRes.status).toBe(409);
  });

  it("6. Confirm after expiry -> 410 HOLD_EXPIRED", async () => {
    const eventId = await createEvent(users[0], 5, "ConfirmExpired");

    const hold = await api<{ holdId: string; ttlSeconds: number }>(
      `/api/events/${eventId}/holds`,
      {
        method: "POST",
        cookie: users[0].cookie,
        body: { seats: 1 },
      }
    );
    expect(hold.status).toBe(201);

    await forceExpireHold(hold.data.holdId);

    const confirmRes = await api<{ error: { code: string } }>(
      `/api/holds/${hold.data.holdId}/confirm`,
      {
        method: "POST",
        cookie: users[0].cookie,
        headers: { "Idempotency-Key": `expired-${randomUUID()}` },
      }
    );
    expect(confirmRes.status).toBe(410);
    expect(confirmRes.data.error.code).toBe("HOLD_EXPIRED");
  });

  it("7. Ownership (G4): user B cannot confirm, cancel, or read user A's hold or booking -> 404", async () => {
    const userA = users[2];
    const userB = users[3];
    const eventId = await createEvent(userA, 10, "Ownership");

    // User A creates a hold
    const holdRes = await api<{ holdId: string }>(`/api/events/${eventId}/holds`, {
      method: "POST",
      cookie: userA.cookie,
      body: { seats: 2 },
    });
    expect(holdRes.status).toBe(201);
    const holdId = holdRes.data.holdId;

    // User B tries to confirm and cancel user A's hold -> 404
    const bConfirmHold = await api(`/api/holds/${holdId}/confirm`, {
      method: "POST",
      cookie: userB.cookie,
      headers: { "Idempotency-Key": `steal-${randomUUID()}` },
    });
    expect(bConfirmHold.status).toBe(404);

    const bCancelHold = await api(`/api/reservations/${holdId}/cancel`, {
      method: "POST",
      cookie: userB.cookie,
    });
    expect(bCancelHold.status).toBe(404);

    // User B's reservations do not include user A's hold
    const bList1 = await api<{ reservations: Array<{ id: string }> }>("/api/me/reservations", {
      cookie: userB.cookie,
    });
    expect(bList1.data.reservations.some((r) => r.id === holdId)).toBe(false);

    // User A can still confirm their hold cleanly
    const aConfirm = await api(`/api/holds/${holdId}/confirm`, {
      method: "POST",
      cookie: userA.cookie,
      headers: { "Idempotency-Key": `own-${randomUUID()}` },
    });
    expect(aConfirm.status).toBe(201);

    // User B tries to cancel user A's confirmed booking -> 404
    const bCancelConfirmed = await api(`/api/reservations/${holdId}/cancel`, {
      method: "POST",
      cookie: userB.cookie,
    });
    expect(bCancelConfirmed.status).toBe(404);

    // User A's booking remains confirmed
    const aList = await api<{ reservations: Array<{ id: string; status: string }> }>(
      "/api/me/reservations",
      { cookie: userA.cookie }
    );
    const aBooking = aList.data.reservations.find((r) => r.id === holdId);
    expect(aBooking?.status).toBe("confirmed");
  });

  it("8. Cancel returns seats for both holds and confirmed bookings, and double-cancel is idempotent", async () => {
    const user = users[4];
    const eventId = await createEvent(user, 10, "CancelReturn");

    const holdA = await api<{ holdId: string }>(`/api/events/${eventId}/holds`, {
      method: "POST",
      cookie: user.cookie,
      body: { seats: 3 },
    });
    expect(holdA.status).toBe(201);

    const holdB = await api<{ holdId: string }>(`/api/events/${eventId}/holds`, {
      method: "POST",
      cookie: user.cookie,
      body: { seats: 4 },
    });
    expect(holdB.status).toBe(201);

    const confirmB = await api(`/api/holds/${holdB.data.holdId}/confirm`, {
      method: "POST",
      cookie: user.cookie,
      headers: { "Idempotency-Key": `cancel-b-${randomUUID()}` },
    });
    expect(confirmB.status).toBe(201);

    let rec = await api<{ available: number; activeHolds: number; confirmed: number }>(
      `/api/events/${eventId}/reconcile`,
      { cookie: user.cookie }
    );
    expect(rec.data.activeHolds).toBe(3);
    expect(rec.data.confirmed).toBe(4);
    expect(rec.data.available).toBe(3);

    // Cancel holdA
    const cancelHold = await api(`/api/reservations/${holdA.data.holdId}/cancel`, {
      method: "POST",
      cookie: user.cookie,
    });
    expect(cancelHold.status).toBe(200);

    // Double-cancel holdA -> safe 200
    const doubleCancelHold = await api(`/api/reservations/${holdA.data.holdId}/cancel`, {
      method: "POST",
      cookie: user.cookie,
    });
    expect(doubleCancelHold.status).toBe(200);

    rec = await api(`/api/events/${eventId}/reconcile`, { cookie: user.cookie });
    expect(rec.data.activeHolds).toBe(0);
    expect(rec.data.confirmed).toBe(4);
    expect(rec.data.available).toBe(6);

    // Cancel confirmed booking B
    const cancelConfirmed = await api(`/api/reservations/${holdB.data.holdId}/cancel`, {
      method: "POST",
      cookie: user.cookie,
    });
    expect(cancelConfirmed.status).toBe(200);

    // Double-cancel confirmed booking B -> safe 200
    const doubleCancelConfirmed = await api(`/api/reservations/${holdB.data.holdId}/cancel`, {
      method: "POST",
      cookie: user.cookie,
    });
    expect(doubleCancelConfirmed.status).toBe(200);

    rec = await api(`/api/events/${eventId}/reconcile`, { cookie: user.cookie });
    expect(rec.data.activeHolds).toBe(0);
    expect(rec.data.confirmed).toBe(0);
    expect(rec.data.available).toBe(10);
  });

  it("9. Reconcile invariant holds after a randomized mix of ~150 holds/confirms/cancels", async () => {
    const eventId = await createEvent(users[0], 25, "ChaosMix");
    const ownedHolds: Array<{ id: string; user: TestUser }> = [];

    // Execute ~150 randomized operations in small concurrent waves
    for (let wave = 0; wave < 15; wave++) {
      const waveOps: Array<Promise<void>> = [];

      for (let j = 0; j < 10; j++) {
        const roll = Math.random();
        const user = users[(wave * 10 + j) % users.length];

        if (roll < 0.6 || ownedHolds.length === 0) {
          const seats = ((wave + j) % 4) + 1;
          waveOps.push(
            api<{ holdId: string }>(`/api/events/${eventId}/holds`, {
              method: "POST",
              cookie: user.cookie,
              body: { seats },
            }).then((res) => {
              if (res.status === 201) {
                ownedHolds.push({ id: res.data.holdId, user });
              }
            })
          );
        } else if (roll < 0.85) {
          const target = ownedHolds[Math.floor(Math.random() * ownedHolds.length)];
          waveOps.push(
            api(`/api/holds/${target.id}/confirm`, {
              method: "POST",
              cookie: target.user.cookie,
              headers: { "Idempotency-Key": `mix-${randomUUID()}` },
            }).then(() => undefined)
          );
        } else {
          const target = ownedHolds[Math.floor(Math.random() * ownedHolds.length)];
          waveOps.push(
            api(`/api/reservations/${target.id}/cancel`, {
              method: "POST",
              cookie: target.user.cookie,
            }).then(() => undefined)
          );
        }
      }

      await Promise.all(waveOps);
    }

    const reconcile = await api<{
      capacity: number;
      activeHolds: number;
      confirmed: number;
      available: number;
      ok: boolean;
    }>(`/api/events/${eventId}/reconcile`, { cookie: users[0].cookie });

    expect(reconcile.status).toBe(200);
    expect(reconcile.data.ok).toBe(true);
    expect(reconcile.data.available).toBe(
      reconcile.data.capacity - reconcile.data.activeHolds - reconcile.data.confirmed
    );
    expect(reconcile.data.available).toBeGreaterThanOrEqual(0);
    expect(reconcile.data.activeHolds + reconcile.data.confirmed).toBeLessThanOrEqual(
      reconcile.data.capacity
    );

    const eventDetail = await api<{
      capacity: number;
      held: number;
      confirmed: number;
      available: number;
    }>(`/api/events/${eventId}`, { cookie: users[0].cookie });

    expect(eventDetail.status).toBe(200);
    expect(eventDetail.data.held).toBe(reconcile.data.activeHolds);
    expect(eventDetail.data.confirmed).toBe(reconcile.data.confirmed);
    expect(eventDetail.data.available).toBe(reconcile.data.available);
  });

  it("10. Unauthenticated requests -> 401 across protected endpoints", async () => {
    const fakeId = randomUUID();

    const results = await Promise.all([
      api("/api/auth/me"),
      api("/api/events"),
      api("/api/events", {
        method: "POST",
        body: { name: "Unauth", startsAt: new Date(Date.now() + 86_400_000).toISOString(), capacity: 10 },
      }),
      api(`/api/events/${fakeId}`),
      api(`/api/events/${fakeId}/holds`, { method: "POST", body: { seats: 1 } }),
      api(`/api/events/${fakeId}/reconcile`),
      api(`/api/holds/${fakeId}/confirm`, {
        method: "POST",
        headers: { "Idempotency-Key": `unauth-${randomUUID()}` },
      }),
      api(`/api/reservations/${fakeId}/cancel`, { method: "POST" }),
      api("/api/me/reservations"),
      api("/api/cron/sweep", { method: "POST" }),
    ]);

    for (const res of results) {
      expect(res.status).toBe(401);
    }
  });
});
