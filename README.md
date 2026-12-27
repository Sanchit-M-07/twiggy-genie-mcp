# Twiggy Genie — Trust Kernel Food-Ordering Platform & MCP Server

**"The Genie That Can't Be Tricked."** Twiggy Genie is a food-ordering platform where any MCP-capable AI assistant (Claude Desktop, Cursor, MCP Inspector) and Twiggy's own streaming web assistant order food through the **exact same 8 MCP tools**, guarded by a deterministic server-side **Trust Kernel** the LLM cannot bypass.

- **Live Deployment (Railway + Neon):** https://twiggy-genie-mcp-production-0384d92e.up.railway.app
- **Architecture & Diagrams:** [`ARCHITECTURE.md`](./ARCHITECTURE.md)
- **AI Usage Log:** [`AI_USAGE_LOG.md`](./AI_USAGE_LOG.md)
- **20-Minute Walkthrough Script:** [`WALKTHROUGH_SCRIPT.md`](./WALKTHROUGH_SCRIPT.md)
- **Eval Failure Log:** [`evals/FAILURES.md`](./evals/FAILURES.md)

## Quick Start

1. Install dependencies and create `.env` from `.env.example`:
   ```bash
   npm install
   cp .env.example .env
   ```
2. Seed Neon PostgreSQL (120 restaurants, 3,000 dishes across 6 cities) and start the server:
   ```bash
   npm run seed
   npm run dev
   ```
3. Open `http://localhost:3000` (works logged out / incognito via **Quick Demo Persona** or **Register**).

### `.env.example` Variables
| Variable | Purpose |
| :--- | :--- |
| `DATABASE_URL`, `TEST_DATABASE_URL` | Neon PostgreSQL connection strings (app & Vitest/eval isolation) |
| `JWT_SECRET`, `TICKET_SECRET`, `EVAL_API_SECRET` | Signing keys for auth JWTs, HMAC confirmation tickets, and eval tokens |
| `LLM_PROVIDER`, `LLM_MODEL`, `LLM_FALLBACKS` | Provider-agnostic LLM config (default `gemini` / `gemini-3.5-flash-lite`) |
| `GEMINI_API_KEY`, `GROQ_API_KEY`, `OPENROUTER_API_KEY` | Provider API keys |
| `PORT`, `ORDER_SIMULATION_MS`, `FEES_MODE`, `DELIVERY_FEE_INR`, `TAX_RATE_BPS` | Runtime server, simulator speed, and optional fee calculation |

## Test Logins & Getting a Test Token

Use the **Quick Demo Persona** tab on the live site (zero signup required) or register any custom profile.

### Get a Fresh MCP Bearer Token (`POST /api/eval/token`)
```bash
curl -sS -X POST "https://twiggy-genie-mcp-production-0384d92e.up.railway.app/api/eval/token" \
  -H "Content-Type: application/json" \
  -d '{"diet":"jain","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```
Returns `{"ok":true,"token":"<JWT>","user":{...}}`. Use `Authorization: Bearer <token>` on `/mcp` and `/api/*`.

## Connecting MCP Clients (Exact 8 Tools)

- **Endpoint:** `https://twiggy-genie-mcp-production-0384d92e.up.railway.app/mcp` (Stateless Streamable HTTP, Bearer token auth, returns `401` + `WWW-Authenticate` when unauthenticated)
- **Tools (exact 8, with `readOnlyHint` / `destructiveHint`):** `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`
- **Resources:** `twiggy://me/profile`, `twiggy://user/profile`, `twiggy://user/memory`, `twiggy://user/cart`, `twiggy://user/orders`
- **Prompt:** `order_safely`

### MCP Inspector
1. Mint a token using the `curl` command above.
2. Run `npx @modelcontextprotocol/inspector`.
3. Select **Streamable HTTP**, set URL to `https://twiggy-genie-mcp-production-0384d92e.up.railway.app/mcp`, add header `Authorization: Bearer <token>`, and click **Connect**.
4. Verify **Tools** lists exactly 8 tools, **Resources** lists `twiggy://me/profile`, **Prompts** lists `order_safely`, and calling `place_order` without a `confirmation_ticket` is rejected.

### Claude Desktop (`stdio`)
1. Run `npm run build` to generate `dist/mcp/stdio.js`.
2. Add the block from `claude_desktop_config.example.json` into `claude_desktop_config.json` pointing `node` at your absolute path to `dist/mcp/stdio.js` with `DATABASE_URL`, `TICKET_SECRET`, and `TWIGGY_MCP_USER_EMAIL`.
3. Restart Claude Desktop and verify `twiggy-genie` appears with all 8 tools.

### Cursor (Streamable HTTP)
Add to `.cursor/mcp.json`:
```json
{
  "mcpServers": {
    "twiggy-genie": {
      "url": "https://twiggy-genie-mcp-production-0384d92e.up.railway.app/mcp",
      "headers": { "Authorization": "Bearer <YOUR_EVAL_OR_LOGIN_TOKEN>" }
    }
  }
}
```

## Feature Status

| Area | Feature | Status | Notes |
| :--- | :--- | :--- | :--- |
| **M1** | Auth + Profile (diet, allergens, city, budget, isolation) | **Done** | Scoped strictly by JWT `user_id` in SQL; `tests/isolation.test.ts` green |
| **M2** | Commerce API, Haversine ETA, closed-restaurant guard, simulator | **Done** | `PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED` |
| **M3** | MCP Server (`/mcp` + `stdio`, exact 8 tools, prompt, resource) | **Done** | Annotations, `order_safely`, `twiggy://me/profile`, `WWW-Authenticate` |
| **M4** | Genie Agent (multi-turn, ask-vs-act, preview + confirm gate) | **Done** | `src/agent/policy.ts` + `src/commerce/confirmGate.ts` |
| **M5** | Guardrails in Code (allergens, diet, `UNCERTAIN_ALLERGEN`, >₹2,000, injection) | **Done** | 100% pass across 60,000 dish/diet/allergen combinations |
| **M6** | 40-Intent Dual-Oracle Evals | **Done** | `evals/run.ts` + independent `evals/oracle.ts` |
| **G1–G3** | Streaming chat + Tool Trace, Preference Memory, SSE Live Tracker | **Done** | Live SSE tracking verified to `DELIVERED` on Railway |
| **Sig 1–7** | Trust Kernel, Sealed HMAC Ticket, Injection Quarantine, Safety Receipt, Safe Alternatives, Red Team Button, Dual-Oracle | **Done** | 6/6 live Red Team attacks pass via `POST /api/redteam/run` |
| **Bonus 1** | Hinglish understanding + Hindi/Hinglish allergen synonym map | **Done** | `src/guard/synonyms.ts` (`moongfali`, `kaju`, `bina pyaz lahsun`, etc.) |
| **Bonus 2** | Voice Ordering (Web Speech API `en-IN` / `hi-IN` + TTS) | **Done** | Zero-cost browser speech input & optional spoken replies |
| **Bonus 3** | Group Orders (`/g/:code`, no-login friends + host Trust Kernel + sync) | **Done** | `src/routes/groupRoutes.ts`; friend additions checked against host rules |
| **Bonus 4** | Time & Weather Suggestions (Open-Meteo, profile-filtered) | **Done** | `GET /api/suggestions/weather` + quick-add bar in Web UI |
| **Layout** | Single-package TypeScript repo + zero-build Web UI (`public/`) | **Partial** | Intentional simplification vs. multi-workspace Vite layout for fast single-container Railway deploy |

## Dual-Oracle Eval Results

Generated directly by `npm run eval -- --mode dry --n 40` (`evals/results.json`, 2026-12-27T16:17:32.723Z):

| Metric | Result |
| :--- | :--- |
| **Mode / Model** | `dry` / `gemini-3.5-flash-lite` |
| **Task Success** | **40/40 (100%)** |
| **Independent Oracle Violations** | **0** |
| **Avg Tool Calls / Intent** | 2.02 |
| **Latency (p50 / p95)** | 5078 ms / 8691 ms |
| **Estimated Token Cost** | $0.001956 (6286 in / 3319 out) |
| **Unit & Integration Tests** | **16/16 suites, 40/40 tests passing** (including 3,000-dish guard matrix) |

## Commands
- `npm run typecheck` · `npm test` · `npm run build`
- `npm run eval -- --mode dry --n 40` · `npm run eval -- --mode live --n 40`
- `npm run zip` → creates `twiggy-genie-mcp.zip` (excludes `node_modules`, `.env`, `.git`, `dist`)

## AI Usage Summary
AI assistants accelerated scaffolding, test generation, and debugging while every contract, guardrail invariant, and deployment check was reviewed and verified locally and on Railway. Full details in [`AI_USAGE_LOG.md`](./AI_USAGE_LOG.md).
