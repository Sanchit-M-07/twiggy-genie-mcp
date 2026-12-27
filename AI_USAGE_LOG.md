# AI Usage Log — Twiggy Genie MCP

Continuous log of how AI coding assistants were used during development, what was generated, and what I reviewed, debugged, or changed manually.

| Stage | What AI Helped Generate | What I Reviewed, Tested & Changed |
| :--- | :--- | :--- |
| **1. Schema, Seed & Auth** | Initial Postgres DDL (`schema.sql`), dataset seeder (`seed.ts`), JWT auth & `/api/eval/token` routes | Verified all 120 restaurants & 3,000 dishes load cleanly into Neon; confirmed `WWW-Authenticate: Bearer` on 401 and strict `user_id` SQL scoping |
| **2. Trust Kernel & MCP Server** | Pure guard modules (`diet.ts`, `synonyms.ts`, `budget.ts`, `injection.ts`, `ticket.ts`, `eta.ts`) and 8 MCP tools | Added `UNCERTAIN_ALLERGEN` fail-closed rule, MCP tool `readOnlyHint`/`destructiveHint` annotations, `twiggy://me/profile` resource, `order_safely` prompt, and full 60,000-case dataset guard matrix test |
| **3. Agent, Web UI & SSE** | Orchestrator, `policy.ts`, `contextTrim.ts`, SSE order tracker, streaming UI | Fixed stale confirmation banner clearing on cart edits, SSE Markdown table infinite-loop bug, and added Red Team suite, Web Speech voice ordering, Group Orders (`/g/:code`), and Open-Meteo weather bar |
| **4. Deployment & LLM Routing** | `Dockerfile`, `render.yaml`, `claude_desktop_config.example.json` | Debugged Railway 502 port binding, diagnosed deprecated `gemini-2.5-flash` 404/429 errors via live key probing, switched production & defaults to `gemini-3.5-flash-lite`, upgraded Docker to `node:22-alpine`, and verified Claude Desktop `stdio` end-to-end |
| **5. Dual-Oracle Evals & Hardening** | Independent raw-dataset oracle (`evals/oracle.ts`), 40-intent runner (`evals/run.ts`), `scripts/zip.mjs` | Caught & fixed real failure on Intent #5 (Pune/veg narrow biryani query) and `postgres.js` empty `sql.array([])` in Red Team; verified 40/40 Vitest tests, 40/40 evals with 0 violations, and clean git secret history |
