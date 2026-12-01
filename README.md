# Concert Ticket Booking Backend

Backend API for a concert ticket booking system built with Next.js 15 App Router, TypeScript, and PostgreSQL (Neon pooled connection via `pg` `Pool`, raw SQL, no ORM).

## How G1–G5 are enforced

All capacity, TTL, idempotency, and ownership invariants are enforced in PostgreSQL rather than in-memory JavaScript checks. A single shared SQL counting rule (`countsAgainstCapacitySql` in `src/lib/sql.ts`) defines which reservations occupy capacity:

```sql
status = 'confirmed' OR (status = 'held' AND expires_at > now())
```

- **G1 — No oversell (`POST /api/events/:id/holds`)**: Runs inside a single transaction that locks the target event row with `SELECT capacity, (starts_at <= now()) AS already_started FROM events WHERE id = $1 FOR UPDATE`. Concurrent claims on the same event serialize on that row lock (other events are unaffected), sum active seats via the counting rule, reject with `409 SOLD_OUT` if `used + seats > capacity`, and insert the hold with `expires_at = now() + make_interval(secs => $ttl)`.
- **G2 — Holds self-release (lazy + optional sweeper)**: Every availability query, hold check, and confirm check compares `expires_at` against PostgreSQL `now()`, so expired holds stop counting the instant TTL elapses with zero background workers. `GET/POST /api/me/reservations` projects effective status in SQL (`CASE WHEN status = 'held' AND expires_at <= now() THEN 'expired' ELSE status END`). `GET/POST /api/cron/sweep` (`Authorization: Bearer CRON_SECRET`) marks stale holds as `'expired'` for tidiness only; correctness never depends on it.
- **G3 — Idempotent confirm (`POST /api/holds/:id/confirm`)**: Requires an `Idempotency-Key` header (8–128 chars) and locks only the reservation row (`SELECT ... FROM reservations WHERE id = $1 AND user_id = $2 FOR UPDATE`). No event lock is needed because `held -> confirmed` keeps the active seat count unchanged. Parallel retries serialize on the row lock: the first confirms (`201`) and stores `idempotency_key`; retries with the same key return the stored booking (`200`, `Idempotent-Replay: true`); a different key on an already-confirmed row returns `409`; expired holds return `410`; reusing a key across different reservations hits the partial unique index `UNIQUE (user_id, idempotency_key) WHERE idempotency_key IS NOT NULL` (Postgres `23505` -> `409`).
- **G4 — Owners only**: Every reservation read, confirm, and cancel query filters by `AND user_id = $session` inside SQL using the verified JWT session user ID (never a `userId` from the request body). Missing or another user's rows uniformly return `404` without leaking existence.
- **G5 — Reconcile (`GET /api/events/:id/reconcile`)**: Aggregates `activeHolds`, `confirmed`, `available`, and `expiredUnswept` directly from raw `reservations` rows in one SQL query using `FILTER` and `now()`, independent of the `/api/events` list query, returning `ok = (available >= 0 AND activeHolds + confirmed <= capacity)`.

## Run locally / run tests

### 1. Configure environment

Copy `.env.example` to `.env` and fill in your Neon pooled `DATABASE_URL`, `JWT_SECRET`, and `CRON_SECRET`:

```bash
cp .env.example .env
```

### 2. Install, migrate, and seed

```bash
npm install
npm run migrate
npm run seed
```

### 3. Run the server and test suite

The Vitest suite runs against `BASE_URL` (default `http://localhost:3000`). Start the Next.js server with `HOLD_TTL_SECONDS=120` (so queued concurrency tests never expire mid-flight), fast `BCRYPT_ROUNDS` for test signup setup, and rate limiting disabled:

**PowerShell:**
```powershell
$env:HOLD_TTL_SECONDS="120"
$env:BCRYPT_ROUNDS="4"
$env:DISABLE_RATE_LIMIT="1"
$env:CRON_SECRET="test-cron-secret"
npm run dev
```

In a second terminal:
```powershell
$env:BASE_URL="http://localhost:3000"
$env:CRON_SECRET="test-cron-secret"
npm test
```

**bash/zsh:**
```bash
HOLD_TTL_SECONDS=120 BCRYPT_ROUNDS=4 DISABLE_RATE_LIMIT=1 CRON_SECRET=test-cron-secret npm run dev
```

In a second terminal:
```bash
BASE_URL=http://localhost:3000 CRON_SECRET=test-cron-secret npm test
```

## Tradeoffs & Notes

- **Per-event `FOR UPDATE` row lock**: Serializes concurrent holds per event without locking the whole `reservations` table or using `SERIALIZABLE` retries. Tradeoff: high contention on a single viral concert queues transactions on that one row, so keeping the locked transaction strictly to two fast SQL statements (no bcrypt, no external calls) is critical.
- **In-memory auth rate limiter (`src/lib/rate-limit.ts`)**: Simple fixed-window `Map` per Node instance. On serverless/multi-instance hosting, counters are not shared across instances or cold starts; swap for Redis/Upstash for strict global limits.
- **Partial unique index for idempotency**: `(user_id, idempotency_key) WHERE idempotency_key IS NOT NULL` lets the database enforce cross-reservation key reuse atomically without blocking unconfirmed holds (`NULL` keys).
