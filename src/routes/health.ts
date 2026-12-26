import { Router } from "express";
import type { DbSql } from "../db/client.js";
import { getDistinctCities } from "../db/queries/catalog.js";
import { MCP_TOOL_NAMES } from "../shared/index.js";

export function createHealthRouter(sql: DbSql): Router {
  const router = Router();

  router.get("/health", async (_req, res) => {
    try {
      const cities = await getDistinctCities(sql);
      res.json({
        ok: true,
        service: "twiggy-genie-mcp",
        db: "connected",
        cities,
        mcp_tools: MCP_TOOL_NAMES,
        timestamp: new Date().toISOString(),
      });
    } catch (err) {
      res.status(503).json({
        ok: false,
        service: "twiggy-genie-mcp",
        db: "error",
        message: err instanceof Error ? err.message : "Database unavailable",
      });
    }
  });

  return router;
}
