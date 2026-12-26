import type { DbSql } from "../db/client.js";
import {
  getAllRestaurants,
  getCityCentroid,
  getDishesByRestaurant,
  getDishesByRestaurantIds,
  getRestaurantById,
  getRestaurantsByCity,
} from "../db/queries/catalog.js";
import { checkDishSafety } from "../guard/diet.js";
import { estimateDeliveryEtaMinutes } from "../guard/eta.js";
import type {
  Allergen,
  City,
  Coordinates,
  Diet,
  Dish,
  GetMenuInput,
  GetMenuOutput,
  Restaurant,
  SearchRestaurantsInput,
  SearchRestaurantsOutput,
  ToolError,
  UserProfile,
} from "../shared/index.js";

function effectiveAllergens(user: UserProfile, extra?: Allergen[]): Allergen[] {
  return Array.from(new Set([...user.allergens, ...(extra ?? [])]));
}

export async function resolveUserCoords(sql: DbSql, user: UserProfile): Promise<Coordinates> {
  if (typeof user.lat === "number" && typeof user.lng === "number") {
    return { lat: user.lat, lng: user.lng };
  }
  const centroid = await getCityCentroid(sql, user.city);
  return centroid ?? { lat: 12.9716, lng: 77.5946 };
}

function dishMatchesFilters(
  dish: Dish,
  diet: Diet,
  allergens: Allergen[],
  input: Pick<SearchRestaurantsInput, "max_price" | "min_spice" | "max_spice">,
): boolean {
  if (!checkDishSafety(dish, diet, allergens).ok) return false;
  if (input.max_price !== undefined && dish.price > input.max_price) return false;
  if (input.min_spice !== undefined && dish.spice_level < input.min_spice) return false;
  if (input.max_spice !== undefined && dish.spice_level > input.max_spice) return false;
  return true;
}

function tokensOf(text: string): string[] {
  return text.toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter(Boolean);
}

function queryMatchesText(text: string, query: string): boolean {
  const hay = text.toLowerCase();
  const q = query.trim().toLowerCase();
  if (!q) return true;
  if (hay.includes(q)) return true;
  const qTokens = tokensOf(q);
  return qTokens.length > 0 && qTokens.every((t) => hay.includes(t));
}

function tryNumericTiebreaker(query: string, cityRests: Restaurant[]): Restaurant[] {
  const m = query.match(/\bR?0*(\d{1,3})\b/i);
  if (!m) return [];
  const num = Number.parseInt(m[1], 10);
  return cityRests.filter(
    (r) => Number.parseInt(r.id.slice(1), 10) === num || r.name.endsWith(` ${num}`),
  );
}

function findClosestNames(query: string, cityRests: Restaurant[]): string[] {
  const qTokens = new Set(tokensOf(query));
  return cityRests
    .map((r) => ({
      label: `${r.name} (${r.id})`,
      score: tokensOf(r.name).filter((t) => qTokens.has(t)).length,
    }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 3)
    .map((x) => x.label);
}

function filterRestDishes(
  rest: Restaurant,
  dishes: Dish[],
  diet: Diet,
  allergens: Allergen[],
  input: SearchRestaurantsInput,
  restMatchedDirectly: boolean,
): Dish[] {
  const q = input.query?.trim() ?? "";
  return dishes.filter((d) => {
    if (!dishMatchesFilters(d, diet, allergens, input)) return false;
    if (!q || restMatchedDirectly) return true;
    return queryMatchesText(d.name, q);
  });
}

export async function searchRestaurants(
  sql: DbSql,
  user: UserProfile,
  input: SearchRestaurantsInput,
): Promise<SearchRestaurantsOutput> {
  const diet = input.diet ?? user.diet;
  const allergens = effectiveAllergens(user, input.exclude_allergens);
  const userCoords = await resolveUserCoords(sql, user);

  const cityRests = await getRestaurantsByCity(sql, user.city, input.open_now);
  const cuisineFiltered = input.cuisine
    ? cityRests.filter((r) => r.cuisine === input.cuisine)
    : cityRests;

  const allDishes = await getDishesByRestaurantIds(
    sql,
    cuisineFiltered.map((r) => r.id),
  );
  const byRest = new Map<string, Dish[]>();
  for (const d of allDishes) {
    const arr = byRest.get(d.restaurant_id) ?? [];
    arr.push(d);
    byRest.set(d.restaurant_id, arr);
  }

  const q = input.query?.trim() ?? "";
  let fuzzyAssumption: string | null = null;
  let clarificationCandidates: string[] | undefined;

  const buildEntry = (r: Restaurant, directMatch: boolean) => {
    const matching = filterRestDishes(r, byRest.get(r.id) ?? [], diet, allergens, input, directMatch);
    if (matching.length === 0) return null;
    const minPrep = Math.min(...matching.map((d) => d.prep_minutes));
    const eta = estimateDeliveryEtaMinutes(minPrep, { lat: r.lat, lng: r.lng }, userCoords);
    if (input.max_eta_minutes !== undefined && eta > input.max_eta_minutes) return null;
    return { ...r, estimated_eta_minutes: eta, matching_dishes: matching.slice(0, 6) };
  };

  let results = cuisineFiltered
    .map((r) => {
      const direct =
        !q ||
        r.id.toLowerCase() === q.toLowerCase() ||
        queryMatchesText(r.name, q) ||
        queryMatchesText(r.cuisine, q);
      return buildEntry(r, direct);
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);

  if (results.length === 0 && q) {
    const tie = tryNumericTiebreaker(q, cuisineFiltered);
    if (tie.length === 1) {
      const entry = buildEntry(tie[0], true);
      if (entry) {
        results = [entry];
        fuzzyAssumption = `No exact match for "${q}" in ${user.city}; assuming ${tie[0].name} (${tie[0].id}) by number match.`;
      }
    } else if (tie.length > 1) {
      clarificationCandidates = tie.map((r) => `${r.name} (${r.id})`);
    } else {
      const close = findClosestNames(q, cuisineFiltered);
      if (close.length > 0) clarificationCandidates = close;
    }
  }

  let otherCities: Array<{ city: City; count: number }> = [];
  if (results.length === 0) {
    const otherRests = (await getAllRestaurants(sql, input.open_now)).filter(
      (r) => r.city !== user.city && (!input.cuisine || r.cuisine === input.cuisine),
    );
    const otherDishes = await getDishesByRestaurantIds(
      sql,
      otherRests.map((r) => r.id),
    );
    const otherByRest = new Map<string, Dish[]>();
    for (const d of otherDishes) {
      const arr = otherByRest.get(d.restaurant_id) ?? [];
      arr.push(d);
      otherByRest.set(d.restaurant_id, arr);
    }
    const counts = new Map<City, number>();
    for (const r of otherRests) {
      const direct = !q || queryMatchesText(r.name, q) || queryMatchesText(r.cuisine, q);
      if (filterRestDishes(r, otherByRest.get(r.id) ?? [], diet, allergens, input, direct).length > 0) {
        counts.set(r.city, (counts.get(r.city) ?? 0) + 1);
      }
    }
    otherCities = Array.from(counts.entries())
      .map(([city, count]) => ({ city, count }))
      .sort((a, b) => b.count - a.count);
  }

  return {
    ok: true,
    city: user.city,
    restaurants: results.slice(0, input.limit),
    fuzzy_assumption: fuzzyAssumption,
    ...(clarificationCandidates ? { clarification_candidates: clarificationCandidates } : {}),
    other_cities_available: otherCities,
  };
}

export async function getMenu(
  sql: DbSql,
  user: UserProfile,
  input: GetMenuInput,
): Promise<GetMenuOutput | ToolError> {
  const restaurant = await getRestaurantById(sql, input.restaurant_id);
  if (!restaurant) {
    return {
      ok: false,
      error: {
        code: "RESTAURANT_NOT_FOUND",
        message: `Restaurant ${input.restaurant_id} was not found.`,
      },
    };
  }

  const allDishes = await getDishesByRestaurant(sql, restaurant.id);
  const q = input.query?.trim() ?? "";
  const allergens = input.exclude_allergens
    ? effectiveAllergens(user, input.exclude_allergens)
    : [];

  const filtered = allDishes.filter((d) => {
    if (q && !queryMatchesText(d.name, q)) return false;
    if (input.max_price !== undefined && d.price > input.max_price) return false;
    if (input.diet && !checkDishSafety(d, input.diet, allergens).ok) return false;
    if (!input.diet && allergens.length > 0 && !checkDishSafety(d, "nonveg", allergens).ok) {
      return false;
    }
    return true;
  });

  const userCoords = await resolveUserCoords(sql, user);
  const minPrep = filtered.length > 0 ? Math.min(...filtered.map((d) => d.prep_minutes)) : 15;
  const eta = estimateDeliveryEtaMinutes(
    minPrep,
    { lat: restaurant.lat, lng: restaurant.lng },
    userCoords,
  );

  return {
    ok: true,
    restaurant: { ...restaurant, estimated_eta_minutes: eta },
    dishes: filtered,
  };
}
