import type { DbSql } from "../client.js";

export interface AuditLogInput {
  user_id?: string | null;
  action: string;
  tool_name?: string | null;
  ok?: boolean;
  error_code?: string | null;
  metadata?: Record<string, unknown>;
}

export interface AuditLogEntry {
  id: number;
  user_id: string | null;
  action: string;
  tool_name: string | null;
  ok: boolean;
  error_code: string | null;
  metadata: Record<string, unknown>;
  created_at: string;
}

interface DbAuditRow {
  id: string | number;
  user_id: string | null;
  action: string;
  tool_name: string | null;
  ok: boolean;
  error_code: string | null;
  metadata: Record<string, unknown> | string;
  created_at: Date;
}

export async function insertAuditLog(sql: DbSql, entry: AuditLogInput): Promise<void> {
  await sql`
    INSERT INTO audit_logs (user_id, action, tool_name, ok, error_code, metadata)
    VALUES (
      ${entry.user_id ?? null},
      ${entry.action},
      ${entry.tool_name ?? null},
      ${entry.ok ?? true},
      ${entry.error_code ?? null},
      ${sql.json((entry.metadata ?? {}) as never)}
    )
  `;
}

export async function listAuditLogsForUser(
  sql: DbSql,
  userId: string,
  limit = 50,
): Promise<AuditLogEntry[]> {
  const rows = await sql<DbAuditRow[]>`
    SELECT id, user_id, action, tool_name, ok, error_code, metadata, created_at
    FROM audit_logs
    WHERE user_id = ${userId}
    ORDER BY created_at DESC
    LIMIT ${limit}
  `;

  return rows.map((row) => ({
    id: Number(row.id),
    user_id: row.user_id,
    action: row.action,
    tool_name: row.tool_name,
    ok: row.ok,
    error_code: row.error_code,
    metadata:
      typeof row.metadata === "string"
        ? (JSON.parse(row.metadata) as Record<string, unknown>)
        : row.metadata,
    created_at: new Date(row.created_at).toISOString(),
  }));
}
