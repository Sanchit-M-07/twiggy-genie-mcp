import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { DbSql } from "../src/db/client.js";
import {
  cleanupTestUsers,
  closeTestDb,
  getTestDb,
  HAS_TEST_DB,
  startTestServer,
} from "./helpers/testDb.js";

const describeDb = HAS_TEST_DB ? describe : describe.skip;

describeDb("cross-user isolation (carts, tickets, orders, SSE)", () => {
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

  it("prevents User B from accessing User A's cart, confirmation ticket, order, or SSE stream", async () => {
    const createEvalUser = async (city: string) => {
      const res = await fetch(`${baseUrl}/api/eval/token`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ city, diet: "nonveg", budget: 2000 }),
      });
      const json = (await res.json()) as { token: string; user: { id: string } };
      createdUserIds.push(json.user.id);
      return json;
    };

    const userA = await createEvalUser("Bengaluru");
    const userB = await createEvalUser("Mumbai");

    const authA = { Authorization: `Bearer ${userA.token}`, "Content-Type": "application/json" };
    const authB = { Authorization: `Bearer ${userB.token}`, "Content-Type": "application/json" };

    // User A searches, adds to cart, and previews
    const searchA = (await (await fetch(`${baseUrl}/api/restaurants?limit=1`, { headers: authA })).json()) as {
      restaurants: Array<{ id: string; matching_dishes: Array<{ id: string }> }>;
    };
    const restA = searchA.restaurants[0];
    const dishA = restA.matching_dishes[0];

    await fetch(`${baseUrl}/api/cart`, {
      method: "POST",
      headers: authA,
      body: JSON.stringify({ restaurant_id: restA.id, dish_id: dishA.id, quantity: 1 }),
    });

    // User B's cart must be completely empty
    const cartB = (await (await fetch(`${baseUrl}/api/cart`, { headers: authB })).json()) as {
      cart: { items: unknown[] };
    };
    expect(cartB.cart.items).toHaveLength(0);

    // User A previews & gets ticket
    const previewA = (await (await fetch(`${baseUrl}/api/orders/preview`, {
      method: "POST",
      headers: authA,
      body: JSON.stringify({}),
    })).json()) as { confirmation_ticket: string };

    // User B tries to hijack User A's ticket
    const hijackConfirm = await fetch(`${baseUrl}/api/chat/confirm`, {
      method: "POST",
      headers: authB,
      body: JSON.stringify({ confirmation_ticket: previewA.confirmation_ticket }),
    });
    expect(hijackConfirm.status).toBe(400);

    // User A places order
    const placedA = (await (await fetch(`${baseUrl}/api/orders`, {
      method: "POST",
      headers: authA,
      body: JSON.stringify({ confirmation_ticket: previewA.confirmation_ticket }),
    })).json()) as { order: { id: string } };

    // User B cannot track, cancel, or subscribe to User A's order
    const trackByB = await fetch(`${baseUrl}/api/orders/${placedA.order.id}`, { headers: authB });
    expect(trackByB.status).toBe(404);

    const cancelByB = await fetch(`${baseUrl}/api/orders/${placedA.order.id}/cancel`, {
      method: "POST",
      headers: authB,
      body: JSON.stringify({ reason: "Unauthorized cancel" }),
    });
    expect(cancelByB.status).toBe(404);

    const sseByB = await fetch(`${baseUrl}/api/orders/${placedA.order.id}/stream`, { headers: authB });
    expect(sseByB.status).toBe(404);
  });
});
