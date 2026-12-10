import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { api, HttpError, json } from "@/lib/server/api";
import { audit } from "@/lib/server/audit";
import { getDb, schema } from "@/lib/server/db";
import { refresh } from "@/lib/server/mutations";

const Body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("link"), contactId: z.string().uuid(), note: z.string().trim().max(500).optional() }),
  z.object({ action: z.literal("no_match"), note: z.string().trim().max(500).optional() }),
  z.object({ action: z.literal("dismiss"), note: z.string().trim().max(500).optional() }),
  z.object({ action: z.literal("reopen") }),
]);

/** Manual resolution workflow for segment F items. */
export const POST = api<{ id: string }>("review:resolve", async (req, { user, dataset }, { id }) => {
  const body = Body.parse(await req.json().catch(() => ({})));
  const db = await getDb();
  const [item] = await db
    .select()
    .from(schema.reviewItems)
    .where(and(eq(schema.reviewItems.id, id), eq(schema.reviewItems.dataset, dataset)))
    .limit(1);
  if (!item) throw new HttpError(404, "Review item not found.");
  const now = new Date();

  if (body.action === "link") {
    if (!item.registrationId) throw new HttpError(400, "Only registration items can be linked to a contact.");
    const [c] = await db
      .select({ id: schema.contacts.id })
      .from(schema.contacts)
      .where(and(eq(schema.contacts.id, body.contactId), eq(schema.contacts.dataset, dataset)))
      .limit(1);
    if (!c) throw new HttpError(404, "Contact not found.");
    await db
      .update(schema.registrations)
      .set({ manualContactId: c.id, manualNoMatch: false, updatedAt: now })
      .where(eq(schema.registrations.id, item.registrationId));
    await db
      .update(schema.reviewItems)
      .set({ status: "resolved", resolution: `Linked to contact by ${user.name}${body.note ? `: ${body.note}` : ""}`, resolvedBy: user.id, resolvedAt: now })
      .where(eq(schema.reviewItems.id, id));
  } else if (body.action === "no_match") {
    if (item.registrationId) {
      await db
        .update(schema.registrations)
        .set({ manualNoMatch: true, manualContactId: null, updatedAt: now })
        .where(eq(schema.registrations.id, item.registrationId));
    }
    await db
      .update(schema.reviewItems)
      .set({ status: "resolved", resolution: `Confirmed not a WhatsApp contact by ${user.name}${body.note ? `: ${body.note}` : ""}`, resolvedBy: user.id, resolvedAt: now })
      .where(eq(schema.reviewItems.id, id));
  } else if (body.action === "dismiss") {
    await db
      .update(schema.reviewItems)
      .set({ status: "dismissed", resolution: `Reviewed and accepted by ${user.name}${body.note ? `: ${body.note}` : ""}`, resolvedBy: user.id, resolvedAt: now })
      .where(eq(schema.reviewItems.id, id));
  } else {
    if (item.registrationId) {
      await db
        .update(schema.registrations)
        .set({ manualNoMatch: false, manualContactId: null, updatedAt: now })
        .where(eq(schema.registrations.id, item.registrationId));
    }
    await db
      .update(schema.reviewItems)
      .set({ status: "open", resolution: null, resolvedBy: null, resolvedAt: null })
      .where(eq(schema.reviewItems.id, id));
  }
  await audit(user, `review.${body.action}`, { type: "review_item", id }, "contactId" in body ? { contactId: body.contactId } : undefined);
  await refresh(dataset);
  return json({ ok: true });
});
