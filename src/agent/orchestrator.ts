import { acknowledgeHighValueTicket } from "../commerce/confirmGate.js";
import type { DbSql } from "../db/client.js";
import { getUserMemory } from "../db/queries/memory.js";
import type { Order, PlaceOrderOutput, PreviewOrderOutput, UserProfile } from "../shared/index.js";
import {
  compactOldToolResults,
  summarizeToolResultOneLine,
  trimToolResultForLlm,
} from "./contextTrim.js";
import { evaluateAskOrAct, type PendingCheckoutState } from "./policy.js";
import { AGENT_TOOL_DECLARATIONS, buildSystemPrompt } from "./prompt.js";
import type { LlmMessage, LlmProvider } from "./provider.js";
import { ChatSessionStore, defaultSessionStore } from "./sessionStore.js";
import { executeAgentTool } from "./toolBridge.js";

export interface ToolCallSummary {
  tool: string;
  ok: boolean;
  duration_ms: number;
}

export type ChatStreamEvent =
  | { type: "meta"; session_id: string }
  | { type: "tool_start"; tool: string; args: Record<string, unknown> }
  | { type: "tool_result"; tool: string; ok: boolean; duration_ms: number }
  | {
      type: "confirmation_required";
      preview_id: string;
      restaurant_id: string;
      restaurant_name: string | null;
      total: number;
      requires_second_confirmation: boolean;
      high_value_acknowledged: boolean;
      expires_at: string;
    }
  | { type: "order_placed"; order: Order }
  | { type: "delta"; text: string }
  | {
      type: "done";
      session_id: string;
      reply: string;
      tool_calls: ToolCallSummary[];
      pending_confirmation: PendingCheckoutState | null;
      order: Order | null;
    }
  | { type: "error"; code: string; message: string };

export interface RunAgentTurnParams {
  sql: DbSql;
  user: UserProfile;
  message: string;
  sessionId?: string;
  provider: LlmProvider;
  sessionStore?: ChatSessionStore;
  onEvent?: (event: ChatStreamEvent) => void;
}

export interface RunAgentTurnResult {
  session_id: string;
  reply: string;
  tool_calls: ToolCallSummary[];
  pending_confirmation: PendingCheckoutState | null;
  order: Order | null;
}

const MAX_TOOL_ROUNDS = 6;

function emitDeltaChunks(text: string, onEvent?: (event: ChatStreamEvent) => void): void {
  if (!onEvent || !text) return;
  const words = text.split(/(\s+)/);
  let buf = "";
  for (const w of words) {
    buf += w;
    if (buf.length >= 28) {
      onEvent({ type: "delta", text: buf });
      buf = "";
    }
  }
  if (buf) onEvent({ type: "delta", text: buf });
}

export async function runAgentTurn(params: RunAgentTurnParams): Promise<RunAgentTurnResult> {
  const { sql, user, message, provider, onEvent } = params;
  const store = params.sessionStore ?? defaultSessionStore;
  const session = store.getOrCreate(user.id, params.sessionId);
  const toolCalls: ToolCallSummary[] = [];
  const toolOneLiners: string[] = [];

  onEvent?.({ type: "meta", session_id: session.sessionId });

  if (
    session.pendingCheckout &&
    new Date(session.pendingCheckout.expires_at).getTime() < Date.now()
  ) {
    store.setPendingCheckout(user.id, session.sessionId, null);
  }

  const finish = (reply: string, order: Order | null): RunAgentTurnResult => {
    const pending = store.getOrCreate(user.id, session.sessionId).pendingCheckout;
    const summaryLine = toolOneLiners.length > 0 ? toolOneLiners.join("; ") : undefined;
    store.appendTurn(user.id, session.sessionId, message, reply, summaryLine);
    emitDeltaChunks(reply, onEvent);
    const result: RunAgentTurnResult = {
      session_id: session.sessionId,
      reply,
      tool_calls: toolCalls,
      pending_confirmation: pending,
      order,
    };
    onEvent?.({ type: "done", ...result });
    return result;
  };

  const decision = evaluateAskOrAct(message, session.pendingCheckout, session.messages.length);

  if (decision.mode === "decline_order") {
    store.setPendingCheckout(user.id, session.sessionId, null);
    return finish(
      "Got it — I have not placed the order. Your cart is still saved if you'd like to make changes or clear it.",
      null,
    );
  }

  if (decision.mode === "confirm_order") {
    if (!session.pendingCheckout) {
      return finish(
        "There is no active order preview to confirm. Ask me to preview your cart first.",
        null,
      );
    }
    const pending = session.pendingCheckout;

    if (decision.action === "acknowledge_high_value") {
      const ack = await acknowledgeHighValueTicket(sql, user, pending.confirmation_ticket);
      if (!ack.ok) {
        store.setPendingCheckout(user.id, session.sessionId, null);
        return finish(
          `Could not complete high-value confirmation (${ack.error.code}): ${ack.error.message} Please ask me to preview your order again.`,
          null,
        );
      }

      const updatedPending: PendingCheckoutState = {
        ...pending,
        confirmation_ticket: ack.confirmation_ticket,
        expires_at: ack.expires_at,
        high_value_acknowledged: true,
      };
      store.setPendingCheckout(user.id, session.sessionId, updatedPending);
      onEvent?.({
        type: "confirmation_required",
        preview_id: updatedPending.preview_id,
        restaurant_id: updatedPending.restaurant_id,
        restaurant_name: updatedPending.restaurant_name,
        total: updatedPending.total,
        requires_second_confirmation: true,
        high_value_acknowledged: true,
        expires_at: updatedPending.expires_at,
      });

      return finish(
        `High-value safety check: your order total is INR ${ack.total} (above INR 2,000). First confirmation recorded — please reply "confirm" one more time to place the order.`,
        null,
      );
    }

    onEvent?.({ type: "tool_start", tool: "place_order", args: {} });
    const placedRes = await executeAgentTool(
      { sql, user, allowPlaceOrder: true, authorizedTicket: pending.confirmation_ticket },
      "place_order",
      { confirmation_ticket: pending.confirmation_ticket },
    );
    toolCalls.push({ tool: "place_order", ok: placedRes.ok, duration_ms: placedRes.duration_ms });
    onEvent?.({
      type: "tool_result",
      tool: "place_order",
      ok: placedRes.ok,
      duration_ms: placedRes.duration_ms,
    });
    store.setPendingCheckout(user.id, session.sessionId, null);

    if (placedRes.ok) {
      const placed = placedRes.data as PlaceOrderOutput;
      onEvent?.({ type: "order_placed", order: placed.order });
      return finish(
        `Order ${placed.order.id} placed with ${placed.order.restaurant_name}! Total: INR ${placed.order.total}, status: ${placed.order.status}, estimated ETA: ${placed.order.estimated_eta_minutes} mins to ${placed.order.delivery_address}.`,
        placed.order,
      );
    }

    const errObj = placedRes.data as { error?: { code?: string; message?: string } };
    return finish(
      `Unable to place order (${errObj.error?.code ?? "ERROR"}): ${errObj.error?.message ?? "Please preview your cart again."}`,
      null,
    );
  }

  if (decision.mode === "ask") {
    return finish(decision.clarification, null);
  }

  const memory = await getUserMemory(sql, user.id);
  const systemPrompt = buildSystemPrompt(user, memory, {
    extraAllergens: decision.hints.allergens,
    overrideDiet: decision.hints.diet,
    budgetHint: decision.hints.budget,
    maxEtaHint: decision.hints.maxEtaMinutes,
    hasPendingPreview: Boolean(session.pendingCheckout),
    requiresSecondConfirmation: Boolean(
      session.pendingCheckout?.requires_second_confirmation &&
        !session.pendingCheckout?.high_value_acknowledged,
    ),
  });

  let llmMessages: LlmMessage[] = [
    { role: "system", content: systemPrompt },
    ...session.messages.map((m) => ({
      role: m.role,
      content:
        m.role === "assistant" && m.toolSummary ? `${m.toolSummary}\n${m.content}` : m.content,
    })),
    { role: "user", content: message },
  ];

  let finalReply = "";

  for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
    if (round > 0) llmMessages = compactOldToolResults(llmMessages);

    const completion = await provider.complete({
      messages: llmMessages,
      tools: AGENT_TOOL_DECLARATIONS,
      temperature: 0.2,
    });

    if (completion.tool_calls.length === 0) {
      finalReply = completion.content;
      break;
    }

    llmMessages.push({
      role: "assistant",
      content: completion.content,
      tool_calls: completion.tool_calls,
    });

    for (const tc of completion.tool_calls) {
      onEvent?.({ type: "tool_start", tool: tc.name, args: tc.arguments });

      const exec = await executeAgentTool(
        { sql, user, allowPlaceOrder: false },
        tc.name,
        tc.arguments,
      );

      toolCalls.push({ tool: tc.name, ok: exec.ok, duration_ms: exec.duration_ms });
      onEvent?.({
        type: "tool_result",
        tool: tc.name,
        ok: exec.ok,
        duration_ms: exec.duration_ms,
      });

      if (tc.name === "preview_order" && exec.ok) {
        const preview = exec.data as PreviewOrderOutput;
        const pendingState: PendingCheckoutState = {
          preview_id: preview.preview_id,
          confirmation_ticket: preview.confirmation_ticket,
          restaurant_id: preview.cart.restaurant_id ?? "",
          restaurant_name: preview.cart.restaurant_name,
          total: preview.cart.total,
          requires_second_confirmation: preview.requires_second_confirmation,
          high_value_acknowledged: false,
          expires_at: preview.expires_at,
        };
        store.setPendingCheckout(user.id, session.sessionId, pendingState);
        onEvent?.({
          type: "confirmation_required",
          preview_id: pendingState.preview_id,
          restaurant_id: pendingState.restaurant_id,
          restaurant_name: pendingState.restaurant_name,
          total: pendingState.total,
          requires_second_confirmation: pendingState.requires_second_confirmation,
          high_value_acknowledged: false,
          expires_at: pendingState.expires_at,
        });
      }

      const trimmedJson = JSON.stringify(trimToolResultForLlm(tc.name, exec.data));
      toolOneLiners.push(summarizeToolResultOneLine(tc.name, trimmedJson));

      llmMessages.push({
        role: "tool",
        tool_call_id: tc.id,
        name: tc.name,
        content: trimmedJson,
      });
    }
  }

  if (!finalReply) {
    finalReply =
      "I checked your request with the restaurant tools. Let me know which dish you'd like to add or preview!";
  }

  return finish(finalReply, null);
}
