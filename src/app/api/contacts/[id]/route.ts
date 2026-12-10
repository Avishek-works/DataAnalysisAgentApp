import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { phoneTail } from "@/lib/domain/phone";
import { can } from "@/lib/shared/constants";
import { api, HttpError, json } from "@/lib/server/api";
import { audit } from "@/lib/server/audit";
import { getDb, schema } from "@/lib/server/db";
import { refresh } from "@/lib/server/mutations";

type P = { id: string };

const Body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("opt_out"), reason: z.string().trim().min(3).max(300) }),
  z.object({ action: z.literal("opt_in"), reason: z.string().trim().min(3).max(300) }),
  z.object({ action: z.literal("assign"), userId: z.string().uuid().nullable() }),
  z.object({ action: z.literal("follow_up"), at: z.string().datetime({ offset: true }).nullable() }),
  z.object({ action: z.literal("verify_converted"), note: z.string().trim().min(3).max(300) }),
  z.object({ action: z.literal("unverify_converted") }),
]);

async function loadContact(dataset: string, id: string) {
  const db = await getDb();
  const [c] = await db
    .select({ id: schema.contacts.id, optedOut: schema.contacts.optedOut, phoneKey: schema.contacts.phoneKey })
    .from(schema.contacts)
    .where(and(eq(schema.contacts.id, id), eq(schema.contacts.dataset, dataset)))
    .limit(1);
  if (!c) throw new HttpError(404, "Contact not found.");
  return c;
}

export const PATCH = api<P>("contact:edit", async (req, { user, dataset }, { id }) => {
  const body = Body.parse(await req.json().catch(() => ({})));
  await loadContact(dataset, id);
  const db = await getDb();
  const set: Partial<typeof schema.contacts.$inferInsert> = { updatedAt: new Date() };

  switch (body.action) {
    case "opt_out":
      Object.assign(set, { optedOut: true, optedOutAt: new Date(), optOutSource: `Recorded by ${user.name}: ${body.reason}` });
      break;
    case "opt_in":
      // Re-enabling contact needs a recorded, verified reason (e.g. the person explicitly asked to resume).
      if (!can(user.role, "contact:verify")) throw new HttpError(403, "Only analysts or administrators can reverse an opt-out.");
      Object.assign(set, { optedOut: false, optedOutAt: null, optOutSource: null });
      break;
    case "assign":
      if (!can(user.role, "contact:assign") && body.userId !== user.id) throw new HttpError(403, "You can only assign contacts to yourself.");
      set.assignedTo = body.userId;
      break;
    case "follow_up":
      set.nextFollowUpAt = body.at ? new Date(body.at) : null;
      break;
    case "verify_converted":
      if (!can(user.role, "contact:verify")) throw new HttpError(403, "Only analysts or administrators can verify conversions.");
      Object.assign(set, { verifiedConverted: true, verifiedConvertedAt: new Date(), verifiedConvertedBy: user.id });
      await db.insert(schema.contactNotes).values({ dataset, contactId: id, userId: user.id, body: `Marked as converted after verification: ${"note" in body ? body.note : ""}` });
      break;
    case "unverify_converted":
      if (!can(user.role, "contact:verify")) throw new HttpError(403, "Only analysts or administrators can change verification.");
      Object.assign(set, { verifiedConverted: false, verifiedConvertedAt: null, verifiedConvertedBy: null });
      break;
  }
  await db.update(schema.contacts).set(set).where(eq(schema.contacts.id, id));
  await audit(user, `contact.${body.action}`, { type: "contact", id }, "reason" in body ? { reason: body.reason } : undefined);
  await refresh(dataset);
  return json({ ok: true });
});

/** Right-to-erasure: remove the contact, its history and its traces in preserved source rows. */
export const DELETE = api<P>("data:delete", async (_req, { user, dataset }, { id }) => {
  const c = await loadContact(dataset, id);
  const db = await getDb();
  const tail = phoneTail(c.phoneKey);
  await db.transaction(async (tx) => {
    await tx.execute(sql`DELETE FROM registrations WHERE dataset = ${dataset} AND (contact_id = ${id}::uuid OR phone_key = ${c.phoneKey})`);
    await tx.delete(schema.contacts).where(eq(schema.contacts.id, id)); // messages, events, calls, notes cascade
    if (tail.length >= 6) {
      // Match on digits only so "+91 98765 43210" and "98765-43210" are both found.
      await tx.execute(sql`
        UPDATE import_rows r SET raw = NULL, issues = issues || '["Source values redacted (contact erased)"]'::jsonb
        FROM imports i WHERE r.import_id = i.id AND i.dataset = ${dataset} AND r.raw IS NOT NULL
          AND regexp_replace(r.raw::text, '\D', '', 'g') LIKE ${"%" + tail + "%"}`);
    }
  });
  await audit(user, "contact.erase", { type: "contact", id });
  await refresh(dataset);
  return json({ ok: true });
});
