import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { api, HttpError, json } from "@/lib/server/api";
import { audit } from "@/lib/server/audit";
import { getDb, schema } from "@/lib/server/db";

const Body = z.object({ body: z.string().trim().min(1).max(4000) });

export const POST = api<{ id: string }>("contact:edit", async (req, { user, dataset }, { id }) => {
  const { body } = Body.parse(await req.json().catch(() => ({})));
  const db = await getDb();
  const [c] = await db
    .select({ id: schema.contacts.id })
    .from(schema.contacts)
    .where(and(eq(schema.contacts.id, id), eq(schema.contacts.dataset, dataset)))
    .limit(1);
  if (!c) throw new HttpError(404, "Contact not found.");
  await db.insert(schema.contactNotes).values({ dataset, contactId: id, userId: user.id, body });
  await audit(user, "contact.note_added", { type: "contact", id });
  return json({ ok: true });
});
