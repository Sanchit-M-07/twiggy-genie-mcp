import { Router, type Request, type Response } from "express";
import { requireAuth } from "../auth/middleware.js";
import type { DbSql } from "../db/client.js";
import { findUserById } from "../db/queries/users.js";
import { checkDishSafety } from "../guard/diet.js";
import type { Allergen, VegType } from "../shared/index.js";

const CITY_COORDS: Record<string, { lat: number; lng: number }> = {
  Bengaluru: { lat: 12.9716, lng: 77.5946 },
  Chennai: { lat: 13.0827, lng: 80.2707 },
  Delhi: { lat: 28.6139, lng: 77.209 },
  Hyderabad: { lat: 17.385, lng: 78.4867 },
  Mumbai: { lat: 19.076, lng: 72.8777 },
  Pune: { lat: 18.5204, lng: 73.8567 },
};

function getIstHour(): number {
  const now = new Date();
  const totalMin = now.getUTCHours() * 60 + now.getUTCMinutes() + 330;
  return Math.floor((totalMin % 1440) / 60);
}

function classifyWeather(code: number, tempC: number): { condition: string; mood: "rainy" | "hot" | "cool" | "pleasant" } {
  if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82) || (code >= 95 && code <= 99)) {
    return { condition: "Rainy", mood: "rainy" };
  }
  if (tempC >= 32) return { condition: "Warm / Hot", mood: "hot" };
  if (tempC <= 20) return { condition: "Cool", mood: "cool" };
  return { condition: "Pleasant", mood: "pleasant" };
}

export function createWeatherRouter(sql: DbSql): Router {
  const router = Router();

  router.get("/api/suggestions/weather", requireAuth, async (req: Request, res: Response) => {
    const user = await findUserById(sql, req.auth!.userId);
    if (!user) {
      res.status(401).json({ ok: false, error: { code: "UNAUTHORIZED", message: "User not found" } });
      return;
    }

    const fallback = CITY_COORDS[user.city] ?? CITY_COORDS.Bengaluru;
    const lat = user.lat ?? fallback.lat;
    const lng = user.lng ?? fallback.lng;
    const hour = getIstHour();
    const timeOfDay = hour < 11 ? "morning" : hour < 16 ? "afternoon" : hour < 21 ? "evening" : "late-night";

    let tempC = 26;
    let condition = "Pleasant";
    let mood: "rainy" | "hot" | "cool" | "pleasant" = "pleasant";
    let source = "fallback";

    try {
      const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lng}&current=temperature_2m,weather_code`;
      const resp = await fetch(url, { signal: AbortSignal.timeout(2500) });
      if (resp.ok) {
        const data = (await resp.json()) as { current?: { temperature_2m?: number; weather_code?: number } };
        if (typeof data.current?.temperature_2m === "number") {
          tempC = Math.round(data.current.temperature_2m);
          const c = classifyWeather(Number(data.current.weather_code ?? 0), tempC);
          condition = c.condition;
          mood = c.mood;
          source = "open-meteo";
        }
      }
    } catch {
      // Fall back cleanly if Open-Meteo is unreachable.
    }

    const cuisines =
      mood === "rainy"
        ? ["Street Food", "South Indian", "North Indian"]
        : mood === "hot"
          ? ["Desserts", "Healthy", "South Indian"]
          : timeOfDay === "morning"
            ? ["South Indian", "Healthy", "Street Food"]
            : timeOfDay === "evening" || timeOfDay === "late-night"
              ? ["Biryani", "North Indian", "Street Food", "Chinese"]
              : ["North Indian", "Biryani", "South Indian"];

    const headline =
      mood === "rainy"
        ? `Rainy ${timeOfDay} (${tempC}°C) in ${user.city} → warm snacks & comfort plates`
        : mood === "hot"
          ? `Warm ${timeOfDay} (${tempC}°C) in ${user.city} → light bites & cool desserts`
          : `${condition} ${timeOfDay} (${tempC}°C) in ${user.city} → curated for your ${user.diet} profile`;

    const rows = await sql<{
      id: string;
      restaurant_id: string;
      restaurant_name: string;
      cuisine: string;
      name: string;
      veg_type: VegType;
      jain_friendly: boolean;
      allergens: Allergen[];
      price: number;
      rating: number;
    }[]>`
      SELECT d.id, d.restaurant_id, r.name AS restaurant_name, r.cuisine,
             d.name, d.veg_type, d.jain_friendly, d.allergens, d.price, d.rating
      FROM dishes d
      JOIN restaurants r ON r.id = d.restaurant_id
      WHERE r.city = ${user.city} AND r.is_open = TRUE AND r.cuisine = ANY(${sql.array(cuisines)})
      ORDER BY d.rating DESC, d.price ASC
      LIMIT 40
    `;

    const safe = rows
      .filter((d) => checkDishSafety(d, user.diet, user.allergens).ok)
      .filter((d) => !user.budget || d.price <= user.budget)
      .slice(0, 4)
      .map((d) => ({
        dish_id: d.id,
        restaurant_id: d.restaurant_id,
        restaurant_name: d.restaurant_name,
        cuisine: d.cuisine,
        name: d.name,
        price: d.price,
        rating: d.rating,
      }));

    res.json({
      ok: true,
      city: user.city,
      time_of_day: timeOfDay,
      weather: { temp_c: tempC, condition, mood, source },
      headline,
      suggestions: safe,
    });
  });

  return router;
}
