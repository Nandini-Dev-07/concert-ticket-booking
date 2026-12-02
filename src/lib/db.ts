import { Pool, PoolClient } from "pg";

declare global {
  var __pgPool: Pool | undefined;
}

function createPool(): Pool {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error("DATABASE_URL environment variable is required");
  }

  // Keep per-process pool small on serverless (default 5 in prod, 10 in dev) so
  // concurrent bursts queue cleanly without exhausting Neon's pooled slots.
  const defaultMax = process.env.NODE_ENV === "production" ? 5 : 10;

  return new Pool({
    connectionString,
    max: Number(process.env.PG_POOL_MAX ?? defaultMax),
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 60_000,
  });
}

export function getPool(): Pool {
  if (!globalThis.__pgPool) {
    globalThis.__pgPool = createPool();
  }
  return globalThis.__pgPool;
}

export async function withTransaction<T>(
  fn: (client: PoolClient) => Promise<T>
): Promise<T> {
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch {
      // Ignore rollback errors after a failed query/connection drop
    }
    throw err;
  } finally {
    client.release();
  }
}
