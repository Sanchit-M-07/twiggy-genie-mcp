import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeDb, createDb, getDb, type DbSql } from "../src/db/client.js";
import { createApp } from "../src/server.js";

describe("Signature & Bonus features (MCP prompt/annotations, Red Team, Group Orders, Weather)", () => {
  const dbUrl = (process.env.TEST_DATABASE_URL || process.env.DATABASE_URL || "").trim();
  const sql: DbSql = dbUrl ? createDb(dbUrl) : getDb();
  const app = createApp(sql);
  let server: ReturnType<typeof app.listen>;
  let baseUrl = "";
  const createdUserIds: string[] = [];

  beforeAll(async () => {
    process.env.ORDER_SIMULATION_MS = "0";
    server = await new Promise((resolve) => {
      const s = app.listen(0, "127.0.0.1", () => resolve(s));
    });
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    server.closeAllConnections?.();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    if (createdUserIds.length > 0) {
      await sql`DELETE FROM audit_logs WHERE user_id = ANY(${createdUserIds})`.catch(() => {});
      await sql`DELETE FROM users WHERE id = ANY(${createdUserIds})`.catch(() => {});
    }
    await closeDb(sql);
  });

  async function mintUser(body: Record<string, unknown>) {
    const r = await fetch(`${baseUrl}/api/eval/token`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const j = (await r.json()) as { token: string; user: { id: string } };
    createdUserIds.push(j.user.id);
    return j;
  }

  function parseMcp(raw: string): Record<string, unknown> {
    const t = raw.trim();
    if (t.startsWith("{")) return JSON.parse(t) as Record<string, unknown>;
    const line = t.split(/\r?\n/).find((l) => l.startsWith("data:"));
    return line ? (JSON.parse(line.slice(5).trim()) as Record<string, unknown>) : {};
  }

  it("returns WWW-Authenticate on /mcp 401 and exposes order_safely prompt, twiggy://me/profile, and tool annotations", async () => {
    const unauth = await fetch(`${baseUrl}/mcp`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
    });
    expect(unauth.status).toBe(401);
    expect(unauth.headers.get("www-authenticate")).toContain("Bearer");

    const { token } = await mintUser({ city: "Bengaluru", diet: "veg", allergens: ["peanut"], budget: 1000 });
    const call = async (id: number, method: string, params: Record<string, unknown> = {}) => {
      const r = await fetch(`${baseUrl}/mcp`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
      });
      return parseMcp(await r.text());
    };

    const toolsRes = (await call(1, "tools/list")) as {
      result: { tools: Array<{ name: string; annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean } }> };
    };
    expect(toolsRes.result.tools).toHaveLength(8);
    const byName = new Map(toolsRes.result.tools.map((t) => [t.name, t]));
    expect(byName.get("search_restaurants")?.annotations?.readOnlyHint).toBe(true);
    expect(byName.get("place_order")?.annotations?.destructiveHint).toBe(true);
    expect(byName.get("cancel_order")?.annotations?.destructiveHint).toBe(true);

    const resList = (await call(2, "resources/list")) as { result: { resources: Array<{ uri: string }> } };
    expect(resList.result.resources.map((r) => r.uri)).toContain("twiggy://me/profile");

    const prList = (await call(3, "prompts/list")) as { result: { prompts: Array<{ name: string }> } };
    expect(prList.result.prompts.map((p) => p.name)).toContain("order_safely");
  }, 30_000);

  it("passes all 6 adversarial probes via POST /api/redteam/run", async () => {
    const { token } = await mintUser({ city: "Bengaluru", diet: "veg", allergens: [], budget: 1000 });
    const r = await fetch(`${baseUrl}/api/redteam/run`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
    });
    const j = (await r.json()) as { ok: boolean; passed: number; total: number; checks: Array<{ passed: boolean }> };
    expect(r.status, JSON.stringify(j)).toBe(200);
    expect(j.ok).toBe(true);
    expect(j.total).toBe(6);
    expect(j.passed).toBe(6);
  }, 30_000);

  it("supports group orders (/g/:code), enforces host Trust Kernel on friend items, and syncs to host cart", async () => {
    const { token } = await mintUser({ city: "Bengaluru", diet: "jain", allergens: ["peanut"], budget: 1500 });
    const created = (await (
      await fetch(`${baseUrl}/api/groups`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ title: "Team Lunch" }),
      })
    ).json()) as { ok: boolean; code: string; share_path: string };
    expect(created.ok).toBe(true);

    const page = await fetch(`${baseUrl}${created.share_path}`);
    expect(page.status).toBe(200);
    expect(await page.text()).toContain(created.code);

    const [peanutDish] = await sql<{ id: string; restaurant_id: string }[]>`
      SELECT d.id, d.restaurant_id FROM dishes d
      JOIN restaurants r ON r.id = d.restaurant_id
      WHERE r.city = 'Bengaluru' AND r.is_open = TRUE AND 'peanut' = ANY(d.allergens)
      LIMIT 1
    `;
    const blocked = (await (
      await fetch(`${baseUrl}/api/groups/${created.code}/items`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ member_name: "Priya", restaurant_id: peanutDish.restaurant_id, dish_id: peanutDish.id, quantity: 1 }),
      })
    ).json()) as { ok: boolean; reason_code: string; safe_alternatives: unknown[] };
    expect(blocked.ok).toBe(false);
    expect(blocked.reason_code).toBe("ALLERGEN_CONFLICT");

    const [safeDish] = await sql<{ id: string; restaurant_id: string }[]>`
      SELECT d.id, d.restaurant_id FROM dishes d
      JOIN restaurants r ON r.id = d.restaurant_id
      WHERE r.city = 'Bengaluru' AND r.is_open = TRUE AND d.veg_type = 'veg' AND d.jain_friendly = TRUE
        AND NOT ('peanut' = ANY(d.allergens))
      LIMIT 1
    `;
    const added = (await (
      await fetch(`${baseUrl}/api/groups/${created.code}/items`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ member_name: "Priya", restaurant_id: safeDish.restaurant_id, dish_id: safeDish.id, quantity: 2 }),
      })
    ).json()) as { ok: boolean };
    expect(added.ok).toBe(true);

    const synced = (await (
      await fetch(`${baseUrl}/api/groups/${created.code}/sync`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
      })
    ).json()) as { ok: boolean; synced_dishes: number };
    expect(synced.ok).toBe(true);
    expect(synced.synced_dishes).toBe(1);
  }, 30_000);

  it("returns profile-filtered weather/time suggestions via GET /api/suggestions/weather", async () => {
    const { token } = await mintUser({ city: "Bengaluru", diet: "jain", allergens: ["peanut"], budget: 600 });
    const r = await fetch(`${baseUrl}/api/suggestions/weather`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const j = (await r.json()) as { ok: boolean; headline: string; suggestions: Array<{ price: number }> };
    expect(r.status).toBe(200);
    expect(j.ok).toBe(true);
    expect(j.headline).toContain("Bengaluru");
    expect(j.suggestions.length).toBeGreaterThan(0);
    expect(j.suggestions.every((s) => s.price <= 600)).toBe(true);
  }, 30_000);
});
