import type { LlmMessage } from "./provider.js";

const MAX_SEARCH_RESTAURANTS = 5;
const MAX_DISHES_PER_RESTAURANT = 3;
const MAX_MENU_DISHES = 10;
const MAX_SAFE_ALTERNATIVES = 3;

type JsonRecord = Record<string, unknown>;

function isRecord(v: unknown): v is JsonRecord {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function clipText(val: unknown, maxLen: number): string | undefined {
  if (typeof val !== "string") return undefined;
  const clean = val.replace(/\s+/g, " ").trim();
  if (!clean) return undefined;
  return clean.length > maxLen ? `${clean.slice(0, maxLen - 1)}…` : clean;
}

function trimDishForLlm(raw: unknown): JsonRecord | null {
  if (!isRecord(raw)) return null;
  const out: JsonRecord = {};
  const id = raw.id ?? raw.dish_id;
  if (id !== undefined) out.id = id;
  if (raw.restaurant_id !== undefined) out.restaurant_id = raw.restaurant_id;
  if (raw.restaurant_name !== undefined) out.restaurant_name = raw.restaurant_name;
  if (raw.name !== undefined) out.name = raw.name;
  if (raw.price !== undefined) out.price = raw.price;
  const spice = raw.spice_level ?? raw.spice;
  if (spice !== undefined) out.spice = spice;
  if (raw.veg_type !== undefined) out.veg_type = raw.veg_type;
  out.allergens = Array.isArray(raw.allergens) ? raw.allergens : [];
  if (raw.prep_minutes !== undefined) out.prep_minutes = raw.prep_minutes;
  if (raw.rating !== undefined) out.rating = raw.rating;
  return out;
}

function trimRestaurantForLlm(raw: unknown, maxDishes: number): JsonRecord | null {
  if (!isRecord(raw)) return null;
  const out: JsonRecord = {};
  const id = raw.id ?? raw.restaurant_id;
  if (id !== undefined) out.id = id;
  if (raw.name !== undefined) out.name = raw.name;
  if (raw.rating !== undefined) out.rating = raw.rating;
  const prep = raw.prep_minutes ?? raw.avg_prep_minutes;
  if (prep !== undefined) out.prep_minutes = prep;
  const eta = raw.estimated_eta_minutes ?? raw.eta_minutes;
  if (eta !== undefined) out.eta_minutes = eta;
  if (raw.is_open !== undefined) out.is_open = raw.is_open;

  const dishKey = Array.isArray(raw.matching_dishes)
    ? "matching_dishes"
    : Array.isArray(raw.dishes)
      ? "dishes"
      : Array.isArray(raw.top_dishes)
        ? "top_dishes"
        : null;

  if (dishKey && maxDishes > 0) {
    out[dishKey] = (raw[dishKey] as unknown[])
      .slice(0, maxDishes)
      .map(trimDishForLlm)
      .filter((d): d is JsonRecord => d !== null);
  }
  return out;
}

function trimCartForLlm(raw: unknown): JsonRecord | null {
  if (!isRecord(raw)) return null;
  const items = Array.isArray(raw.items)
    ? raw.items.map((item) => {
        if (!isRecord(item)) return item;
        return {
          dish_id: item.dish_id ?? item.id,
          name: item.name,
          quantity: item.quantity,
          unit_price: item.unit_price,
          line_total: item.line_total,
        };
      })
    : [];
  return {
    restaurant_id: raw.restaurant_id ?? null,
    restaurant_name: raw.restaurant_name ?? null,
    items,
    subtotal: raw.subtotal,
    delivery_fee: raw.delivery_fee,
    taxes: raw.taxes,
    total: raw.total,
    estimated_eta_minutes: raw.estimated_eta_minutes,
  };
}

function trimSafetyForLlm(raw: unknown): JsonRecord | undefined {
  if (!isRecord(raw)) return undefined;
  return {
    allergen_clear: raw.allergen_clear,
    diet_ok: raw.diet_ok,
    within_budget: raw.within_budget,
    high_value: raw.high_value,
  };
}

function trimOrderForLlm(raw: unknown): JsonRecord | null {
  if (!isRecord(raw)) return null;
  return {
    id: raw.id,
    status: raw.status,
    restaurant_id: raw.restaurant_id,
    restaurant_name: raw.restaurant_name,
    total: raw.total,
    estimated_eta_minutes: raw.estimated_eta_minutes,
    delivery_address: raw.delivery_address,
  };
}

export function trimToolResultForLlm(toolName: string, data: unknown): unknown {
  if (!isRecord(data)) return data;

  if (data.ok === false) {
    const out: JsonRecord = { ok: false };
    if (data.reason_code !== undefined) out.reason_code = data.reason_code;
    if (typeof data.message === "string") out.message = clipText(data.message, 160);
    if (isRecord(data.error)) {
      out.error = { code: data.error.code, message: clipText(data.error.message, 160) };
    }
    if (Array.isArray(data.safe_alternatives)) {
      out.safe_alternatives = data.safe_alternatives
        .slice(0, MAX_SAFE_ALTERNATIVES)
        .map(trimDishForLlm)
        .filter((d): d is JsonRecord => d !== null);
    }
    return out;
  }

  if (toolName === "search_restaurants") {
    const restaurants = Array.isArray(data.restaurants)
      ? data.restaurants
          .slice(0, MAX_SEARCH_RESTAURANTS)
          .map((r) => trimRestaurantForLlm(r, MAX_DISHES_PER_RESTAURANT))
          .filter((r): r is JsonRecord => r !== null)
      : [];
    const out: JsonRecord = { ok: true, city: data.city, restaurants };
    if (Array.isArray(data.other_cities_available) && data.other_cities_available.length > 0) {
      out.other_cities_available = data.other_cities_available.slice(0, 5);
    }
    const notice = clipText(data.safety_notice, 120);
    if (notice) out.safety_notice = notice;
    return out;
  }

  if (toolName === "get_menu") {
    const rawDishes = Array.isArray(data.dishes)
      ? data.dishes
      : Array.isArray(data.menu)
        ? data.menu
        : [];
    const out: JsonRecord = {
      ok: true,
      restaurant: trimRestaurantForLlm(data.restaurant ?? data, 0),
      dishes: rawDishes
        .slice(0, MAX_MENU_DISHES)
        .map(trimDishForLlm)
        .filter((d): d is JsonRecord => d !== null),
    };
    const notice = clipText(data.safety_notice, 120);
    if (notice) out.safety_notice = notice;
    return out;
  }

  if (toolName === "preview_order") {
    return {
      ok: true,
      preview_id: data.preview_id,
      confirmation_ticket: "[HELD_BY_TRUST_KERNEL]",
      requires_second_confirmation: Boolean(data.requires_second_confirmation),
      expires_at: data.expires_at,
      cart: trimCartForLlm(data.cart),
      safety: trimSafetyForLlm(data.safety),
    };
  }

  if (toolName === "add_to_cart" || toolName === "view_cart") {
    return { ok: true, cart: trimCartForLlm(data.cart), safety: trimSafetyForLlm(data.safety) };
  }

  if (toolName === "track_order" || toolName === "cancel_order" || toolName === "place_order") {
    return { ok: true, order: trimOrderForLlm(data.order ?? data) };
  }

  return data;
}

export function summarizeToolResultOneLine(toolName: string, rawContent: string): string {
  try {
    const parsed = JSON.parse(rawContent) as unknown;
    if (!isRecord(parsed)) return `[tool:${toolName} done]`;
    if (parsed.ok === false) {
      const code =
        parsed.reason_code ??
        (isRecord(parsed.error) ? parsed.error.code : undefined) ??
        "BLOCKED";
      return `[tool:${toolName} ok=false code=${String(code)}]`;
    }
    if (toolName === "search_restaurants") {
      const count = Array.isArray(parsed.restaurants) ? parsed.restaurants.length : 0;
      return `[tool:search_restaurants ok=true city=${String(parsed.city ?? "")} count=${count}]`;
    }
    if (toolName === "get_menu") {
      const name = isRecord(parsed.restaurant) ? String(parsed.restaurant.name ?? "") : "";
      const count = Array.isArray(parsed.dishes) ? parsed.dishes.length : 0;
      return `[tool:get_menu ok=true restaurant="${name}" dishes=${count}]`;
    }
    if (toolName === "add_to_cart" || toolName === "view_cart" || toolName === "preview_order") {
      const cart = isRecord(parsed.cart) ? parsed.cart : null;
      const items = cart && Array.isArray(cart.items) ? cart.items.length : 0;
      return `[tool:${toolName} ok=true items=${items} total=${String(cart?.total ?? 0)}]`;
    }
    if (isRecord(parsed.order)) {
      return `[tool:${toolName} ok=true order=${String(parsed.order.id ?? "")} status=${String(parsed.order.status ?? "")}]`;
    }
    return `[tool:${toolName} ok=true]`;
  } catch {
    return `[tool:${toolName} summarized]`;
  }
}

export function compactOldToolResults(messages: LlmMessage[]): LlmMessage[] {
  let trailingToolStart = messages.length;
  while (trailingToolStart > 0 && messages[trailingToolStart - 1]?.role === "tool") {
    trailingToolStart--;
  }
  return messages.map((msg, idx) => {
    if (msg.role !== "tool" || idx >= trailingToolStart) return msg;
    return { ...msg, content: summarizeToolResultOneLine(msg.name, msg.content) };
  });
}
