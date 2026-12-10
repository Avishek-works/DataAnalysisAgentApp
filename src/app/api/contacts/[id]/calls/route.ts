import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { CALL_OUTCOMES } from "@/lib/shared/constants";
import { api, HttpError, json } from "@/lib/server/api";
import { audit } from "@/lib/server/audit";
import { getDb, schema } from "@/lib/server/db";
import { refresh } from "@/lib/server/mutations";

const Body = z.object({
  outcome: z.enum(CALL_OUTCOMES),
  notes: z.string().trim().max(2000).optional().default(""),
  calledAt: z.string().datetime({ offset: true }).optional(),
  followUpAt: z.string().datetime({ offset: true }).nullable().optional(),
});

/** Record a call attempt made by a team member (the app never places calls itself). */
export const POST = api<{ id: string }>("contact:edit", async (req, { user, dataset }, { id }) => {
  const body = Body.parse(await req.json().catch(() => ({})));
  const db = await getDb();
  const [c] = await db
    .select({ id: schema.contacts.id, optedOut: schema.contacts.optedOut })
    .from(schema.contacts)
    .where(and(eq(schema.contacts.id, id), eq(schema.contacts.dataset, dataset)))
    .limit(1);
  if (!c) throw new HttpError(404, "Contact not found.");
  const calledAt = body.calledAt ? new Date(body.calledAt) : new Date();
  if (calledAt.getTime() > Date.now() + 5 * 60_000) throw new HttpError(400, "Call time cannot be in the future.");
  const followUpAt = body.followUpAt ? new Date(body.followUpAt) : null;

  await db.transaction(async (tx) => {
    await tx.insert(schema.callLogs).values({ dataset, contactId: id, userId: user.id, outcome: body.outcome, notes: body.notes || null, calledAt, followUpAt });
    const set: Partial<typeof schema.contacts.$inferInsert> = { updatedAt: new Date(), nextFollowUpAt: followUpAt };
    if (body.outcome === "do_not_contact" && !c.optedOut) {
      Object.assign(set, { optedOut: true, optedOutAt: calledAt, optOutSource: `Asked not to be contacted (call by ${user.name})` });
    }
    await tx.update(schema.contacts).set(set).where(eq(schema.contacts.id, id));
  });
  await audit(user, "contact.call_logged", { type: "contact", id }, { outcome: body.outcome });
  await refresh(dataset);
  return json({ ok: true });
});
