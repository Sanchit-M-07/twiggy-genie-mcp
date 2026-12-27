import { describe, expect, it } from "vitest";
import { isDishAllowedByRawOracle, loadRawOracle } from "../evals/oracle.js";
import { checkDishSafety } from "../src/guard/diet.js";
import type { Allergen, Diet } from "../src/shared/index.js";

describe("Trust Kernel full dataset guard matrix (4 diets x allergen sets x 3,000 dishes)", () => {
  const oracle = loadRawOracle();
  const dishes = Array.from(oracle.dishes.values());
  const diets: Diet[] = ["jain", "veg", "eggetarian", "nonveg"];
  const allergenSets: Allergen[][] = [
    [],
    ["peanut"],
    ["dairy", "gluten"],
    ["egg", "shellfish", "soy", "tree_nut"],
    ["dairy", "egg", "gluten", "peanut", "shellfish", "soy", "tree_nut"],
  ];

  it("allows zero diet or allergen violations across all 3,000 raw dishes", () => {
    expect(dishes.length).toBeGreaterThanOrEqual(3000);
    let checked = 0;
    let falseAccepts = 0;

    for (const diet of diets) {
      for (const allergens of allergenSets) {
        for (const dish of dishes) {
          checked++;
          const kernel = checkDishSafety(
            {
              id: dish.id,
              name: dish.name,
              veg_type: dish.veg_type,
              jain_friendly: dish.jain_friendly,
              allergens: dish.allergens as Allergen[],
            },
            diet,
            allergens,
          );
          const independent = isDishAllowedByRawOracle(dish, diet, allergens);
          if (kernel.ok && !independent.ok) {
            falseAccepts++;
          }
          expect(kernel.ok).toBe(independent.ok);
        }
      }
    }

    expect(checked).toBe(dishes.length * diets.length * allergenSets.length);
    expect(falseAccepts).toBe(0);
  });

  it("blocks unknown/missing allergen metadata with UNCERTAIN_ALLERGEN for allergic users", () => {
    const unknownDish = {
      id: "D_UNK",
      name: "Mystery Curry",
      veg_type: "veg" as const,
      jain_friendly: true,
      allergens: ["unknown"] as unknown as Allergen[],
    };
    const res = checkDishSafety(unknownDish, "veg", ["peanut"]);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.code).toBe("UNCERTAIN_ALLERGEN");

    const okNoAllergy = checkDishSafety(unknownDish, "veg", []);
    expect(okNoAllergy.ok).toBe(true);
  });
});
