import "server-only";
import { getDb, schema, type DbOrTx } from "./db";
import { clientIp, type SessionUser } from "./auth";

/**
 * Append-only audit trail. Never put raw phone numbers or message content in
 * `details` – reference entity IDs instead.
 */
export async function audit(
  user: Pick<SessionUser, "id" | "email"> | null,
  action: string,
  entity?: { type: string; id?: string | null },
  details?: Record<string, unknown>,
  tx?: DbOrTx,
): Promise<void> {
  const db = tx ?? (await getDb());
  let ip: string | null = null;
  try {
    ip = await clientIp();
  } catch {
    ip = null; // called outside a request (background job)
  }
  await db.insert(schema.auditLogs).values({
    userId: user?.id ?? null,
    userEmail: user?.email ?? null,
    action,
    entityType: entity?.type ?? null,
    entityId: entity?.id ?? null,
    details: details ?? null,
    ip,
  });
}
