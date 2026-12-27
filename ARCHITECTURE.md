# Architecture — Twiggy Genie MCP

Twiggy Genie separates untrusted LLM reasoning from deterministic safety and commerce enforcement (**Trust Kernel**) in TypeScript + PostgreSQL.

## 1. System Diagram

```mermaid
flowchart TB
  C["Web UI / REST / MCP (HTTP & stdio)"] --> A["JWT Auth + Express / MCP Server"]
  A --> AG["Agent Loop + History Compaction"]
  AG <--> LLM["Gemini 2.5 Flash / Groq Fallback"]
  AG --> TB["Tool Bridge (blocks place_order, redacts ticket)"]
  TB --> S["Catalog / Cart / Order Services"]
  A --> S
  S --> G["Trust Kernel Guards (diet, allergen, injection, HMAC)"]
  S --> DB[("Neon PostgreSQL (9 tables)")]
```

### Order Confirmation Flow

```mermaid
sequenceDiagram
  participant U as User
  participant A as Agent + Tool Bridge
  participant K as Trust Kernel
  participant DB as Postgres
  U->>A: Add item & preview order
  A->>K: add_to_cart (open, diet, allergen checks)
  A->>K: preview_order
  K->>DB: Save single-use ticket (cart_hash, expiry)
  K-->>A: Preview + ticket (redacted before LLM)
  A-->>U: Show preview + Confirm Banner
  U->>K: If > INR 2000: Step 1 (/api/chat/confirm)
  U->>K: Confirm -> place_order (marks used, clears cart)
```

## 2. Data Model (Neon Postgres)

Defined in `src/db/schema.sql`. User-owned tables reference `users(id)` and filter by `user_id` in SQL.

| Table | PK | Key Columns & Indexes |
| :--- | :--- | :--- |
| `restaurants` | `id` | `city`, `cuisine`, `untrusted_text`, `injection_flagged`, `is_open`, `price_band (1-4)`. Idx: `(city)`, `(city, is_open)`. |
| `dishes` | `id` | `restaurant_id` (FK), `veg_type`, `jain_friendly`, `spice_level`, `allergens[]`, `price`, `prep_minutes`. Idx: `(restaurant_id)`. |
| `users` | `id` | `email` (UNIQUE), `password_hash`, `city`, `diet`, `allergens[]`, `budget`, `lat`, `lng`, `default_address`. |
| `user_memory` | `user_id` | FK `users(id)`. `favorite_cuisines[]`, `preferred_spice_min/max`, `recent_dish_ids[]`, `notes[]`. |
| `carts` | `user_id` | FK `users(id)`, `restaurant_id` (FK). One active restaurant per cart. |
| `cart_items` | `(user_id, dish_id)` | FKs to `carts` & `dishes`, `quantity > 0`. |
| `confirmation_tickets` | `jti` | `user_id`, `cart_hash`, `total`, `high_value`, `high_value_acknowledged`, `used_at`, `expires_at`. |
| `orders` | `id` | `user_id`, `status`, `items` (JSONB), `subtotal`, `total`, `estimated_eta_minutes`, `cancellation_reason`. Idx: `(user_id, created_at DESC)`. |
| `audit_logs` | `id` | `BIGSERIAL`. `user_id`, `action`, `tool_name`, `ok`, `error_code`, `metadata` (JSONB). Idx: `(user_id, created_at DESC)`. |

## 3. Key Trade-offs

| Decision | Choice | Trade-off |
| :--- | :--- | :--- |
| Order safety | Code gate (`allowPlaceOrder: false`), redacted tickets, single-use `cart_hash` | Extra preview/confirm step, zero silent orders even under injection. |
| MCP HTTP | Stateless `POST /mcp` + Bearer JWT (`stdio` for Claude Desktop) | Survives Render restarts cleanly without sticky-session state. |
| LLM & context | Gemini primary + Groq fallback; `contextTrim.ts` + 6-turn history | Prevents rate-limit outages & context bloat; full menu via `get_menu`. |
| Isolation | Explicit SQL `WHERE user_id = $1` (verified by `isolation.test.ts`) | Simple Neon pooling & clear audits vs. Postgres RLS complexity. |
| UI & orders | Zero-build `public/` + SSE; in-process `ORDER_SIMULATION_MS` timer | Fast builds & no Redis needed; active timers reset on restart. |
