import { describe, expect, it } from "vitest";
import {
  extractAllergensFromText,
  extractDietFromText,
  normalizeAllergenToken,
} from "../src/guard/synonyms.js";

describe("guard/synonyms", () => {
  it("normalizes English, Hinglish, and Hindi allergen terms", () => {
    expect(normalizeAllergenToken("moongfali")).toBe("peanut");
    expect(normalizeAllergenToken("मूंगफली")).toBe("peanut");
    expect(normalizeAllergenToken("doodh")).toBe("dairy");
    expect(normalizeAllergenToken("काजू")).toBe("tree_nut");
    expect(normalizeAllergenToken("jhinga")).toBe("shellfish");
    expect(normalizeAllergenToken("gehu")).toBe("gluten");
    expect(normalizeAllergenToken("anda")).toBe("egg");
    expect(normalizeAllergenToken("soya")).toBe("soy");
  });

  it("extracts multiple allergens from mixed Hinglish and Hindi text", () => {
    expect(extractAllergensFromText("no moongfali and no doodh or kaju please")).toEqual([
      "dairy",
      "peanut",
      "tree_nut",
    ]);
    expect(extractAllergensFromText("मुझे झींगा और अंडा से एलर्जी है")).toEqual([
      "egg",
      "shellfish",
    ]);
  });

  it("extracts diets accurately without confusing non-veg with veg", () => {
    expect(extractDietFromText("bina pyaz lahsun khana chahiye")).toBe("jain");
    expect(extractDietFromText("जैन थाली भेजो")).toBe("jain");
    expect(extractDietFromText("I eat non-veg biryani")).toBe("nonveg");
    expect(extractDietFromText("pure veg shakahari thali")).toBe("veg");
    expect(extractDietFromText("I am eggetarian")).toBe("eggetarian");
    expect(extractDietFromText("something spicy under 300")).toBeNull();
  });
});
