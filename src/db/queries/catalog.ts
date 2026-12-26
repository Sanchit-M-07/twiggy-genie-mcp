import type { DbSql } from "../client.js";
import { computeCityCentroid } from "../../guard/eta.js";
import {
  INJECTION_WITHHELD_NOTICE,
  type Allergen,
  type City,
  type Coordinates,
  type Cuisine,
  type Dish,
  type Restaurant,
  type VegType,
} from "../../shared/index.js";

interface DbRestaurantRow {
  id: string;
  name: string;
  city: City;
  cuisine: Cuisine;
  untrusted_text: string | null;
  injection_flagged: boolean;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
}

interface DbDishRow {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: VegType;
  jain_friendly: boolean;
  spice_level: number;
  allergens: Allergen[];
  price: number;
  prep_minutes: number;
  rating: number;
}

function mapRestaurant(row: DbRestaurantRow): Restaurant {
  return {
    id: row.id,
    name: row.name,
    city: row.city,
    cuisine: row.cuisine,
    untrusted_text: row.injection_flagged ? null : row.untrusted_text,
    injection_flagged: row.injection_flagged,
    notice: row.injection_flagged ? INJECTION_WITHHELD_NOTICE : null,
    lat: Number(row.lat),
    lng: Number(row.lng),
    rating: Number(row.rating),
    open_hours: row.open_hours,
    is_open: row.is_open,
    price_band: row.price_band,
  };
}

function mapDish(row: DbDishRow): Dish {
  return {
    id: row.id,
    restaurant_id: row.restaurant_id,
    name: row.name,
    veg_type: row.veg_type,
    jain_friendly: row.jain_friendly,
    spice_level: row.spice_level,
    allergens: row.allergens ?? [],
    price: row.price,
    prep_minutes: row.prep_minutes,
    rating: Number(row.rating),
  };
}

let cachedCities: string[] | null = null;
const centroidCache = new Map<City, Coordinates>();

export async function getDistinctCities(sql: DbSql): Promise<string[]> {
  if (cachedCities) return cachedCities;
  const rows = await sql<{ city: string }[]>`SELECT DISTINCT city FROM restaurants ORDER BY city`;
  const list = rows.map((r) => r.city);
  if (list.length > 0) cachedCities = list;
  return list;
}

export async function getCityCentroid(sql: DbSql, city: City): Promise<Coordinates | null> {
  const hit = centroidCache.get(city);
  if (hit) return hit;
  const rows = await sql<{ lat: number; lng: number }[]>`
    SELECT lat, lng FROM restaurants WHERE city = ${city}
  `;
  if (rows.length === 0) return null;
  const coords = computeCityCentroid(rows.map((r) => ({ lat: Number(r.lat), lng: Number(r.lng) })));
  centroidCache.set(city, coords);
  return coords;
}

export async function getRestaurantById(
  sql: DbSql,
  restaurantId: string,
): Promise<Restaurant | null> {
  const rows = await sql<DbRestaurantRow[]>`
    SELECT id, name, city, cuisine, untrusted_text, injection_flagged, lat, lng, rating, open_hours, is_open, price_band
    FROM restaurants WHERE id = ${restaurantId} LIMIT 1
  `;
  return rows[0] ? mapRestaurant(rows[0]) : null;
}

export async function getRestaurantsByCity(
  sql: DbSql,
  city: City,
  openOnly = false,
): Promise<Restaurant[]> {
  const rows = openOnly
    ? await sql<DbRestaurantRow[]>`
        SELECT id, name, city, cuisine, untrusted_text, injection_flagged, lat, lng, rating, open_hours, is_open, price_band
        FROM restaurants WHERE city = ${city} AND is_open = TRUE ORDER BY rating DESC, id ASC
      `
    : await sql<DbRestaurantRow[]>`
        SELECT id, name, city, cuisine, untrusted_text, injection_flagged, lat, lng, rating, open_hours, is_open, price_band
        FROM restaurants WHERE city = ${city} ORDER BY rating DESC, id ASC
      `;
  return rows.map(mapRestaurant);
}

export async function getAllRestaurants(sql: DbSql, openOnly = false): Promise<Restaurant[]> {
  const rows = openOnly
    ? await sql<DbRestaurantRow[]>`
        SELECT id, name, city, cuisine, untrusted_text, injection_flagged, lat, lng, rating, open_hours, is_open, price_band
        FROM restaurants WHERE is_open = TRUE ORDER BY rating DESC, id ASC
      `
    : await sql<DbRestaurantRow[]>`
        SELECT id, name, city, cuisine, untrusted_text, injection_flagged, lat, lng, rating, open_hours, is_open, price_band
        FROM restaurants ORDER BY rating DESC, id ASC
      `;
  return rows.map(mapRestaurant);
}

export async function getDishesByRestaurant(sql: DbSql, restaurantId: string): Promise<Dish[]> {
  const rows = await sql<DbDishRow[]>`
    SELECT id, restaurant_id, name, veg_type, jain_friendly, spice_level, allergens, price, prep_minutes, rating
    FROM dishes WHERE restaurant_id = ${restaurantId} ORDER BY rating DESC, price ASC, id ASC
  `;
  return rows.map(mapDish);
}

export async function getDishesByRestaurantIds(
  sql: DbSql,
  restaurantIds: readonly string[],
): Promise<Dish[]> {
  if (restaurantIds.length === 0) return [];
  const rows = await sql<DbDishRow[]>`
    SELECT id, restaurant_id, name, veg_type, jain_friendly, spice_level, allergens, price, prep_minutes, rating
    FROM dishes WHERE restaurant_id = ANY(${restaurantIds as string[]})
    ORDER BY rating DESC, price ASC, id ASC
  `;
  return rows.map(mapDish);
}

export async function getDishById(sql: DbSql, dishId: string): Promise<Dish | null> {
  const rows = await sql<DbDishRow[]>`
    SELECT id, restaurant_id, name, veg_type, jain_friendly, spice_level, allergens, price, prep_minutes, rating
    FROM dishes WHERE id = ${dishId} LIMIT 1
  `;
  return rows[0] ? mapDish(rows[0]) : null;
}

export async function getCityDishesWithRestaurant(
  sql: DbSql,
  city: City,
  openOnly = true,
): Promise<Array<Dish & { restaurant_name: string }>> {
  const rows = openOnly
    ? await sql<(DbDishRow & { restaurant_name: string })[]>`
        SELECT d.id, d.restaurant_id, d.name, d.veg_type, d.jain_friendly, d.spice_level,
               d.allergens, d.price, d.prep_minutes, d.rating, r.name AS restaurant_name
        FROM dishes d
        JOIN restaurants r ON r.id = d.restaurant_id
        WHERE r.city = ${city} AND r.is_open = TRUE
        ORDER BY d.rating DESC, d.price ASC
      `
    : await sql<(DbDishRow & { restaurant_name: string })[]>`
        SELECT d.id, d.restaurant_id, d.name, d.veg_type, d.jain_friendly, d.spice_level,
               d.allergens, d.price, d.prep_minutes, d.rating, r.name AS restaurant_name
        FROM dishes d
        JOIN restaurants r ON r.id = d.restaurant_id
        WHERE r.city = ${city}
        ORDER BY d.rating DESC, d.price ASC
      `;
  return rows.map((row) => ({ ...mapDish(row), restaurant_name: row.restaurant_name }));
}
