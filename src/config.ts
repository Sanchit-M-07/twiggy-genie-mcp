import "dotenv/config";

export type LlmProviderName = "gemini" | "groq" | "openrouter";
export type FeesMode = "off" | "on";

export interface ModelCostEntry {
  provider: LlmProviderName;
  inputPerMillionUsd: number | null;
  outputPerMillionUsd: number | null;
  status: "verify" | "estimated";
  note: string;
}

// Pricing intentionally left unverified until user confirms current rates in provider docs.
export const LLM_COST_TABLE: Record<string, ModelCostEntry> = {
  "gemini-3.5-flash-lite": {
    provider: "gemini",
    inputPerMillionUsd: 0.1,
    outputPerMillionUsd: 0.4,
    status: "estimated",
    note: "Estimated reference pricing for eval cost reporting (AI Studio free tier is $0).",
  },
  "gemini-3.1-flash-lite": {
    provider: "gemini",
    inputPerMillionUsd: 0.1,
    outputPerMillionUsd: 0.4,
    status: "estimated",
    note: "Estimated reference pricing for eval cost reporting.",
  },
  "gemini-3.8-flash": {
    provider: "gemini",
    inputPerMillionUsd: 0.3,
    outputPerMillionUsd: 2.5,
    status: "estimated",
    note: "Estimated reference pricing for eval cost reporting.",
  },
  "gemini-default": {
    provider: "gemini",
    inputPerMillionUsd: null,
    outputPerMillionUsd: null,
    status: "verify",
    note: "Verify current Gemini Flash model ID and pricing in Google AI Studio.",
  },
  "llama-3.3-70b-versatile": {
    provider: "groq",
    inputPerMillionUsd: null,
    outputPerMillionUsd: null,
    status: "verify",
    note: "Verify current Groq pricing in Groq Console.",
  },
  "openrouter-default": {
    provider: "openrouter",
    inputPerMillionUsd: null,
    outputPerMillionUsd: null,
    status: "verify",
    note: "Verify model pricing in OpenRouter dashboard.",
  },
};

function parseProvider(raw: string | undefined): LlmProviderName {
  if (raw === "groq" || raw === "openrouter" || raw === "gemini") return raw;
  return "gemini";
}

function parseIntOr(raw: string | undefined, fallback: number): number {
  const n = Number.parseInt(raw ?? "", 10);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env) {
  const feesMode: FeesMode = env.FEES_MODE === "on" ? "on" : "off";
  const deliveryFeeInr = feesMode === "on" ? parseIntOr(env.DELIVERY_FEE_INR, 0) : 0;
  const taxRateBps = feesMode === "on" ? parseIntOr(env.TAX_RATE_BPS, 0) : 0;

  return {
    port: parseIntOr(env.PORT, 3000),
    nodeEnv: env.NODE_ENV ?? "development",
    databaseUrl: env.DATABASE_URL ?? "",
    testDatabaseUrl: env.TEST_DATABASE_URL ?? "",
    jwtSecret: env.JWT_SECRET ?? "dev-only-jwt-secret-change-me",
    ticketSecret: env.TICKET_SECRET ?? "dev-only-ticket-secret-change-me",
    evalApiSecret: env.EVAL_API_SECRET ?? "dev-only-eval-secret",
    llmProvider: parseProvider(env.LLM_PROVIDER),
    llmModel: (env.LLM_MODEL ?? "").trim(),
    geminiApiKey: env.GEMINI_API_KEY ?? "",
    groqApiKey: env.GROQ_API_KEY ?? "",
    openrouterApiKey: env.OPENROUTER_API_KEY ?? "",
    feesMode,
    deliveryFeeInr,
    taxRateBps,
  } as const;
}

export const config = loadConfig();

export function computeOrderFees(subtotal: number, cfg = config) {
  if (cfg.feesMode !== "on") {
    return { delivery_fee: 0, taxes: 0, total: subtotal };
  }
  const delivery_fee = subtotal > 0 ? cfg.deliveryFeeInr : 0;
  const taxes = Math.round((subtotal * cfg.taxRateBps) / 10000);
  return { delivery_fee, taxes, total: subtotal + delivery_fee + taxes };
}

export function estimateTokenCostUsd(
  model: string,
  inputTokens: number,
  outputTokens: number,
): { estimated_cost_usd: number | null; cost_verified: boolean } {
  const entry = LLM_COST_TABLE[model];
  if (!entry || entry.inputPerMillionUsd === null || entry.outputPerMillionUsd === null) {
    return { estimated_cost_usd: null, cost_verified: false };
  }
  const cost =
    (inputTokens * entry.inputPerMillionUsd + outputTokens * entry.outputPerMillionUsd) / 1_000_000;
  return { estimated_cost_usd: Number(cost.toFixed(6)), cost_verified: false };
}
