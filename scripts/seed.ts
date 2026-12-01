import "dotenv/config";
import bcrypt from "bcryptjs";
import { Pool } from "pg";

const DEMO_CONCERTS = [
  {
    name: "Midnight Synthwave (Intimate Club)",
    venue: "The Basement Stage",
    daysFromNow: 7,
    capacity: 5, // Small capacity for demoing sell-out under concurrency
  },
  {
    name: "Neon Philharmonic Live",
    venue: "Grand Civic Hall",
    daysFromNow: 14,
    capacity: 500,
  },
  {
    name: "Indie Acoustic Sessions",
    venue: "Bluebird Lounge",
    daysFromNow: 21,
    capacity: 40,
  },
  {
    name: "Electric Horizon Tour",
    venue: "Skyline Amphitheatre",
    daysFromNow: 30,
    capacity: 250,
  },
  {
    name: "Jazz After Hours",
    venue: "Velvet Note Room",
    daysFromNow: 45,
    capacity: 80,
  },
];

async function main() {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    throw new Error("DATABASE_URL environment variable is required");
  }

  const pool = new Pool({ connectionString: databaseUrl });
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    const organiserEmail = "organiser@demo.local";
    const rounds = Number(process.env.BCRYPT_ROUNDS ?? 10);
    const passwordHash = await bcrypt.hash("DemoPass123!", rounds);

    const userRes = await client.query<{ id: string }>(
      `INSERT INTO users (email, password_hash, name)
       VALUES ($1, $2, $3)
       ON CONFLICT (email) DO UPDATE SET name = EXCLUDED.name
       RETURNING id`,
      [organiserEmail, passwordHash, "Demo Organiser"]
    );
    const organiserId = userRes.rows[0].id;

    for (const concert of DEMO_CONCERTS) {
      const existing = await client.query<{ id: string }>(
        `SELECT id FROM events WHERE name = $1 AND organiser_id = $2 LIMIT 1`,
        [concert.name, organiserId]
      );
      if (existing.rowCount && existing.rowCount > 0) {
        continue;
      }

      await client.query(
        `INSERT INTO events (name, venue, starts_at, capacity, organiser_id)
         VALUES ($1, $2, now() + make_interval(days => $3), $4, $5)`,
        [concert.name, concert.venue, concert.daysFromNow, concert.capacity, organiserId]
      );
    }

    await client.query("COMMIT");
    console.log("Seed completed: demo organiser + 5 concerts ensured.");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((err) => {
  console.error("Seed failed:", err);
  process.exit(1);
});
