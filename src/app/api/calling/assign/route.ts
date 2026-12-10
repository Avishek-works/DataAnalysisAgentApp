import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { api, HttpError, json } from "@/lib/server/api";
import { audit } from "@/lib/server/audit";
import { getDb, schema } from "@/lib/server/db";

const Body = z.object({ contactIds: z.array(z.string().uuid()).min(1).max(500), userId: z.string().uuid().nullable() });

export const POST = api("contact:assign", async (req, { user, dataset }) => {
  const { contactIds, userId } = Body.parse(await req.json().catch(() => ({})));
  const db = await getDb();
  if (userId) {
    const [u] = await db.select({ id: schema.users.id, active: schema.users.active }).from(schema.users).where(eq(schema.users.id, userId)).limit(1);
    if (!u?.active) throw new HttpError(400, "Choose an active team member.");
  }
  const res = await db
    .update(schema.contacts)
    .set({ assignedTo: userId, updatedAt: new Date() })
    .where(and(eq(schema.contacts.dataset, dataset), inArray(schema.contacts.id, contactIds)))
    .returning({ id: schema.contacts.id });
  await audit(user, "calling.assign", { type: "contact" }, { count: res.length, assignedTo: userId });
  return json({ ok: true, updated: res.length });
});
