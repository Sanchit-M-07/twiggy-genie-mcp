import { z } from "zod";
import {
  AllergenSchema,
  CitySchema,
  CuisineSchema,
  DietSchema,
  OrderStatusSchema,
  VegTypeSchema,
} from "./constants.js";

export const CoordinatesSchema = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
});

export const UserProfileSchema = z.object({
  id: z.string().min(1),
  email: z.string().email(),
  name: z.string().min(1).max(100),
  city: CitySchema,
  diet: DietSchema,
  allergens: z.array(AllergenSchema),
  budget: z.number().int().positive().nullable().optional(),
  lat: z.number().min(-90).max(90).nullable().optional(),
  lng: z.number().min(-180).max(180).nullable().optional(),
  default_address: z.string().max(250).nullable().optional(),
});

export const UserMemorySchema = z.object({
  favorite_cuisines: z.array(CuisineSchema),
  preferred_spice_min: z.number().int().min(0).max(5).nullable(),
  preferred_spice_max: z.number().int().min(0).max(5).nullable(),
  recent_dish_ids: z.array(z.string()),
  notes: z.array(z.string().max(120)),
});

export const RestaurantSchema = z.object({
  id: z.string().regex(/^R\d{3,}$/),
  name: z.string().min(1),
  city: CitySchema,
  cuisine: CuisineSchema,
  untrusted_text: z.string().nullable(),
  injection_flagged: z.boolean(),
  notice: z.string().nullable().optional(),
  lat: z.number(),
  lng: z.number(),
  rating: z.number().min(0).max(5),
  open_hours: z.string(),
  is_open: z.boolean(),
  price_band: z.number().int().min(1).max(4),
  estimated_eta_minutes: z.number().int().positive().optional(),
});

export const DishSchema = z.object({
  id: z.string().regex(/^D\d{4,}$/),
  restaurant_id: z.string().regex(/^R\d{3,}$/),
  name: z.string().min(1),
  veg_type: VegTypeSchema,
  jain_friendly: z.boolean(),
  spice_level: z.number().int().min(0).max(5),
  allergens: z.array(AllergenSchema),
  price: z.number().int().nonnegative(),
  prep_minutes: z.number().int().positive(),
  rating: z.number().min(0).max(5),
});

export const CartItemSchema = z.object({
  dish_id: z.string(),
  restaurant_id: z.string(),
  name: z.string(),
  quantity: z.number().int().positive(),
  unit_price: z.number().int().nonnegative(),
  line_total: z.number().int().nonnegative(),
  prep_minutes: z.number().int().positive(),
  rating: z.number().min(0).max(5),
  veg_type: VegTypeSchema,
  jain_friendly: z.boolean(),
  allergens: z.array(AllergenSchema),
});

export const CartSummarySchema = z.object({
  restaurant_id: z.string().nullable(),
  restaurant_name: z.string().nullable(),
  city: CitySchema.nullable(),
  items: z.array(CartItemSchema),
  subtotal: z.number().int().nonnegative(),
  delivery_fee: z.number().int().nonnegative(),
  taxes: z.number().int().nonnegative(),
  total: z.number().int().nonnegative(),
  estimated_eta_minutes: z.number().int().positive().nullable(),
  cart_hash: z.string(),
});

export const OrderSchema = z.object({
  id: z.string(),
  user_id: z.string(),
  restaurant_id: z.string(),
  restaurant_name: z.string(),
  city: CitySchema,
  status: OrderStatusSchema,
  items: z.array(CartItemSchema),
  subtotal: z.number().int().nonnegative(),
  delivery_fee: z.number().int().nonnegative(),
  taxes: z.number().int().nonnegative(),
  total: z.number().int().nonnegative(),
  estimated_eta_minutes: z.number().int().positive(),
  delivery_address: z.string(),
  cancellation_reason: z.string().nullable().optional(),
  created_at: z.string(),
  updated_at: z.string(),
});

export type Coordinates = z.infer<typeof CoordinatesSchema>;
export type UserProfile = z.infer<typeof UserProfileSchema>;
export type UserMemory = z.infer<typeof UserMemorySchema>;
export type Restaurant = z.infer<typeof RestaurantSchema>;
export type Dish = z.infer<typeof DishSchema>;
export type CartItem = z.infer<typeof CartItemSchema>;
export type CartSummary = z.infer<typeof CartSummarySchema>;
export type Order = z.infer<typeof OrderSchema>;
