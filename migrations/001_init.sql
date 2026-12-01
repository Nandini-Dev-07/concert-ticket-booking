-- Initial schema for concert ticket booking backend.
-- Uses pgcrypto's gen_random_uuid() (built-in on Postgres 13+ as well).

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL UNIQUE CHECK (email = lower(email)),
  password_hash text NOT NULL,
  name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  venue text,
  starts_at timestamptz NOT NULL,
  capacity int NOT NULL CHECK (capacity > 0),
  organiser_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS reservations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id uuid NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  seats int NOT NULL CHECK (seats BETWEEN 1 AND 10),
  status text NOT NULL CHECK (status IN ('held', 'confirmed', 'cancelled', 'expired')),
  expires_at timestamptz,
  idempotency_key text,
  created_at timestamptz NOT NULL DEFAULT now(),
  confirmed_at timestamptz,
  cancelled_at timestamptz,
  -- A live hold must always carry a DB-computed expiry timestamp.
  CONSTRAINT chk_held_requires_expires_at CHECK (status <> 'held' OR expires_at IS NOT NULL)
);

-- Enforces per-user idempotency-key uniqueness across distinct reservations (G3).
CREATE UNIQUE INDEX IF NOT EXISTS idx_reservations_user_idempotency_key
  ON reservations (user_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

-- Supports fast event availability aggregation and sweeper scans.
CREATE INDEX IF NOT EXISTS idx_reservations_event_status_expires
  ON reservations (event_id, status, expires_at);

-- Supports fast "My Bookings" listing ordered newest first.
CREATE INDEX IF NOT EXISTS idx_reservations_user_created_desc
  ON reservations (user_id, created_at DESC);
