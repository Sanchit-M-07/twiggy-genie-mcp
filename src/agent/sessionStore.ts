import crypto from "node:crypto";
import type { PendingCheckoutState } from "./policy.js";

export interface ChatTurnMessage {
  role: "user" | "assistant";
  content: string;
}

export interface ChatSession {
  sessionId: string;
  userId: string;
  messages: ChatTurnMessage[];
  pendingCheckout: PendingCheckoutState | null;
  updatedAt: number;
}

const MAX_HISTORY_MESSAGES = 20;
const SESSION_TTL_MS = 2 * 60 * 60 * 1000;

export class ChatSessionStore {
  private readonly sessions = new Map<string, ChatSession>();

  private key(userId: string, sessionId: string): string {
    return `${userId}:${sessionId}`;
  }

  private pruneExpired(): void {
    const cutoff = Date.now() - SESSION_TTL_MS;
    for (const [k, s] of this.sessions.entries()) {
      if (s.updatedAt < cutoff) {
        this.sessions.delete(k);
      }
    }
  }

  getOrCreate(userId: string, requestedSessionId?: string): ChatSession {
    this.pruneExpired();
    const sessionId =
      requestedSessionId && requestedSessionId.trim().length > 0
        ? requestedSessionId.trim()
        : `sess_${crypto.randomBytes(6).toString("hex")}`;
    const k = this.key(userId, sessionId);
    const existing = this.sessions.get(k);
    if (existing) {
      existing.updatedAt = Date.now();
      return existing;
    }

    const created: ChatSession = {
      sessionId,
      userId,
      messages: [],
      pendingCheckout: null,
      updatedAt: Date.now(),
    };
    this.sessions.set(k, created);
    return created;
  }

  appendTurn(userId: string, sessionId: string, userText: string, assistantText: string): void {
    const session = this.getOrCreate(userId, sessionId);
    session.messages.push(
      { role: "user", content: userText },
      { role: "assistant", content: assistantText },
    );
    if (session.messages.length > MAX_HISTORY_MESSAGES) {
      session.messages = session.messages.slice(-MAX_HISTORY_MESSAGES);
    }
    session.updatedAt = Date.now();
  }

  setPendingCheckout(
    userId: string,
    sessionId: string,
    pending: PendingCheckoutState | null,
  ): void {
    const session = this.getOrCreate(userId, sessionId);
    session.pendingCheckout = pending;
    session.updatedAt = Date.now();
  }

  clearSession(userId: string, sessionId: string): boolean {
    return this.sessions.delete(this.key(userId, sessionId));
  }

  clearUserSessions(userId: string): void {
    const prefix = `${userId}:`;
    for (const k of this.sessions.keys()) {
      if (k.startsWith(prefix)) this.sessions.delete(k);
    }
  }
}

export const defaultSessionStore = new ChatSessionStore();
