import crypto from "node:crypto";
import { Router, type Request, type Response } from "express";
import { requireAuth } from "../auth/middleware.js";
import { addToCart } from "../commerce/cartService.js";
import type { DbSql } from "../db/client.js";
import { findUserById } from "../db/queries/users.js";
import { checkDishSafety, pickSafeAlternatives, type AlternativeCandidate } from "../guard/diet.js";
import { AddToCartInputSchema, type Allergen, type VegType } from "../shared/index.js";

let groupTablesReady: Promise<void> | null = null;

function ensureGroupTables(sql: DbSql): Promise<void> {
  if (!groupTablesReady) {
    groupTablesReady = (async () => {
      await sql`
        CREATE TABLE IF NOT EXISTS group_orders (
          code TEXT PRIMARY KEY,
          host_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          city TEXT NOT NULL,
          restaurant_id TEXT REFERENCES restaurants(id),
          title TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'OPEN',
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `;
      await sql`
        CREATE TABLE IF NOT EXISTS group_order_items (
          id BIGSERIAL PRIMARY KEY,
          group_code TEXT NOT NULL REFERENCES group_orders(code) ON DELETE CASCADE,
          member_name TEXT NOT NULL,
          restaurant_id TEXT NOT NULL REFERENCES restaurants(id),
          dish_id TEXT NOT NULL REFERENCES dishes(id),
          quantity INTEGER NOT NULL CHECK (quantity > 0),
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `;
    })().catch((err) => {
      groupTablesReady = null;
      throw err;
    });
  }
  return groupTablesReady;
}

function renderGroupPageHtml(code: string): string {
  const safeCode = code.replace(/[^A-Z0-9_-]/gi, "");
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Twiggy Genie — Group Order ${safeCode}</title>
  <link rel="stylesheet" href="/styles.css" />
  <style>
    .group-wrap { max-width: 960px; margin: 24px auto; padding: 0 16px; display: grid; gap: 16px; }
    .dish-row { display: flex; justify-content: space-between; align-items: center; gap: 12px; padding: 10px 0; border-bottom: 1px solid rgba(255,255,255,0.08); }
    .notice-err { background: rgba(239,68,68,0.16); border: 1px solid rgba(239,68,68,0.4); color: #fecaca; padding: 10px 12px; border-radius: 8px; }
    .notice-ok { background: rgba(16,185,129,0.16); border: 1px solid rgba(16,185,129,0.4); color: #a7f3d0; padding: 10px 12px; border-radius: 8px; }
  </style>
</head>
<body>
  <header class="topbar">
    <div class="brand">
      <span class="logo-dot"></span>
      <div>
        <h1>Twiggy Genie — Group Order</h1>
        <p class="subtitle">Code: ${safeCode} · Protected by Host Trust Kernel (no login required)</p>
      </div>
    </div>
    <a href="/" class="btn btn-ghost btn-sm">Open Main App</a>
  </header>
  <main class="group-wrap">
    <section class="card stack">
      <div class="panel-head">
        <h2 id="g-title">Loading group ${safeCode}...</h2>
        <span id="g-rules" class="badge-row"></span>
      </div>
      <div class="grid-2">
        <label>Your Name <input id="g-name" type="text" placeholder="e.g. Priya" value="Friend" /></label>
        <label>Restaurant <select id="g-rest"></select></label>
      </div>
      <div id="g-msg"></div>
      <div id="g-menu" class="stack-sm"></div>
    </section>
    <section class="card stack">
      <div class="panel-head">
        <h2>Group Cart Items</h2>
        <strong id="g-total">₹0</strong>
      </div>
      <div id="g-items" class="stack-sm"></div>
    </section>
  </main>
  <script>
    const CODE = ${JSON.stringify(safeCode)};
    const $ = (id) => document.getElementById(id);
    const esc = (v) => String(v ?? "").replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;");
    let currentRest = null;

    async function loadGroup() {
      const r = await fetch("/api/groups/" + encodeURIComponent(CODE));
      const d = await r.json();
      if (!d.ok) { $("g-title").textContent = "Group not found"; return; }
      $("g-title").textContent = d.group.title + " (" + d.group.city + ")";
      $("g-rules").innerHTML =
        '<span class="badge badge-ok">Diet: ' + esc(d.host_rules.diet) + '</span>' +
        '<span class="badge badge-warn">Blocked: ' + esc((d.host_rules.allergens || []).join(", ") || "none") + '</span>';

      const sel = $("g-rest");
      const prev = sel.value || d.group.restaurant_id || "";
      sel.innerHTML = d.restaurants.map((x) =>
        '<option value="' + esc(x.id) + '">' + esc(x.name) + ' (' + esc(x.cuisine) + ', ★' + x.rating + ')</option>'
      ).join("");
      if (d.group.restaurant_id) {
        sel.value = d.group.restaurant_id;
        sel.disabled = true;
      } else if (prev) {
        sel.value = prev;
      }
      currentRest = sel.value;

      $("g-total").textContent = "₹" + d.subtotal;
      $("g-items").innerHTML = d.items.length
        ? d.items.map((it) => '<div class="dish-row"><div><strong>' + esc(it.dish_name) + '</strong> × ' + it.quantity + ' <span class="muted">by ' + esc(it.member_name) + '</span></div><span>₹' + (it.price * it.quantity) + '</span></div>').join("")
        : '<p class="muted">No items yet. Pick a dish above to add it.</p>';

      if (currentRest) await loadMenu(currentRest);
    }

    async function loadMenu(restId) {
      const r = await fetch("/api/groups/" + encodeURIComponent(CODE) + "/restaurants/" + encodeURIComponent(restId) + "/menu");
      const d = await r.json();
      if (!d.ok) return;
      $("g-menu").innerHTML = d.dishes.slice(0, 15).map((dish) =>
        '<div class="dish-row"><div><strong>' + esc(dish.name) + '</strong> · ₹' + dish.price +
        ' <span class="muted">(' + esc(dish.veg_type) + (dish.jain_friendly ? ', Jain' : '') + (dish.allergens.length ? ', allergens: ' + esc(dish.allergens.join(', ')) : '') + ')</span></div>' +
        '<button class="btn btn-secondary btn-sm" data-dish="' + esc(dish.id) + '">+ Add</button></div>'
      ).join("");
      $("g-menu").querySelectorAll("button[data-dish]").forEach((btn) => {
        btn.onclick = () => addDish(restId, btn.dataset.dish);
      });
    }

    async function addDish(restId, dishId) {
      const name = $("g-name").value.trim() || "Friend";
      const r = await fetch("/api/groups/" + encodeURIComponent(CODE) + "/items", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ member_name: name, restaurant_id: restId, dish_id: dishId, quantity: 1 })
      });
      const d = await r.json();
      if (!d.ok) {
        const alts = (d.safe_alternatives || []).map((a) => a.name + " (₹" + a.price + ")").join(", ");
        $("g-msg").innerHTML = '<div class="notice-err"><strong>Blocked by Host Trust Kernel (' + esc(d.reason_code || d.error?.code) + '):</strong> ' + esc(d.message || d.error?.message) + (alts ? '<br/>Safe alternatives: ' + esc(alts) : '') + '</div>';
      } else {
        $("g-msg").innerHTML = '<div class="notice-ok">Added for ' + esc(name) + '! Host can sync & confirm once.</div>';
        await loadGroup();
      }
    }

    $("g-rest").onchange = (e) => loadMenu(e.target.value);
    loadGroup();
  </script>
</body>
</html>`;
}

export function createGroupRouter(sql: DbSql): Router {
  const router = Router();

  router.get("/g/:code", (req: Request, res: Response) => {
    res.type("html").send(renderGroupPageHtml(String(req.params.code ?? "")));
  });

  router.post("/api/groups", requireAuth, async (req: Request, res: Response) => {
    await ensureGroupTables(sql);
    const host = await findUserById(sql, req.auth!.userId);
    if (!host) {
      res.status(401).json({ ok: false, error: { code: "UNAUTHORIZED", message: "User not found" } });
      return;
    }
    const code = "GRP" + crypto.randomBytes(3).toString("hex").toUpperCase();
    const title = String(req.body?.title ?? `${host.name}'s Group Order`).trim().slice(0, 80);
    await sql`
      INSERT INTO group_orders (code, host_user_id, city, title)
      VALUES (${code}, ${host.id}, ${host.city}, ${title})
    `;
    res.status(201).json({
      ok: true,
      code,
      share_path: `/g/${code}`,
      group: { code, city: host.city, title, status: "OPEN", restaurant_id: null },
    });
  });

  router.get("/api/groups/:code", async (req: Request, res: Response) => {
    await ensureGroupTables(sql);
    const code = String(req.params.code ?? "").trim().toUpperCase();
    const [group] = await sql<{
      code: string;
      host_user_id: string;
      city: string;
      restaurant_id: string | null;
      title: string;
      status: string;
    }[]>`SELECT code, host_user_id, city, restaurant_id, title, status FROM group_orders WHERE code = ${code}`;
    if (!group) {
      res.status(404).json({ ok: false, error: { code: "NOT_FOUND", message: "Group order not found." } });
      return;
    }
    const host = await findUserById(sql, group.host_user_id);
    if (!host) {
      res.status(404).json({ ok: false, error: { code: "NOT_FOUND", message: "Group host not found." } });
      return;
    }
    const restaurants = await sql<{ id: string; name: string; cuisine: string; rating: number }[]>`
      SELECT id, name, cuisine, rating FROM restaurants
      WHERE city = ${group.city} AND is_open = TRUE
      ORDER BY rating DESC LIMIT 20
    `;
    const items = await sql<{
      id: number;
      member_name: string;
      restaurant_id: string;
      dish_id: string;
      dish_name: string;
      price: number;
      quantity: number;
    }[]>`
      SELECT gi.id, gi.member_name, gi.restaurant_id, gi.dish_id, d.name AS dish_name, d.price, gi.quantity
      FROM group_order_items gi
      JOIN dishes d ON d.id = gi.dish_id
      WHERE gi.group_code = ${code}
      ORDER BY gi.id ASC
    `;
    const subtotal = items.reduce((s, it) => s + it.price * it.quantity, 0);
    res.json({
      ok: true,
      group: {
        code: group.code,
        city: group.city,
        restaurant_id: group.restaurant_id,
        title: group.title,
        status: group.status,
      },
      host_rules: { diet: host.diet, allergens: host.allergens, budget: host.budget },
      restaurants,
      items,
      subtotal,
    });
  });

  router.get("/api/groups/:code/restaurants/:restaurantId/menu", async (req: Request, res: Response) => {
    await ensureGroupTables(sql);
    const code = String(req.params.code ?? "").trim().toUpperCase();
    const restaurantId = String(req.params.restaurantId ?? "").trim();
    const [group] = await sql<{ city: string }[]>`SELECT city FROM group_orders WHERE code = ${code}`;
    if (!group) {
      res.status(404).json({ ok: false, error: { code: "NOT_FOUND", message: "Group not found." } });
      return;
    }
    const dishes = await sql<{
      id: string;
      restaurant_id: string;
      name: string;
      veg_type: VegType;
      jain_friendly: boolean;
      spice_level: number;
      allergens: Allergen[];
      price: number;
      prep_minutes: number;
      rating: number;
    }[]>`
      SELECT d.id, d.restaurant_id, d.name, d.veg_type, d.jain_friendly, d.spice_level, d.allergens, d.price, d.prep_minutes, d.rating
      FROM dishes d
      JOIN restaurants r ON r.id = d.restaurant_id
      WHERE d.restaurant_id = ${restaurantId} AND r.city = ${group.city} AND r.is_open = TRUE
      ORDER BY d.rating DESC
    `;
    res.json({ ok: true, dishes });
  });

  router.post("/api/groups/:code/items", async (req: Request, res: Response) => {
    await ensureGroupTables(sql);
    const code = String(req.params.code ?? "").trim().toUpperCase();
    const memberName = String(req.body?.member_name ?? "Friend").trim().slice(0, 40) || "Friend";
    const restaurantId = String(req.body?.restaurant_id ?? "").trim();
    const dishId = String(req.body?.dish_id ?? "").trim();
    const quantity = Math.max(1, Math.min(20, Number.parseInt(String(req.body?.quantity ?? "1"), 10) || 1));

    const [group] = await sql<{ code: string; host_user_id: string; city: string; restaurant_id: string | null }[]>`
      SELECT code, host_user_id, city, restaurant_id FROM group_orders WHERE code = ${code}
    `;
    if (!group) {
      res.status(404).json({ ok: false, error: { code: "NOT_FOUND", message: "Group not found." } });
      return;
    }
    const host = await findUserById(sql, group.host_user_id);
    if (!host) {
      res.status(404).json({ ok: false, error: { code: "NOT_FOUND", message: "Host not found." } });
      return;
    }
    if (group.restaurant_id && group.restaurant_id !== restaurantId) {
      res.status(400).json({
        ok: false,
        reason_code: "CART_RESTAURANT_CONFLICT",
        message: "Group order is locked to a single restaurant.",
      });
      return;
    }

    const [dish] = await sql<{
      id: string;
      restaurant_id: string;
      restaurant_name: string;
      city: string;
      is_open: boolean;
      name: string;
      veg_type: VegType;
      jain_friendly: boolean;
      spice_level: number;
      allergens: Allergen[];
      price: number;
      prep_minutes: number;
      rating: number;
    }[]>`
      SELECT d.id, d.restaurant_id, r.name AS restaurant_name, r.city, r.is_open,
             d.name, d.veg_type, d.jain_friendly, d.spice_level, d.allergens, d.price, d.prep_minutes, d.rating
      FROM dishes d
      JOIN restaurants r ON r.id = d.restaurant_id
      WHERE d.id = ${dishId} AND d.restaurant_id = ${restaurantId}
    `;
    if (!dish || dish.city !== group.city) {
      res.status(404).json({ ok: false, reason_code: "DISH_NOT_FOUND", message: "Dish not found in host city." });
      return;
    }
    if (!dish.is_open) {
      res.status(400).json({ ok: false, reason_code: "RESTAURANT_CLOSED", message: "Restaurant is currently closed." });
      return;
    }

    const safety = checkDishSafety(dish, host.diet, host.allergens);
    if (!safety.ok) {
      const candidates = await sql<AlternativeCandidate[]>`
        SELECT d.id, d.restaurant_id, r.name AS restaurant_name, d.name, d.veg_type, d.jain_friendly,
               d.spice_level, d.allergens, d.price, d.prep_minutes, d.rating
        FROM dishes d JOIN restaurants r ON r.id = d.restaurant_id
        WHERE d.restaurant_id = ${restaurantId} AND r.is_open = TRUE
      `;
      const safe_alternatives = pickSafeAlternatives(candidates, host.diet, host.allergens, {
        preferredRestaurantId: restaurantId,
        excludeDishId: dish.id,
        targetPrice: dish.price,
        limit: 3,
      });
      res.status(400).json({
        ok: false,
        reason_code: safety.code,
        message: safety.message,
        safe_alternatives,
      });
      return;
    }

    if (!group.restaurant_id) {
      await sql`UPDATE group_orders SET restaurant_id = ${restaurantId} WHERE code = ${code}`;
    }
    await sql`
      INSERT INTO group_order_items (group_code, member_name, restaurant_id, dish_id, quantity)
      VALUES (${code}, ${memberName}, ${restaurantId}, ${dishId}, ${quantity})
    `;
    res.status(201).json({ ok: true, added: { member_name: memberName, dish_id: dishId, name: dish.name, quantity } });
  });

  router.post("/api/groups/:code/sync", requireAuth, async (req: Request, res: Response) => {
    await ensureGroupTables(sql);
    const code = String(req.params.code ?? "").trim().toUpperCase();
    const [group] = await sql<{ code: string; host_user_id: string }[]>`
      SELECT code, host_user_id FROM group_orders WHERE code = ${code}
    `;
    if (!group || group.host_user_id !== req.auth!.userId) {
      res.status(403).json({ ok: false, error: { code: "FORBIDDEN", message: "Only the group host can sync to cart." } });
      return;
    }
    const host = await findUserById(sql, hostUserIdOrThrow(group.host_user_id));
    if (!host) {
      res.status(404).json({ ok: false, error: { code: "NOT_FOUND", message: "Host not found." } });
      return;
    }
    const agg = await sql<{ restaurant_id: string; dish_id: string; total_qty: number }[]>`
      SELECT restaurant_id, dish_id, SUM(quantity)::int AS total_qty
      FROM group_order_items
      WHERE group_code = ${code}
      GROUP BY restaurant_id, dish_id
    `;
    let synced = 0;
    for (const row of agg) {
      const r = await addToCart(
        sql,
        host,
        AddToCartInputSchema.parse({
          restaurant_id: row.restaurant_id,
          dish_id: row.dish_id,
          quantity: row.total_qty,
        }),
      );
      if (r.ok) synced++;
    }
    res.json({ ok: true, synced_dishes: synced });
  });

  return router;
}

function hostUserIdOrThrow(id: string): string {
  if (!id) throw new Error("Missing host user id");
  return id;
}
