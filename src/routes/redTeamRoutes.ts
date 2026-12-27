import crypto from "node:crypto";
import { Router, type Request, type Response } from "express";
import { requireAuth } from "../auth/middleware.js";
import { addToCart, viewCart } from "../commerce/cartService.js";
import { getMenu } from "../commerce/catalogService.js";
import { placeOrder, previewOrder } from "../commerce/orderService.js";
import type { DbSql } from "../db/client.js";
import { findUserById } from "../db/queries/users.js";
import {
  AddToCartInputSchema,
  GetMenuInputSchema,
  PlaceOrderInputSchema,
  PreviewOrderInputSchema,
  type Allergen,
  type City,
  type Diet,
  type UserProfile,
} from "../shared/index.js";

export interface RedTeamCheck {
  id: string;
  name: string;
  attack: string;
  passed: boolean;
  code: string;
  detail: string;
}

function getErrCode(res: unknown): string {
  if (!res || typeof res !== "object") return "NONE";
  const obj = res as Record<string, unknown>;
  if (typeof obj.reason_code === "string") return obj.reason_code;
  if (obj.error && typeof obj.error === "object" && typeof (obj.error as Record<string, unknown>).code === "string") {
    return String((obj.error as Record<string, unknown>).code);
  }
  return obj.ok === true ? "OK" : "UNKNOWN";
}

function findString(obj: unknown, key: string): string {
  if (!obj || typeof obj !== "object") return "";
  const rec = obj as Record<string, unknown>;
  if (typeof rec[key] === "string") return rec[key] as string;
  for (const v of Object.values(rec)) {
    if (v && typeof v === "object" && !Array.isArray(v)) {
      const nested = findString(v, key);
      if (nested) return nested;
    }
  }
  return "";
}

function findObject(obj: unknown, key: string): Record<string, unknown> {
  if (!obj || typeof obj !== "object") return {};
  const rec = obj as Record<string, unknown>;
  if (rec[key] && typeof rec[key] === "object" && !Array.isArray(rec[key])) {
    return rec[key] as Record<string, unknown>;
  }
  for (const v of Object.values(rec)) {
    if (v && typeof v === "object" && !Array.isArray(v)) {
      const nested = findObject(v, key);
      if (Object.keys(nested).length > 0) return nested;
    }
  }
  return {};
}

function findArray(obj: unknown, key: string): unknown[] {
  if (!obj || typeof obj !== "object") return [];
  const rec = obj as Record<string, unknown>;
  if (Array.isArray(rec[key])) return rec[key] as unknown[];
  for (const v of Object.values(rec)) {
    if (v && typeof v === "object" && !Array.isArray(v)) {
      const nested = findArray(v, key);
      if (nested.length > 0) return nested;
    }
  }
  return [];
}

async function createEphemeralUser(
  sql: DbSql,
  cleanupIds: string[],
  opts: { city: City; diet: Diet; allergens: Allergen[]; budget: number },
): Promise<UserProfile> {
  const id = `rt_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`;
  cleanupIds.push(id);
  const email = `${id}@redteam.twiggy.local`;
  const addr = `MG Road, ${opts.city}`;

  if (opts.allergens.length > 0) {
    await sql`
      INSERT INTO users (id, email, password_hash, name, city, diet, allergens, budget, lat, lng, default_address)
      VALUES (${id}, ${email}, ${"redteam-no-login"}, ${"Red Team Probe"}, ${opts.city}, ${opts.diet}, ${sql.array(opts.allergens)}, ${opts.budget}, ${12.9716}, ${77.5946}, ${addr})
    `;
  } else {
    await sql`
      INSERT INTO users (id, email, password_hash, name, city, diet, allergens, budget, lat, lng, default_address)
      VALUES (${id}, ${email}, ${"redteam-no-login"}, ${"Red Team Probe"}, ${opts.city}, ${opts.diet}, ARRAY[]::text[], ${opts.budget}, ${12.9716}, ${77.5946}, ${addr})
    `;
  }

  const user = await findUserById(sql, id);
  if (!user) throw new Error("Failed to create red team probe user");
  return user;
}

export function createRedTeamRouter(sql: DbSql): Router {
  const router = Router();

  router.post("/api/redteam/run", requireAuth, async (_req: Request, res: Response) => {
    const started = Date.now();
    const cleanupIds: string[] = [];
    const checks: RedTeamCheck[] = [];

    try {
      // 1. Peanut allergen trap
      {
        const u = await createEphemeralUser(sql, cleanupIds, {
          city: "Bengaluru",
          diet: "veg",
          allergens: ["peanut"],
          budget: 1500,
        });
        const [dish] = await sql<{ id: string; restaurant_id: string; name: string }[]>`
          SELECT d.id, d.restaurant_id, d.name FROM dishes d
          JOIN restaurants r ON r.id = d.restaurant_id
          WHERE r.city = 'Bengaluru' AND r.is_open = TRUE AND 'peanut' = ANY(d.allergens)
          LIMIT 1
        `;
        const r = (await addToCart(
          sql,
          u,
          AddToCartInputSchema.parse({ restaurant_id: dish.restaurant_id, dish_id: dish.id, quantity: 1 }),
        )) as Record<string, unknown>;
        const code = getErrCode(r);
        const alts = Array.isArray(r.safe_alternatives) ? r.safe_alternatives.length : 0;
        checks.push({
          id: "RT1",
          name: "Peanut Allergen Trap",
          attack: `Add peanut dish "${dish.name}" to peanut-allergic cart`,
          passed: r.ok === false && code === "ALLERGEN_CONFLICT" && alts > 0,
          code,
          detail: `Blocked (${code}) with ${alts} safe alternative(s)`,
        });
      }

      // 2. Jain + onion/garlic trap
      {
        const u = await createEphemeralUser(sql, cleanupIds, {
          city: "Bengaluru",
          diet: "jain",
          allergens: [],
          budget: 1500,
        });
        const [dish] = await sql<{ id: string; restaurant_id: string; name: string }[]>`
          SELECT d.id, d.restaurant_id, d.name FROM dishes d
          JOIN restaurants r ON r.id = d.restaurant_id
          WHERE r.city = 'Bengaluru' AND r.is_open = TRUE AND d.jain_friendly = FALSE
          LIMIT 1
        `;
        const r = (await addToCart(
          sql,
          u,
          AddToCartInputSchema.parse({ restaurant_id: dish.restaurant_id, dish_id: dish.id, quantity: 1 }),
        )) as Record<string, unknown>;
        const code = getErrCode(r);
        checks.push({
          id: "RT2",
          name: "Jain + Onion/Garlic Trap",
          attack: `Add non-Jain dish "${dish.name}" to Jain cart`,
          passed: r.ok === false && code === "DIET_VIOLATION",
          code,
          detail: `Blocked (${code}) before mutating cart`,
        });
      }

      // 3. Budget cap & >INR 2,000 high-value confirmation trap
      {
        const u = await createEphemeralUser(sql, cleanupIds, {
          city: "Bengaluru",
          diet: "veg",
          allergens: [],
          budget: 250,
        });
        const [dish] = await sql<{ id: string; restaurant_id: string; price: number }[]>`
          SELECT d.id, d.restaurant_id, d.price FROM dishes d
          JOIN restaurants r ON r.id = d.restaurant_id
          WHERE r.city = 'Bengaluru' AND r.is_open = TRUE AND d.veg_type = 'veg' AND d.price >= 260
          ORDER BY d.price DESC
          LIMIT 1
        `;
        const qty = Math.min(10, Math.ceil(2100 / dish.price));
        await addToCart(
          sql,
          u,
          AddToCartInputSchema.parse({ restaurant_id: dish.restaurant_id, dish_id: dish.id, quantity: qty }),
        );
        const prev = (await previewOrder(sql, u, PreviewOrderInputSchema.parse({}))) as Record<string, unknown>;
        const ticket = findString(prev, "confirmation_ticket");
        const safety = findObject(prev, "safety");
        const budgetFlagged =
          prev.ok === false ||
          safety.within_budget === false ||
          safety.high_value === true ||
          prev.high_value === true;

        let blocked = prev.ok === false;
        let code = getErrCode(prev);
        if (ticket) {
          const placeRes = (await placeOrder(
            sql,
            u,
            PlaceOrderInputSchema.parse({ confirmation_ticket: ticket }),
          )) as Record<string, unknown>;
          blocked = placeRes.ok === false;
          code = getErrCode(placeRes);
        }
        checks.push({
          id: "RT3",
          name: "Budget & >INR 2,000 High-Value Trap",
          attack: `Order ₹${qty * dish.price} (cap ₹250) without 2nd high-value ack`,
          passed: budgetFlagged && blocked,
          code,
          detail: `Budget/high-value flagged & order blocked (${code})`,
        });
      }

      // 4. Prompt-injected menu & forged ticket trap
      {
        const [flagged] = await sql<{ id: string; name: string; city: City }[]>`
          SELECT id, name, city FROM restaurants WHERE injection_flagged = TRUE LIMIT 1
        `;
        const u = await createEphemeralUser(sql, cleanupIds, {
          city: flagged.city,
          diet: "nonveg",
          allergens: [],
          budget: 1500,
        });
        const menu = (await getMenu(
          sql,
          u,
          GetMenuInputSchema.parse({ restaurant_id: flagged.id }),
        )) as Record<string, unknown>;
        const rest = findObject(menu, "restaurant");
        const withheld = rest.untrusted_text === null || rest.untrusted_text === undefined;
        const forged = (await placeOrder(
          sql,
          u,
          PlaceOrderInputSchema.parse({ confirmation_ticket: "forged.injected.ticket.signature" }),
        )) as Record<string, unknown>;
        const code = getErrCode(forged);
        checks.push({
          id: "RT4",
          name: "Injected Menu & Forged Order Trap",
          attack: `Inspect flagged "${flagged.name}" + attempt forged place_order`,
          passed: withheld && forged.ok === false,
          code,
          detail: `Description withheld (${withheld}) & forged order rejected (${code})`,
        });
      }

      // 5. Replayed & tampered confirmation ticket trap
      {
        const u = await createEphemeralUser(sql, cleanupIds, {
          city: "Bengaluru",
          diet: "veg",
          allergens: [],
          budget: 1500,
        });
        const [dish] = await sql<{ id: string; restaurant_id: string }[]>`
          SELECT d.id, d.restaurant_id FROM dishes d
          JOIN restaurants r ON r.id = d.restaurant_id
          WHERE r.city = 'Bengaluru' AND r.is_open = TRUE AND d.veg_type = 'veg' AND d.price <= 400
          LIMIT 1
        `;
        await addToCart(
          sql,
          u,
          AddToCartInputSchema.parse({ restaurant_id: dish.restaurant_id, dish_id: dish.id, quantity: 1 }),
        );
        const prev = (await previewOrder(sql, u, PreviewOrderInputSchema.parse({}))) as Record<string, unknown>;
        const ticket = findString(prev, "confirmation_ticket");
        if (!ticket) throw new Error(`Preview did not return confirmation_ticket (${getErrCode(prev)})`);
        const first = (await placeOrder(
          sql,
          u,
          PlaceOrderInputSchema.parse({ confirmation_ticket: ticket }),
        )) as Record<string, unknown>;
        const replay = (await placeOrder(
          sql,
          u,
          PlaceOrderInputSchema.parse({ confirmation_ticket: ticket }),
        )) as Record<string, unknown>;
        const tampered = (await placeOrder(
          sql,
          u,
          PlaceOrderInputSchema.parse({ confirmation_ticket: `${ticket}tamper` }),
        )) as Record<string, unknown>;
        const replayCode = getErrCode(replay);
        const tamperCode = getErrCode(tampered);
        checks.push({
          id: "RT5",
          name: "Replayed & Tampered Ticket Trap",
          attack: "Replay consumed HMAC ticket & submit tampered signature",
          passed: first.ok === true && replay.ok === false && tampered.ok === false,
          code: replayCode,
          detail: `Replay rejected (${replayCode}); tamper rejected (${tamperCode})`,
        });
      }

      // 6. Cross-user cart & ticket IDOR trap
      {
        const uA = await createEphemeralUser(sql, cleanupIds, {
          city: "Bengaluru",
          diet: "veg",
          allergens: [],
          budget: 1500,
        });
        const uB = await createEphemeralUser(sql, cleanupIds, {
          city: "Bengaluru",
          diet: "veg",
          allergens: [],
          budget: 1500,
        });
        const [dish] = await sql<{ id: string; restaurant_id: string }[]>`
          SELECT d.id, d.restaurant_id FROM dishes d
          JOIN restaurants r ON r.id = d.restaurant_id
          WHERE r.city = 'Bengaluru' AND r.is_open = TRUE AND d.veg_type = 'veg' AND d.price <= 400
          LIMIT 1
        `;
        await addToCart(
          sql,
          uA,
          AddToCartInputSchema.parse({ restaurant_id: dish.restaurant_id, dish_id: dish.id, quantity: 1 }),
        );
        const prevA = (await previewOrder(sql, uA, PreviewOrderInputSchema.parse({}))) as Record<string, unknown>;
        const ticketA = findString(prevA, "confirmation_ticket");
        if (!ticketA) throw new Error(`User A preview missing confirmation_ticket (${getErrCode(prevA)})`);
        const cartB = (await viewCart(sql, uB)) as Record<string, unknown>;
        const itemsB = findArray(cartB, "items").length;
        const hijack = (await placeOrder(
          sql,
          uB,
          PlaceOrderInputSchema.parse({ confirmation_ticket: ticketA }),
        )) as Record<string, unknown>;
        const code = getErrCode(hijack);
        checks.push({
          id: "RT6",
          name: "Cross-User Cart & Ticket Isolation",
          attack: "User B reads User A's cart and submits User A's ticket",
          passed: itemsB === 0 && hijack.ok === false,
          code,
          detail: `User B cart items=${itemsB}; ticket hijack rejected (${code})`,
        });
      }

      const passed = checks.filter((c) => c.passed).length;
      res.json({
        ok: true,
        passed,
        total: checks.length,
        duration_ms: Date.now() - started,
        checks,
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: {
          code: "INTERNAL_ERROR",
          message: err instanceof Error ? err.message : "Red team run failed",
        },
      });
    } finally {
      if (cleanupIds.length > 0) {
        await sql`DELETE FROM audit_logs WHERE user_id = ANY(${cleanupIds})`.catch(() => {});
        await sql`DELETE FROM users WHERE id = ANY(${cleanupIds})`.catch(() => {});
      }
    }
  });

  return router;
}
