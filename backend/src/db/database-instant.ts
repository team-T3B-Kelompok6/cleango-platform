import { sql, type SQLWrapper } from 'drizzle-orm';

/** Resolve a database-session timestamp to an absolute instant before MySQL decoding. */
export function databaseInstant(value: SQLWrapper) {
  return sql`UNIX_TIMESTAMP(${value}) * 1000`.mapWith(
    (milliseconds: number | string): Date => new Date(Number(milliseconds)),
  );
}
