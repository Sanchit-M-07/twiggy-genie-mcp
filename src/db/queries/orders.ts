import type { DbSql } from "../client.js";
import type { CartItem, City, Order, OrderStatus } from "../../shared/index.js";

export interface StoredTicketRow {
  jti: string;
  user_id: string;
  restaurant_id: string;
  cart_hash: string;
  total: number;
  delivery_address: string;
  high_value: boolean;
  high_value_acknowledged: boolean;
  used_at: Date | null;
  expires_at: Date;
}

interface DbOrderRow {
  id: string;
  user_id: string;
  restaurant_id: string;
  restaurant_name: string;
  city: City;
  status: OrderStatus;
  items: CartItem[] | string;
  subtotal: number;
  delivery_fee: number;
  taxes: number;
  total: number;
  estimated_eta_minutes: number;
  delivery_address: string;
  cancellation_reason: string | null;
  created_at: Date;
  updated_at: Date;
}

function mapOrder(row: DbOrderRow): Order {
  const items = typeof row.items === "string" ? (JSON.parse(row.items) as CartItem[]) : row.items;
  return {
    id: row.id,
    user_id: row.user_id,
    restaurant_id: row.restaurant_id,
    restaurant_name: row.restaurant_name,
    city: row.city,
    status: row.status,
    items,
    subtotal: row.subtotal,
    delivery_fee: row.delivery_fee,
    taxes: row.taxes,
    total: row.total,
    estimated_eta_minutes: row.estimated_eta_minutes,
    delivery_address: row.delivery_address,
    cancellation_reason: row.cancellation_reason,
    created_at: new Date(row.created_at).toISOString(),
    updated_at: new Date(row.updated_at).toISOString(),
  };
}

export async function insertConfirmationTicket(
  sql: DbSql,
  input: Omit<StoredTicketRow, "used_at">,
): Promise<void> {
  await sql`
    INSERT INTO confirmation_tickets (
      jti, user_id, restaurant_id, cart_hash, total, delivery_address,
      high_value, high_value_acknowledged, expires_at
    )
    VALUES (
      ${input.jti}, ${input.user_id}, ${input.restaurant_id}, ${input.cart_hash},
      ${input.total}, ${input.delivery_address}, ${input.high_value},
      ${input.high_value_acknowledged}, ${input.expires_at}
    )
  `;
}

export async function findConfirmationTicket(
  sql: DbSql,
  jti: string,
  userId: string,
): Promise<StoredTicketRow | null> {
  const rows = await sql<StoredTicketRow[]>`
    SELECT jti, user_id, restaurant_id, cart_hash, total, delivery_address,
           high_value, high_value_acknowledged, used_at, expires_at
    FROM confirmation_tickets
    WHERE jti = ${jti} AND user_id = ${userId}
    LIMIT 1
  `;
  return rows[0] ?? null;
}

export async function consumeConfirmationTicket(
  sql: DbSql,
  jti: string,
  userId: string,
): Promise<boolean> {
  const rows = await sql<{ jti: string }[]>`
    UPDATE confirmation_tickets
    SET used_at = NOW()
    WHERE jti = ${jti} AND user_id = ${userId} AND used_at IS NULL AND expires_at > NOW()
    RETURNING jti
  `;
  return rows.length === 1;
}

export interface CreateOrderInput {
  id: string;
  user_id: string;
  restaurant_id: string;
  restaurant_name: string;
  city: City;
  status: OrderStatus;
  items: CartItem[];
  subtotal: number;
  delivery_fee: number;
  taxes: number;
  total: number;
  estimated_eta_minutes: number;
  delivery_address: string;
}

export async function insertOrder(sql: DbSql, input: CreateOrderInput): Promise<Order> {
  const rows = await sql<DbOrderRow[]>`
    INSERT INTO orders (
      id, user_id, restaurant_id, restaurant_name, city, status, items,
      subtotal, delivery_fee, taxes, total, estimated_eta_minutes, delivery_address
    )
    VALUES (
      ${input.id}, ${input.user_id}, ${input.restaurant_id}, ${input.restaurant_name},
      ${input.city}, ${input.status}, ${sql.json(input.items as never)},
      ${input.subtotal}, ${input.delivery_fee}, ${input.taxes}, ${input.total},
      ${input.estimated_eta_minutes}, ${input.delivery_address}
    )
    RETURNING *
  `;
  return mapOrder(rows[0]);
}

export async function getOrderByIdForUser(
  sql: DbSql,
  orderId: string,
  userId: string,
): Promise<Order | null> {
  const rows = await sql<DbOrderRow[]>`
    SELECT * FROM orders WHERE id = ${orderId} AND user_id = ${userId} LIMIT 1
  `;
  return rows[0] ? mapOrder(rows[0]) : null;
}

export async function listRecentOrdersForUser(
  sql: DbSql,
  userId: string,
  limit = 10,
): Promise<Order[]> {
  const rows = await sql<DbOrderRow[]>`
    SELECT * FROM orders WHERE user_id = ${userId}
    ORDER BY created_at DESC LIMIT ${limit}
  `;
  return rows.map(mapOrder);
}

export async function updateOrderStatusForUser(
  sql: DbSql,
  orderId: string,
  userId: string,
  status: OrderStatus,
  cancellationReason?: string | null,
): Promise<Order | null> {
  const rows = await sql<DbOrderRow[]>`
    UPDATE orders
    SET status = ${status},
        cancellation_reason = COALESCE(${cancellationReason ?? null}, cancellation_reason),
        updated_at = NOW()
    WHERE id = ${orderId} AND user_id = ${userId}
    RETURNING *
  `;
  return rows[0] ? mapOrder(rows[0]) : null;
}
