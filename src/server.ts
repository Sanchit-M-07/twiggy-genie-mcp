import path from "node:path";
import { fileURLToPath } from "node:url";
import cors from "cors";
import express, { type Express } from "express";
import type { LlmProvider } from "./agent/provider.js";
import type { ChatSessionStore } from "./agent/sessionStore.js";
import { createOAuthMetadataRouter } from "./auth/oauth.js";
import { config } from "./config.js";
import { closeDb, getDb, type DbSql } from "./db/client.js";
import { createMcpHttpRouter } from "./mcp/httpTransport.js";
import { createAuthRouter } from "./routes/authRoutes.js";
import { createChatRouter } from "./routes/chatRoutes.js";
import { createCommerceRouter } from "./routes/commerceRoutes.js";
import { createGroupRouter } from "./routes/groupRoutes.js";
import { createHealthRouter } from "./routes/health.js";
import { createRedTeamRouter } from "./routes/redTeamRoutes.js";
import { createWeatherRouter } from "./routes/weatherRoutes.js";

export interface CreateAppOptions {
  llmProvider?: LlmProvider;
  sessionStore?: ChatSessionStore;
}

export function createApp(sql: DbSql = getDb(), options: CreateAppOptions = {}): Express {
  const app = express();
  app.set("trust proxy", 1);
  app.use(cors());
  app.use(express.json({ limit: "1mb" }));

  app.use(createHealthRouter(sql));
  app.use(createOAuthMetadataRouter());
  app.use(createAuthRouter(sql));
  app.use(createCommerceRouter(sql));
  app.use(createChatRouter(sql, options));
  app.use(createRedTeamRouter(sql));
  app.use(createGroupRouter(sql));
  app.use(createWeatherRouter(sql));
  app.use(createMcpHttpRouter(sql));

  const publicDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../public");
  app.use(express.static(publicDir));

  return app;
}

const isMain =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMain) {
  const sql = getDb();
  const app = createApp(sql);
  const server = app.listen(config.port, () => {
    console.log(`Twiggy Genie MCP server listening on http://localhost:${config.port}`);
  });

  const shutdown = () => {
    server.close(async () => {
      await closeDb(sql);
      process.exit(0);
    });
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}
