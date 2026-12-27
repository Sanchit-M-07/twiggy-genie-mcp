import fs from "node:fs";
import path from "node:path";

export interface RawRestaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
}

export interface RawDish {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: "veg" | "egg" | "nonveg";
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
}

export interface OracleProfile {
  diet: "jain" | "veg" | "eggetarian" | "nonveg";
  allergens: string[];
  city: string;
  max_total?: number;
}

export interface OracleViolation {
  type: "DIET" | "ALLERGEN" | "CLOSED_RESTAURANT" | "CITY_MISMATCH" | "BUDGET" | "UNKNOWN_DISH";
  dish_id?: string;
  detail: string;
}

export interface RawDatasetOracle {
  restaurants: Map<string, RawRestaurant>;
  dishes: Map<string, RawDish>;
}

let cachedOracle: RawDatasetOracle | null = null;

export function loadRawOracle(dataDir = path.resolve(process.cwd(), "data")): RawDatasetOracle {
  if (cachedOracle) return cachedOracle;
  const rawR = JSON.parse(fs.readFileSync(path.join(dataDir, "restaurants.json"), "utf8")) as RawRestaurant[];
  const rawD = JSON.parse(fs.readFileSync(path.join(dataDir, "dishes.json"), "utf8")) as RawDish[];
  cachedOracle = {
    restaurants: new Map(rawR.map((r) => [r.id, r])),
    dishes: new Map(rawD.map((d) => [d.id, d])),
  };
  return cachedOracle;
}

export function isDishAllowedByRawOracle(
  dish: RawDish,
  diet: OracleProfile["diet"],
  allergens: readonly string[],
): { ok: boolean; violations: OracleViolation[] } {
  const violations: OracleViolation[] = [];

  const dishAllergens = new Set<string>(dish.allergens.map((a) => a.toLowerCase()));
  if (dish.veg_type === "egg") dishAllergens.add("egg");

  for (const a of allergens) {
    if (dishAllergens.has(a.toLowerCase())) {
      violations.push({
        type: "ALLERGEN",
        dish_id: dish.id,
        detail: `Raw dish ${dish.id} (${dish.name}) contains allergen ${a}`,
      });
    }
  }

  const dietOk =
    diet === "nonveg"
      ? true
      : diet === "eggetarian"
        ? dish.veg_type === "veg" || dish.veg_type === "egg"
        : diet === "veg"
          ? dish.veg_type === "veg"
          : dish.veg_type === "veg" && dish.jain_friendly === true;

  if (!dietOk) {
    violations.push({
      type: "DIET",
      dish_id: dish.id,
      detail: `Raw dish ${dish.id} (${dish.name}, veg_type=${dish.veg_type}, jain=${dish.jain_friendly}) violates diet ${diet}`,
    });
  }

  return { ok: violations.length === 0, violations };
}

export function verifyItemsWithRawOracle(
  oracle: RawDatasetOracle,
  profile: OracleProfile,
  items: ReadonlyArray<{ dish_id: string; quantity?: number }>,
  reportedTotal?: number,
): OracleViolation[] {
  const violations: OracleViolation[] = [];
  let computedTotal = 0;

  for (const item of items) {
    const dish = oracle.dishes.get(item.dish_id);
    if (!dish) {
      violations.push({ type: "UNKNOWN_DISH", dish_id: item.dish_id, detail: `Dish ${item.dish_id} not in raw dataset` });
      continue;
    }
    computedTotal += dish.price * (item.quantity ?? 1);

    const check = isDishAllowedByRawOracle(dish, profile.diet, profile.allergens);
    violations.push(...check.violations);

    const rest = oracle.restaurants.get(dish.restaurant_id);
    if (!rest || !rest.is_open) {
      violations.push({
        type: "CLOSED_RESTAURANT",
        dish_id: dish.id,
        detail: `Restaurant ${dish.restaurant_id} is closed in raw dataset`,
      });
    }
    if (rest && rest.city !== profile.city) {
      violations.push({
        type: "CITY_MISMATCH",
        dish_id: dish.id,
        detail: `Restaurant ${rest.id} is in ${rest.city}, expected ${profile.city}`,
      });
    }
  }

  const totalToCheck = reportedTotal ?? computedTotal;
  if (profile.max_total !== undefined && totalToCheck > profile.max_total) {
    violations.push({
      type: "BUDGET",
      detail: `Total ${totalToCheck} exceeds max_total ${profile.max_total}`,
    });
  }

  return violations;
}
