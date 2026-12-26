import { extractAllergensFromText, extractDietFromText } from "../guard/synonyms.js";
import type { Allergen, Diet } from "../shared/index.js";

export interface ExtractedTurnHints {
  allergens: Allergen[];
  diet: Diet | null;
  budget: number | null;
  maxEtaMinutes: number | null;
  minSpice: number | null;
  maxSpice: number | null;
}

export type ConfirmationSignal = "confirm" | "decline" | "none";

export interface PendingCheckoutState {
  preview_id: string;
  confirmation_ticket: string;
  restaurant_id: string;
  restaurant_name: string | null;
  total: number;
  requires_second_confirmation: boolean;
  high_value_acknowledged: boolean;
  expires_at: string;
}

export type AskOrActDecision =
  | { mode: "confirm_order"; action: "place" | "acknowledge_high_value" }
  | { mode: "decline_order" }
  | { mode: "ask"; reason: string; clarification: string }
  | { mode: "act"; hints: ExtractedTurnHints };

const CONFIRM_RE =
  /^\s*(?:yes|yeah|yep|yup|confirm|confirmed|confirm\s+order|place\s+(?:the\s+)?order|go\s+ahead|proceed|ok(?:ay)?\s*(?:confirm|place|order|do it)?|haan|ha|haa|ji\s+haan|kar\s+do|order\s+kar\s+do|confirm\s+kar\s+do|proceed\s+with\s+(?:the\s+)?order)\b/i;

const DECLINE_RE =
  /^\s*(?:no|nope|nah|cancel\s+that|don'?t\s+(?:order|place)|stop|abort|mat\s+karo|nahi|nahin|rehne\s+do)\b/i;

const VAGUE_ONLY_RE =
  /^\s*(?:hi|hello|hey|namaste|hungry|i'?m\s+hungry|order\s+(?:food|something)|kuch\s+khana\s+(?:hai|manga\s+do)|food|suggest\s+something)\s*[!?.]*\s*$/i;

export function detectConfirmationSignal(message: string): ConfirmationSignal {
  const trimmed = message.trim();
  if (!trimmed) return "none";
  if (DECLINE_RE.test(trimmed)) return "decline";
  if (CONFIRM_RE.test(trimmed)) return "confirm";
  return "none";
}

export function extractTurnHints(message: string): ExtractedTurnHints {
  const allergens = extractAllergensFromText(message);
  const diet = extractDietFromText(message);

  let budget: number | null = null;
  const budgetMatch =
    message.match(/(?:under|below|within|max|budget(?:\s+of)?|<=?)\s*(?:₹|rs\.?|inr)?\s*(\d{2,5})\b/i) ??
    message.match(/(?:₹|rs\.?|inr)\s*(\d{2,5})\s*(?:ke\s+andar|max|budget|under|tak)\b/i);
  if (budgetMatch) {
    const val = Number.parseInt(budgetMatch[1], 10);
    if (Number.isFinite(val) && val > 0) budget = val;
  }

  let maxEtaMinutes: number | null = null;
  const etaMatch = message.match(
    /(?:under|within|in|below|max|less\s+than)\s*(\d{1,3})\s*(?:min|mins|minutes?)\b/i,
  );
  if (etaMatch) {
    const val = Number.parseInt(etaMatch[1], 10);
    if (Number.isFinite(val) && val >= 5 && val <= 180) maxEtaMinutes = val;
  }

  let minSpice: number | null = null;
  let maxSpice: number | null = null;
  if (/\b(?:extra\s+spicy|very\s+spicy|super\s+spicy|bahut\s+teekha|teekha|fiery)\b/i.test(message)) {
    minSpice = 3;
  } else if (/\b(?:mild|not\s+spicy|no\s+spice|kam\s+mirch|less\s+spicy)\b/i.test(message)) {
    maxSpice = 1;
  }

  return { allergens, diet, budget, maxEtaMinutes, minSpice, maxSpice };
}

export function evaluateAskOrAct(
  message: string,
  pending: PendingCheckoutState | null,
  historyLength: number,
): AskOrActDecision {
  const signal = detectConfirmationSignal(message);

  if (pending) {
    if (signal === "decline") {
      return { mode: "decline_order" };
    }
    if (signal === "confirm") {
      if (pending.requires_second_confirmation && !pending.high_value_acknowledged) {
        return { mode: "confirm_order", action: "acknowledge_high_value" };
      }
      return { mode: "confirm_order", action: "place" };
    }
  }

  const hints = extractTurnHints(message);

  // Only ask a clarifying question on a fresh ambiguous prompt with no concrete cuisine/dish/constraint
  if (
    historyLength === 0 &&
    VAGUE_ONLY_RE.test(message) &&
    hints.allergens.length === 0 &&
    !hints.diet &&
    hints.budget === null &&
    hints.maxEtaMinutes === null
  ) {
    return {
      mode: "ask",
      reason: "underspecified_food_request",
      clarification:
        "Happy to help! What are you in the mood for — a specific cuisine or dish, and do you have a budget or delivery time limit in mind?",
    };
  }

  return { mode: "act", hints };
}
