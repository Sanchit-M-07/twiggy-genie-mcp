export interface LlmToolDeclaration {
  name: string;
  description: string;
  parameters: {
    type: "object";
    properties: Record<string, unknown>;
    required?: string[];
  };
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

export interface LlmCompletionResult {
  content: string;
  tool_calls: LlmToolCall[];
  model: string;
  provider: string;
  usage?: { input_tokens?: number; output_tokens?: number };
}

export interface LlmProvider {
  readonly name: string;
  readonly model: string;
  complete(params: {
    messages: LlmMessage[];
    tools: readonly LlmToolDeclaration[];
    temperature?: number;
  }): Promise<LlmCompletionResult>;
}

interface ProviderConfig {
  provider: "gemini" | "groq" | "openrouter";
  model: string;
  apiKey: string;
  baseUrl?: string;
}

function readProviderConfig(): ProviderConfig {
  const rawProvider = (process.env.LLM_PROVIDER ?? "gemini").trim().toLowerCase();
  const provider: ProviderConfig["provider"] =
    rawProvider === "groq" || rawProvider === "openrouter" ? rawProvider : "gemini";

  if (provider === "gemini") {
    return {
      provider,
      model: (process.env.LLM_MODEL ?? "gemini-2.5-flash").trim(),
      apiKey: (process.env.GEMINI_API_KEY ?? "").trim(),
      baseUrl: "https://generativelanguage.googleapis.com/v1beta",
    };
  }
  if (provider === "groq") {
    return {
      provider,
      model: (process.env.LLM_MODEL ?? "llama-3.3-70b-versatile").trim(),
      apiKey: (process.env.GROQ_API_KEY ?? "").trim(),
      baseUrl: "https://api.groq.com/openai/v1",
    };
  }
  return {
    provider,
    model: (process.env.LLM_MODEL ?? "google/gemini-2.5-flash").trim(),
    apiKey: (process.env.OPENROUTER_API_KEY ?? "").trim(),
    baseUrl: "https://openrouter.ai/api/v1",
  };
}

function safeJsonParse(raw: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(raw);
    return typeof parsed === "object" && parsed !== null
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

class GeminiProvider implements LlmProvider {
  readonly name = "gemini";
  readonly model: string;
  private readonly apiKey: string;
  private readonly baseUrl: string;

  constructor(cfg: ProviderConfig) {
    this.model = cfg.model;
    this.apiKey = cfg.apiKey;
    this.baseUrl = cfg.baseUrl ?? "https://generativelanguage.googleapis.com/v1beta";
  }

  async complete(params: {
    messages: LlmMessage[];
    tools: readonly LlmToolDeclaration[];
    temperature?: number;
  }): Promise<LlmCompletionResult> {
    if (!this.apiKey) {
      throw new Error("GEMINI_API_KEY is not configured in .env.");
    }

    const systemParts = params.messages
      .filter((m): m is Extract<LlmMessage, { role: "system" }> => m.role === "system")
      .map((m) => ({ text: m.content }));

    const contents: Array<{ role: "user" | "model"; parts: Array<Record<string, unknown>> }> = [];

    for (const msg of params.messages) {
      if (msg.role === "system") continue;
      if (msg.role === "user") {
        contents.push({ role: "user", parts: [{ text: msg.content }] });
      } else if (msg.role === "assistant") {
        const parts: Array<Record<string, unknown>> = [];
        if (msg.content) parts.push({ text: msg.content });
        for (const tc of msg.tool_calls ?? []) {
          parts.push({ functionCall: { name: tc.name, args: tc.arguments } });
        }
        if (parts.length > 0) contents.push({ role: "model", parts });
      } else if (msg.role === "tool") {
        const responseObj = safeJsonParse(msg.content);
        contents.push({
          role: "user",
          parts: [
            {
              functionResponse: {
                name: msg.name,
                response: Object.keys(responseObj).length > 0 ? responseObj : { result: msg.content },
              },
            },
          ],
        });
      }
    }

    const body: Record<string, unknown> = {
      contents,
      generationConfig: { temperature: params.temperature ?? 0.2 },
    };
    if (systemParts.length > 0) {
      body.systemInstruction = { parts: systemParts };
    }
    if (params.tools.length > 0) {
      body.tools = [
        {
          functionDeclarations: params.tools.map((t) => ({
            name: t.name,
            description: t.description,
            parameters: t.parameters,
          })),
        },
      ];
    }

    const url = `${this.baseUrl}/models/${encodeURIComponent(this.model)}:generateContent?key=${encodeURIComponent(this.apiKey)}`;
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });

    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`Gemini API error (${res.status}): ${errText.slice(0, 400)}`);
    }

    const data = (await res.json()) as {
      candidates?: Array<{
        content?: {
          parts?: Array<{
            text?: string;
            functionCall?: { name: string; args?: Record<string, unknown> };
          }>;
        };
      }>;
      usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
    };

    const parts = data.candidates?.[0]?.content?.parts ?? [];
    const textChunks: string[] = [];
    const toolCalls: LlmToolCall[] = [];

    parts.forEach((part, idx) => {
      if (part.text) textChunks.push(part.text);
      if (part.functionCall?.name) {
        toolCalls.push({
          id: `gem_call_${Date.now()}_${idx}`,
          name: part.functionCall.name,
          arguments: part.functionCall.args ?? {},
        });
      }
    });

    return {
      content: textChunks.join("").trim(),
      tool_calls: toolCalls,
      model: this.model,
      provider: this.name,
      usage: {
        input_tokens: data.usageMetadata?.promptTokenCount,
        output_tokens: data.usageMetadata?.candidatesTokenCount,
      },
    };
  }
}

class OpenAiCompatProvider implements LlmProvider {
  readonly name: string;
  readonly model: string;
  private readonly apiKey: string;
  private readonly baseUrl: string;

  constructor(cfg: ProviderConfig) {
    this.name = cfg.provider;
    this.model = cfg.model;
    this.apiKey = cfg.apiKey;
    this.baseUrl = cfg.baseUrl ?? "https://api.groq.com/openai/v1";
  }

  async complete(params: {
    messages: LlmMessage[];
    tools: readonly LlmToolDeclaration[];
    temperature?: number;
  }): Promise<LlmCompletionResult> {
    if (!this.apiKey) {
      throw new Error(`${this.name.toUpperCase()}_API_KEY is not configured in .env.`);
    }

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
      model: this.model,
      messages,
      temperature: params.temperature ?? 0.2,
    };

    if (params.tools.length > 0) {
      body.tools = params.tools.map((t) => ({
        type: "function",
        function: {
          name: t.name,
          description: t.description,
          parameters: t.parameters,
        },
      }));
      body.tool_choice = "auto";
    }

    const res = await fetch(`${this.baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${this.apiKey}`,
      },
      body: JSON.stringify(body),
    });

    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`${this.name} API error (${res.status}): ${errText.slice(0, 400)}`);
    }

    const data = (await res.json()) as {
      choices?: Array<{
        message?: {
          content?: string | null;
          tool_calls?: Array<{
            id: string;
            function: { name: string; arguments: string };
          }>;
        };
      }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };

    const msg = data.choices?.[0]?.message;
    const toolCalls: LlmToolCall[] = (msg?.tool_calls ?? []).map((tc) => ({
      id: tc.id,
      name: tc.function.name,
      arguments: safeJsonParse(tc.function.arguments),
    }));

    return {
      content: (msg?.content ?? "").trim(),
      tool_calls: toolCalls,
      model: this.model,
      provider: this.name,
      usage: {
        input_tokens: data.usage?.prompt_tokens,
        output_tokens: data.usage?.completion_tokens,
      },
    };
  }
}

export function createLlmProviderFromEnv(): LlmProvider {
  const cfg = readProviderConfig();
  return cfg.provider === "gemini" ? new GeminiProvider(cfg) : new OpenAiCompatProvider(cfg);
}
