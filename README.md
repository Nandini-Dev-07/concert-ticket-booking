# StagePass — Concert Ticket Booking System

Full-stack concert ticket booking system built with **Next.js 15 App Router**, **TypeScript**, **Tailwind CSS**, and **PostgreSQL on Neon** (`pg` `Pool`, raw SQL, no ORM).

- **Live URL**: `https://<your-vercel-domain>.vercel.app` *(replace after Vercel deployment)*

---

## How G1–G5 Are Enforced

All capacity, TTL, idempotency, and ownership invariants are enforced in PostgreSQL rather than in-memory JavaScript checks. A single shared SQL counting rule (`countsAgainstCapacitySql` in `src/lib/sql.ts`) defines which reservations occupy capacity:

```sql
status = 'confirmed' OR (status = 'held' AND expires_at > now())
```

- **G1 — No oversell (`POST /api/events/:id/holds`)**: Runs inside one database transaction that locks only the target event row (`SELECT capacity, (starts_at <= now()) AS already_started FROM events WHERE id = $1 FOR UPDATE`). Concurrent claims on the same concert serialize on that row lock (other concerts are unaffected), sum active seats via the counting rule, return `409 SOLD_OUT` if `used + seats > capacity`, and insert the hold with `expires_at = now() + make_interval(secs => $ttl)`.
- **G2 — Holds self-release (lazy + optional sweeper)**: Every availability query, hold check, and confirm check compares `expires_at` against PostgreSQL `now()`, so expired holds stop counting the instant TTL elapses with zero background workers. `GET /api/me/reservations` computes effective status in SQL (`CASE WHEN status = 'held' AND expires_at <= now() THEN 'expired' ELSE status END`). `GET/POST /api/cron/sweep` (`Authorization: Bearer CRON_SECRET`) marks stale rows as `'expired'` for tidiness only; correctness never depends on it.
- **G3 — Idempotent confirm (`POST /api/holds/:id/confirm`)**: Requires an `Idempotency-Key` header (8–128 chars) and locks only the reservation row (`SELECT ... FROM reservations WHERE id = $1 AND user_id = $2 FOR UPDATE`). No event lock is needed because `held -> confirmed` leaves the active seat count unchanged. Parallel retries serialize on the row lock: the first confirms (`201`) and stores `idempotency_key`; retries with the same key return the stored booking (`200`, `Idempotent-Replay: true`); a different key on an already-confirmed row returns `409`; expired holds return `410`; reusing a key across different reservations hits `UNIQUE (user_id, idempotency_key) WHERE idempotency_key IS NOT NULL` (Postgres `23505` -> `409`).
- **G4 — Owners only**: Every reservation read, confirm, and cancel query includes `AND user_id = $session` in SQL using the verified JWT session user ID (never a `userId` from the request body). Missing or another user's rows uniformly return `404`.
- **G5 — Reconcile (`GET /api/events/:id/reconcile`)**: Aggregates `activeHolds`, `confirmed`, `available`, and `expiredUnswept` directly from raw `reservations` rows in one query using `FILTER` and `now()`, independent of `/api/events`, verifying `ok = (available >= 0 AND activeHolds + confirmed <= capacity)`.

---

## Environment Variables

| Variable | Required | Default | Description |
| :--- | :--- | :--- | :--- |
| `DATABASE_URL` | Yes | — | Neon **pooled** PostgreSQL connection string (`?sslmode=require`). |
| `JWT_SECRET` | Yes (prod) | Dev fallback | Secret for HS256 JWT session cookies (use 32+ random chars in prod). |
| `CRON_SECRET` | Yes | — | Bearer secret required by `/api/cron/sweep` (and Vercel Cron). |
| `HOLD_TTL_SECONDS` | No | `120` | Hold duration in seconds (computed inside PostgreSQL via `now()`). |
| `BCRYPT_ROUNDS` | No | `10` (`4` in `test`) | Password hashing cost factor (set `4` locally when running load/Vitest suites). |
| `DISABLE_RATE_LIMIT` | No | unset | Set to `1` **for tests/local stress runs only** to bypass auth rate limiting. |
| `PG_POOL_MAX` | No | `5` (prod) / `10` (dev) | Max `pg` `Pool` connections per Node/serverless instance. |
| `API_BASE_URL` / `BASE_URL` | For tests | `http://localhost:3000` | Target URL for Vitest (`tests/booking.test.ts`) and `scripts/load-test.ts`. |

---

## Run Locally

### 1. Configure environment, migrate, and seed

```bash
cp .env.example .env
# Fill in DATABASE_URL, JWT_SECRET, CRON_SECRET

npm install
npm run migrate
npm run seed
```

### 2. Start the app

```bash
npm run dev
```

Visit `http://localhost:3000`, sign up or log in, browse `/events`, hold & confirm seats on `/events/[id]`, manage bookings on `/me`, or create concerts on `/events/new`.

---

## Running Tests & Load Test

### Integration & Concurrency Suite (Vitest)

Start the Next.js server with `HOLD_TTL_SECONDS=120` (so 200 serialized Neon holds don't expire mid-test), `BCRYPT_ROUNDS=4`, and `DISABLE_RATE_LIMIT=1`:

**PowerShell:**
```powershell
$env:HOLD_TTL_SECONDS="120"
$env:BCRYPT_ROUNDS="4"
$env:DISABLE_RATE_LIMIT="1"
$env:CRON_SECRET="test-cron-secret"
npm run dev
```

In a second terminal (make sure `DATABASE_URL` is set in `.env` or environment for the expiry SQL helper):
```powershell
$env:API_BASE_URL="http://localhost:3000"
$env:CRON_SECRET="test-cron-secret"
npm test
```

**bash/zsh:**
```bash
HOLD_TTL_SECONDS=120 BCRYPT_ROUNDS=4 DISABLE_RATE_LIMIT=1 CRON_SECRET=test-cron-secret npm run dev
```

```bash
API_BASE_URL=http://localhost:3000 CRON_SECRET=test-cron-secret npm test
```

### 200-Request Load Test (`scripts/load-test.ts`)

Signs up 20 users, creates a fresh capacity-10 event, fires 200 concurrent 1-seat holds, verifies `/api/events/:id/reconcile`, and prints `PASS` / `FAIL`:

```powershell
$env:API_BASE_URL="http://localhost:3000"   # or your live Vercel URL
npm run load-test
```

*(Note: `API_BASE_URL` is supported alongside `BASE_URL` because Vite/Vitest overrides `process.env.BASE_URL` internally.)*

---

## Deploying to Vercel + Neon

1. **Neon**: Use the **pooled** connection string (`-pooler...neon.tech/...?sslmode=require`) in Singapore (`sin1` region) and run `npm run migrate` (and optionally `npm run seed`) against it.
2. **Vercel Project Settings**:
   - `vercel.json` pins serverless functions to `"regions": ["sin1"]` (next to Neon) and configures a daily cron hitting `/api/cron/sweep` (`0 0 * * *`).
   - Add environment variables in Vercel: `DATABASE_URL` (pooled), `JWT_SECRET`, `CRON_SECRET`, and optionally `HOLD_TTL_SECONDS=120`. Do **not** set `DISABLE_RATE_LIMIT=1` in production.
3. **Deploy**: Push to GitHub and connect the repo in Vercel (or run `vercel --prod`).

---

## Known Limitations & Tradeoffs

- **In-memory auth rate limiter (`src/lib/rate-limit.ts`)**: Uses a per-process `Map`. On Vercel/serverless deployments, counters are not shared across warm instances and reset on cold starts. Swap in Redis/Upstash for strict global rate limiting.
- **Vercel Hobby cron cadence (`0 0 * * *`)**: Vercel Hobby limits cron jobs to once per day. Because G2 relies on PostgreSQL `now()` in the shared counting rule and `GET /api/me/reservations` projects effective status dynamically, expired holds release seats **immediately** when TTL elapses without waiting for the sweeper.
- **Per-event `FOR UPDATE` row lock**: Guarantees zero oversell cleanly without `SERIALIZABLE` retry loops, at the cost of serializing concurrent claims on the same viral event.

---

## Live Site Manual QA Checklist

- [ ] **Auth guard & redirects**: Visiting `/`, `/events`, `/me`, or `/events/new` while signed out redirects to `/login`.
- [ ] **Signup & login**: Invalid email / short password show inline errors; bad login shows generic `"Invalid credentials"`; valid login redirects to `/events` and persists across reload (`httpOnly` `session` cookie).
- [ ] **Theme & mobile**: Dark/light toggle persists across hard refresh with no flash; navbar & cards render cleanly at `360px` width.
- [ ] **Events list (`/events`)**: Shows seeded concerts with live seat counts and green/amber/red fill bars; polling pauses when tab is hidden.
- [ ] **Hold & Confirm (`/events/[id]`)**: Hold seats -> `mm:ss` countdown runs -> refresh page -> active hold & same `Idempotency-Key` survive reload -> Confirm shows `bookingId`; clicking Confirm again or after network error does not duplicate bookings.
- [ ] **Expiry auto-reset**: Let a hold reach `00:00` -> UI resets to stepper with `"Your hold expired"` and seats return to availability.
- [ ] **My Bookings (`/me`)**: Active holds show live countdowns and move to `Cancelled / Expired` at `00:00`; cancelling a confirmed booking opens the confirmation dialog and returns seats to `/events`.
- [ ] **Create Event (`/events/new`)**: Rejects past dates and invalid capacity inline; creating an event redirects to its `/events/[id]` page.
- [ ] **Live load test**: `API_BASE_URL=https://<your-vercel-domain>.vercel.app npm run load-test` prints `201 Successes: 10`, `409 Conflicts: 190`, `5xx Errors: 0`, `ok: true`, `Result: PASS`.
