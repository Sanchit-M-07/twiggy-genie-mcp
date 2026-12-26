import { describe, expect, it } from "vitest";
import {
  checkDishSafety,
  isDishAllowedForDiet,
  pickSafeAlternatives,
  type AlternativeCandidate,
} from "../src/guard/diet.js";

const mkDish = (overrides: Partial<AlternativeCandidate> = {}): AlternativeCandidate => ({
  id: "D0001",
  restaurant_id: "R001",
  restaurant_name: "Chaat Hub 1",
  name: "Idli Sambar",
  veg_type: "veg",
  jain_friendly: true,
  spice_level: 2,
  allergens: [],
  price: 150,
  prep_minutes: 10,
  rating: 4.5,
  ...overrides,
});

describe("guard/diet", () => {
  it("enforces jain, veg, eggetarian, and nonveg diet rules", () => {
    const jainDish = mkDish({ veg_type: "veg", jain_friendly: true });
    const vegOnlyDish = mkDish({ veg_type: "veg", jain_friendly: false });
    const eggDish = mkDish({ veg_type: "egg", jain_friendly: false, allergens: ["egg"] });
    const meatDish = mkDish({ veg_type: "nonveg", jain_friendly: false });

    expect(isDishAllowedForDiet(jainDish, "jain")).toBe(true);
    expect(isDishAllowedForDiet(vegOnlyDish, "jain")).toBe(false);
    expect(isDishAllowedForDiet(eggDish, "veg")).toBe(false);
    expect(isDishAllowedForDiet(eggDish, "eggetarian")).toBe(true);
    expect(isDishAllowedForDiet(meatDish, "eggetarian")).toBe(false);
    expect(isDishAllowedForDiet(meatDish, "nonveg")).toBe(true);
  });

  it("blocks allergen conflicts before diet violations and catches egg veg_type", () => {
    const prawn = mkDish({ name: "Prawn Curry", veg_type: "nonveg", allergens: ["shellfish"] });
    const res1 = checkDishSafety(prawn, "nonveg", ["shellfish"]);
    expect(res1.ok).toBe(false);
    if (!res1.ok) expect(res1.code).toBe("ALLERGEN_CONFLICT");

    const eggImplicit = mkDish({ name: "Egg Roll", veg_type: "egg", allergens: [] });
    const res2 = checkDishSafety(eggImplicit, "nonveg", ["egg"]);
    expect(res2.ok).toBe(false);
    if (!res2.ok) expect(res2.code).toBe("ALLERGEN_CONFLICT");
  });

  it("returns at most 3 safe alternatives, prioritizing same restaurant and safety", () => {
    const pool: AlternativeCandidate[] = [
      mkDish({ id: "D0001", name: "Blocked", allergens: ["peanut"] }),
      mkDish({ id: "D0002", restaurant_id: "R001", name: "Safe Same 1", price: 160, rating: 4.2 }),
      mkDish({ id: "D0003", restaurant_id: "R002", name: "Safe Other 1", price: 155, rating: 4.9 }),
      mkDish({ id: "D0004", restaurant_id: "R001", name: "Safe Same 2", price: 150, rating: 4.8 }),
      mkDish({ id: "D0005", restaurant_id: "R002", name: "Safe Other 2", price: 170, rating: 4.1 }),
      mkDish({ id: "D0006", restaurant_id: "R001", name: "NonVeg", veg_type: "nonveg" }),
    ];

    const alts = pickSafeAlternatives(pool, "veg", ["peanut"], {
      preferredRestaurantId: "R001",
      excludeDishId: "D0001",
      targetPrice: 150,
    });

    expect(alts).toHaveLength(3);
    expect(alts.map((a) => a.dish_id)).toEqual(["D0004", "D0002", "D0003"]);
  });
});
