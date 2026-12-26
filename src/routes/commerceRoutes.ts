import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { verifyJwt } from "../auth/jwt.js";
import { extractBearerToken, requireAuth } from "../auth/middleware.js";
import { addToCart, resetCart, viewCart } from "../commerce/cartService.js";
import { getMenu, searchRestaurants } from "../commerce/catalogService.js";
import { acknowledgeHighValueTicket } from "../commerce/confirmGate.js";
import { cancelOrder, placeOrder, previewOrder, trackOrder } from "../commerce/orderService.js";
import { orderTracker } from "../commerce/orderTracker.js";
import { config } from "../config.js";
import type { DbSql } from "../db/client.js";
import { getOrderByIdForUser } from "../db/queries/orders.js";
import { findUserById } from "../db/queries/users.js";
import {
  AddToCartInputSchema,
  CancelOrderInputSchema,
  GetMenuInputSchema,
  PlaceOrderInputSchema,
  PreviewOrderInputSchema,
  SearchRestaurantsInputSchema,
  type UserProfile,
} from "../shared/index.js";

const ConfirmHighValueSchema = z.object({
  confirmation_ticket: z.string().min(20),
});

async function loadUser(sql: DbSql, req: Request, res: Response): Promise<UserProfile | null> {
  const user = await findUserById(sql, req.auth!.userId);
  if (!user) {
    res.status(401).json({ ok: false, error: { code: "UNAUTHORIZED", message: "User not found." } });
    return null;
  }
  return user;
}

function errorStatus(code: string): number {
  if (code === "RESTAURANT_NOT_FOUND" || code === "DISH_NOT_FOUND" || code === "ORDER_NOT_FOUND") return 404;
  if (code === "CART_RESTAURANT_CONFLICT" || code === "ORDER_NOT_CANCELLABLE" || code === "CART_CHANGED") return 409;
  return 400;
}

export function createCommerceRouter(sql: DbSql): Router {
  const router = Router();

  router.get("/api/restaurants", requireAuth, async (req, res) => {
    const user = await loadUser(sql, req, res);
    if (!user) return;
    const raw = {
      query: typeof req.query.query === "string" ? req.query.query : undefined,
      cuisine: typeof req.query.cuisine === "string" ? req.query.cuisine : undefined,
      diet: typeof req.query.diet === "string" ? req.query.diet : undefined,
      exclude_allergens: typeof req.query.exclude_allergens === "string"
        ? req.query.exclude_allergens.split(",").filter(Boolean)
        : undefined,
      max_price: req.query.max_price ? Number(req.query.max_price) : undefined,
      min_spice: req.query.min_spice ? Number(req.query.min_spice) : undefined,
      max_spice: req.query.max_spice ? Number(req.query.max_spice) : undefined,
      max_eta_minutes: req.query.max_eta_minutes ? Number(req.query.max_eta_minutes) : undefined,
      open_now: req.query.open_now === "false" ? false : true,
      limit: req.query.limit ? Number(req.query.limit) : 8,
    };
    const parsed = SearchRestaurantsInputSchema.safeParse(raw);
    if (!parsed.success) {
      res.status(400).json({ ok: false, error: { code: "VALIDATION_ERROR", message: parsed.error.issues[0]?.message ?? "Invalid search query" } });
      return;
    }
    res.json(await searchRestaurants(sql, user, parsed.data));
  });

  router.get("/api/restaurants/:id/menu", requireAuth, async (req, res) => {
    const user = await loadUser(sql, req, res);
    if (!user) return;
    const parsed = GetMenuInputSchema.safeParse({
      restaurant_id: req.params.id,
      query: typeof req.query.query === "string" ? req.query.query : undefined,
      diet: typeof req.query.diet === "string" ? req.query.diet : undefined,
      max_price: req.query.max_price ? Number(req.query.max_price) : undefined,
    });
    if (!parsed.success) {
      res.status(400).json({ ok: false, error: { code: "VALIDATION_ERROR", message: "Invalid menu query." } });
      return;
    }
    const result = await getMenu(sql, user, parsed.data);
    res.status(result.ok ? 200 : errorStatus(result.error.code)).json(result);
  });

  router.get("/api/cart", requireAuth, async (req, res) => {
    const user = await loadUser(sql, req, res);
    if (!user) return;
    res.json(await viewCart(sql, user));
  });

  router.post("/api/cart", requireAuth, async (req, res) => {
    const user = await loadUser(sql, req, res);
    if (!user) return;
    const parsed = AddToCartInputSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ ok: false, error: { code: "VALIDATION_ERROR", message: parsed.error.issues[0]?.message ?? "Invalid cart input" } });
      return;
    }
    const result = await addToCart(sql, user, parsed.data);
    res.status(result.ok ? 200 : errorStatus(result.reason_code)).json(result);
  });

  router.delete("/api/cart", requireAuth, async (req, res) => {
    const user = await loadUser(sql, req, res);
    if (!user) return;
    res.json(await resetCart(sql, user));
  });

  router.post("/api/orders/preview", requireAuth, async (req, res) => {
    const user = await loadUser(sql, req, res);
    if (!user) return;
    const parsed = PreviewOrderInputSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ ok: false, error: { code: "VALIDATION_ERROR", message: parsed.error.issues[0]?.message ?? "Invalid preview input" } });
      return;
    }
    const result = await previewOrder(sql, user, parsed.data);
    res.status(result.ok ? 200 : errorStatus(result.error.code)).json(result);
  });

  // Code-only confirmGate endpoint: re-issues a high-value (>2000) ticket after explicit user second yes.
  router.post("/api/chat/confirm", requireAuth, async (req, res) => {
    const user = await loadUser(sql, req, res);
    if (!user) return;
    const parsed = ConfirmHighValueSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ ok: false, error: { code: "VALIDATION_ERROR", message: "confirmation_ticket is required." } });
      return;
    }
    const result = await acknowledgeHighValueTicket(sql, user, parsed.data.confirmation_ticket);
    res.status(result.ok ? 200 : errorStatus(result.error.code)).json(result);
  });

  router.post("/api/orders", requireAuth, async (req, res) => {
    const user = await loadUser(sql, req, res);
    if (!user) return;
    const parsed = PlaceOrderInputSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ ok: false, error: { code: "VALIDATION_ERROR", message: "confirmation_ticket is required." } });
      return;
    }
    const result = await placeOrder(sql, user, parsed.data);
    res.status(result.ok ? 201 : errorStatus(result.error.code)).json(result);
  });

  router.get("/api/orders", requireAuth, async (req, res) => {
    const user = await loadUser(sql, req, res);
    if (!user) return;
    res.json(await trackOrder(sql, user, {}));
  });

  router.get("/api/orders/:id", requireAuth, async (req, res) => {
    const user = await loadUser(sql, req, res);
    if (!user) return;
    const result = await trackOrder(sql, user, { order_id: req.params.id });
    res.status(result.ok ? 200 : errorStatus(result.error.code)).json(result);
  });

  router.post("/api/orders/:id/cancel", requireAuth, async (req, res) => {
    const user = await loadUser(sql, req, res);
    if (!user) return;
    const parsed = CancelOrderInputSchema.safeParse({
      order_id: req.params.id,
      reason: req.body?.reason,
    });
    if (!parsed.success) {
      res.status(400).json({ ok: false, error: { code: "VALIDATION_ERROR", message: "Invalid cancel input." } });
      return;
    }
    const result = await cancelOrder(sql, user, parsed.data);
    res.status(result.ok ? 200 : errorStatus(result.error.code)).json(result);
  });

  router.get("/api/orders/:id/stream", async (req, res) => {
    const token =
      extractBearerToken(req.headers.authorization) ??
      (typeof req.query.token === "string" ? req.query.token : null);
    const verified = token ? verifyJwt(token, config.jwtSecret) : null;
    if (!verified || !verified.ok) {
      res.status(401).json({ ok: false, error: { code: "UNAUTHORIZED", message: "Valid bearer token required." } });
      return;
    }
    const order = await getOrderByIdForUser(sql, req.params.id, verified.claims.sub);
    if (!order) {
      res.status(404).json({ ok: false, error: { code: "ORDER_NOT_FOUND", message: "Order not found." } });
      return;
    }

    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("Connection", "keep-alive");
    res.flushHeaders?.();

    const writeEvent = (payload: unknown) => {
      res.write(`data: ${JSON.stringify(payload)}\n\n`);
    };

    writeEvent({
      type: "order_status",
      order_id: order.id,
      status: order.status,
      estimated_eta_minutes:
        order.status === "DELIVERED" || order.status === "CANCELLED" ? 0 : order.estimated_eta_minutes,
      updated_at: order.updated_at,
    });

    const unsubscribe = orderTracker.subscribe(order.user_id, order.id, (evt) => writeEvent(evt));
    const heartbeat = setInterval(() => res.write(": keep-alive\n\n"), 20_000);
    heartbeat.unref();

    req.on("close", () => {
      clearInterval(heartbeat);
      unsubscribe();
    });
  });

  return router;
}
