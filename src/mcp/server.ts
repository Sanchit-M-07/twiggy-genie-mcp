import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { DbSql } from "../db/client.js";
import type { UserProfile } from "../shared/index.js";
import { registerCommerceResources } from "./resources.js";
import { registerCommerceTools } from "./tools.js";

export function createTwiggyMcpServer(sql: DbSql, user: UserProfile): McpServer {
  const server = new McpServer({
    name: "twiggy-genie-mcp",
    version: "1.0.0",
  });

  registerCommerceTools(server, sql, user);
  registerCommerceResources(server, sql, user);

  return server;
}
