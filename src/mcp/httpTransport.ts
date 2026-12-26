import type { IncomingMessage } from "node:http";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { Router, type Request, type Response } from "express";
import { requireAuth } from "../auth/middleware.js";
import type { DbSql } from "../db/client.js";
import { findUserById } from "../db/queries/users.js";
import { createTwiggyMcpServer } from "./server.js";

export function createMcpHttpRouter(sql: DbSql): Router {
  const router = Router();

  router.post("/mcp", requireAuth, async (req: Request, res: Response) => {
    const user = await findUserById(sql, req.auth!.userId);
    if (!user) {
      res.status(401).json({
        jsonrpc: "2.0",
        error: { code: -32001, message: "Authenticated user not found." },
        id: null,
      });
      return;
    }

    const mcpServer = createTwiggyMcpServer(sql, user);
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
    });

    res.on("close", () => {
      void transport.close();
      void mcpServer.close();
    });

    try {
      await mcpServer.connect(transport);
      await transport.handleRequest(req as unknown as IncomingMessage, res, req.body);
    } catch (err) {
      if (!res.headersSent) {
        res.status(500).json({
          jsonrpc: "2.0",
          error: {
            code: -32603,
            message: err instanceof Error ? err.message : "MCP transport error",
          },
          id: null,
        });
      }
    }
  });

  const methodNotAllowed = (_req: Request, res: Response) => {
    res.status(405).json({
      jsonrpc: "2.0",
      error: { code: -32000, message: "Method not allowed on stateless /mcp endpoint." },
      id: null,
    });
  };

  router.get("/mcp", methodNotAllowed);
  router.delete("/mcp", methodNotAllowed);

  return router;
}
