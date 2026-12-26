import { addToCart, viewCart } from "../commerce/cartService.js";
import { getMenu, searchRestaurants } from "../commerce/catalogService.js";
import { cancelOrder, placeOrder, previewOrder, trackOrder } from "../commerce/orderService.js";
import type { DbSql } from "../db/client.js";
import { insertAuditLog } from "../db/queries/audit.js";
import {
  AddToCartInputSchema,
  CancelOrderInputSchema,
  GetMenuInputSchema,
  MCP_TOOL_NAMES,
  PlaceOrderInputSchema,
  PreviewOrderInputSchema,
  SearchRestaurantsInputSchema,
  TrackOrderInputSchema,
  type McpToolName,
  type UserProfile,
} from "../shared/index.js";

export interface AgentToolContext {
  sql: DbSql;
  user: UserProfile;
  allowPlaceOrder: boolean;
  authorizedTicket?: string;
}

export interface AgentToolExecutionResult {
  tool: string;
  ok: boolean;
  data: unknown;
  duration_ms: number;
}

const ALLOWED_TOOL_SET = new Set<string>(MCP_TOOL_NAMES);

export async function executeAgentTool(
  ctx: AgentToolContext,
  toolName: string,
  rawArgs: Record<string, unknown>,
): Promise<AgentToolExecutionResult> {
  const started = Date.now();

  if (!ALLOWED_TOOL_SET.has(toolName)) {
    return {
      tool: toolName,
      ok: false,
      duration_ms: Date.now() - started,
      data: {
        ok: false,
        error: { code: "VALIDATION_ERROR", message: `Unknown tool "${toolName}".` },
      },
    };
  }

  const name = toolName as McpToolName;

  // Trust Kernel code gate: LLM can NEVER call place_order unless code verified explicit user confirmation.
  if (name === "place_order" && !ctx.allowPlaceOrder) {
    const blocked = {
      ok: false,
      error: {
        code: "CONFIRMATION_REQUIRED",
        message:
          "Blocked by Trust Kernel: place_order requires explicit user confirmation after preview_order. Present the preview and ask the user to confirm.",
      },
    };
    await insertAuditLog(ctx.sql, {
      user_id: ctx.user.id,
      action: "agent_place_order_blocked",
      tool_name: "place_order",
      ok: false,
      error_code: "CONFIRMATION_REQUIRED",
    });
    return { tool: name, ok: false, data: blocked, duration_ms: Date.now() - started };
  }

  let data: { ok: boolean };
  try {
    switch (name) {
      case "search_restaurants":
        data = await searchRestaurants(ctx.sql, ctx.user, SearchRestaurantsInputSchema.parse(rawArgs));
        break;
      case "get_menu":
        data = await getMenu(ctx.sql, ctx.user, GetMenuInputSchema.parse(rawArgs));
        break;
      case "add_to_cart":
        data = await addToCart(ctx.sql, ctx.user, AddToCartInputSchema.parse(rawArgs));
        break;
      case "view_cart":
        data = await viewCart(ctx.sql, ctx.user);
        break;
      case "preview_order":
        data = await previewOrder(ctx.sql, ctx.user, PreviewOrderInputSchema.parse(rawArgs));
        break;
      case "place_order": {
        const parsed = PlaceOrderInputSchema.parse({
          confirmation_ticket: ctx.authorizedTicket ?? rawArgs.confirmation_ticket,
        });
        data = await placeOrder(ctx.sql, ctx.user, parsed);
        break;
      }
      case "track_order":
        data = await trackOrder(ctx.sql, ctx.user, TrackOrderInputSchema.parse(rawArgs));
        break;
      case "cancel_order":
        data = await cancelOrder(ctx.sql, ctx.user, CancelOrderInputSchema.parse(rawArgs));
        break;
    }
  } catch (err) {
    data = {
      ok: false,
      error: {
        code: "VALIDATION_ERROR",
        message: err instanceof Error ? err.message : "Invalid tool arguments",
      },
    } as unknown as { ok: boolean };
  }

  const errCode =
    !data.ok && "error" in data
      ? (data as { error: { code: string } }).error.code
      : !data.ok && "reason_code" in data
        ? (data as { reason_code: string }).reason_code
        : null;

  await insertAuditLog(ctx.sql, {
    user_id: ctx.user.id,
    action: "agent_tool_call",
    tool_name: name,
    ok: data.ok,
    error_code: errCode,
    metadata: { duration_ms: Date.now() - started },
  });

  return {
    tool: name,
    ok: data.ok,
    data,
    duration_ms: Date.now() - started,
  };
}
