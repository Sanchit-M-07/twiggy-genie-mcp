import crypto from "node:crypto";

export interface LlmToolDeclaration {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface LlmToolCall {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
}

export type LlmMessage =
  | { role: "system"; content: string }
  | { role: "user"; content: string }
  | { role: "assistant"; content: string; tool_calls?: LlmToolCall[] }
  | { role: "tool"; tool_call_id: string; name: string; content: string };

export interface LlmCompleteParams {
  messages: LlmMessage[];
  tools: readonly LlmToolDeclaration[];
  temperature?: number;
}

export interface LlmCompletionResult {
  content: string;
  tool_calls: LlmToolCall[];
  model: string;
  provider: string;
}

export interface LlmProvider {
  readonly name: string;
  readonly model: string;
  complete(params: LlmCompleteParams): Promise<LlmCompletionResult>;
}

export type SupportedProviderName = "gemini" | "groq" | "openrouter";

export interface ProviderSpec {
  provider: SupportedProviderName;
  model: string;
}

const DEFAULT_MODELS: Record<SupportedProviderName, string> = {
  gemini: "gemini-3.5-flash-lite",
  groq: "openai/gpt-oss-120b",
  openrouter: "google/gemini-2.5-flash-lite",
};

const DEFAULT_RATE_LIMIT_WAIT_MS = 2_000;
const MAX_RETRY_WAIT_MS = 20_000;

export class LlmProviderError extends Error {
  readonly status: number;
  readonly provider: string;
  readonly model: string;
  readonly isRateLimit: boolean;
  readonly retryAfterMs: number | null;
  readonly rawMessage: string;
  readonly friendlyMessage: string;

  constructor(params: {
    status: number;
    provider: string;
    model: string;
    rawMessage: string;
    retryAfterMs?: number | null;
    friendlyMessage?: string;
  }) {
    const isRateLimit = params.status === 429;
    const friendly =
      params.friendlyMessage ??
      (isRateLimit
        ? "Genie is temporarily busy due to AI rate limits. Please try again in a few seconds."
        : "Genie couldn't reach the AI service right now. Please try again in a moment.");
    super(friendly);
    this.name = "LlmProviderError";
    this.status = params.status;
    this.provider = params.provider;
    this.model = params.model;
    this.isRateLimit = isRateLimit;
    this.retryAfterMs = params.retryAfterMs ?? null;
    this.rawMessage = params.rawMessage;
    this.friendlyMessage = friendly;
  }
}

export function parseRetryAfterMs(
  errorText: string,
  retryAfterHeader?: string | null,
): number | null {
  if (retryAfterHeader) {
    const trimmed = retryAfterHeader.trim();
    const secs = Number(trimmed);
    if (Number.isFinite(secs) && secs >= 0) return Math.round(secs * 1000);
    const dateMs = Date.parse(trimmed);
    if (Number.isFinite(dateMs)) return Math.max(0, dateMs - Date.now());
  }
  const phraseMatch = errorText.match(
    /(?:try|retry)(?:\s+again)?\s+in\s+(?:(\d+)\s*m(?![s]))?\s*(\d+(?:\.\d+)?)\s*(ms|s)\b/i,
  );
  if (phraseMatch) {
    const mins = phraseMatch[1] ? Number(phraseMatch[1]) : 0;
    const val = Number(phraseMatch[2]);
    const baseMs = phraseMatch[3].toLowerCase() === "ms" ? val : val * 1000;
    return Math.round(mins * 60_000 + baseMs);
  }
  const delayMatch = errorText.match(/"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"/i);
  if (delayMatch) return Math.round(Number(delayMatch[1]) * 1000);
  return null;
}

export function toFriendlyAgentError(err: unknown): {
  code: string;
  message: string;
  httpStatus: number;
} {
  if (err instanceof LlmProviderError) {
    return {
      code: err.isRateLimit ? "RATE_LIMITED" : "LLM_UNAVAILABLE",
      message: err.friendlyMessage,
      httpStatus: err.isRateLimit ? 429 : 502,
    };
  }
  return {
    code: "AGENT_ERROR",
    message: "Genie ran into a temporary issue. Please try again in a moment.",
    httpStatus: 502,
  };
}

function stripAdditionalProperties(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(stripAdditionalProperties);
  if (typeof schema !== "object" || schema === null) return schema;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(schema as Record<string, unknown>)) {
    if (k === "additionalProperties") continue;
    out[k] = stripAdditionalProperties(v);
  }
  return out;
}

function parseJsonObjectSafe(raw: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return { result: parsed };
  } catch {
    return { result: raw };
  }
}

function createGeminiProvider(apiKey: string, model: string): LlmProvider {
  return {
    name: "gemini",
    model,
    async complete(params: LlmCompleteParams): Promise<LlmCompletionResult> {
      const systemParts: string[] = [];
      const contents: Array<{ role: "user" | "model"; parts: unknown[] }> = [];

      for (const msg of params.messages) {
        if (msg.role === "system") {
          systemParts.push(msg.content);
        } else if (msg.role === "user") {
          contents.push({ role: "user", parts: [{ text: msg.content }] });
        } else if (msg.role === "assistant") {
          const parts: unknown[] = [];
          if (msg.content) parts.push({ text: msg.content });
          for (const tc of msg.tool_calls ?? []) {
            parts.push({ functionCall: { name: tc.name, args: tc.arguments } });
          }
          if (parts.length > 0) contents.push({ role: "model", parts });
        } else if (msg.role === "tool") {
          const fnPart = {
            functionResponse: { name: msg.name, response: parseJsonObjectSafe(msg.content) },
          };
          const prev = contents[contents.length - 1];
          const prevHasFnResp =
            prev?.role === "user" &&
            prev.parts.every((p) => typeof p === "object" && p !== null && "functionResponse" in p);
          if (prevHasFnResp) prev.parts.push(fnPart);
          else contents.push({ role: "user", parts: [fnPart] });
        }
      }

      const body: Record<string, unknown> = {
        contents,
        generationConfig: { temperature: params.temperature ?? 0.2 },
      };
      if (systemParts.length > 0) {
        body.systemInstruction = { parts: [{ text: systemParts.join("\n\n") }] };
      }
      if (params.tools.length > 0) {
        body.tools = [
          {
            functionDeclarations: params.tools.map((t) => ({
              name: t.name,
              description: t.description,
              parameters: stripAdditionalProperties(t.parameters),
            })),
          },
        ];
      }

      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
        model,
      )}:generateContent?key=${encodeURIComponent(apiKey)}`;
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });

      if (!res.ok) {
        const raw = await res.text();
        throw new LlmProviderError({
          status: res.status,
          provider: "gemini",
          model,
          rawMessage: raw,
          retryAfterMs: parseRetryAfterMs(raw, res.headers.get("retry-after")),
        });
      }

      const json = (await res.json()) as {
        candidates?: Array<{
          content?: {
            parts?: Array<{
              text?: string;
              functionCall?: { name: string; args?: Record<string, unknown> };
            }>;
          };
        }>;
      };
      const parts = json.candidates?.[0]?.content?.parts ?? [];
      const textChunks: string[] = [];
      const toolCalls: LlmToolCall[] = [];
      for (const part of parts) {
        if (typeof part.text === "string") textChunks.push(part.text);
        if (part.functionCall?.name) {
          toolCalls.push({
            id: `gem_${crypto.randomBytes(4).toString("hex")}`,
            name: part.functionCall.name,
            arguments: part.functionCall.args ?? {},
          });
        }
      }
      return { content: textChunks.join("").trim(), tool_calls: toolCalls, model, provider: "gemini" };
    },
  };
}

function createOpenAiCompatibleProvider(
  provider: "groq" | "openrouter",
  baseUrl: string,
  apiKey: string,
  model: string,
): LlmProvider {
  return {
    name: provider,
    model,
    async complete(params: LlmCompleteParams): Promise<LlmCompletionResult> {
      const messages = params.messages.map((m) => {
        if (m.role === "assistant" && m.tool_calls && m.tool_calls.length > 0) {
          return {
            role: "assistant",
            content: m.content || null,
            tool_calls: m.tool_calls.map((tc) => ({
              id: tc.id,
              type: "function",
              function: { name: tc.name, arguments: JSON.stringify(tc.arguments) },
            })),
          };
        }
        if (m.role === "tool") {
          return { role: "tool", tool_call_id: m.tool_call_id, name: m.name, content: m.content };
        }
        return { role: m.role, content: m.content };
      });

      const body: Record<string, unknown> = {
        model,
        messages,
        temperature: params.temperature ?? 0.2,
      };
      if (params.tools.length > 0) {
        body.tools = params.tools.map((t) => ({
          type: "function",
          function: { name: t.name, description: t.description, parameters: t.parameters },
        }));
        body.tool_choice = "auto";
      }

      const headers: Record<string, string> = {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      };
      if (provider === "openrouter") {
        headers["HTTP-Referer"] = "https://twiggy-genie-mcp.local";
        headers["X-Title"] = "Twiggy Genie";
      }

      const res = await fetch(baseUrl, { method: "POST", headers, body: JSON.stringify(body) });
      if (!res.ok) {
        const raw = await res.text();
        throw new LlmProviderError({
          status: res.status,
          provider,
          model,
          rawMessage: raw,
          retryAfterMs: parseRetryAfterMs(raw, res.headers.get("retry-after")),
        });
      }

      const json = (await res.json()) as {
        choices?: Array<{
          message?: {
            content?: string | null;
            tool_calls?: Array<{ id?: string; function?: { name?: string; arguments?: string } }>;
          };
        }>;
      };
      const msg = json.choices?.[0]?.message;
      const toolCalls: LlmToolCall[] = [];
      for (const tc of msg?.tool_calls ?? []) {
        if (!tc.function?.name) continue;
        toolCalls.push({
          id: tc.id || `tc_${crypto.randomBytes(4).toString("hex")}`,
          name: tc.function.name,
          arguments: parseJsonObjectSafe(tc.function.arguments || "{}"),
        });
      }
      return { content: (msg?.content ?? "").trim(), tool_calls: toolCalls, model, provider };
    },
  };
}

export interface FallbackProviderOptions {
  sleep?: (ms: number) => Promise<void>;
  maxRetryWaitMs?: number;
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export function createFallbackLlmProvider(
  providers: LlmProvider[],
  options: FallbackProviderOptions = {},
): LlmProvider {
  if (providers.length === 0) {
    throw new LlmProviderError({
      status: 503,
      provider: "none",
      model: "none",
      rawMessage: "No LLM providers configured.",
      friendlyMessage: "No AI provider API key is configured on the server.",
    });
  }
  const sleep = options.sleep ?? defaultSleep;
  const maxRetryWaitMs = options.maxRetryWaitMs ?? MAX_RETRY_WAIT_MS;
  const primary = providers[0];

  return {
    name: primary.name,
    model: primary.model,
    async complete(params: LlmCompleteParams): Promise<LlmCompletionResult> {
      let lastError: LlmProviderError | null = null;
      for (const provider of providers) {
        try {
          return await provider.complete(params);
        } catch (err) {
          const pErr =
            err instanceof LlmProviderError
              ? err
              : new LlmProviderError({
                  status: 502,
                  provider: provider.name,
                  model: provider.model,
                  rawMessage: err instanceof Error ? err.message : String(err),
                });
          if (pErr.isRateLimit) {
            const waitMs = Math.min(
              maxRetryWaitMs,
              Math.max(250, pErr.retryAfterMs ?? DEFAULT_RATE_LIMIT_WAIT_MS),
            );
            await sleep(waitMs);
            try {
              return await provider.complete(params);
            } catch (retryErr) {
              lastError =
                retryErr instanceof LlmProviderError
                  ? retryErr
                  : new LlmProviderError({
                      status: 502,
                      provider: provider.name,
                      model: provider.model,
                      rawMessage: retryErr instanceof Error ? retryErr.message : String(retryErr),
                    });
              continue;
            }
          }
          lastError = pErr;
        }
      }
      throw (
        lastError ??
        new LlmProviderError({
          status: 502,
          provider: primary.name,
          model: primary.model,
          rawMessage: "All configured LLM providers failed.",
        })
      );
    },
  };
}

function isSupportedProvider(val: string): val is SupportedProviderName {
  return val === "gemini" || val === "groq" || val === "openrouter";
}

function defaultModelFor(provider: SupportedProviderName, env: NodeJS.ProcessEnv): string {
  if (provider === "gemini") return env.GEMINI_MODEL?.trim() || DEFAULT_MODELS.gemini;
  if (provider === "groq") return env.GROQ_MODEL?.trim() || DEFAULT_MODELS.groq;
  return env.OPENROUTER_MODEL?.trim() || DEFAULT_MODELS.openrouter;
}

export function parseFallbackSpecs(
  raw: string | undefined,
  env: NodeJS.ProcessEnv = process.env,
): ProviderSpec[] {
  const source = raw !== undefined ? raw : "groq";
  const specs: ProviderSpec[] = [];
  for (const token of source.split(",")) {
    const clean = token.trim();
    if (!clean) continue;
    const colonIdx = clean.indexOf(":");
    const provPart = (colonIdx === -1 ? clean : clean.slice(0, colonIdx)).trim().toLowerCase();
    const modelPart = colonIdx === -1 ? "" : clean.slice(colonIdx + 1).trim();
    if (!isSupportedProvider(provPart)) continue;
    specs.push({ provider: provPart, model: modelPart || defaultModelFor(provPart, env) });
  }
  return specs;
}

function instantiateProvider(spec: ProviderSpec, env: NodeJS.ProcessEnv): LlmProvider | null {
  if (spec.provider === "gemini") {
    const key = env.GEMINI_API_KEY?.trim();
    return key ? createGeminiProvider(key, spec.model) : null;
  }
  if (spec.provider === "groq") {
    const key = env.GROQ_API_KEY?.trim();
    return key
      ? createOpenAiCompatibleProvider(
          "groq",
          "https://api.groq.com/openai/v1/chat/completions",
          key,
          spec.model,
        )
      : null;
  }
  const key = env.OPENROUTER_API_KEY?.trim();
  return key
    ? createOpenAiCompatibleProvider(
        "openrouter",
        "https://openrouter.ai/api/v1/chat/completions",
        key,
        spec.model,
      )
    : null;
}

export function createLlmProviderFromEnv(
  env: NodeJS.ProcessEnv = process.env,
  options: FallbackProviderOptions = {},
): LlmProvider {
  const rawPrimary = (env.LLM_PROVIDER || "gemini").trim().toLowerCase();
  const primaryName: SupportedProviderName = isSupportedProvider(rawPrimary) ? rawPrimary : "gemini";
  const primaryModel = env.LLM_MODEL?.trim() || defaultModelFor(primaryName, env);
  const specs: ProviderSpec[] = [
    { provider: primaryName, model: primaryModel },
    ...parseFallbackSpecs(env.LLM_FALLBACKS, env),
  ];

  const seen = new Set<string>();
  const activeProviders: LlmProvider[] = [];
  for (const spec of specs) {
    const dedupKey = `${spec.provider}:${spec.model}`;
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);
    const instance = instantiateProvider(spec, env);
    if (instance) activeProviders.push(instance);
  }
  return createFallbackLlmProvider(activeProviders, options);
}
