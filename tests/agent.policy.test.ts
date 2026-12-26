import { describe, expect, it } from "vitest";
import {
  detectConfirmationSignal,
  evaluateAskOrAct,
  extractTurnHints,
  type PendingCheckoutState,
} from "../src/agent/policy.js";

const mkPending = (overrides: Partial<PendingCheckoutState> = {}): PendingCheckoutState => ({
  preview_id: "jti_test_1",
  confirmation_ticket: "ticket.sig",
  restaurant_id: "R001",
  restaurant_name: "Dosa Plaza 1",
  total: 420,
  requires_second_confirmation: false,
  high_value_acknowledged: false,
  expires_at: new Date(Date.now() + 300_000).toISOString(),
  ...overrides,
});

describe("agent/policy", () => {
  it("detects English and Hinglish confirmation and decline signals", () => {
    expect(detectConfirmationSignal("yes")).toBe("confirm");
    expect(detectConfirmationSignal("confirm order")).toBe("confirm");
    expect(detectConfirmationSignal("haan order kar do")).toBe("confirm");
    expect(detectConfirmationSignal("no")).toBe("decline");
    expect(detectConfirmationSignal("nahi rehne do")).toBe("decline");
    expect(detectConfirmationSignal("show me biryani under 400")).toBe("none");
  });

  it("extracts Hinglish allergens, diet, budget, ETA, and spice hints", () => {
    const hints = extractTurnHints(
      "bina pyaz lahsun khana, no moongfali or doodh, under ₹350, within 25 min, extra spicy",
    );
    expect(hints.diet).toBe("jain");
    expect(hints.allergens).toEqual(["dairy", "peanut"]);
    expect(hints.budget).toBe(350);
    expect(hints.maxEtaMinutes).toBe(25);
    expect(hints.minSpice).toBe(3);
    expect(hints.maxSpice).toBeNull();

    const mild = extractTurnHints("₹400 ke andar mild dosa");
    expect(mild.budget).toBe(400);
    expect(mild.maxSpice).toBe(1);
  });

  it("routes vague greetings to ask, concrete queries to act, and enforces 2-step >2000 confirmation", () => {
    expect(evaluateAskOrAct("hi", null, 0).mode).toBe("ask");
    expect(evaluateAskOrAct("I'm hungry!", null, 0).mode).toBe("ask");
    expect(evaluateAskOrAct("hi", null, 2).mode).toBe("act");
    expect(evaluateAskOrAct("dosa under 250", null, 0).mode).toBe("act");

    expect(evaluateAskOrAct("yes", mkPending(), 2)).toEqual({
      mode: "confirm_order",
      action: "place",
    });
    expect(evaluateAskOrAct("nahi", mkPending(), 2)).toEqual({
      mode: "decline_order",
    });

    const highStep1 = mkPending({
      total: 2450,
      requires_second_confirmation: true,
      high_value_acknowledged: false,
    });
    expect(evaluateAskOrAct("yes", highStep1, 2)).toEqual({
      mode: "confirm_order",
      action: "acknowledge_high_value",
    });

    const highStep2 = mkPending({
      total: 2450,
      requires_second_confirmation: true,
      high_value_acknowledged: true,
    });
    expect(evaluateAskOrAct("confirm", highStep2, 4)).toEqual({
      mode: "confirm_order",
      action: "place",
    });
  });
});
