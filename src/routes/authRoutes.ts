import crypto from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import { signJwt } from "../auth/jwt.js";
import { requireAuth } from "../auth/middleware.js";
import { hashPassword, verifyPassword } from "../auth/password.js";
import { config } from "../config.js";
import type { DbSql } from "../db/client.js";
import { getDistinctCities } from "../db/queries/catalog.js";
import { getUserMemory, upsertUserMemory } from "../db/queries/memory.js";
import {
  createUser,
  findUserByEmail,
  findUserById,
  stripPassword,
  updateUserProfile,
} from "../db/queries/users.js";
import { AllergenSchema, CuisineSchema, DietSchema, type City } from "../shared/index.js";

const RegisterSchema = z.object({
  email: z.string().email(),
  password: z.string().min(6).max(128),
  name: z.string().trim().min(1).max(100),
  city: z.string().trim().min(1),
  diet: DietSchema.default("veg"),
  allergens: z.array(AllergenSchema).default([]),
  budget: z.number().int().positive().nullable().optional(),
  lat: z.number().min(-90).max(90).nullable().optional(),
  lng: z.number().min(-180).max(180).nullable().optional(),
  default_address: z.string().max(250).nullable().optional(),
});

const LoginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

const EvalTokenSchema = z.object({
  city: z.string().trim().min(1),
  diet: DietSchema.default("veg"),
  allergens: z.array(AllergenSchema).default([]),
  budget: z.number().int().positive().nullable().optional(),
  lat: z.number().min(-90).max(90).nullable().optional(),
  lng: z.number().min(-180).max(180).nullable().optional(),
  name: z.string().trim().min(1).max(100).optional(),
  email: z.string().email().optional(),
  default_address: z.string().max(250).nullable().optional(),
});

const ProfilePatchSchema = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  city: z.string().trim().min(1).optional(),
  diet: DietSchema.optional(),
  allergens: z.array(AllergenSchema).optional(),
  budget: z.number().int().positive().nullable().optional(),
  lat: z.number().min(-90).max(90).nullable().optional(),
  lng: z.number().min(-180).max(180).nullable().optional(),
  default_address: z.string().max(250).nullable().optional(),
  memory: z
    .object({
      favorite_cuisines: z.array(CuisineSchema).optional(),
      preferred_spice_min: z.number().int().min(0).max(5).nullable().optional(),
      preferred_spice_max: z.number().int().min(0).max(5).nullable().optional(),
      notes: z.array(z.string().max(120)).optional(),
    })
    .optional(),
});

async function validateCityFromData(sql: DbSql, rawCity: string) {
  const cities = await getDistinctCities(sql);
  const match = cities.find((c) => c.toLowerCase() === rawCity.trim().toLowerCase());
  return { match: match as City | undefined, allowed: cities };
}

export function createAuthRouter(sql: DbSql): Router {
  const router = Router();

  router.post("/api/auth/register", async (req, res) => {
    const parsed = RegisterSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ ok: false, error: { code: "VALIDATION_ERROR", message: parsed.error.issues[0]?.message ?? "Invalid input" } });
      return;
    }
    const { match, allowed } = await validateCityFromData(sql, parsed.data.city);
    if (!match) {
      res.status(400).json({ ok: false, error: { code: "INVALID_CITY", message: `Unsupported city "${parsed.data.city}". Allowed: ${allowed.join(", ")}.`, details: { allowed_cities: allowed } } });
      return;
    }
    if (await findUserByEmail(sql, parsed.data.email)) {
      res.status(409).json({ ok: false, error: { code: "VALIDATION_ERROR", message: "Email is already registered." } });
      return;
    }
    const user = await createUser(sql, {
      ...parsed.data,
      city: match,
      password_hash: hashPassword(parsed.data.password),
    });
    const token = signJwt({ sub: user.id, email: user.email, name: user.name }, config.jwtSecret);
    res.status(201).json({ ok: true, token, user });
  });

  router.post("/api/auth/login", async (req, res) => {
    const parsed = LoginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ ok: false, error: { code: "VALIDATION_ERROR", message: "Valid email and password are required." } });
      return;
    }
    const found = await findUserByEmail(sql, parsed.data.email);
    if (!found || !verifyPassword(parsed.data.password, found.password_hash)) {
      res.status(401).json({ ok: false, error: { code: "UNAUTHORIZED", message: "Invalid email or password." } });
      return;
    }
    const user = stripPassword(found);
    const token = signJwt({ sub: user.id, email: user.email, name: user.name }, config.jwtSecret);
    res.json({ ok: true, token, user });
  });

  router.post("/api/eval/token", async (req, res) => {
    if (process.env.REQUIRE_EVAL_SECRET === "true" && req.headers["x-eval-secret"] !== config.evalApiSecret) {
      res.status(401).json({ ok: false, error: { code: "UNAUTHORIZED", message: "Missing or invalid x-eval-secret header." } });
      return;
    }
    const parsed = EvalTokenSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ ok: false, error: { code: "VALIDATION_ERROR", message: parsed.error.issues[0]?.message ?? "Invalid eval profile" } });
      return;
    }
    const { match, allowed } = await validateCityFromData(sql, parsed.data.city);
    if (!match) {
      res.status(400).json({ ok: false, error: { code: "INVALID_CITY", message: `City "${parsed.data.city}" is not present in the dataset. Available cities: ${allowed.join(", ")}.`, details: { allowed_cities: allowed } } });
      return;
    }
    const nonce = crypto.randomBytes(6).toString("hex");
    const user = await createUser(sql, {
      id: `eval_${nonce}`,
      email: parsed.data.email ?? `eval_${nonce}@eval.twiggy.local`,
      password_hash: hashPassword(crypto.randomBytes(16).toString("hex")),
      name: parsed.data.name ?? `Eval User ${nonce}`,
      city: match,
      diet: parsed.data.diet,
      allergens: parsed.data.allergens,
      budget: parsed.data.budget ?? null,
      lat: parsed.data.lat ?? null,
      lng: parsed.data.lng ?? null,
      default_address: parsed.data.default_address ?? `${match} Central`,
    });
    const token = signJwt({ sub: user.id, email: user.email, name: user.name, is_eval: true }, config.jwtSecret);
    res.status(201).json({ ok: true, token, user });
  });

  router.get("/api/profile", requireAuth, async (req, res) => {
    const user = await findUserById(sql, req.auth!.userId);
    if (!user) {
      res.status(404).json({ ok: false, error: { code: "UNAUTHORIZED", message: "User not found." } });
      return;
    }
    const memory = await getUserMemory(sql, user.id);
    res.json({ ok: true, user, memory });
  });

  router.patch("/api/profile", requireAuth, async (req, res) => {
    const parsed = ProfilePatchSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ ok: false, error: { code: "VALIDATION_ERROR", message: parsed.error.issues[0]?.message ?? "Invalid patch" } });
      return;
    }
    let validatedCity: City | undefined;
    if (parsed.data.city) {
      const { match, allowed } = await validateCityFromData(sql, parsed.data.city);
      if (!match) {
        res.status(400).json({ ok: false, error: { code: "INVALID_CITY", message: `Unsupported city "${parsed.data.city}". Allowed: ${allowed.join(", ")}.`, details: { allowed_cities: allowed } } });
        return;
      }
      validatedCity = match;
    }
    const { memory: memoryPatch, city: _rawCity, ...profilePatch } = parsed.data;
    const user = await updateUserProfile(sql, req.auth!.userId, { ...profilePatch, ...(validatedCity ? { city: validatedCity } : {}) });
    if (!user) {
      res.status(404).json({ ok: false, error: { code: "UNAUTHORIZED", message: "User not found." } });
      return;
    }
    const memory = memoryPatch ? await upsertUserMemory(sql, user.id, memoryPatch) : await getUserMemory(sql, user.id);
    res.json({ ok: true, user, memory });
  });

  return router;
}
