import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { viewCart } from "../commerce/cartService.js";
import type { DbSql } from "../db/client.js";
import { getUserMemory } from "../db/queries/memory.js";
import { listRecentOrdersForUser } from "../db/queries/orders.js";
import type { UserProfile } from "../shared/index.js";

export function registerCommerceResources(server: McpServer, sql: DbSql, user: UserProfile): void {
  server.resource(
    "me-profile",
    "twiggy://me/profile",
    async (uri) => ({
      contents: [
        {
          uri: uri.href,
          mimeType: "application/json",
          text: JSON.stringify(user, null, 2),
        },
      ],
    }),
  );

  server.resource(
    "user-profile",
    "twiggy://user/profile",
    async (uri) => ({
      contents: [
        {
          uri: uri.href,
          mimeType: "application/json",
          text: JSON.stringify(user, null, 2),
        },
      ],
    }),
  );

  server.resource(
    "user-memory",
    "twiggy://user/memory",
    async (uri) => {
      const memory = await getUserMemory(sql, user.id);
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: "application/json",
            text: JSON.stringify(memory, null, 2),
          },
        ],
      };
    },
  );

  server.resource(
    "user-cart",
    "twiggy://user/cart",
    async (uri) => {
      const cart = await viewCart(sql, user);
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: "application/json",
            text: JSON.stringify(cart, null, 2),
          },
        ],
      };
    },
  );

  server.resource(
    "user-orders",
    "twiggy://user/orders",
    async (uri) => {
      const orders = await listRecentOrdersForUser(sql, user.id, 10);
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: "application/json",
            text: JSON.stringify({ orders }, null, 2),
          },
        ],
      };
    },
  );
}
