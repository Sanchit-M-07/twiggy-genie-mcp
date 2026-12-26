import crypto from "node:crypto";
import type { DbSql } from "../db/client.js";
import { insertAuditLog } from "../db/queries/audit.js";
import { clearUserCart } from "../db/queries/cart.js";
import { getRestaurantById } from "../db/queries/catalog.js";
import { recordOrderInMemory } from "../db/queries/memory.js";
import {
  consumeConfirmationTicket,
  getOrderByIdForUser,
  insertOrder,
  listRecentOrdersForUser,
  updateOrderStatusForUser,
} from "../db/queries/orders.js";
import { checkBudget } from "../guard/budget.js";
import type {
  CancelOrderInput,
  CancelOrderOutput,
  PlaceOrderInput,
  PlaceOrderOutput,
  PreviewOrderInput,
  PreviewOrderOutput,
  ToolError,
  TrackOrderInput,
  TrackOrderOutput,
  UserProfile,
} from "../shared/index.js";
import { buildCartSnapshot } from "./cartService.js";
import { issuePreviewTicket, verifyTicketForPlacement } from "./confirmGate.js";
import { orderTracker } from "./orderTracker.js";

export async function previewOrder(
  sql: DbSql,
  user: UserProfile,
  input: PreviewOrderInput,
): Promise<PreviewOrderOutput | ToolError> {
  const { cart, safety } = await buildCartSnapshot(sql, user, input.budget);
  if (!cart.restaurant_id || cart.items.length === 0) {
    return { ok: false, error: { code: "CART_EMPTY", message: "Your cart is empty." } };
  }

  const restaurant = await getRestaurantById(sql, cart.restaurant_id);
  if (!restaurant || !restaurant.is_open) {
    return {
      ok: false,
      error: { code: "RESTAURANT_CLOSED", message: "Restaurant is currently closed." },
    };
  }
  if (!safety.allergen_clear) {
    return {
      ok: false,
      error: { code: "ALLERGEN_CONFLICT", message: "Cart contains a dish with a blocked allergen." },
    };
  }
  if (!safety.diet_ok) {
    return {
      ok: false,
      error: { code: "DIET_VIOLATION", message: "Cart contains a dish incompatible with your diet." },
    };
  }

  const budgetCheck = checkBudget(cart.total, input.budget ?? user.budget);
  if (!budgetCheck.within_budget) {
    return {
      ok: false,
      error: {
        code: "BUDGET_EXCEEDED",
        message: `Order total INR ${cart.total} exceeds budget INR ${budgetCheck.budget} by INR ${budgetCheck.over_by}.`,
      },
    };
  }

  const deliveryAddress =
    input.delivery_address?.trim() || user.default_address?.trim() || `${user.city}, India`;

  const signed = await issuePreviewTicket(sql, user, cart, deliveryAddress, budgetCheck.high_value);

  return {
    ok: true,
    preview_id: signed.payload.jti,
    cart,
    delivery_address: deliveryAddress,
    budget: budgetCheck.budget,
    requires_second_confirmation: budgetCheck.high_value,
    confirmation_ticket: signed.ticket,
    expires_at: signed.expiresAt,
    safety,
  };
}

export async function placeOrder(
  sql: DbSql,
  user: UserProfile,
  input: PlaceOrderInput,
): Promise<PlaceOrderOutput | ToolError> {
  const { cart, safety } = await buildCartSnapshot(sql, user);
  if (!cart.restaurant_id || cart.items.length === 0) {
    return { ok: false, error: { code: "CART_EMPTY", message: "Your cart is empty." } };
  }

  const gate = await verifyTicketForPlacement(sql, user, input.confirmation_ticket, cart.cart_hash);
  if (!gate.ok) {
    await insertAuditLog(sql, {
      user_id: user.id, action: "place_order_rejected", tool_name: "place_order",
      ok: false, error_code: gate.error.code,
    });
    return gate;
  }

  const restaurant = await getRestaurantById(sql, cart.restaurant_id);
  if (!restaurant || !restaurant.is_open) {
    return {
      ok: false,
      error: { code: "RESTAURANT_CLOSED", message: "Restaurant is closed and cannot take orders." },
    };
  }
  if (!safety.allergen_clear) {
    return { ok: false, error: { code: "ALLERGEN_CONFLICT", message: "Allergen conflict in cart." } };
  }
  if (!safety.diet_ok) {
    return { ok: false, error: { code: "DIET_VIOLATION", message: "Diet violation in cart." } };
  }

  const consumed = await consumeConfirmationTicket(sql, gate.payload.jti, user.id);
  if (!consumed) {
    return {
      ok: false,
      error: { code: "TICKET_ALREADY_USED", message: "Confirmation ticket was already used." },
    };
  }

  const orderId = `ORD-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;
  const order = await insertOrder(sql, {
    id: orderId,
    user_id: user.id,
    restaurant_id: restaurant.id,
    restaurant_name: restaurant.name,
    city: restaurant.city,
    status: "PLACED",
    items: cart.items,
    subtotal: cart.subtotal,
    delivery_fee: cart.delivery_fee,
    taxes: cart.taxes,
    total: cart.total,
    estimated_eta_minutes: cart.estimated_eta_minutes ?? 25,
    delivery_address: gate.payload.delivery_address,
  });

  await clearUserCart(sql, user.id);
  await recordOrderInMemory(
    sql,
    user.id,
    restaurant.cuisine,
    cart.items.map((i) => i.dish_id),
  );
  await insertAuditLog(sql, {
    user_id: user.id, action: "order_placed", tool_name: "place_order",
    ok: true, metadata: { order_id: order.id, total: order.total, restaurant_id: restaurant.id },
  });

  orderTracker.emitStatus(order);
  orderTracker.scheduleProgression(sql, order);

  return { ok: true, order };
}

export async function trackOrder(
  sql: DbSql,
  user: UserProfile,
  input: TrackOrderInput,
): Promise<TrackOrderOutput | ToolError> {
  const recent = await listRecentOrdersForUser(sql, user.id, 10);
  if (!input.order_id) {
    return { ok: true, order: recent[0] ?? null, recent_orders: recent };
  }
  const order = await getOrderByIdForUser(sql, input.order_id, user.id);
  if (!order) {
    return {
      ok: false,
      error: { code: "ORDER_NOT_FOUND", message: `Order ${input.order_id} was not found.` },
    };
  }
  return { ok: true, order, recent_orders: recent };
}

export async function cancelOrder(
  sql: DbSql,
  user: UserProfile,
  input: CancelOrderInput,
): Promise<CancelOrderOutput | ToolError> {
  const existing = await getOrderByIdForUser(sql, input.order_id, user.id);
  if (!existing) {
    return {
      ok: false,
      error: { code: "ORDER_NOT_FOUND", message: `Order ${input.order_id} was not found.` },
    };
  }
  if (existing.status !== "PLACED" && existing.status !== "ACCEPTED") {
    return {
      ok: false,
      error: {
        code: "ORDER_NOT_CANCELLABLE",
        message: `Order ${existing.id} is already ${existing.status} and cannot be cancelled.`,
      },
    };
  }

  const updated = await updateOrderStatusForUser(
    sql,
    existing.id,
    user.id,
    "CANCELLED",
    input.reason ?? "Cancelled by user",
  );
  if (!updated) {
    return {
      ok: false,
      error: { code: "ORDER_NOT_FOUND", message: `Order ${input.order_id} was not found.` },
    };
  }

  orderTracker.stopProgression(existing.id);
  orderTracker.emitStatus(updated);
  await insertAuditLog(sql, {
    user_id: user.id, action: "order_cancelled", tool_name: "cancel_order",
    ok: true, metadata: { order_id: updated.id, reason: updated.cancellation_reason },
  });

  return { ok: true, order: updated, cancelled: true };
}
