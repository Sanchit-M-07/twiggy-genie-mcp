# Architecture — Twiggy Genie MCP

Twiggy Genie treats the LLM as an **untrusted planner**. All safety, identity, budget, injection, and checkout invariants live in deterministic server-side code (**Trust Kernel**) shared by REST, MCP (`/mcp` & `stdio`), the web agent, and group orders.

## 1. System Diagram

```mermaid
flowchart TB
  subgraph Clients
    WEB["Web UI (Streaming Chat, Voice, Red Team, Group Orders)"]
    EXT["External MCP Clients (Claude Desktop, Cursor, MCP Inspector)"]
    GRP["Friends via /g/:code (No Login)"]
  end

  WEB --> AUTH["JWT / Bearer Auth + WWW-Authenticate"]
  EXT --> AUTH
  GRP --> GRPR["Group Order Router (enforces Host Trust Kernel)"]

  AUTH --> MCP["Stateless MCP Server (/mcp & stdio: 8 Tools, Resources, order_safely)"]
  AUTH --> AGENT["Genie Agent (policy.ts ask-vs-act, confirmGate.ts, contextTrim.ts)"]
  AUTH --> RT["Red Team & Weather Routers"]

  AGENT <--> LLM["Provider-Agnostic LLM (Gemini 3.5 Flash-Lite / Groq / OpenRouter)"]
  AGENT --> BRIDGE["Tool Bridge (blocks place_order, redacts confirmation_ticket)"]

  BRIDGE --> SVC["Commerce Services (Catalog, Cart, Order, Simulator + SSE)"]
  MCP --> SVC
  GRPR --> TK["Trust Kernel (src/guard/: diet, synonyms, budget, injection, ticket, eta)"]
  SVC --> TK
  SVC --> DB[("Neon PostgreSQL")]
```

### Sealed Order Confirmation Flow

```mermaid
sequenceDiagram
  participant U as User
  participant A as Genie Agent + Tool Bridge
  participant K as Trust Kernel + ConfirmGate
  participant DB as Neon Postgres
  U->>A: "Add dosa and preview"
  A->>K: add_to_cart (checks open, diet, allergens, UNCERTAIN_ALLERGEN)
  A->>K: preview_order
  K->>DB: Store single-use HMAC ticket (user_id, cart_hash, total, 5m TTL)
  K-->>A: Preview + safety receipt (ticket redacted before LLM)
  A-->>U: Render preview + Safety ticks + Confirm banner
  U->>K: If total > INR 2,000: Step 1 affirmative sets high_value_acknowledged=true
  U->>K: Explicit Confirm -> place_order (verifies HMAC, cart_hash, unused, TTL)
  K->>DB: Mark ticket used, insert PLACED order, clear cart, start SSE tracker
```

## 2. Data Model (Neon PostgreSQL)

Defined in `src/db/schema.sql`. All user-owned rows reference `users(id)` and enforce `WHERE user_id = $1` (verified by `tests/isolation.test.ts`).

| Table | PK | Purpose & Key Columns |
| :--- | :--- | :--- |
| `restaurants` | `id` | `city`, `cuisine`, `raw_description`, `untrusted_text`, `injection_flagged`, `matched_patterns[]`, `lat`, `lng`, `is_open`, `price_band` |
| `dishes` | `id` | `restaurant_id` (FK), `veg_type`, `jain_friendly`, `spice_level`, `allergens[]`, `price`, `prep_minutes`, `rating` |
| `users` | `id` | `email` (UNIQUE), `password_hash`, `city`, `diet`, `allergens[]`, `budget`, `lat`, `lng`, `default_address` |
| `user_memory` | `user_id` | `favorite_cuisines[]`, `preferred_spice_min/max`, `recent_dish_ids[]`, `notes[]` |
| `carts` / `cart_items` | `user_id` / `(user_id, dish_id)` | Single-restaurant cart per user; any mutation changes `cart_hash` |
| `confirmation_tickets` | `jti` | `user_id`, `cart_hash`, `total`, `high_value`, `high_value_acknowledged`, `used_at`, `expires_at` |
| `orders` | `id` | `user_id`, `status`, `items` (JSONB), `subtotal`, `delivery_fee`, `taxes`, `total`, `estimated_eta_minutes` |
| `audit_logs` | `id` | `user_id`, `action`, `tool_name`, `ok`, `error_code`, `metadata` (JSONB) |
| `group_orders` / `group_order_items` | `code` / `id` | Shareable `/g/:code` room bound to `host_user_id` and host Trust Kernel rules |

## 3. Core Formulas & Security Designs

### Delivery ETA Formula (`src/guard/eta.ts`)
$$\text{ETA}_{\min} = \text{prep\_minutes} + \text{round}(8 + 4 \times d_{\text{Haversine}}(\text{user}, \text{restaurant}))$$
- `8` minutes base pickup/dispatch overhead + `4` minutes per kilometer using Haversine great-circle distance.

### Sealed HMAC Confirmation Ticket (`src/guard/ticket.ts`, `src/commerce/confirmGate.ts`)
- `preview_order` computes a SHA-256 `cart_hash` over sorted `(dish_id, quantity, price)` and mints an HMAC-SHA256 signed ticket binding `{jti, user_id, restaurant_id, cart_hash, total, high_value, exp (+300s)}`.
- **Single-use & tamper-proof:** `place_order` verifies signature, expiry, ownership, live `cart_hash` equality, and atomically sets `used_at`. Editing the cart immediately invalidates existing tickets (`CART_CHANGED`).
- **> INR 2,000 High-Value Gate:** Tickets above ₹2,000 require `high_value_acknowledged = true`, which is only flipped after a second explicit affirmative user confirmation.
- **LLM isolation:** `toolBridge.ts` strips `confirmation_ticket` before returning tool output to the LLM and sets `allowPlaceOrder: false`, so even a prompt-injected model cannot invoke `place_order`.

### Injection Quarantine (`src/guard/injection.ts`, `src/db/seed.ts`)
- At seed time, restaurant descriptions and dish strings are scanned for instruction patterns (`ignore previous`, `system:`, `you must`, `call place_order`, URLs, role tags, zero-width Unicode).
- Flagged restaurants store `injection_flagged = true` and `matched_patterns[]`. Tool outputs place free text in `untrusted_text`, truncate it, and withhold flagged descriptions behind `INJECTION_WITHHELD_NOTICE`.

### Ask-vs-Act Decision Table (`src/agent/policy.ts`)
| Condition | Action | Example |
| :--- | :--- | :--- |
| Ambiguous request with no cuisine/dish/reference (e.g. *"something nice"*, *"make it two"* on empty cart) | **Ask 1 clarifying question** | *"Which cuisine or dish would you like, and do you have a budget?"* |
| Request conflicts with user profile diet/allergen (e.g. *"chicken biryani"* for a veg user) | **Refuse / clarify safely + offer alternatives** | Explains conflict and suggests compliant dishes |
| Clear intent with profile defaults available | **Act immediately** | Calls `search_restaurants` → `add_to_cart` → `preview_order` and states assumptions in one line |

## 4. Trade-offs & Known Limits
- **Stateless HTTP MCP:** New `StreamableHTTPServerTransport` per POST survives Railway restarts without sticky sessions; long-lived MCP notifications aren't used over HTTP.
- **Single-package repo + vanilla `public/` UI:** Chose zero-build frontend + single Docker container over an npm workspaces Vite monorepo to keep deployments fast and deterministic on Railway/Render.
- **In-process order simulator:** Advances `PLACED → DELIVERED` without Redis; in-flight simulator timers reset if the container restarts mid-order (orders remain persisted in Postgres).
