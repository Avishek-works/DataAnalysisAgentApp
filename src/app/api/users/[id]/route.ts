import { and, eq, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { ROLES } from "@/lib/shared/constants";
import { api, HttpError, json } from "@/lib/server/api";
import { audit } from "@/lib/server/audit";
import { hashPassword, validatePassword } from "@/lib/server/auth";
import { getDb, schema } from "@/lib/server/db";

const Body = z.object({
  role: z.enum(ROLES).optional(),
  active: z.boolean().optional(),
  password: z.string().max(200).optional(),
});

export const PATCH = api<{ id: string }>("users:manage", async (req, { user }, { id }) => {
  const body = Body.parse(await req.json().catch(() => ({})));
  const db = await getDb();
  const [target] = await db.select().from(schema.users).where(eq(schema.users.id, id)).limit(1);
  if (!target) throw new HttpError(404, "User not found.");
  if ((body.role && body.role !== "admin") || body.active === false) {
    if (target.role === "admin") {
      const [{ n }] = await db
        .select({ n: sql<number>`count(*)::int` })
        .from(schema.users)
        .where(and(eq(schema.users.role, "admin"), eq(schema.users.active, true), ne(schema.users.id, id)));
      if (!n) throw new HttpError(409, "At least one active administrator is required.");
    }
  }
  const set: Partial<typeof schema.users.$inferInsert> = {};
  if (body.role) set.role = body.role;
  if (body.active !== undefined) set.active = body.active;
  if (body.password) {
    const err = validatePassword(body.password);
    if (err) throw new HttpError(400, err);
    set.passwordHash = await hashPassword(body.password);
  }
  if (!Object.keys(set).length) return json({ ok: true });
  await db.update(schema.users).set(set).where(eq(schema.users.id, id));
  // Revoke sessions when access changes.
  if (body.active === false || body.password || body.role) await db.delete(schema.sessions).where(eq(schema.sessions.userId, id));
  await audit(user, "user.update", { type: "user", id }, { role: body.role, active: body.active, passwordReset: Boolean(body.password) });
  return json({ ok: true });
});
