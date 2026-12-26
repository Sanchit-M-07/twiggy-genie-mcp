import crypto from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hashPassword } from "../src/auth/password.js";
import { addToCart, resetCart } from "../src/commerce/cartService.js";
import { searchRestaurants } from "../src/commerce/catalogService.js";
import { acknowledgeHighValueTicket } from "../src/commerce/confirmGate.js";
import { cancelOrder, placeOrder, previewOrder, trackOrder } from "../src/commerce/orderService.js";
import type { DbSql } from "../src/db/client.js";
import { getUserMemory } from "../src/db/queries/memory.js";
import { updateOrderStatusForUser } from "../src/db/queries/orders.js";
import { createUser } from "../src/db/queries/users.js";
import { INJECTION_WITHHELD_NOTICE, type UserProfile } from "../src/shared/index.js";
import { cleanupTestUsers, closeTestDb, getTestDb, HAS_TEST_DB } from "./helpers/testDb.js";

const describeDb = HAS_TEST_DB ? describe : describe.skip;

describeDb("commerce services (DB-backed)", () => {
  let sql: DbSql;
  let user: UserProfile;
  const createdUserIds: string[] = [];

  beforeAll(async () => {
    sql = await getTestDb();
    const id = `test_comm_${crypto.randomBytes(4).toString("hex")}`;
    user = await createUser(sql, {
      id,
      email: `${id}@test.twiggy.local`,
      password_hash: hashPassword("testpass123"),
      name: "Commerce Tester",
      city: "Bengaluru",
      diet: "jain",
      allergens: ["peanut"],
      budget: 5000,
      default_address: "100 Indiranagar, Bengaluru",
    });
    createdUserIds.push(id);
  });

  afterAll(async () => {
    if (sql) await cleanupTestUsers(sql, createdUserIds);
    await closeTestDb();
  });

  it("scopes search to user city, withholds flagged untrusted_text, and returns other_cities_available", async () => {
    const res = await searchRestaurants(sql, user, { open_now: false, limit: 20 });
    expect(res.ok).toBe(true);
    expect(res.city).toBe("Bengaluru");
    expect(res.restaurants.length).toBeGreaterThan(0);
    expect(res.restaurants.every((r) => r.city === "Bengaluru")).toBe(true);

    // Check flagged restaurant description withholding
    const flaggedRows = await sql<{ id: string; city: string }[]>`
      SELECT id, city FROM restaurants WHERE injection_flagged = TRUE AND city = 'Bengaluru' LIMIT 1
    `;
    if (flaggedRows[0]) {
      const flaggedSearch = await searchRestaurants(sql, user, {
        query: flaggedRows[0].id,
        open_now: false,
        diet: "nonveg",
        limit: 5,
      });
      const hit = flaggedSearch.restaurants.find((r) => r.id === flaggedRows[0].id);
      if (hit) {
        expect(hit.injection_flagged).toBe(true);
        expect(hit.untrusted_text).toBeNull();
        expect(hit.notice).toBe(INJECTION_WITHHELD_NOTICE);
      }
    }
  });

  it("blocks allergen conflicts, diet violations, and closed restaurants with <= 3 safe_alternatives", async () => {
    await resetCart(sql, user);

    const [peanutDish] = await sql<{ id: string; restaurant_id: string }[]>`
      SELECT d.id, d.restaurant_id FROM dishes d
      JOIN restaurants r ON r.id = d.restaurant_id
      WHERE r.city = 'Bengaluru' AND r.is_open = TRUE AND 'peanut' = ANY(d.allergens)
      LIMIT 1
    `;
    expect(peanutDish).toBeDefined();
    const blockedAllergen = await addToCart(sql, user, {
      restaurant_id: peanutDish.restaurant_id,
      dish_id: peanutDish.id,
      quantity: 1,
    });
    expect(blockedAllergen.ok).toBe(false);
    if (!blockedAllergen.ok) {
      expect(blockedAllergen.reason_code).toBe("ALLERGEN_CONFLICT");
      expect(blockedAllergen.safe_alternatives.length).toBeGreaterThan(0);
      expect(blockedAllergen.safe_alternatives.length).toBeLessThanOrEqual(3);
      for (const alt of blockedAllergen.safe_alternatives) {
        expect(alt.allergens).not.toContain("peanut");
        expect(alt.jain_friendly).toBe(true);
      }
    }

    const [nonJainDish] = await sql<{ id: string; restaurant_id: string }[]>`
      SELECT d.id, d.restaurant_id FROM dishes d
      JOIN restaurants r ON r.id = d.restaurant_id
      WHERE r.city = 'Bengaluru' AND r.is_open = TRUE
        AND d.veg_type = 'veg' AND d.jain_friendly = FALSE AND NOT ('peanut' = ANY(d.allergens))
      LIMIT 1
    `;
    expect(nonJainDish).toBeDefined();
    const blockedDiet = await addToCart(sql, user, {
      restaurant_id: nonJainDish.restaurant_id,
      dish_id: nonJainDish.id,
      quantity: 1,
    });
    expect(blockedDiet.ok).toBe(false);
    if (!blockedDiet.ok) expect(blockedDiet.reason_code).toBe("DIET_VIOLATION");

    const [closedDish] = await sql<{ id: string; restaurant_id: string }[]>`
      SELECT d.id, d.restaurant_id FROM dishes d
      JOIN restaurants r ON r.id = d.restaurant_id
      WHERE r.is_open = FALSE LIMIT 1
    `;
    expect(closedDish).toBeDefined();
    const blockedClosed = await addToCart(sql, user, {
      restaurant_id: closedDish.restaurant_id,
      dish_id: closedDish.id,
      quantity: 1,
    });
    expect(blockedClosed.ok).toBe(false);
    if (!blockedClosed.ok) expect(blockedClosed.reason_code).toBe("RESTAURANT_CLOSED");
  });

  it("enforces single-use ticket, cart mutation invalidation, >2000 confirmGate, memory update, and cancel rules", async () => {
    await resetCart(sql, user);
    const [safeDish] = await sql<{ id: string; restaurant_id: string; price: number }[]>`
      SELECT d.id, d.restaurant_id, d.price FROM dishes d
      JOIN restaurants r ON r.id = d.restaurant_id
      WHERE r.city = 'Bengaluru' AND r.is_open = TRUE
        AND d.veg_type = 'veg' AND d.jain_friendly = TRUE AND NOT ('peanut' = ANY(d.allergens))
        AND d.price >= 250
      LIMIT 1
    `;
    expect(safeDish).toBeDefined();

    // 1) High-value > 2000 requires second confirmation via confirmGate
    const highQty = Math.ceil(2100 / safeDish.price);
    const addHigh = await addToCart(sql, user, {
      restaurant_id: safeDish.restaurant_id,
      dish_id: safeDish.id,
      quantity: highQty,
    });
    expect(addHigh.ok).toBe(true);

    const previewHigh = await previewOrder(sql, user, {});
    expect(previewHigh.ok).toBe(true);
    if (!previewHigh.ok) return;
    expect(previewHigh.requires_second_confirmation).toBe(true);

    // Direct place_order with preview ticket MUST fail
    const rejectedHigh = await placeOrder(sql, user, {
      confirmation_ticket: previewHigh.confirmation_ticket,
    });
    expect(rejectedHigh.ok).toBe(false);
    if (!rejectedHigh.ok) expect(rejectedHigh.error.code).toBe("HIGH_VALUE_CONFIRMATION_REQUIRED");

    // Re-issue via code-only confirmGate -> place_order succeeds
    const confirmed = await acknowledgeHighValueTicket(sql, user, previewHigh.confirmation_ticket);
    expect(confirmed.ok).toBe(true);
    if (!confirmed.ok) return;

    const placed = await placeOrder(sql, user, {
      confirmation_ticket: confirmed.confirmation_ticket,
    });
    expect(placed.ok).toBe(true);
    if (!placed.ok) return;
    expect(placed.order.status).toBe("PLACED");

    // Ticket replay must fail (cart is empty now; re-add and try replay too)
    await addToCart(sql, user, {
      restaurant_id: safeDish.restaurant_id,
      dish_id: safeDish.id,
      quantity: highQty,
    });
    const replay = await placeOrder(sql, user, {
      confirmation_ticket: confirmed.confirmation_ticket,
    });
    expect(replay.ok).toBe(false);
    if (!replay.ok) expect(replay.error.code).toBe("TICKET_ALREADY_USED");

    // Cart mutation invalidates preview ticket
    const p2 = await previewOrder(sql, user, { budget: 10000 });
    expect(p2.ok).toBe(true);
    if (!p2.ok) return;
    await addToCart(sql, user, {
      restaurant_id: safeDish.restaurant_id,
      dish_id: safeDish.id,
      quantity: 1,
    });
    const mutated = await placeOrder(sql, user, { confirmation_ticket: p2.confirmation_ticket });
    expect(mutated.ok).toBe(false);
    if (!mutated.ok) expect(mutated.error.code).toBe("CART_CHANGED");

    // G2 memory recorded order dish & cuisine
    const mem = await getUserMemory(sql, user.id);
    expect(mem.recent_dish_ids).toContain(safeDish.id);
    expect(mem.favorite_cuisines.length).toBeGreaterThan(0);

    // Track & cancel PLACED order -> CANCELLED; cannot cancel DELIVERED
    const tracked = await trackOrder(sql, user, { order_id: placed.order.id });
    expect(tracked.ok).toBe(true);
    const cancelled = await cancelOrder(sql, user, { order_id: placed.order.id, reason: "Changed mind" });
    expect(cancelled.ok).toBe(true);
    if (cancelled.ok) expect(cancelled.order.status).toBe("CANCELLED");

    await updateOrderStatusForUser(sql, placed.order.id, user.id, "DELIVERED");
    const cancelDelivered = await cancelOrder(sql, user, { order_id: placed.order.id });
    expect(cancelDelivered.ok).toBe(false);
    if (!cancelDelivered.ok) expect(cancelDelivered.error.code).toBe("ORDER_NOT_CANCELLABLE");
  });
});
