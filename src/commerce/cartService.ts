import { computeOrderFees } from "../config.js";
import type { DbSql } from "../db/client.js";
import { insertAuditLog } from "../db/queries/audit.js";
import { clearUserCart, getUserCartState, setCartItemQuantity } from "../db/queries/cart.js";
import {
  getCityDishesWithRestaurant,
  getDishById,
  getRestaurantById,
} from "../db/queries/catalog.js";
import { checkBudget } from "../guard/budget.js";
import { checkDishSafety, pickSafeAlternatives } from "../guard/diet.js";
import { estimateDeliveryEtaMinutes } from "../guard/eta.js";
import { computeCartHash } from "../guard/ticket.js";
import type {
  AddToCartInput,
  AddToCartOutput,
  CartSummary,
  SafetyReport,
  UserProfile,
  ViewCartOutput,
} from "../shared/index.js";
import { resolveUserCoords } from "./catalogService.js";

export async function buildCartSnapshot(
  sql: DbSql,
  user: UserProfile,
  budgetOverride?: number,
): Promise<{ cart: CartSummary; safety: SafetyReport }> {
  const state = await getUserCartState(sql, user.id);
  const effectiveBudget = budgetOverride ?? user.budget ?? null;

  if (!state.restaurant_id || state.items.length === 0) {
    return {
      cart: {
        restaurant_id: null,
        restaurant_name: null,
        city: null,
        items: [],
        subtotal: 0,
        delivery_fee: 0,
        taxes: 0,
        total: 0,
        estimated_eta_minutes: null,
        cart_hash: computeCartHash(null, []),
      },
      safety: {
        allergen_clear: true,
        diet_ok: true,
        within_budget: true,
        high_value: false,
        flagged_sources: [],
        blocked_count: 0,
      },
    };
  }

  const [restaurant, userCoords] = await Promise.all([
    getRestaurantById(sql, state.restaurant_id),
    resolveUserCoords(sql, user),
  ]);
  const subtotal = state.items.reduce((sum, i) => sum + i.line_total, 0);
  const { delivery_fee, taxes, total } = computeOrderFees(subtotal);
  const maxPrep = Math.max(...state.items.map((i) => i.prep_minutes));
  const eta = restaurant
    ? estimateDeliveryEtaMinutes(maxPrep, { lat: restaurant.lat, lng: restaurant.lng }, userCoords)
    : maxPrep + 10;

  let allergenClear = true;
  let dietOk = true;
  for (const item of state.items) {
    const check = checkDishSafety(
      {
        id: item.dish_id,
        name: item.name,
        veg_type: item.veg_type,
        jain_friendly: item.jain_friendly,
        allergens: item.allergens,
      },
      user.diet,
      user.allergens,
    );
    if (!check.ok) {
      if (check.code === "ALLERGEN_CONFLICT") allergenClear = false;
      if (check.code === "DIET_VIOLATION") dietOk = false;
    }
  }

  const budgetCheck = checkBudget(total, effectiveBudget);
  const flaggedSources = restaurant?.injection_flagged ? [restaurant.id] : [];

  return {
    cart: {
      restaurant_id: state.restaurant_id,
      restaurant_name: restaurant?.name ?? null,
      city: restaurant?.city ?? null,
      items: state.items,
      subtotal,
      delivery_fee,
      taxes,
      total,
      estimated_eta_minutes: eta,
      cart_hash: computeCartHash(state.restaurant_id, state.items),
    },
    safety: {
      allergen_clear: allergenClear,
      diet_ok: dietOk,
      within_budget: budgetCheck.within_budget,
      high_value: budgetCheck.high_value,
      flagged_sources: flaggedSources,
      blocked_count: 0,
    },
  };
}

export async function viewCart(sql: DbSql, user: UserProfile): Promise<ViewCartOutput> {
  const { cart, safety } = await buildCartSnapshot(sql, user);
  return { ok: true, cart, safety };
}

export async function resetCart(sql: DbSql, user: UserProfile): Promise<ViewCartOutput> {
  await clearUserCart(sql, user.id);
  return viewCart(sql, user);
}

export async function addToCart(
  sql: DbSql,
  user: UserProfile,
  input: AddToCartInput,
): Promise<AddToCartOutput> {
  const [current, restaurant, dish] = await Promise.all([
    buildCartSnapshot(sql, user),
    getRestaurantById(sql, input.restaurant_id),
    getDishById(sql, input.dish_id),
  ]);
  if (!restaurant) {
    return {
      ok: false,
      reason_code: "RESTAURANT_NOT_FOUND",
      message: `Restaurant ${input.restaurant_id} does not exist.`,
      safe_alternatives: [],
      safety: { ...current.safety, blocked_count: 1 },
    };
  }

  if (!dish || dish.restaurant_id !== input.restaurant_id) {
    return {
      ok: false,
      reason_code: "DISH_NOT_FOUND",
      message: `Dish ${input.dish_id} does not belong to restaurant ${input.restaurant_id}.`,
      safe_alternatives: [],
      safety: { ...current.safety, blocked_count: 1 },
    };
  }

  if (input.quantity === 0) {
    await setCartItemQuantity(sql, user.id, input.restaurant_id, input.dish_id, 0);
    const updated = await buildCartSnapshot(sql, user);
    return { ok: true, action: "removed", cart: updated.cart, safety: updated.safety };
  }

  if (!restaurant.is_open) {
    const cityDishes = await getCityDishesWithRestaurant(sql, user.city, true);
    const alts = pickSafeAlternatives(cityDishes, user.diet, user.allergens, {
      targetPrice: dish.price,
      limit: 3,
    });
    await insertAuditLog(sql, {
      user_id: user.id, action: "cart_blocked", tool_name: "add_to_cart",
      ok: false, error_code: "RESTAURANT_CLOSED", metadata: { restaurant_id: restaurant.id },
    });
    return {
      ok: false,
      reason_code: "RESTAURANT_CLOSED",
      message: `${restaurant.name} (${restaurant.id}) is currently closed and cannot take orders.`,
      safe_alternatives: alts,
      safety: { ...current.safety, blocked_count: 1 },
    };
  }

  if (current.cart.restaurant_id && current.cart.restaurant_id !== input.restaurant_id) {
    return {
      ok: false,
      reason_code: "CART_RESTAURANT_CONFLICT",
      message: `Cart already contains items from ${current.cart.restaurant_name} (${current.cart.restaurant_id}).`,
      hint: "Ask the user before replacing their existing cart.",
      safe_alternatives: [],
      safety: { ...current.safety, blocked_count: 1 },
    };
  }

  const safetyCheck = checkDishSafety(dish, user.diet, user.allergens);
  if (!safetyCheck.ok) {
    const cityDishes = await getCityDishesWithRestaurant(sql, user.city, true);
    const alts = pickSafeAlternatives(cityDishes, user.diet, user.allergens, {
      preferredRestaurantId: input.restaurant_id,
      excludeDishId: input.dish_id,
      targetPrice: dish.price,
      limit: 3,
    });
    await insertAuditLog(sql, {
      user_id: user.id, action: "cart_blocked", tool_name: "add_to_cart",
      ok: false, error_code: safetyCheck.code,
      metadata: { dish_id: dish.id, restaurant_id: restaurant.id },
    });
    return {
      ok: false,
      reason_code: safetyCheck.code,
      message: safetyCheck.message,
      safe_alternatives: alts,
      safety: {
        ...current.safety,
        allergen_clear: safetyCheck.code === "ALLERGEN_CONFLICT" ? false : current.safety.allergen_clear,
        diet_ok: safetyCheck.code === "DIET_VIOLATION" ? false : current.safety.diet_ok,
        blocked_count: 1,
      },
    };
  }

  await setCartItemQuantity(sql, user.id, input.restaurant_id, input.dish_id, input.quantity);
  const updated = await buildCartSnapshot(sql, user);
  return { ok: true, action: "set", cart: updated.cart, safety: updated.safety };
}
