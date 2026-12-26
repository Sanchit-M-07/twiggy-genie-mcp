import { describe, expect, it } from "vitest";
import {
  computeCartHash,
  signConfirmationTicket,
  verifyConfirmationTicket,
} from "../src/guard/ticket.js";

const SECRET = "test-ticket-secret-32-chars-minimum";

describe("guard/ticket", () => {
  it("computes stable order-independent cart hashes and detects mutations", () => {
    const h1 = computeCartHash("R001", [
      { dish_id: "D0002", quantity: 1, unit_price: 200 },
      { dish_id: "D0001", quantity: 2, unit_price: 343 },
    ]);
    const h2 = computeCartHash("R001", [
      { dish_id: "D0001", quantity: 2, unit_price: 343 },
      { dish_id: "D0002", quantity: 1, unit_price: 200 },
    ]);
    const h3 = computeCartHash("R001", [
      { dish_id: "D0001", quantity: 3, unit_price: 343 },
      { dish_id: "D0002", quantity: 1, unit_price: 200 },
    ]);

    expect(h1).toBe(h2);
    expect(h1).not.toBe(h3);
  });

  it("signs and verifies tickets, preserving high_value flags and rejecting tampering/expiry", () => {
    const cartHash = computeCartHash("R001", [{ dish_id: "D0001", quantity: 8, unit_price: 343 }]);
    const { ticket } = signConfirmationTicket(
      {
        user_id: "u_1",
        restaurant_id: "R001",
        cart_hash: cartHash,
        total: 2744,
        delivery_address: "12 MG Road, Bengaluru",
        high_value: true,
        high_value_acknowledged: false,
      },
      SECRET,
      1_700_000_000,
    );

    const valid = verifyConfirmationTicket(ticket, SECRET, 1_700_000_050);
    expect(valid.ok).toBe(true);
    if (valid.ok) {
      expect(valid.payload.high_value).toBe(true);
      expect(valid.payload.high_value_acknowledged).toBe(false);
    }

    const wrongSecret = verifyConfirmationTicket(ticket, "wrong-secret", 1_700_000_050);
    expect(wrongSecret.ok).toBe(false);
    if (!wrongSecret.ok) expect(wrongSecret.code).toBe("INVALID_CONFIRMATION_TICKET");

    const [encoded, sig] = ticket.split(".");
    const tamperedPayload = Buffer.from(
      JSON.stringify({ ...JSON.parse(Buffer.from(encoded, "base64url").toString()), high_value_acknowledged: true }),
    ).toString("base64url");
    const tampered = verifyConfirmationTicket(`${tamperedPayload}.${sig}`, SECRET, 1_700_000_050);
    expect(tampered.ok).toBe(false);

    const expired = verifyConfirmationTicket(ticket, SECRET, 1_700_000_400);
    expect(expired.ok).toBe(false);
    if (!expired.ok) expect(expired.code).toBe("TICKET_EXPIRED");
  });
});
