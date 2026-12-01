/**
 * Single source of truth for the seat counting rule.
 * A reservation counts against event capacity iff:
 *   status = 'confirmed' OR (status = 'held' AND expires_at > now())
 *
 * All time comparisons use PostgreSQL now() so server/JS clock skew can never
 * cause double-booking or premature release.
 */
export function countsAgainstCapacitySql(alias?: string): string {
  const prefix = alias ? `${alias}.` : "";
  return `(${prefix}status = 'confirmed' OR (${prefix}status = 'held' AND ${prefix}expires_at > now()))`;
}

/**
 * Computes effective reservation status in SQL using DB now() so expired
 * holds appear as 'expired' immediately on read without waiting for the sweeper.
 */
export function effectiveStatusSql(alias?: string): string {
  const prefix = alias ? `${alias}.` : "";
  return `CASE WHEN ${prefix}status = 'held' AND ${prefix}expires_at <= now() THEN 'expired' ELSE ${prefix}status END`;
}
