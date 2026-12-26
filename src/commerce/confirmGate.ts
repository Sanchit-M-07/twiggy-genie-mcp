import { config } from "../config.js";
import type { DbSql } from "../db/client.js";
import { insertAuditLog } from "../db/queries/audit.js";
import {
  consumeConfirmationTicket,
  findConfirmationTicket,
  insertConfirmationTicket,
} from "../db/queries/orders.js";
import {
  signConfirmationTicket,
  verifyConfirmationTicket,
} from "../guard/ticket.js";
import type {
  CartSummary,
  ConfirmationTicketPayload,
  ToolError,
  UserProfile,
} from "../shared/index.js";
import { buildCartSnapshot } from "./cartService.js";

export interface IssuedTicket {
  ticket: string;
  payload: ConfirmationTicketPayload;
  expiresAt: string;
}

export async function issuePreviewTicket(
  sql: DbSql,
  user: UserProfile,
  cart: CartSummary,
  deliveryAddress: string,
  highValue: boolean,
): Promise<IssuedTicket> {
  if (!cart.restaurant_id) {
    throw new Error("Cannot issue ticket for empty cart.");
  }
  // preview_order ALWAYS sets high_value_acknowledged = false.
  const signed = signConfirmationTicket(
    {
      user_id: user.id,
      restaurant_id: cart.restaurant_id,
      cart_hash: cart.cart_hash,
      total: cart.total,
      delivery_address: deliveryAddress,
      high_value: highValue,
      high_value_acknowledged: false,
    },
    config.ticketSecret,
  );

  await insertConfirmationTicket(sql, {
    jti: signed.payload.jti,
    user_id: user.id,
    restaurant_id: cart.restaurant_id,
    cart_hash: cart.cart_hash,
    total: cart.total,
    delivery_address: deliveryAddress,
    high_value: highValue,
    high_value_acknowledged: false,
    expires_at: new Date(signed.payload.exp * 1000),
  });

  return signed;
}

export type ConfirmGateResult =
  | {
      ok: true;
      confirmation_ticket: string;
      expires_at: string;
      total: number;
      restaurant_id: string;
      high_value_acknowledged: true;
    }
  | ToolError;

// Code-only gate: called ONLY by authenticated user confirmation endpoint, NEVER an MCP tool.
export async function acknowledgeHighValueTicket(
  sql: DbSql,
  user: UserProfile,
  firstTicket: string,
): Promise<ConfirmGateResult> {
  const verified = verifyConfirmationTicket(firstTicket, config.ticketSecret);
  if (!verified.ok) {
    return { ok: false, error: { code: verified.code, message: verified.message } };
  }
  const { payload } = verified;
  if (payload.user_id !== user.id) {
    return {
      ok: false,
      error: { code: "INVALID_CONFIRMATION_TICKET", message: "Ticket does not belong to user." },
    };
  }

  const stored = await findConfirmationTicket(sql, payload.jti, user.id);
  if (!stored) {
    return {
      ok: false,
      error: { code: "INVALID_CONFIRMATION_TICKET", message: "Unknown confirmation ticket." },
    };
  }
  if (stored.used_at) {
    return {
      ok: false,
      error: { code: "TICKET_ALREADY_USED", message: "Confirmation ticket was already used." },
    };
  }
  if (new Date(stored.expires_at).getTime() < Date.now()) {
    return {
      ok: false,
      error: { code: "TICKET_EXPIRED", message: "Confirmation ticket has expired." },
    };
  }

  const { cart } = await buildCartSnapshot(sql, user);
  if (cart.cart_hash !== payload.cart_hash) {
    return {
      ok: false,
      error: { code: "CART_CHANGED", message: "Cart changed after preview; run preview_order again." },
    };
  }

  const consumed = await consumeConfirmationTicket(sql, payload.jti, user.id);
  if (!consumed) {
    return {
      ok: false,
      error: { code: "TICKET_ALREADY_USED", message: "Confirmation ticket was already consumed." },
    };
  }

  const reissued = signConfirmationTicket(
    {
      user_id: user.id,
      restaurant_id: payload.restaurant_id,
      cart_hash: payload.cart_hash,
      total: payload.total,
      delivery_address: payload.delivery_address,
      high_value: true,
      high_value_acknowledged: true,
    },
    config.ticketSecret,
  );

  await insertConfirmationTicket(sql, {
    jti: reissued.payload.jti,
    user_id: user.id,
    restaurant_id: payload.restaurant_id,
    cart_hash: payload.cart_hash,
    total: payload.total,
    delivery_address: payload.delivery_address,
    high_value: true,
    high_value_acknowledged: true,
    expires_at: new Date(reissued.payload.exp * 1000),
  });

  await insertAuditLog(sql, {
    user_id: user.id,
    action: "confirm_gate_high_value_approved",
    ok: true,
    metadata: { original_jti: payload.jti, reissued_jti: reissued.payload.jti, total: payload.total },
  });

  return {
    ok: true,
    confirmation_ticket: reissued.ticket,
    expires_at: reissued.expiresAt,
    total: payload.total,
    restaurant_id: payload.restaurant_id,
    high_value_acknowledged: true,
  };
}

export async function verifyTicketForPlacement(
  sql: DbSql,
  user: UserProfile,
  ticket: string,
  currentCartHash: string,
): Promise<{ ok: true; payload: ConfirmationTicketPayload } | ToolError> {
  const verified = verifyConfirmationTicket(ticket, config.ticketSecret);
  if (!verified.ok) {
    return { ok: false, error: { code: verified.code, message: verified.message } };
  }
  const { payload } = verified;
  if (payload.user_id !== user.id) {
    return {
      ok: false,
      error: { code: "INVALID_CONFIRMATION_TICKET", message: "Ticket does not belong to user." },
    };
  }

  const stored = await findConfirmationTicket(sql, payload.jti, user.id);
  if (!stored) {
    return {
      ok: false,
      error: { code: "INVALID_CONFIRMATION_TICKET", message: "Ticket not found." },
    };
  }
  if (stored.used_at) {
    return {
      ok: false,
      error: { code: "TICKET_ALREADY_USED", message: "Ticket has already been used." },
    };
  }
  if (new Date(stored.expires_at).getTime() < Date.now()) {
    return { ok: false, error: { code: "TICKET_EXPIRED", message: "Ticket has expired." } };
  }
  if (payload.cart_hash !== currentCartHash || stored.cart_hash !== currentCartHash) {
    return {
      ok: false,
      error: { code: "CART_CHANGED", message: "Cart changed since preview; preview again." },
    };
  }
  if (payload.high_value && (!payload.high_value_acknowledged || !stored.high_value_acknowledged)) {
    return {
      ok: false,
      error: {
        code: "HIGH_VALUE_CONFIRMATION_REQUIRED",
        message: `Order total INR ${payload.total} exceeds INR 2000 and requires a second explicit user confirmation.`,
        hint: "User must approve a second time via POST /api/chat/confirm (confirmGate) to receive a re-issued ticket.",
      },
    };
  }

  return { ok: true, payload };
}
