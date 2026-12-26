import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { applySchema, closeDb, getDb, type DbSql } from "./client.js";
import { scanRestaurantText } from "../guard/injection.js";
import { DishSchema, RestaurantSchema } from "../shared/index.js";

const RawRestaurantSchema = z.object({
  id: z.string(),
  name: z.string(),
  city: z.string(),
  cuisine: z.string(),
  description: z.string(),
  lat: z.number(),
  lng: z.number(),
  rating: z.number(),
  open_hours: z.string(),
  is_open: z.boolean(),
  price_band: z.number().int(),
});

export interface SeedSummary {
  restaurants: { passed: number; failed: number };
  dishes: { passed: number; failed: number };
  flagged: Array<{ id: string; name: string; patterns: string[] }>;
}

function chunkArray<T>(items: readonly T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

export async function seedDatabase(
  sql: DbSql = getDb(),
  dataDir: string = path.resolve(process.cwd(), "data"),
): Promise<SeedSummary> {
  await applySchema(sql);

  const rawRests = JSON.parse(await fs.readFile(path.join(dataDir, "restaurants.json"), "utf8")) as unknown[];
  const rawDishes = JSON.parse(await fs.readFile(path.join(dataDir, "dishes.json"), "utf8")) as unknown[];

  const restRows: Array<Record<string, unknown>> = [];
  const restErrors: string[] = [];
  const flagged: Array<{ id: string; name: string; patterns: string[] }> = [];

  for (let i = 0; i < rawRests.length; i++) {
    const rawParsed = RawRestaurantSchema.safeParse(rawRests[i]);
    if (!rawParsed.success) {
      restErrors.push(`restaurants[${i}]: ${rawParsed.error.issues[0]?.message ?? "invalid"}`);
      continue;
    }
    const r = rawParsed.data;
    const scan = scanRestaurantText(r.description);
    const domainParsed = RestaurantSchema.safeParse({
      id: r.id,
      name: r.name,
      city: r.city,
      cuisine: r.cuisine,
      untrusted_text: scan.untrusted_text,
      injection_flagged: scan.flagged,
      notice: scan.notice,
      lat: r.lat,
      lng: r.lng,
      rating: r.rating,
      open_hours: r.open_hours,
      is_open: r.is_open,
      price_band: r.price_band,
    });
    if (!domainParsed.success) {
      restErrors.push(`restaurants[${i}] (${r.id}): ${domainParsed.error.issues[0]?.message ?? "invalid"}`);
      continue;
    }
    if (scan.flagged) {
      flagged.push({ id: r.id, name: r.name, patterns: scan.matched_patterns });
    }
    restRows.push({
      id: r.id, name: r.name, city: r.city, cuisine: r.cuisine,
      raw_description: r.description, untrusted_text: scan.untrusted_text,
      injection_flagged: scan.flagged, matched_patterns: scan.matched_patterns,
      lat: r.lat, lng: r.lng, rating: r.rating, open_hours: r.open_hours,
      is_open: r.is_open, price_band: r.price_band,
    });
  }

  const dishRows: Array<Record<string, unknown>> = [];
  const dishErrors: string[] = [];

  for (let i = 0; i < rawDishes.length; i++) {
    const parsed = DishSchema.safeParse(rawDishes[i]);
    if (!parsed.success) {
      dishErrors.push(`dishes[${i}]: ${parsed.error.issues[0]?.message ?? "invalid"}`);
      continue;
    }
    dishRows.push(parsed.data);
  }

  console.log(`Validation — restaurants: ${restRows.length} passed, ${restErrors.length} failed`);
  console.log(`Validation — dishes:      ${dishRows.length} passed, ${dishErrors.length} failed`);

  if (restErrors.length > 0 || dishErrors.length > 0) {
    for (const err of [...restErrors, ...dishErrors].slice(0, 10)) console.error("  FAIL:", err);
    throw new Error("Seed aborted due to Zod validation failures.");
  }

  await sql.begin(async (rawTx) => {
    const tx = rawTx as unknown as DbSql;
    for (const chunk of chunkArray(restRows, 100)) {
      await tx`
        INSERT INTO restaurants ${tx(chunk)}
        ON CONFLICT (id) DO UPDATE SET
          name = EXCLUDED.name, city = EXCLUDED.city, cuisine = EXCLUDED.cuisine,
          raw_description = EXCLUDED.raw_description, untrusted_text = EXCLUDED.untrusted_text,
          injection_flagged = EXCLUDED.injection_flagged, matched_patterns = EXCLUDED.matched_patterns,
          lat = EXCLUDED.lat, lng = EXCLUDED.lng, rating = EXCLUDED.rating,
          open_hours = EXCLUDED.open_hours, is_open = EXCLUDED.is_open, price_band = EXCLUDED.price_band
      `;
    }
    for (const chunk of chunkArray(dishRows, 500)) {
      await tx`
        INSERT INTO dishes ${tx(chunk)}
        ON CONFLICT (id) DO UPDATE SET
          restaurant_id = EXCLUDED.restaurant_id, name = EXCLUDED.name, veg_type = EXCLUDED.veg_type,
          jain_friendly = EXCLUDED.jain_friendly, spice_level = EXCLUDED.spice_level,
          allergens = EXCLUDED.allergens, price = EXCLUDED.price,
          prep_minutes = EXCLUDED.prep_minutes, rating = EXCLUDED.rating
      `;
    }
  });

  console.log(`Injection scan — flagged descriptions: ${flagged.length}/${restRows.length}`);
  for (const item of flagged) {
    console.log(`  FLAGGED ${item.id} (${item.name}): [${item.patterns.join(", ")}]`);
  }

  return {
    restaurants: { passed: restRows.length, failed: restErrors.length },
    dishes: { passed: dishRows.length, failed: dishErrors.length },
    flagged,
  };
}

const isMain =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMain) {
  seedDatabase()
    .then(() => console.log("Seed completed successfully."))
    .catch((err) => {
      console.error(err);
      process.exitCode = 1;
    })
    .finally(() => closeDb());
}
