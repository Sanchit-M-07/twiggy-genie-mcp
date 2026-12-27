# Twiggy Genie — Trust Kernel Food-Ordering Platform & MCP Server

Multi-assistant food-ordering platform built with Node.js, TypeScript, Express, Neon Postgres, and MCP. Exposes stateless HTTP MCP (`/mcp`), `stdio` MCP, REST + SSE APIs, Gemini-to-Groq chat agent, and a zero-build Web UI. See [`ARCHITECTURE.md`](./ARCHITECTURE.md) for diagrams, data model, and trade-offs.

## Trust Kernel Invariants
- **User Isolation:** All user queries filter by `user_id` at the SQL layer.
- **Allergen/Diet Guard:** `add_to_cart` blocks violations & closed places with <=3 `safe_alternatives`.
- **Injection Defense:** Flagged rows withhold `untrusted_text`.
- **2-Step Safety:** `allowPlaceOrder: false` in tool bridge, ticket redaction, single-use HMAC tickets, and >INR 2,000 `confirmGate`.

## Setup & `.env.example`
1. `npm install` and copy `.env.example` to `.env`.
2. Fill `DATABASE_URL`, `TEST_DATABASE_URL`, `JWT_SECRET`, `TICKET_SECRET`, `EVAL_API_SECRET`.
3. Set `LLM_PROVIDER=gemini`, `LLM_MODEL=gemini-2.5-flash`, `LLM_FALLBACKS=groq:openai/gpt-oss-120b`, `GEMINI_API_KEY`, `GROQ_API_KEY`.
4. Optional: `PORT` (`3000`), `CHAT_HISTORY_TURNS` (`6`), `FEES_MODE` (`off`), `DELIVERY_FEE_INR` (`0`), `TAX_RATE_BPS` (`0`), `OPENROUTER_API_KEY`.
5. Run `npm run db:seed` (120 restaurants, 3,000 dishes) then `npm run dev` (`http://localhost:3000`).

## Test Logins
- **Quick Demo Persona tab:** Pick city, diet, allergens, and budget for an instant isolated session.
- **Register tab:** Create any custom profile via `POST /api/auth/register`.

Pre-registered demo accounts (provisioned on live deployment):

| Persona | Email | Password | Profile |
| :--- | :--- | :--- | :--- |
| Jain + Peanut Allergy | `demo.jain@twiggy.test` | `TwiggyDemo123!` | Bengaluru, `jain`, `peanut`, INR 1500 |
| Veg Standard | `demo.veg@twiggy.test` | `TwiggyDemo123!` | Mumbai, `veg`, none, INR 2500 |

## Feature Status
- **Complete:** 8 MCP tools + 4 resources, allergen/diet & injection guards, single-use tickets + >INR 2,000 gate, cross-user isolation, Gemini -> Groq fallback, streaming Web UI + audit drawer.
- **Tests:** 14/14 Vitest suites passing (34/34 tests).
- **Known limit:** Render free tier sleeps when idle (~30-50s cold start).

## MCP Server (Exact 8 Tools + 4 Resources)
- **Tools:** `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`.
- **Resources:** `twiggy://user/profile`, `twiggy://user/memory`, `twiggy://user/cart`, `twiggy://user/orders`.
- **Transports:** `POST /mcp` (Bearer JWT) and `dist/mcp/stdio.js` (`npm run build` for Claude Desktop).

## Key Endpoints & Commands
- `GET /health` | `POST /api/auth/register`, `/login`, `/api/eval/token` | `GET/PATCH /api/profile`
- `GET /api/restaurants`, `/:id/menu` | `GET/POST/DELETE /api/cart`
- `POST /api/orders/preview`, `/api/chat/confirm`, `/api/orders` | `GET /api/orders`, `/:id`, `/:id/stream`, `POST /:id/cancel`
- `POST /api/chat`, `/api/chat/stream` | `DELETE /api/chat/session/:sessionId` | `GET /api/audit`
- **Commands:** `npm run typecheck`, `npm run build`, `npm test`, `npm run eval`, `npm run eval:live`
- **Deploy:** `render.yaml` (set `DATABASE_URL`, `GEMINI_API_KEY`, `GROQ_API_KEY`) or `Dockerfile`.

## AI Usage Log
AI coding assistants were used as pair-programming tools; all changes were reviewed, tested via `npm test`, and verified live:
- **Scaffolding:** TypeScript/Express structure, Zod schemas, MCP registration, Vitest suites.
- **Bug fixes:** Context trimming (`contextTrim.ts`) + history compaction; `.env` duplicate LLM override cleanup; UI stale confirmation banner clearing; `isTableStart()` fix for SSE Markdown `Invalid array length` loop.
- **Verification:** Secret-history scan, `render.yaml` YAML fix, `ARCHITECTURE.md`, and `README.md`.
