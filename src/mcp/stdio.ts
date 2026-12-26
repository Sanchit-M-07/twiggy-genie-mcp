import crypto from "node:crypto";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { hashPassword } from "../auth/password.js";
import { closeDb, getDb } from "../db/client.js";
import { createUser, findUserByEmail, findUserById, stripPassword } from "../db/queries/users.js";
import { createTwiggyMcpServer } from "./server.js";

async function resolveStdioUser() {
  const sql = getDb();
  const userId = process.env.TWIGGY_MCP_USER_ID?.trim();
  if (userId) {
    const byId = await findUserById(sql, userId);
    if (byId) return byId;
  }

  const email = process.env.TWIGGY_MCP_USER_EMAIL?.trim() || "demo@twiggy.app";
  const byEmail = await findUserByEmail(sql, email);
  if (byEmail) return stripPassword(byEmail);

  return createUser(sql, {
    email,
    password_hash: hashPassword(crypto.randomBytes(16).toString("hex")),
    name: "Claude Desktop Demo",
    city: "Bengaluru",
    diet: "veg",
    allergens: ["peanut"],
    default_address: "MG Road, Bengaluru",
  });
}

async function main() {
  const sql = getDb();
  const user = await resolveStdioUser();
  const server = createTwiggyMcpServer(sql, user);
  const transport = new StdioServerTransport();
  await server.connect(transport);

  process.on("SIGINT", async () => {
    await server.close();
    await closeDb(sql);
    process.exit(0);
  });
}

main().catch((err) => {
  console.error("Failed to start stdio MCP server:", err);
  process.exit(1);
});
