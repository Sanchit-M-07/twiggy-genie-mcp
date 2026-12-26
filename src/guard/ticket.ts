import crypto from "node:crypto";
import {
  CONFIRMATION_TICKET_TTL_SECONDS,
  ConfirmationTicketPayloadSchema,
  type ConfirmationTicketPayload,
  type ErrorCode,
} from "../shared/index.js";

export interface CartHashItem {
  dish_id: string;
  quantity: number;
  unit_price: number;
}

export interface SignTicketInput {
  user_id: string;
  restaurant_id: string;
  cart_hash: string;
  total: number;
  delivery_address: string;
  high_value: boolean;
  high_value_acknowledged: boolean;
  jti?: string;
}

export type VerifyTicketResult =
  | { ok: true; payload: ConfirmationTicketPayload }
  | { ok: false; code: Extract<ErrorCode, "INVALID_CONFIRMATION_TICKET" | "TICKET_EXPIRED">; message: string };

export function computeCartHash(
  restaurantId: string | null,
  items: readonly CartHashItem[],
): string {
  const canonical = [...items]
    .sort((a, b) => a.dish_id.localeCompare(b.dish_id))
    .map((i) => `${i.dish_id}:${i.quantity}:${i.unit_price}`)
    .join("|");
  return crypto
    .createHash("sha256")
    .update(`${restaurantId ?? "EMPTY"}::${canonical}`)
    .digest("hex");
}

function signSegment(encodedPayload: string, secret: string): string {
  return crypto.createHmac("sha256", secret).update(encodedPayload).digest("base64url");
}

export function signConfirmationTicket(
  input: SignTicketInput,
  secret: string,
  nowEpochSec: number = Math.floor(Date.now() / 1000),
): { ticket: string; payload: ConfirmationTicketPayload; expiresAt: string } {
  const payload = ConfirmationTicketPayloadSchema.parse({
    jti: input.jti ?? crypto.randomBytes(12).toString("hex"),
    user_id: input.user_id,
    restaurant_id: input.restaurant_id,
    cart_hash: input.cart_hash,
    total: input.total,
    delivery_address: input.delivery_address,
    high_value: input.high_value,
    high_value_acknowledged: input.high_value_acknowledged,
    iat: nowEpochSec,
    exp: nowEpochSec + CONFIRMATION_TICKET_TTL_SECONDS,
  });

  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = signSegment(encoded, secret);
  return {
    ticket: `${encoded}.${sig}`,
    payload,
    expiresAt: new Date(payload.exp * 1000).toISOString(),
  };
}

export function verifyConfirmationTicket(
  ticket: string,
  secret: string,
  nowEpochSec: number = Math.floor(Date.now() / 1000),
): VerifyTicketResult {
  const parts = ticket.split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    return { ok: false, code: "INVALID_CONFIRMATION_TICKET", message: "Malformed ticket." };
  }

  const [encoded, providedSig] = parts;
  const expectedSig = signSegment(encoded, secret);
  const a = Buffer.from(providedSig, "utf8");
  const b = Buffer.from(expectedSig, "utf8");
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { ok: false, code: "INVALID_CONFIRMATION_TICKET", message: "Invalid ticket signature." };
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"));
  } catch {
    return { ok: false, code: "INVALID_CONFIRMATION_TICKET", message: "Corrupted ticket payload." };
  }

  const parsed = ConfirmationTicketPayloadSchema.safeParse(parsedJson);
  if (!parsed.success) {
    return { ok: false, code: "INVALID_CONFIRMATION_TICKET", message: "Ticket schema invalid." };
  }

  if (nowEpochSec > parsed.data.exp) {
    return { ok: false, code: "TICKET_EXPIRED", message: "Confirmation ticket has expired." };
  }

  return { ok: true, payload: parsed.data };
}
