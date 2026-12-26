import crypto from "node:crypto";
import type { DbSql } from "../client.js";
import type { Allergen, City, Diet, UserProfile } from "../../shared/index.js";

export interface UserWithPassword extends UserProfile {
  password_hash: string;
}

interface DbUserRow {
  id: string;
  email: string;
  password_hash: string;
  name: string;
  city: City;
  diet: Diet;
  allergens: Allergen[];
  budget: number | null;
  lat: number | null;
  lng: number | null;
  default_address: string | null;
}

function mapUser(row: DbUserRow): UserWithPassword {
  return {
    id: row.id,
    email: row.email,
    password_hash: row.password_hash,
    name: row.name,
    city: row.city,
    diet: row.diet,
    allergens: row.allergens ?? [],
    budget: row.budget,
    lat: row.lat,
    lng: row.lng,
    default_address: row.default_address,
  };
}

export function stripPassword(user: UserWithPassword): UserProfile {
  const { password_hash: _ignored, ...profile } = user;
  return profile;
}

export async function findUserById(sql: DbSql, userId: string): Promise<UserProfile | null> {
  const rows = await sql<DbUserRow[]>`
    SELECT id, email, password_hash, name, city, diet, allergens, budget, lat, lng, default_address
    FROM users WHERE id = ${userId} LIMIT 1
  `;
  return rows[0] ? stripPassword(mapUser(rows[0])) : null;
}

export async function findUserByEmail(
  sql: DbSql,
  email: string,
): Promise<UserWithPassword | null> {
  const normalized = email.trim().toLowerCase();
  const rows = await sql<DbUserRow[]>`
    SELECT id, email, password_hash, name, city, diet, allergens, budget, lat, lng, default_address
    FROM users WHERE LOWER(email) = ${normalized} LIMIT 1
  `;
  return rows[0] ? mapUser(rows[0]) : null;
}

export interface CreateUserInput {
  id?: string;
  email: string;
  password_hash: string;
  name: string;
  city: City;
  diet?: Diet;
  allergens?: Allergen[];
  budget?: number | null;
  lat?: number | null;
  lng?: number | null;
  default_address?: string | null;
}

export async function createUser(sql: DbSql, input: CreateUserInput): Promise<UserProfile> {
  const id = input.id ?? `usr_${crypto.randomBytes(8).toString("hex")}`;
  const email = input.email.trim().toLowerCase();
  const rows = await sql<DbUserRow[]>`
    INSERT INTO users (id, email, password_hash, name, city, diet, allergens, budget, lat, lng, default_address)
    VALUES (
      ${id}, ${email}, ${input.password_hash}, ${input.name}, ${input.city},
      ${input.diet ?? "veg"}, ${input.allergens ?? []}, ${input.budget ?? null},
      ${input.lat ?? null}, ${input.lng ?? null}, ${input.default_address ?? null}
    )
    RETURNING id, email, password_hash, name, city, diet, allergens, budget, lat, lng, default_address
  `;
  return stripPassword(mapUser(rows[0]));
}

export interface UpdateProfilePatch {
  name?: string;
  city?: City;
  diet?: Diet;
  allergens?: Allergen[];
  budget?: number | null;
  lat?: number | null;
  lng?: number | null;
  default_address?: string | null;
}

export async function updateUserProfile(
  sql: DbSql,
  userId: string,
  patch: UpdateProfilePatch,
): Promise<UserProfile | null> {
  const existing = await findUserById(sql, userId);
  if (!existing) return null;

  const rows = await sql<DbUserRow[]>`
    UPDATE users SET
      name = ${patch.name ?? existing.name},
      city = ${patch.city ?? existing.city},
      diet = ${patch.diet ?? existing.diet},
      allergens = ${patch.allergens ?? existing.allergens},
      budget = ${patch.budget !== undefined ? patch.budget : (existing.budget ?? null)},
      lat = ${patch.lat !== undefined ? patch.lat : (existing.lat ?? null)},
      lng = ${patch.lng !== undefined ? patch.lng : (existing.lng ?? null)},
      default_address = ${patch.default_address !== undefined ? patch.default_address : (existing.default_address ?? null)},
      updated_at = NOW()
    WHERE id = ${userId}
    RETURNING id, email, password_hash, name, city, diet, allergens, budget, lat, lng, default_address
  `;
  return rows[0] ? stripPassword(mapUser(rows[0])) : null;
}
