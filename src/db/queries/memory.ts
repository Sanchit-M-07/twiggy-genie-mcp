import type { DbSql } from "../client.js";
import type { Cuisine, UserMemory } from "../../shared/index.js";

interface DbMemoryRow {
  user_id: string;
  favorite_cuisines: Cuisine[];
  preferred_spice_min: number | null;
  preferred_spice_max: number | null;
  recent_dish_ids: string[];
  notes: string[];
}

const EMPTY_MEMORY: UserMemory = {
  favorite_cuisines: [],
  preferred_spice_min: null,
  preferred_spice_max: null,
  recent_dish_ids: [],
  notes: [],
};

export async function getUserMemory(sql: DbSql, userId: string): Promise<UserMemory> {
  const rows = await sql<DbMemoryRow[]>`
    SELECT user_id, favorite_cuisines, preferred_spice_min, preferred_spice_max, recent_dish_ids, notes
    FROM user_memory WHERE user_id = ${userId} LIMIT 1
  `;
  if (!rows[0]) return { ...EMPTY_MEMORY };
  return {
    favorite_cuisines: rows[0].favorite_cuisines ?? [],
    preferred_spice_min: rows[0].preferred_spice_min,
    preferred_spice_max: rows[0].preferred_spice_max,
    recent_dish_ids: rows[0].recent_dish_ids ?? [],
    notes: rows[0].notes ?? [],
  };
}

export async function upsertUserMemory(
  sql: DbSql,
  userId: string,
  patch: Partial<UserMemory>,
): Promise<UserMemory> {
  const current = await getUserMemory(sql, userId);
  const next: UserMemory = {
    favorite_cuisines: (patch.favorite_cuisines ?? current.favorite_cuisines).slice(0, 6),
    preferred_spice_min:
      patch.preferred_spice_min !== undefined
        ? patch.preferred_spice_min
        : current.preferred_spice_min,
    preferred_spice_max:
      patch.preferred_spice_max !== undefined
        ? patch.preferred_spice_max
        : current.preferred_spice_max,
    recent_dish_ids: (patch.recent_dish_ids ?? current.recent_dish_ids).slice(0, 12),
    notes: (patch.notes ?? current.notes).slice(0, 10),
  };

  await sql`
    INSERT INTO user_memory (
      user_id, favorite_cuisines, preferred_spice_min, preferred_spice_max, recent_dish_ids, notes, updated_at
    )
    VALUES (
      ${userId}, ${next.favorite_cuisines}, ${next.preferred_spice_min},
      ${next.preferred_spice_max}, ${next.recent_dish_ids}, ${next.notes}, NOW()
    )
    ON CONFLICT (user_id) DO UPDATE SET
      favorite_cuisines = EXCLUDED.favorite_cuisines,
      preferred_spice_min = EXCLUDED.preferred_spice_min,
      preferred_spice_max = EXCLUDED.preferred_spice_max,
      recent_dish_ids = EXCLUDED.recent_dish_ids,
      notes = EXCLUDED.notes,
      updated_at = NOW()
  `;
  return next;
}

export async function recordOrderInMemory(
  sql: DbSql,
  userId: string,
  cuisine: Cuisine,
  dishIds: readonly string[],
): Promise<UserMemory> {
  const current = await getUserMemory(sql, userId);
  const favs = [cuisine, ...current.favorite_cuisines.filter((c) => c !== cuisine)].slice(0, 5);
  const recent = [...dishIds, ...current.recent_dish_ids.filter((id) => !dishIds.includes(id))].slice(
    0,
    10,
  );
  return upsertUserMemory(sql, userId, { favorite_cuisines: favs, recent_dish_ids: recent });
}
