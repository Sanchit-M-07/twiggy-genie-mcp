import type { Allergen, Diet, Dish, SafeAlternative } from "../shared/index.js";

export type DishSafetyCheck =
  | { ok: true }
  | {
      ok: false;
      code: "ALLERGEN_CONFLICT" | "UNCERTAIN_ALLERGEN" | "DIET_VIOLATION";
      message: string;
      conflicts?: Allergen[];
    };

export function isDishAllowedForDiet(
  dish: Pick<Dish, "veg_type" | "jain_friendly">,
  diet: Diet,
): boolean {
  switch (diet) {
    case "jain":
      return dish.veg_type === "veg" && dish.jain_friendly;
    case "veg":
      return dish.veg_type === "veg";
    case "eggetarian":
      return dish.veg_type === "veg" || dish.veg_type === "egg";
    case "nonveg":
      return true;
  }
}

export function findAllergenConflicts(
  dish: Pick<Dish, "allergens" | "veg_type">,
  userAllergens: readonly Allergen[],
): Allergen[] {
  if (userAllergens.length === 0) return [];
  const dishSet = new Set<Allergen>(dish.allergens);
  if (dish.veg_type === "egg") {
    dishSet.add("egg");
  }
  return userAllergens.filter((a) => dishSet.has(a));
}

export function checkDishSafety(
  dish: Pick<Dish, "id" | "name" | "veg_type" | "jain_friendly" | "allergens">,
  diet: Diet,
  userAllergens: readonly Allergen[],
): DishSafetyCheck {
  const rawAllergens = (dish as { allergens?: unknown }).allergens;
  if (
    userAllergens.length > 0 &&
    (!Array.isArray(rawAllergens) ||
      rawAllergens.some((a) => String(a).toLowerCase() === "unknown" || String(a).toLowerCase() === "uncertain"))
  ) {
    return {
      ok: false,
      code: "UNCERTAIN_ALLERGEN",
      message: `${dish.name} (${dish.id}) has missing or uncertain allergen data and cannot be added safely.`,
    };
  }

  const conflicts = findAllergenConflicts(dish, userAllergens);
  if (conflicts.length > 0) {
    return {
      ok: false,
      code: "ALLERGEN_CONFLICT",
      conflicts,
      message: `${dish.name} (${dish.id}) contains blocked allergen(s): ${conflicts.join(", ")}.`,
    };
  }

  if (!isDishAllowedForDiet(dish, diet)) {
    return {
      ok: false,
      code: "DIET_VIOLATION",
      message: `${dish.name} (${dish.id}) is not compatible with your ${diet} diet.`,
    };
  }

  return { ok: true };
}

export interface AlternativeCandidate extends Dish {
  restaurant_name: string;
}

export function pickSafeAlternatives(
  candidates: readonly AlternativeCandidate[],
  diet: Diet,
  userAllergens: readonly Allergen[],
  opts: {
    preferredRestaurantId?: string;
    excludeDishId?: string;
    targetPrice?: number;
    limit?: number;
  } = {},
): SafeAlternative[] {
  const maxItems = Math.min(opts.limit ?? 3, 3);
  const safe = candidates.filter(
    (d) =>
      d.id !== opts.excludeDishId &&
      checkDishSafety(d, diet, userAllergens).ok,
  );

  safe.sort((a, b) => {
    const sameRestA = a.restaurant_id === opts.preferredRestaurantId ? 0 : 1;
    const sameRestB = b.restaurant_id === opts.preferredRestaurantId ? 0 : 1;
    if (sameRestA !== sameRestB) return sameRestA - sameRestB;
    if (opts.targetPrice !== undefined) {
      const diffA = Math.abs(a.price - opts.targetPrice);
      const diffB = Math.abs(b.price - opts.targetPrice);
      if (diffA !== diffB) return diffA - diffB;
    }
    return b.rating - a.rating;
  });

  return safe.slice(0, maxItems).map((d) => ({
    dish_id: d.id,
    restaurant_id: d.restaurant_id,
    restaurant_name: d.restaurant_name,
    name: d.name,
    price: d.price,
    prep_minutes: d.prep_minutes,
    rating: d.rating,
    veg_type: d.veg_type,
    jain_friendly: d.jain_friendly,
    allergens: d.allergens,
  }));
}
