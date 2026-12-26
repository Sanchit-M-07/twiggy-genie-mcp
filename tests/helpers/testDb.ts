import "dotenv/config";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { applySchema, closeDb, createDb, type DbSql } from "../../src/db/client.js";
import { seedDatabase } from "../../src/db/seed.js";
import { createApp } from "../../src/server.js";

export const TEST_DB_URL = (process.env.TEST_DATABASE_URL ?? "").trim();
export const HAS_TEST_DB = TEST_DB_URL.length > 0;

let cachedSql: DbSql | null = null;
let seeded = false;

export async function getTestDb(): Promise<DbSql> {
  process.env.ORDER_SIMULATION_MS = "0";
  if (!TEST_DB_URL) {
    throw new Error("TEST_DATABASE_URL is not set in .env");
  }
  if (!cachedSql) {
    cachedSql = createDb(TEST_DB_URL);
  }
  if (!seeded) {
    let count = 0;
    try {
      const rows = await cachedSql<{ cnt: string }[]>`SELECT COUNT(*)::text AS cnt FROM restaurants`;
      count = Number(rows[0]?.cnt ?? "0");
    } catch {
      await applySchema(cachedSql);
    }
    if (count < 120) {
      await seedDatabase(cachedSql);
    }
    seeded = true;
  }
  return cachedSql;
}

export async function cleanupTestUsers(sql: DbSql, userIds: readonly string[]): Promise<void> {
  if (userIds.length === 0) return;
  await sql`DELETE FROM audit_logs WHERE user_id = ANY(${userIds as string[]})`;
  await sql`DELETE FROM users WHERE id = ANY(${userIds as string[]})`;
}

export async function closeTestDb(): Promise<void> {
  if (cachedSql) {
    await closeDb(cachedSql);
    cachedSql = null;
  }
}

export async function startTestServer(sql: DbSql): Promise<{
  server: Server;
  baseUrl: string;
  close: () => Promise<void>;
}> {
  const app = createApp(sql);
  const server = await new Promise<Server>((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const addr = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  return {
    server,
    baseUrl,
    close: () => new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve()))),
  };
}
