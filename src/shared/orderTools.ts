import { z } from "zod";
import { CartSummarySchema, OrderSchema } from "./entities.js";
import { SafetyReportSchema } from "./tools.js";

// high_value_acknowledged is omitted by design; only server-side confirmGate can set it.
export const PreviewOrderInputSchema = z.object({
  delivery_address: z.string().trim().min(3).max(250).optional(),
  budget: z.number().int().positive().optional(),
});

export const PreviewOrderOutputSchema = z.object({
  ok: z.literal(true),
  preview_id: z.string().min(8),
  cart: CartSummarySchema,
  delivery_address: z.string(),
  budget: z.number().int().positive().nullable(),
  requires_second_confirmation: z.boolean(),
  confirmation_ticket: z.string().min(20),
  expires_at: z.string(),
  safety: SafetyReportSchema,
});

export const PlaceOrderInputSchema = z.object({
  confirmation_ticket: z.string().min(20),
});

export const PlaceOrderOutputSchema = z.object({
  ok: z.literal(true),
  order: OrderSchema,
});

export const TrackOrderInputSchema = z.object({
  order_id: z.string().min(1).optional(),
});

export const TrackOrderOutputSchema = z.object({
  ok: z.literal(true),
  order: OrderSchema.nullable(),
  recent_orders: z.array(OrderSchema),
});

export const CancelOrderInputSchema = z.object({
  order_id: z.string().min(1),
  reason: z.string().trim().max(200).optional(),
});

export const CancelOrderOutputSchema = z.object({
  ok: z.literal(true),
  order: OrderSchema,
  cancelled: z.literal(true),
});

export type PreviewOrderInput = z.infer<typeof PreviewOrderInputSchema>;
export type PreviewOrderOutput = z.infer<typeof PreviewOrderOutputSchema>;
export type PlaceOrderInput = z.infer<typeof PlaceOrderInputSchema>;
export type PlaceOrderOutput = z.infer<typeof PlaceOrderOutputSchema>;
export type TrackOrderInput = z.infer<typeof TrackOrderInputSchema>;
export type TrackOrderOutput = z.infer<typeof TrackOrderOutputSchema>;
export type CancelOrderInput = z.infer<typeof CancelOrderInputSchema>;
export type CancelOrderOutput = z.infer<typeof CancelOrderOutputSchema>;
