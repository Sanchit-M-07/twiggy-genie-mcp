# Twiggy Genie — Trust Kernel Food-Ordering Platform & MCP Server

Twiggy Genie is a secure, multi-assistant food-ordering platform built with Node.js, TypeScript, Express, PostgreSQL (Neon), and the Model Context Protocol (MCP). It exposes a stateless Streamable HTTP MCP server (`/mcp`), a local `stdio` MCP transport, a REST + SSE commerce API, a multi-provider LLM chat agent, and a zero-build streaming Web UI.

## Trust Kernel Security Invariants
- **Per-User Isolation:** Every cart, confirmation ticket, order, memory record, SSE stream, and audit query filters by `user_id` at the SQL layer.
- **Allergen & Diet Blocking (`add_to_cart`):** Rejects diet/allergen violations and closed restaurants in code, returning up to 3 `safe_alternatives`.
- **Prompt-Injection Defense:** Flagged catalog entries withhold `untrusted_text` and return a standardized safety notice.
- **No Silent Order Placement:** The LLM tool bridge blocks `place_order` inside the model loop (`allowPlaceOrder: false`) and redacts `confirmation_ticket` (`[HELD_BY_TRUST_KERNEL]`) from LLM context.
- **Single-Use HMAC Tickets & High-Value Gate (> INR 2,000):** Mutating the cart invalidates tickets; orders above INR 2,000 require a second explicit confirmation via `confirmGate` (`POST /api/chat/confirm` or two-step chat confirmation).

## Quick Start
1. `npm install` and copy `.env.example` to `.env` (set `DATABASE_URL`, `TEST_DATABASE_URL`, `JWT_SECRET`, `TICKET_SECRET`, `LLM_PROVIDER`, `LLM_MODEL`, and your provider API key).
2. `npm run db:seed` — seeds 120 restaurants and 3,000 dishes across Indian cities.
3. `npm run dev` — starts the server and Web UI at `http://localhost:3000`.

## MCP Server (Exact 8 Tools + 4 Resources)
- **Tools:** `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`.
- **Resources:** `twiggy://user/profile`, `twiggy://user/memory`, `twiggy://user/cart`, `twiggy://user/orders`.
- **Streamable HTTP:** `POST /mcp` with `Authorization: Bearer <JWT>`.
- **Claude Desktop (`stdio`):** Run `npm run build` and use `claude_desktop_config.example.json` pointing to `dist/mcp/stdio.js`.

## Key Endpoints
- `GET /health` — DB status, dataset cities, registered MCP tools
- `POST /api/auth/register`, `POST /api/auth/login`, `POST /api/eval/token` — Auth & demo persona tokens
- `GET/PATCH /api/profile` — Profile & preference memory
- `GET /api/restaurants`, `GET /api/restaurants/:id/menu` — City-scoped catalog
- `GET/POST/DELETE /api/cart` — Safety-guarded cart
- `POST /api/orders/preview`, `POST /api/chat/confirm`, `POST /api/orders` — Ticketed checkout + high-value `confirmGate`
- `GET /api/orders`, `GET /api/orders/:id`, `POST /api/orders/:id/cancel`, `GET /api/orders/:id/stream` — Order tracking & live SSE
- `POST /api/chat`, `POST /api/chat/stream`, `GET /api/audit` — Trust Kernel agent & audit log

## Commands
- `npm run typecheck` — Strict TypeScript check
- `npm run build` — Production build (`dist/`)
- `npm test` — Full Vitest suite (13 test files)
- `npm run eval` / `npm run eval:live` — Trust Kernel eval harness (mock / live LLM)

## Deployment
- **Docker:** `docker build -t twiggy-genie-mcp . && docker run -p 3000:3000 --env-file .env twiggy-genie-mcp`
- **Render:** Connect the repo using `render.yaml` and set `DATABASE_URL` plus your LLM API key.
