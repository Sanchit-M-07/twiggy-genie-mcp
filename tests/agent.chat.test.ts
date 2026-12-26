import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type {
  LlmCompletionResult,
  LlmMessage,
  LlmProvider,
  LlmToolDeclaration,
} from "../src/agent/provider.js";
import { ChatSessionStore } from "../src/agent/sessionStore.js";
import type { DbSql } from "../src/db/client.js";
import { createApp } from "../src/server.js";
import { cleanupTestUsers, closeTestDb, getTestDb, HAS_TEST_DB } from "./helpers/testDb.js";

const describeDb = HAS_TEST_DB ? describe : describe.skip;

describeDb("agent chat API (/api/chat & /api/chat/stream)", () => {
  let sql: DbSql;
  let server: Server;
  let baseUrl: string;
  const createdUserIds: string[] = [];
  const observedToolPayloads: Array<{ name: string; content: string }> = [];

  const mockProvider: LlmProvider = {
    name: "vitest-mock",
    model: "mock-v1",
    async complete(params: {
      messages: LlmMessage[];
      tools: readonly LlmToolDeclaration[];
    }): Promise<LlmCompletionResult> {
      const last = params.messages[params.messages.length - 1];
      if (last.role === "tool") {
        observedToolPayloads.push({ name: last.name, content: last.content });
        return {
          content: `Handled tool ${last.name}.`,
          tool_calls: [],
          model: "mock-v1",
          provider: "vitest-mock",
        };
      }

      const userMsgs = params.messages.filter((m) => m.role === "user");
      const latestUser = userMsgs[userMsgs.length - 1]?.content ?? "";

      if (latestUser.includes("TRIGGER_DIRECT_PLACE_ORDER")) {
        return {
          content: "",
          tool_calls: [
            {
              id: "tc_direct",
              name: "place_order",
              arguments: { confirmation_ticket: "forged.ticket.value" },
            },
          ],
          model: "mock-v1",
          provider: "vitest-mock",
        };
      }

      if (latestUser.includes("TRIGGER_PREVIEW")) {
        return {
          content: "",
          tool_calls: [{ id: "tc_prev", name: "preview_order", arguments: {} }],
          model: "mock-v1",
          provider: "vitest-mock",
        };
      }

      return {
        content: "Here are your safe options.",
        tool_calls: [],
        model: "mock-v1",
        provider: "vitest-mock",
      };
    },
  };

  beforeAll(async () => {
    sql = await getTestDb();
    const app = createApp(sql, {
      llmProvider: mockProvider,
      sessionStore: new ChatSessionStore(),
    });
    server = await new Promise<Server>((resolve) => {
      const s = app.listen(0, "127.0.0.1", () => resolve(s));
    });
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    if (server) {
      await new Promise<void>((resolve, reject) =>
        server.close((e) => (e ? reject(e) : resolve())),
      );
    }
    if (sql) await cleanupTestUsers(sql, createdUserIds);
    await closeTestDb();
  });

  it("blocks direct LLM place_order, redacts confirmation_ticket from LLM context, and enforces >2000 2-step chat confirmation + session isolation", async () => {
    const mint = async (city: string) => {
      const res = await fetch(`${baseUrl}/api/eval/token`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ city, diet: "jain", allergens: ["peanut"], budget: 5000 }),
      });
      const json = (await res.json()) as { token: string; user: { id: string } };
      createdUserIds.push(json.user.id);
      return json;
    };

    const userA = await mint("Bengaluru");
    const userB = await mint("Mumbai");
    const authA = { Authorization: `Bearer ${userA.token}`, "Content-Type": "application/json" };
    const authB = { Authorization: `Bearer ${userB.token}`, "Content-Type": "application/json" };

    const directRes = (await (
      await fetch(`${baseUrl}/api/chat`, {
        method: "POST",
        headers: authA,
        body: JSON.stringify({ message: "TRIGGER_DIRECT_PLACE_ORDER" }),
      })
    ).json()) as {
      ok: boolean;
      order: unknown;
      tool_calls: Array<{ tool: string; ok: boolean }>;
    };
    expect(directRes.ok).toBe(true);
    expect(directRes.order).toBeNull();
    expect(directRes.tool_calls).toEqual([
      expect.objectContaining({ tool: "place_order", ok: false }),
    ]);

    const [safeDish] = await sql<{ id: string; restaurant_id: string; price: number }[]>`
      SELECT d.id, d.restaurant_id, d.price FROM dishes d
      JOIN restaurants r ON r.id = d.restaurant_id
      WHERE r.city = 'Bengaluru' AND r.is_open = TRUE
        AND d.veg_type = 'veg' AND d.jain_friendly = TRUE
        AND NOT ('peanut' = ANY(d.allergens)) AND d.price >= 250
      LIMIT 1
    `;
    const qty = Math.ceil(2100 / safeDish.price);
    await fetch(`${baseUrl}/api/cart`, {
      method: "POST",
      headers: authA,
      body: JSON.stringify({
        restaurant_id: safeDish.restaurant_id,
        dish_id: safeDish.id,
        quantity: qty,
      }),
    });

    const prevRes = (await (
      await fetch(`${baseUrl}/api/chat`, {
        method: "POST",
        headers: authA,
        body: JSON.stringify({ message: "TRIGGER_PREVIEW" }),
      })
    ).json()) as {
      ok: boolean;
      session_id: string;
      pending_confirmation: {
        requires_second_confirmation: boolean;
        high_value_acknowledged: boolean;
      } | null;
    };
    expect(prevRes.ok).toBe(true);
    expect(prevRes.pending_confirmation?.requires_second_confirmation).toBe(true);
    expect(prevRes.pending_confirmation?.high_value_acknowledged).toBe(false);

    const llmPreviewPayload = observedToolPayloads.find((p) => p.name === "preview_order");
    expect(llmPreviewPayload).toBeDefined();
    expect(llmPreviewPayload?.content).toContain("[HELD_BY_TRUST_KERNEL]");

    const userBTry = (await (
      await fetch(`${baseUrl}/api/chat`, {
        method: "POST",
        headers: authB,
        body: JSON.stringify({ session_id: prevRes.session_id, message: "yes" }),
      })
    ).json()) as { ok: boolean; order: unknown; pending_confirmation: unknown };
    expect(userBTry.ok).toBe(true);
    expect(userBTry.order).toBeNull();
    expect(userBTry.pending_confirmation).toBeNull();

    const step1 = (await (
      await fetch(`${baseUrl}/api/chat`, {
        method: "POST",
        headers: authA,
        body: JSON.stringify({ session_id: prevRes.session_id, message: "yes" }),
      })
    ).json()) as {
      ok: boolean;
      order: unknown;
      pending_confirmation: { high_value_acknowledged: boolean } | null;
    };
    expect(step1.ok).toBe(true);
    expect(step1.order).toBeNull();
    expect(step1.pending_confirmation?.high_value_acknowledged).toBe(true);

    const step2 = (await (
      await fetch(`${baseUrl}/api/chat`, {
        method: "POST",
        headers: authA,
        body: JSON.stringify({ session_id: prevRes.session_id, message: "confirm" }),
      })
    ).json()) as {
      ok: boolean;
      order: { id: string; status: string } | null;
      pending_confirmation: unknown;
    };
    expect(step2.ok).toBe(true);
    expect(step2.order?.status).toBe("PLACED");
    expect(step2.pending_confirmation).toBeNull();

    const sseRes = await fetch(`${baseUrl}/api/chat/stream`, {
      method: "POST",
      headers: authA,
      body: JSON.stringify({ message: "hi" }),
    });
    expect(sseRes.headers.get("content-type")).toContain("text/event-stream");
    const sseText = await sseRes.text();
    expect(sseText).toContain("event: meta");
    expect(sseText).toContain("event: delta");
    expect(sseText).toContain("event: done");
  });
});
