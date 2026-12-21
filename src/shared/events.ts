import { z } from "zod";
import { McpToolNameSchema, OrderStatusSchema } from "./constants.js";
import { OrderSchema } from "./entities.js";
import { PreviewOrderOutputSchema } from "./orderTools.js";

export const ConfirmationTicketPayloadSchema = z.object({
  jti: z.string().min(8),
  user_id: z.string().min(1),
  restaurant_id: z.string().regex(/^R\d{3,}$/),
  cart_hash: z.string().min(16),
  total: z.number().int().nonnegative(),
  delivery_address: z.string().min(3),
  high_value: z.boolean(),
  high_value_acknowledged: z.boolean(),
  iat: z.number().int(),
  exp: z.number().int(),
});

export const McpTraceEventSchema = z.object({
  id: z.string(),
  tool: McpToolNameSchema,
  args: z.record(z.unknown()),
  ok: z.boolean(),
  error_code: z.string().nullable().optional(),
  duration_ms: z.number().nonnegative(),
  summary: z.string(),
  timestamp: z.string(),
});

export const TokenUsageSchema = z.object({
  provider: z.enum(["gemini", "groq", "openrouter"]),
  model: z.string(),
  input_tokens: z.number().int().nonnegative(),
  output_tokens: z.number().int().nonnegative(),
  estimated_cost_usd: z.number().nonnegative().nullable(),
  cost_verified: z.boolean(),
});

export const OrderTrackingSseEventSchema = z.object({
  type: z.literal("order_status"),
  order_id: z.string(),
  status: OrderStatusSchema,
  estimated_eta_minutes: z.number().int().nonnegative(),
  updated_at: z.string(),
});

export const ChatSseEventSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("token"), text: z.string() }),
  z.object({ type: z.literal("tool_trace"), trace: McpTraceEventSchema }),
  z.object({ type: z.literal("preview"), preview: PreviewOrderOutputSchema }),
  z.object({ type: z.literal("order"), order: OrderSchema }),
  z.object({
    type: z.literal("done"),
    reply: z.string(),
    session_id: z.string(),
    usage: TokenUsageSchema,
    latency_ms: z.number().nonnegative(),
    traces: z.array(McpTraceEventSchema),
  }),
  z.object({
    type: z.literal("error"),
    code: z.string(),
    message: z.string(),
  }),
]);

export type ConfirmationTicketPayload = z.infer<typeof ConfirmationTicketPayloadSchema>;
export type McpTraceEvent = z.infer<typeof McpTraceEventSchema>;
export type TokenUsage = z.infer<typeof TokenUsageSchema>;
export type OrderTrackingSseEvent = z.infer<typeof OrderTrackingSseEventSchema>;
export type ChatSseEvent = z.infer<typeof ChatSseEventSchema>;
