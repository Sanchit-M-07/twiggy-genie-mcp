import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { runAgentTurn, type ChatStreamEvent } from "../agent/orchestrator.js";
import {
  createLlmProviderFromEnv,
  toFriendlyAgentError,
  type LlmProvider,
} from "../agent/provider.js";
import { ChatSessionStore, defaultSessionStore } from "../agent/sessionStore.js";
import { requireAuth } from "../auth/middleware.js";
import type { DbSql } from "../db/client.js";
import { listAuditLogsForUser } from "../db/queries/audit.js";
import { findUserById } from "../db/queries/users.js";

const ChatRequestSchema = z.object({
  message: z.string().trim().min(1).max(2000),
  session_id: z.string().trim().min(1).max(120).optional(),
  stream: z.boolean().optional(),
});

export interface ChatRouterOptions {
  llmProvider?: LlmProvider;
  sessionStore?: ChatSessionStore;
}

export function createChatRouter(sql: DbSql, options: ChatRouterOptions = {}): Router {
  const router = Router();
  const store = options.sessionStore ?? defaultSessionStore;
  const resolveProvider = () => options.llmProvider ?? createLlmProviderFromEnv();

  async function handleChat(req: Request, res: Response, forceStream: boolean): Promise<void> {
    const parsed = ChatRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        ok: false,
        error: {
          code: "VALIDATION_ERROR",
          message: parsed.error.issues[0]?.message ?? "message is required.",
        },
      });
      return;
    }

    const user = await findUserById(sql, req.auth!.userId);
    if (!user) {
      res.status(401).json({
        ok: false,
        error: { code: "UNAUTHORIZED", message: "Authenticated user not found." },
      });
      return;
    }

    const wantStream =
      forceStream ||
      parsed.data.stream === true ||
      Boolean(req.headers.accept?.includes("text/event-stream"));

    if (wantStream) {
      res.setHeader("Content-Type", "text/event-stream");
      res.setHeader("Cache-Control", "no-cache");
      res.setHeader("Connection", "keep-alive");
      res.flushHeaders?.();

      const writeEvent = (evt: ChatStreamEvent) => {
        res.write(`event: ${evt.type}\ndata: ${JSON.stringify(evt)}\n\n`);
      };

      try {
        await runAgentTurn({
          sql,
          user,
          message: parsed.data.message,
          sessionId: parsed.data.session_id,
          provider: resolveProvider(),
          sessionStore: store,
          onEvent: writeEvent,
        });
      } catch (err) {
        const friendly = toFriendlyAgentError(err);
        console.error("[chat/stream]", err);
        writeEvent({ type: "error", code: friendly.code, message: friendly.message });
      } finally {
        res.end();
      }
      return;
    }

    try {
      const result = await runAgentTurn({
        sql,
        user,
        message: parsed.data.message,
        sessionId: parsed.data.session_id,
        provider: resolveProvider(),
        sessionStore: store,
      });
      res.json({ ok: true, ...result });
    } catch (err) {
      const friendly = toFriendlyAgentError(err);
      console.error("[chat]", err);
      res.status(friendly.httpStatus).json({
        ok: false,
        error: { code: friendly.code, message: friendly.message },
      });
    }
  }

  router.post("/api/chat", requireAuth, (req, res) => {
    void handleChat(req, res, false);
  });

  router.post("/api/chat/stream", requireAuth, (req, res) => {
    void handleChat(req, res, true);
  });

  router.delete("/api/chat/session/:sessionId", requireAuth, (req, res) => {
    const cleared = store.clearSession(req.auth!.userId, req.params.sessionId);
    res.json({ ok: true, cleared });
  });

  router.get("/api/audit", requireAuth, async (req, res) => {
    const limit = req.query.limit ? Math.min(100, Math.max(1, Number(req.query.limit))) : 50;
    const logs = await listAuditLogsForUser(sql, req.auth!.userId, limit);
    res.json({ ok: true, logs });
  });

  return router;
}
