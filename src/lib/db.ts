// The connection to PostgreSQL. Runs only on the server.

import { Pool, type PoolClient } from "pg";

// `next dev` reloads this file after every edit. Keeping the pool on
// globalThis stops each reload from opening more connections.
const store = globalThis as { pool?: Pool };

export function db(): Pool {
  if (!store.pool) {
    if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is not set. Add it to .env.local.");
    store.pool = new Pool({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 5_000 });
    // Without this, a dropped idle connection would crash the server.
    store.pool.on("error", (error) => console.error("Database connection lost:", error.message));
  }
  return store.pool;
}

/** Runs all the queries in `work` together: either every change is kept or none is. */
export async function transaction<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await db().connect();
  try {
    await client.query("BEGIN");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}
