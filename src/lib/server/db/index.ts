import "server-only";
import fs from "node:fs";
import path from "node:path";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import * as schema from "./schema";

export type Db = NodePgDatabase<typeof schema>;
/** A Drizzle transaction handle (works for both drivers). */
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
export type DbOrTx = Db | Tx;

type GlobalWithDb = typeof globalThis & { __iaDbPromise?: Promise<Db> };
const g = globalThis as GlobalWithDb;

const MIGRATIONS = path.join(process.cwd(), "drizzle");

async function init(): Promise<Db> {
  const url = process.env.DATABASE_URL?.trim();
  if (url) {
    const { Pool } = await import("pg");
    const { drizzle } = await import("drizzle-orm/node-postgres");
    const { migrate } = await import("drizzle-orm/node-postgres/migrator");
    const pool = new Pool({
      connectionString: url,
      max: Number(process.env.DATABASE_POOL_MAX ?? 10),
      ssl: process.env.DATABASE_SSL === "true" ? { rejectUnauthorized: false } : undefined,
    });
    const db = drizzle(pool, { schema });
    await migrate(db, { migrationsFolder: MIGRATIONS });
    return db;
  }

  // Embedded Postgres (WASM) for local development / evaluation. Single process only.
  const dir = path.resolve(process.env.PGLITE_DIR || "./data/pglite");
  fs.mkdirSync(dir, { recursive: true });
  const { PGlite } = await import("@electric-sql/pglite");
  const { drizzle } = await import("drizzle-orm/pglite");
  const { migrate } = await import("drizzle-orm/pglite/migrator");
  const client = new PGlite(dir);
  const db = drizzle(client, { schema });
  await migrate(db, { migrationsFolder: MIGRATIONS });
  return db as unknown as Db;
}

export function getDb(): Promise<Db> {
  if (!g.__iaDbPromise) {
    g.__iaDbPromise = init().catch((err) => {
      g.__iaDbPromise = undefined;
      throw err;
    });
  }
  return g.__iaDbPromise;
}

export { schema };
