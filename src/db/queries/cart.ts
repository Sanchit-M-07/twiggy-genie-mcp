import type { DbSql } from "../client.js";
import type { Allergen, CartItem, VegType } from "../../shared/index.js";

export interface UserCartState {
  restaurant_id: string | null;
  items: CartItem[];
}

interface DbCartItemRow {
  dish_id: string;
  restaurant_id: string;
  name: string;
  quantity: number;
  price: number;
  prep_minutes: number;
  rating: number;
  veg_type: VegType;
  jain_friendly: boolean;
  allergens: Allergen[];
}

export async function getUserCartState(sql: DbSql, userId: string): Promise<UserCartState> {
  const cartRows = await sql<{ restaurant_id: string | null }[]>`
    SELECT restaurant_id FROM carts WHERE user_id = ${userId} LIMIT 1
  `;
  const restaurantId = cartRows[0]?.restaurant_id ?? null;

  const itemRows = await sql<DbCartItemRow[]>`
    SELECT ci.dish_id, d.restaurant_id, d.name, ci.quantity, d.price, d.prep_minutes,
           d.rating, d.veg_type, d.jain_friendly, d.allergens
    FROM cart_items ci
    JOIN dishes d ON d.id = ci.dish_id
    WHERE ci.user_id = ${userId}
    ORDER BY ci.dish_id ASC
  `;

  const items: CartItem[] = itemRows.map((row) => ({
    dish_id: row.dish_id,
    restaurant_id: row.restaurant_id,
    name: row.name,
    quantity: row.quantity,
    unit_price: row.price,
    line_total: row.price * row.quantity,
    prep_minutes: row.prep_minutes,
    rating: Number(row.rating),
    veg_type: row.veg_type,
    jain_friendly: row.jain_friendly,
    allergens: row.allergens ?? [],
  }));

  return {
    restaurant_id: items.length > 0 ? restaurantId : null,
    items,
  };
}

export async function setCartItemQuantity(
  sql: DbSql,
  userId: string,
  restaurantId: string,
  dishId: string,
  quantity: number,
): Promise<void> {
  await sql.begin(async (rawTx) => {
    const tx = rawTx as unknown as DbSql;

    if (quantity <= 0) {
      await tx`DELETE FROM cart_items WHERE user_id = ${userId} AND dish_id = ${dishId}`;
      const remaining = await tx<{ cnt: string }[]>`
        SELECT COUNT(*)::text AS cnt FROM cart_items WHERE user_id = ${userId}
      `;
      if (Number(remaining[0]?.cnt ?? "0") === 0) {
        await tx`UPDATE carts SET restaurant_id = NULL, updated_at = NOW() WHERE user_id = ${userId}`;
      }
      return;
    }

    await tx`
      INSERT INTO carts (user_id, restaurant_id, updated_at)
      VALUES (${userId}, ${restaurantId}, NOW())
      ON CONFLICT (user_id) DO UPDATE SET
        restaurant_id = EXCLUDED.restaurant_id,
        updated_at = NOW()
    `;

    await tx`
      INSERT INTO cart_items (user_id, dish_id, quantity)
      VALUES (${userId}, ${dishId}, ${quantity})
      ON CONFLICT (user_id, dish_id) DO UPDATE SET quantity = EXCLUDED.quantity
    `;
  });
}

export async function clearUserCart(sql: DbSql, userId: string): Promise<void> {
  await sql.begin(async (rawTx) => {
    const tx = rawTx as unknown as DbSql;
    await tx`DELETE FROM cart_items WHERE user_id = ${userId}`;
    await tx`UPDATE carts SET restaurant_id = NULL, updated_at = NOW() WHERE user_id = ${userId}`;
  });
}
