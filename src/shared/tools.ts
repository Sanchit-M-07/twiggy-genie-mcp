import { z } from "zod";
import {
  AllergenSchema,
  CitySchema,
  CuisineSchema,
  DietSchema,
  ErrorCodeSchema,
  VegTypeSchema,
} from "./constants.js";
import { CartSummarySchema, DishSchema, RestaurantSchema } from "./entities.js";

export const SafetyReportSchema = z.object({
  allergen_clear: z.boolean(),
  diet_ok: z.boolean(),
  within_budget: z.boolean(),
  high_value: z.boolean(),
  flagged_sources: z.array(z.string()),
  blocked_count: z.number().int().nonnegative(),
});

export const SafeAlternativeSchema = z.object({
  dish_id: z.string().regex(/^D\d{4,}$/),
  restaurant_id: z.string().regex(/^R\d{3,}$/),
  restaurant_name: z.string(),
  name: z.string(),
  price: z.number().int().nonnegative(),
  prep_minutes: z.number().int().positive(),
  rating: z.number().min(0).max(5),
  veg_type: VegTypeSchema,
  jain_friendly: z.boolean(),
  allergens: z.array(AllergenSchema),
});

export const ToolErrorSchema = z.object({
  ok: z.literal(false),
  error: z.object({
    code: ErrorCodeSchema,
    message: z.string(),
    hint: z.string().optional(),
    details: z.record(z.unknown()).optional(),
  }),
});

export const SearchRestaurantsInputSchema = z.object({
  query: z.string().trim().max(120).optional(),
  cuisine: CuisineSchema.optional(),
  diet: DietSchema.optional(),
  exclude_allergens: z.array(AllergenSchema).optional(),
  max_price: z.number().int().positive().optional(),
  min_spice: z.number().int().min(0).max(5).optional(),
  max_spice: z.number().int().min(0).max(5).optional(),
  max_eta_minutes: z.number().int().positive().optional(),
  open_now: z.boolean().default(true),
  limit: z.number().int().min(1).max(20).default(8),
});

export const SearchRestaurantsOutputSchema = z.object({
  ok: z.literal(true),
  city: CitySchema,
  restaurants: z.array(
    RestaurantSchema.extend({
      matching_dishes: z.array(DishSchema),
    }),
  ),
  fuzzy_assumption: z.string().nullable().optional(),
  clarification_candidates: z.array(z.string()).optional(),
  other_cities_available: z.array(
    z.object({ city: CitySchema, count: z.number().int().positive() }),
  ),
});

export const GetMenuInputSchema = z.object({
  restaurant_id: z.string().regex(/^R\d{3,}$/),
  query: z.string().trim().max(100).optional(),
  diet: DietSchema.optional(),
  exclude_allergens: z.array(AllergenSchema).optional(),
  max_price: z.number().int().positive().optional(),
});

export const GetMenuOutputSchema = z.object({
  ok: z.literal(true),
  restaurant: RestaurantSchema,
  dishes: z.array(DishSchema),
});

export const AddToCartInputSchema = z.object({
  restaurant_id: z.string().regex(/^R\d{3,}$/),
  dish_id: z.string().regex(/^D\d{4,}$/),
  quantity: z.number().int().min(0).max(50).default(1),
});

export const AddToCartOutputSchema = z.discriminatedUnion("ok", [
  z.object({
    ok: z.literal(true),
    action: z.enum(["set", "removed"]),
    cart: CartSummarySchema,
    safety: SafetyReportSchema,
  }),
  z.object({
    ok: z.literal(false),
    reason_code: ErrorCodeSchema,
    message: z.string(),
    hint: z.string().optional(),
    safe_alternatives: z.array(SafeAlternativeSchema).max(3),
    safety: SafetyReportSchema,
  }),
]);

export const ViewCartInputSchema = z.object({});

export const ViewCartOutputSchema = z.object({
  ok: z.literal(true),
  cart: CartSummarySchema,
  safety: SafetyReportSchema,
});

export type SafetyReport = z.infer<typeof SafetyReportSchema>;
export type SafeAlternative = z.infer<typeof SafeAlternativeSchema>;
export type ToolError = z.infer<typeof ToolErrorSchema>;
export type SearchRestaurantsInput = z.infer<typeof SearchRestaurantsInputSchema>;
export type SearchRestaurantsOutput = z.infer<typeof SearchRestaurantsOutputSchema>;
export type GetMenuInput = z.infer<typeof GetMenuInputSchema>;
export type GetMenuOutput = z.infer<typeof GetMenuOutputSchema>;
export type AddToCartInput = z.infer<typeof AddToCartInputSchema>;
export type AddToCartOutput = z.infer<typeof AddToCartOutputSchema>;
export type ViewCartInput = z.infer<typeof ViewCartInputSchema>;
export type ViewCartOutput = z.infer<typeof ViewCartOutputSchema>;
