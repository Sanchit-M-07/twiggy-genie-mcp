import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import postgres from "postgres";
import { config } from "../config.js";

export type DbSql = postgres.Sql;

let sharedSql: DbSql | null = null;

export function createDb(connectionString: string): DbSql {
  if (!connectionString) {
    throw new Error("DATABASE_URL is required to open a Postgres connection.");
  }
  const needsSsl =
    connectionString.includes("neon.tech") || connectionString.includes("sslmode=require");
  const isPooler = connectionString.includes("-pooler.");
  return postgres(connectionString, {
    ssl: needsSsl ? "require" : undefined,
    prepare: !isPooler,
    onnotice: () => {},
    max: 10,
    idle_timeout: 20,
    connect_timeout: 15,
  });
}

export function getDb(): DbSql {
  if (!sharedSql) {
    sharedSql = createDb(config.databaseUrl);
  }
  return sharedSql;
}

export async function closeDb(sql: DbSql | null = sharedSql): Promise<void> {
  if (!sql) return;
  await sql.end({ timeout: 5 });
  if (sql === sharedSql) {
    sharedSql = null;
  }
}

export async function withTransaction<T>(
  fn: (tx: postgres.TransactionSql) => Promise<T>,
  sql: DbSql = getDb(),
): Promise<T> {
  return (await sql.begin(async (tx) => fn(tx))) as T;
}

export async function applySchema(sql: DbSql = getDb()): Promise<void> {
  const dir = path.dirname(fileURLToPath(import.meta.url));
  const schemaPath = path.join(dir, "schema.sql");
  const ddl = await fs.readFile(schemaPath, "utf8");
  await sql.unsafe(ddl);
}
