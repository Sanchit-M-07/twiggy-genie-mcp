import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { DbSql } from "../src/db/client.js";
import { MCP_TOOL_NAMES } from "../src/shared/index.js";
import {
  cleanupTestUsers,
  closeTestDb,
  getTestDb,
  HAS_TEST_DB,
  startTestServer,
} from "./helpers/testDb.js";

const describeDb = HAS_TEST_DB ? describe : describe.skip;

function parseToolJson(result: { content: Array<{ type: string; text?: string }> }) {
  const first = result.content[0];
  if (!first || first.type !== "text" || !first.text) throw new Error("Missing MCP text content");
  return JSON.parse(first.text);
}

describeDb("Streamable HTTP MCP server (/mcp)", () => {
  let sql: DbSql;
  let baseUrl: string;
  let closeServer: () => Promise<void>;
  const createdUserIds: string[] = [];

  beforeAll(async () => {
    sql = await getTestDb();
    const started = await startTestServer(sql);
    baseUrl = started.baseUrl;
    closeServer = started.close;
  });

  afterAll(async () => {
    if (closeServer) await closeServer();
    if (sql) await cleanupTestUsers(sql, createdUserIds);
    await closeTestDb();
  });

  it("rejects invalid city on /api/eval/token and rejects unauthenticated /mcp", async () => {
    const badCity = await fetch(`${baseUrl}/api/eval/token`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ city: "Atlantis", diet: "veg" }),
    });
    expect(badCity.status).toBe(400);
    const badJson = (await badCity.json()) as { error: { code: string } };
    expect(badJson.error.code).toBe("INVALID_CITY");

    const unauth = await fetch(`${baseUrl}/mcp`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    expect(unauth.status).toBe(401);
  });

  it("exposes EXACTLY the 8 MCP tools and completes a full MCP order lifecycle", async () => {
    const tokenRes = await fetch(`${baseUrl}/api/eval/token`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        city: "Bengaluru",
        diet: "veg",
        allergens: ["peanut"],
        budget: 1500,
      }),
    });
    expect(tokenRes.status).toBe(201);
    const { token, user } = (await tokenRes.json()) as { token: string; user: { id: string } };
    createdUserIds.push(user.id);

    const transport = new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`), {
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
    });
    const client = new Client({ name: "vitest-mcp-client", version: "1.0.0" });
    await client.connect(transport);

    try {
      const listed = await client.listTools();
      const names = listed.tools.map((t) => t.name).sort();
      expect(names).toEqual([...MCP_TOOL_NAMES].sort());
      expect(names).toHaveLength(8);

      const resources = await client.listResources();
      expect(resources.resources.map((r) => r.uri)).toContain("twiggy://user/profile");

      const search = parseToolJson(
        (await client.callTool({ name: "search_restaurants", arguments: { open_now: true, limit: 3 } })) as never,
      );
      expect(search.ok).toBe(true);
      const rest = search.restaurants[0];
      const dish = rest.matching_dishes[0];

      const menu = parseToolJson(
        (await client.callTool({ name: "get_menu", arguments: { restaurant_id: rest.id } })) as never,
      );
      expect(menu.ok).toBe(true);

      const added = parseToolJson(
        (await client.callTool({
          name: "add_to_cart",
          arguments: { restaurant_id: rest.id, dish_id: dish.id, quantity: 1 },
        })) as never,
      );
      expect(added.ok).toBe(true);

      const viewed = parseToolJson((await client.callTool({ name: "view_cart", arguments: {} })) as never);
      expect(viewed.cart.items).toHaveLength(1);

      const preview = parseToolJson(
        (await client.callTool({ name: "preview_order", arguments: {} })) as never,
      );
      expect(preview.ok).toBe(true);
      expect(preview.confirmation_ticket).toBeTruthy();

      const placed = parseToolJson(
        (await client.callTool({
          name: "place_order",
          arguments: { confirmation_ticket: preview.confirmation_ticket },
        })) as never,
      );
      expect(placed.ok).toBe(true);
      expect(placed.order.status).toBe("PLACED");

      const tracked = parseToolJson(
        (await client.callTool({ name: "track_order", arguments: { order_id: placed.order.id } })) as never,
      );
      expect(tracked.ok).toBe(true);
      expect(tracked.order.id).toBe(placed.order.id);

      const cancelled = parseToolJson(
        (await client.callTool({
          name: "cancel_order",
          arguments: { order_id: placed.order.id, reason: "MCP test cleanup" },
        })) as never,
      );
      expect(cancelled.ok).toBe(true);
      expect(cancelled.order.status).toBe("CANCELLED");
    } finally {
      await client.close();
    }
  });
});
