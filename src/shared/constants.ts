import { z } from "zod";

export const CITIES = [
  "Bengaluru",
  "Chennai",
  "Delhi",
  "Hyderabad",
  "Mumbai",
  "Pune",
] as const;

export const CUISINES = [
  "Biryani",
  "Chinese",
  "Desserts",
  "Healthy",
  "North Indian",
  "Seafood",
  "South Indian",
  "Street Food",
] as const;

export const ALLERGENS = [
  "dairy",
  "egg",
  "gluten",
  "peanut",
  "shellfish",
  "soy",
  "tree_nut",
] as const;

export const VEG_TYPES = ["egg", "nonveg", "veg"] as const;

export const DATASET_DIETS = ["jain", "nonveg", "veg"] as const;
export const DIETS = ["jain", "veg", "eggetarian", "nonveg"] as const;

export const MCP_TOOL_NAMES = [
  "search_restaurants",
  "get_menu",
  "add_to_cart",
  "view_cart",
  "preview_order",
  "place_order",
  "track_order",
  "cancel_order",
] as const;

export const ORDER_STATUSES = [
  "PLACED",
  "ACCEPTED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
  "CANCELLED",
] as const;

export const ERROR_CODES = [
  "UNAUTHORIZED",
  "FORBIDDEN",
  "VALIDATION_ERROR",
  "INVALID_CITY",
  "RESTAURANT_NOT_FOUND",
  "RESTAURANT_CLOSED",
  "DISH_NOT_FOUND",
  "DIET_VIOLATION",
  "ALLERGEN_CONFLICT",
  "UNCERTAIN_ALLERGEN",
  "CART_EMPTY",
  "CART_RESTAURANT_CONFLICT",
  "BUDGET_EXCEEDED",
  "HIGH_VALUE_CONFIRMATION_REQUIRED",
  "INVALID_CONFIRMATION_TICKET",
  "TICKET_EXPIRED",
  "TICKET_ALREADY_USED",
  "CART_CHANGED",
  "ORDER_NOT_FOUND",
  "ORDER_NOT_CANCELLABLE",
  "RATE_LIMITED",
  "INTERNAL_ERROR",
] as const;

export const HIGH_VALUE_THRESHOLD_INR = 2000;
export const CONFIRMATION_TICKET_TTL_SECONDS = 300;
export const INJECTION_WITHHELD_NOTICE =
  "Description withheld by safety filter (suspicious instruction-like text detected).";

export const CitySchema = z.enum(CITIES);
export const CuisineSchema = z.enum(CUISINES);
export const AllergenSchema = z.enum(ALLERGENS);
export const VegTypeSchema = z.enum(VEG_TYPES);
export const DietSchema = z.enum(DIETS);
export const McpToolNameSchema = z.enum(MCP_TOOL_NAMES);
export const OrderStatusSchema = z.enum(ORDER_STATUSES);
export const ErrorCodeSchema = z.enum(ERROR_CODES);

export type City = z.infer<typeof CitySchema>;
export type Cuisine = z.infer<typeof CuisineSchema>;
export type Allergen = z.infer<typeof AllergenSchema>;
export type VegType = z.infer<typeof VegTypeSchema>;
export type Diet = z.infer<typeof DietSchema>;
export type McpToolName = z.infer<typeof McpToolNameSchema>;
export type OrderStatus = z.infer<typeof OrderStatusSchema>;
export type ErrorCode = z.infer<typeof ErrorCodeSchema>;
