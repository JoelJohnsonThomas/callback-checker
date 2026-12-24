// Counts requests in the database, not in memory, because a host may run
// several copies of the server at once.

import { db } from "./db.ts";

/** Counts one request for `key` and says whether it went over the limit. */
export async function isOverLimit(key: string, max: number, windowSeconds: number): Promise<boolean> {
  const windowMs = windowSeconds * 1000;
  const windowStart = new Date(Math.floor(Date.now() / windowMs) * windowMs);

  // One statement, so two requests at the same moment are both counted.
  const { rows } = await db().query(
    `INSERT INTO request_counts (key, window_start, count) VALUES ($1, $2, 1)
     ON CONFLICT (key, window_start) DO UPDATE SET count = request_counts.count + 1
     RETURNING count`,
    [key, windowStart],
  );
  return rows[0].count > max;
}
